// Request instrumentation tests. Run with:  node --test tests/requestMetrics.test.js
//
// Loads the real server.js (real middleware order, real routes), but nothing leaves the process:
// mongoose.connect and the collection methods are stubbed, so no database is contacted and no data
// is written. Tests run in order and share one server, because cold-start and connection state are
// per-process by design.
'use strict';

process.env.MONGODB_URI = 'mongodb://instrumentation-test.invalid:27017/none';
process.env.JWT_SECRET = 'instrumentation-test-secret';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

// ---- Fake connection state (no network) --------------------------------------------------------
let readyState = 0;
Object.defineProperty(mongoose.connection, 'readyState', { get: () => readyState, configurable: true });
const realConnect = mongoose.connect;
let connectImpl = async () => { throw new Error('connect not stubbed'); };
mongoose.connect = (...args) => connectImpl(...args);

const app = require('../server');
const Portfolio = mongoose.model('Portfolio');
const User = mongoose.model('User');
const ContactMessage = mongoose.model('ContactMessage');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A portfolio comfortably above compression's 1 KB threshold.
const PORTFOLIO = {
  _id: '64b0000000000000000000aa',
  profile: { name: 'Test Owner', title: 'Engineer', bio: 'x'.repeat(1500) },
  skills: [{ _id: '64b0000000000000000000ab', category: 'Data', items: [{ name: 'SQL' }] }],
  projects: [{ _id: '64b0000000000000000000ac', title: 'P1', technologies: ['Node'], image: {} }],
  __v: 0,
};
const PAYLOAD = JSON.stringify(PORTFOLIO);

const ADMIN = {
  _id: '64b0000000000000000000ad', username: 'admin', email: 'admin@example.test', role: 'admin',
  status: 'active', activeSessionId: 'session-1', activeSessionExpiresAt: null,
};
const TOKEN = jwt.sign({ userId: ADMIN._id, sessionId: 'session-1' }, process.env.JWT_SECRET);

let portfolioFindOne = async () => structuredClone(PORTFOLIO);
let userFindOne = async () => structuredClone(ADMIN);

// ---- Log capture ------------------------------------------------------------------------------
const logs = [];
const originalConsole = { info: console.info, warn: console.warn, error: console.error, log: console.log };
const requestLogs = () => logs.map((line) => { try { return JSON.parse(line); } catch { return null; } })
  .filter((entry) => entry?.event === 'http_request');

// 'finish' can land a moment after the client has the body; wait for the line to appear.
const nextRequestLog = async (countBefore) => {
  for (let i = 0; i < 100; i += 1) {
    const entries = requestLogs();
    if (entries.length > countBefore) return entries[entries.length - 1];
    await delay(10);
  }
  throw new Error('no http_request log line was written');
};

let server;
let port;

// Raw HTTP so the exact bytes on the wire (and their encoding) are visible.
const request = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
    const chunks = [];
    res.on('data', (chunk) => chunks.push(chunk));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw: Buffer.concat(chunks) }));
  });
  req.on('error', reject);
  if (body) req.write(body);
  req.end();
});

const logged = async (path, options) => {
  const before = requestLogs().length;
  const response = await request(path, options);
  return { response, log: await nextRequestLog(before) };
};

before(async () => {
  for (const level of Object.keys(originalConsole)) {
    console[level] = (...args) => logs.push(args.map(String).join(' '));
  }
  Portfolio.collection.findOne = (...args) => portfolioFindOne(...args);
  Portfolio.collection.updateOne = async () => ({ acknowledged: true, matchedCount: 1, modifiedCount: 1 });
  User.collection.findOne = (...args) => userFindOne(...args);
  ContactMessage.collection.find = () => ({ toArray: async () => { await delay(40); return []; } });
  ContactMessage.collection.countDocuments = async () => { await delay(40); return 0; };

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  port = server.address().port;
});

after(async () => {
  Object.assign(console, originalConsole);
  mongoose.connect = realConnect;
  delete mongoose.connection.readyState;
  await new Promise((resolve) => server.close(resolve));
});

// ---- Tests (sequential, shared instance) ------------------------------------------------------

test('first request is flagged as the cold start, with module init and process age', async () => {
  const { response, log } = await logged('/');

  assert.equal(response.status, 200);
  assert.deepEqual(JSON.parse(response.raw), { message: 'Portfolio Backend API is running!' });
  assert.equal(log.coldStart, true);
  assert.equal(log.instanceRequestNumber, 1);
  assert.match(log.instanceId, /^[0-9a-f]{8}$/);
  assert.ok(log.moduleInitMs > 0, 'server.js initialisation was timed');
  assert.ok(log.processAgeMs >= log.moduleInitMs, 'process age includes module initialisation');
  assert.equal(log.route, '/');
  assert.equal(log.dbConnect, undefined, 'a route without the database records no connection');
  assert.equal(log.dbOps, undefined);
  assert.ok(log.durationMs >= 0);

  const second = await logged('/');
  assert.equal(second.log.coldStart, false);
  assert.equal(second.log.instanceRequestNumber, 2);
  assert.equal(second.log.moduleInitMs, undefined, 'init time is reported once per instance');
  assert.equal(second.log.instanceId, log.instanceId);
});

test('connection failure: existing 503 response, recorded as failed without host details', async () => {
  connectImpl = async () => { await delay(20); throw Object.assign(new Error('getaddrinfo ENOTFOUND cluster0.example.mongodb.net'), { name: 'MongooseServerSelectionError' }); };

  const { response, log } = await logged('/api/portfolio');

  assert.equal(response.status, 503);
  assert.deepEqual(JSON.parse(response.raw), { message: 'Database service unavailable' });
  assert.equal(log.dbConnect, 'failed');
  assert.ok(log.dbConnectMs >= 15);
  assert.equal(log.dbConnectError, 'MongooseServerSelectionError');
  assert.ok(!JSON.stringify(log).includes('mongodb.net'), 'no host names in the log');
  assert.equal(log.dbOps, undefined, 'connection time is not counted as query time');
});

test('concurrent cold requests: one opens the connection, the other awaits it', async () => {
  connectImpl = async () => { await delay(60); readyState = 1; return mongoose; };

  const before = requestLogs().length;
  const [a, b] = await Promise.all([request('/api/portfolio'), request('/api/portfolio')]);
  await nextRequestLog(before + 1);
  const [logA, logB] = requestLogs().slice(-2);

  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.deepEqual([logA.dbConnect, logB.dbConnect].sort(), ['awaited', 'new']);
  for (const entry of [logA, logB]) {
    assert.ok(entry.dbConnectMs >= 50, `connect wait measured (${entry.dbConnectMs})`);
    assert.equal(entry.dbOps, 1);
    assert.match(entry.dbOpsDetail[0], /^Portfolio\.findOne:\d/);
    assert.ok(entry.dbQueryMs < entry.dbConnectMs, 'query time excludes the connection wait');
    assert.equal(entry.cache, 'miss');
  }
});

test('warm connection: recorded as ready; in-process cache hit has no database time', async () => {
  const { response, log } = await logged('/api/portfolio');

  assert.equal(response.status, 200);
  assert.equal(response.raw.toString(), PAYLOAD, 'cached body is byte-identical');
  assert.equal(log.dbConnect, 'ready');
  assert.ok(log.dbConnectMs < 5);
  assert.equal(log.cache, 'hit');
  assert.ok(log.cacheAgeMs >= 0);
  assert.equal(log.dbOps, undefined);
  assert.equal(log.serializationMs, undefined, 'a cache hit serialises nothing');
});

test('?fresh=1 is logged as bypass, never as a miss, and still reads the database', async () => {
  const { response, log } = await logged('/api/portfolio?fresh=1&t=123');

  assert.equal(response.status, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.raw.toString(), PAYLOAD);
  assert.equal(log.cache, 'bypass');
  assert.equal(log.route, '/api/portfolio', 'route includes its mount point');
  assert.equal(log.dbOps, 1);
  assert.ok(log.serializationMs > 0, 'snapshot serialisation timed on a database read');
  assert.equal(log.path, '/api/portfolio', 'query string is not logged');
});

test('payload bytes: raw vs encoded are measured separately and match the wire', async () => {
  const plain = await logged('/api/portfolio');
  assert.equal(plain.response.headers['content-encoding'], undefined);
  assert.equal(plain.log.bodyBytes, Buffer.byteLength(PAYLOAD));
  assert.equal(plain.log.encodedBodyBytes, plain.response.raw.length);
  assert.equal(plain.log.encodedBodyBytes, plain.log.bodyBytes, 'uncompressed: both counts agree');
  assert.equal(plain.log.contentEncoding, undefined);

  const gzipped = await logged('/api/portfolio', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(gzipped.response.headers['content-encoding'], 'gzip');
  assert.equal(zlib.gunzipSync(gzipped.response.raw).toString(), PAYLOAD, 'body unchanged once decoded');
  assert.equal(gzipped.log.contentEncoding, 'gzip');
  assert.equal(gzipped.log.bodyBytes, Buffer.byteLength(PAYLOAD), 'raw size is the uncompressed JSON');
  assert.equal(gzipped.log.encodedBodyBytes, gzipped.response.raw.length, 'encoded size is what was sent');
  assert.ok(gzipped.log.encodedBodyBytes < gzipped.log.bodyBytes);
});

test('304 conditional response: zero body bytes, existing caching headers unchanged', async () => {
  const first = await request('/api/portfolio');
  const etag = first.headers.etag;
  assert.equal(first.headers['cache-control'], 'public, max-age=30, s-maxage=30, stale-while-revalidate=300');

  const { response, log } = await logged('/api/portfolio', { headers: { 'If-None-Match': etag } });
  assert.equal(response.status, 304);
  assert.equal(log.status, 304);
  assert.equal(log.bodyBytes, 0);
  assert.equal(log.encodedBodyBytes, 0);
  assert.equal(log.cache, 'hit');
});

test('parallel queries: wall-clock database time is less than the sum; auth lookup included', async () => {
  const { response, log } = await logged('/api/contact?limit=1', { headers: { Authorization: `Bearer ${TOKEN}` } });

  assert.equal(response.status, 200);
  const body = JSON.parse(response.raw);
  assert.deepEqual(body, {
    success: true, data: [], pagination: { total: 0, limit: 1, skip: 0, hasMore: false }, unreadCount: 0,
  });
  assert.equal(log.dbOps, 4, 'User.findOne (auth) + find + 2 countDocuments');
  assert.ok(log.dbOpsDetail[0].startsWith('User.findOne:'), 'auth middleware lookup is timed');
  assert.equal(log.dbOpsDetail.filter((op) => op.startsWith('ContactMessage.countDocuments:')).length, 2);
  assert.ok(log.dbOpsDetail.some((op) => op.startsWith('ContactMessage.find:')));
  assert.ok(log.dbQuerySumMs >= 110, `sum counts all three 40 ms queries (${log.dbQuerySumMs})`);
  assert.ok(log.dbQueryMs < log.dbQuerySumMs - 50, `wall clock reflects the overlap (${log.dbQueryMs})`);
  assert.ok(log.serializationMs > 0, 'res.json timed');
});

test('admin write: hydrated read + save timed once each; subdocument saves not double-counted', async () => {
  const skills = [{ category: 'Backend', items: [{ name: 'Express' }, { name: 'MongoDB' }] }];
  const { response, log } = await logged('/api/portfolio/section/skills', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(skills),
  });

  assert.equal(response.status, 200);
  const body = JSON.parse(response.raw);
  assert.equal(body.skills[0].category, 'Backend', 'response is still the full saved document');
  assert.equal(log.route, '/api/portfolio/section/:section');
  assert.equal(log.dbOps, 3);
  assert.deepEqual(log.dbOpsDetail.map((op) => op.split(':')[0]), ['User.findOne', 'Portfolio.findOne', 'Portfolio.save']);
});

test('failing query: original error handling and response unchanged, failure counted', async () => {
  portfolioFindOne = async () => { throw new Error('simulated driver failure'); };
  try {
    const { response, log } = await logged('/api/portfolio?fresh=1');
    assert.equal(response.status, 500);
    assert.deepEqual(JSON.parse(response.raw), { message: 'Server error' });
    assert.equal(log.status, 500);
    assert.equal(log.dbOps, 1);
    assert.equal(log.dbOpErrors, 1);
    assert.match(log.dbOpsDetail[0], /^Portfolio\.findOne!:/);
  } finally {
    portfolioFindOne = async () => structuredClone(PORTFOLIO);
  }
});

test('no sensitive request data reaches the logs', async () => {
  userFindOne = async () => null;
  try {
    const secrets = ['leak-user@example.test', 'Leak-Password-123', 'leak-query-token', 'leak-bearer-token'];
    const { response } = await logged('/api/auth/login?token=leak-query-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer leak-bearer-token' },
      body: JSON.stringify({ username: secrets[0], password: secrets[1] }),
    });
    assert.equal(response.status, 400);
    const everything = logs.join('\n');
    for (const secret of [...secrets, process.env.JWT_SECRET, TOKEN, process.env.MONGODB_URI]) {
      assert.ok(!everything.includes(secret), `logs contain ${secret}`);
    }
  } finally {
    userFindOne = async () => structuredClone(ADMIN);
  }
});

test('queries outside any request still work and record nothing', async () => {
  const doc = await Portfolio.findOne().lean();
  assert.equal(doc.profile.name, 'Test Owner');
});

test('every request produced exactly one log line', () => {
  const ids = requestLogs().map((entry) => `${entry.instanceId}:${entry.instanceRequestNumber}`);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate log lines');
  assert.deepEqual(requestLogs().map((entry) => entry.instanceRequestNumber), ids.map((_, i) => i + 1).sort((a, b) => a - b));
});
