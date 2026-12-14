// Contact submission + Web3Forms notification tests.
//
// Fully offline: Mongoose model methods are stubbed and Web3Forms is replaced by a fake `fetch`,
// so no database is touched, no email is sent and no environment variable outside this process
// is changed. Run with `npm run test:contact` from backend/.
'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const ContactMessage = require('../models/ContactMessage');
const User = require('../models/User');
const { WEB3FORMS_ENDPOINT, NOTIFICATION_TIMEOUT_MS } = require('../utils/contactNotification');
const contactRouter = require('../routes/contact');

const ACCESS_KEY = 'test-access-key-not-real';
const JWT_SECRET = 'test-jwt-secret';
const SUBMISSION = {
  name: 'Ada Lovelace',
  email: 'ada@example.test',
  subject: 'Analytical engine enquiry',
  message: 'A uniquely identifiable message body 7f3c.',
};
const SENSITIVE = [SUBMISSION.name, SUBMISSION.email, SUBMISSION.subject, SUBMISSION.message, ACCESS_KEY];

const realFetch = globalThis.fetch;
const originals = {};
let server;
let baseUrl;
let ipCounter = 0;
let state;

const stub = (target, key, value) => {
  const id = `${target.modelName || target.constructor?.name || 'obj'}.${key}`;
  if (!(id in originals)) originals[id] = { target, key, value: target[key] };
  target[key] = value;
};

beforeEach(async () => {
  state = {
    saved: [],
    updates: [],
    web3formsCalls: [],
    web3forms: async () => new Response(JSON.stringify({ success: true }), { status: 200 }),
    updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    save: null,
    logs: [],
  };

  process.env.WEB3FORMS_ACCESS_KEY = ACCESS_KEY;
  process.env.JWT_SECRET = JWT_SECRET;

  // Duplicate check: no earlier identical message.
  stub(ContactMessage, 'findOne', () => ({ select: () => ({ lean: async () => null }) }));
  stub(ContactMessage.prototype, 'save', async function save() {
    if (state.save) return state.save(this);
    this.createdAt = this.createdAt || new Date();
    state.saved.push(this.toObject());
    return this;
  });
  stub(ContactMessage, 'updateOne', async (...args) => {
    state.updates.push(args);
    return state.updateOne(...args);
  });

  // Only Web3Forms is faked; requests to the local test server use the real fetch.
  globalThis.fetch = async (url, options) => {
    if (String(url) !== WEB3FORMS_ENDPOINT) return realFetch(url, options);
    state.web3formsCalls.push({ url, options, body: JSON.parse(options.body) });
    return state.web3forms(options);
  };

  for (const level of ['log', 'info', 'warn', 'error']) {
    stub(console, level, (...args) => state.logs.push({ level, text: args.map(String).join(' ') }));
  }

  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/contact', contactRouter);
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  for (const { target, key, value } of Object.values(originals)) target[key] = value;
  for (const id of Object.keys(originals)) delete originals[id];
  globalThis.fetch = realFetch;
  delete process.env.WEB3FORMS_ACCESS_KEY;
  await new Promise((resolve) => server.close(resolve));
});

// Each submission comes from a fresh client IP so the route's real rate limiter (5/hour) never
// interferes with the scenario under test.
const submit = async (body = SUBMISSION) => {
  ipCounter += 1;
  const response = await realFetch(`${baseUrl}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `10.0.0.${ipCounter}` },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
};

const events = () => state.logs
  .map(({ text }) => { try { return JSON.parse(text); } catch { return null; } })
  .filter(Boolean)
  .map((entry) => entry.event);

const lastUpdate = () => {
  assert.equal(state.updates.length, 1, 'exactly one status update');
  const [filter, update, options] = state.updates[0];
  return { filter, set: update.$set, update, options };
};

const assertNoSensitiveDataLogged = () => {
  for (const { text } of state.logs) {
    for (const value of SENSITIVE) {
      assert.ok(!text.includes(value), `log line leaked sensitive value: ${text}`);
    }
  }
};

const assertUnchangedSuccessResponse = (status, body) => {
  assert.equal(status, 201);
  assert.deepEqual(Object.keys(body).sort(), ['data', 'message', 'success']);
  assert.equal(body.success, true);
  assert.equal(body.message, 'Message sent successfully');
  assert.deepEqual(Object.keys(body.data).sort(), ['createdAt', 'email', 'id', 'name']);
  assert.equal(body.data.email, SUBMISSION.email);
};

test('1. saved and notified: records sent with timestamps, response unchanged', async () => {
  const { status, body } = await submit();

  assertUnchangedSuccessResponse(status, body);
  assert.equal(state.saved.length, 1);
  assert.equal(state.saved[0].notification.status, 'pending', 'saved as pending before the attempt');
  assert.equal(state.web3formsCalls.length, 1);
  assert.equal(state.web3formsCalls[0].body.access_key, ACCESS_KEY);
  assert.equal(state.web3formsCalls[0].body.email, SUBMISSION.email);

  const { filter, set, update, options } = lastUpdate();
  assert.equal(String(filter._id), String(state.saved[0]._id));
  assert.equal(filter['notification.status'], 'pending', 'only a pending message can transition');
  assert.deepEqual(Object.keys(update), ['$set'], 'a targeted $set, never a document replace');
  assert.ok(Object.keys(set).every((key) => key.startsWith('notification.')), 'touches notification fields only');
  assert.equal(set['notification.status'], 'sent');
  assert.ok(set['notification.attemptedAt'] instanceof Date);
  assert.ok(set['notification.sentAt'] instanceof Date);
  assert.equal(set['notification.lastError'], undefined);
  assert.equal(options.runValidators, true);

  assert.deepEqual(events(), [
    'contact_message_saved',
    'contact_notification_started',
    'contact_notification_sent',
    'contact_notification_status_updated',
  ]);
  assertNoSensitiveDataLogged();
});

test('2. Web3Forms returns an error: recorded failed, submission still succeeds', async () => {
  state.web3forms = async () => new Response(JSON.stringify({ success: false, message: 'Invalid access key' }), { status: 400 });

  const { status, body } = await submit();

  assertUnchangedSuccessResponse(status, body);
  const { set } = lastUpdate();
  assert.equal(set['notification.status'], 'failed');
  assert.equal(set['notification.sentAt'], undefined);
  assert.equal(set['notification.lastError'], 'Web3Forms returned HTTP 400: Invalid access key');
  assert.ok(events().includes('contact_notification_failed'));
  assertNoSensitiveDataLogged();
});

test('2b. HTTP 200 with success:false is a failure, not a delivery', async () => {
  state.web3forms = async () => new Response(JSON.stringify({ success: false, message: 'Spam detected' }), { status: 200 });

  const { status } = await submit();

  assert.equal(status, 201);
  assert.equal(lastUpdate().set['notification.status'], 'failed');
});

test('2c. connection refused before sending: failed (definitely not delivered)', async () => {
  state.web3forms = async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }); };

  const { status } = await submit();

  assert.equal(status, 201);
  const { set } = lastUpdate();
  assert.equal(set['notification.status'], 'failed');
  assert.match(set['notification.lastError'], /ECONNREFUSED/);
});

test('2d. connection reset mid-request: unknown (may have been delivered)', async () => {
  state.web3forms = async () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); };

  const { status } = await submit();

  assert.equal(status, 201);
  assert.equal(lastUpdate().set['notification.status'], 'unknown');
});

test('3. Web3Forms does not answer: times out at the limit, recorded unknown, not retried', async () => {
  // Never resolves; only the route's own timeout signal can end it.
  state.web3forms = (options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason));
  });

  const startedAt = Date.now();
  const { status, body } = await submit();
  const elapsed = Date.now() - startedAt;

  assertUnchangedSuccessResponse(status, body);
  assert.ok(elapsed >= NOTIFICATION_TIMEOUT_MS - 50, `waited for the timeout (${elapsed} ms)`);
  assert.ok(elapsed < NOTIFICATION_TIMEOUT_MS + 2000, `bounded by the timeout (${elapsed} ms)`);
  assert.equal(state.web3formsCalls.length, 1, 'no automatic retry');
  const { set } = lastUpdate();
  assert.equal(set['notification.status'], 'unknown');
  assert.equal(set['notification.sentAt'], undefined);
  assert.match(set['notification.lastError'], /No response within 3000 ms/);
  assert.ok(events().includes('contact_notification_timed_out'));
  assertNoSensitiveDataLogged();
});

test('4. MongoDB save fails: 500, and no notification is attempted', async () => {
  state.save = async () => { throw new Error('connection pool closed'); };

  const { status, body } = await submit();

  assert.equal(status, 500);
  assert.deepEqual(body, { success: false, message: 'Failed to send message. Please try again.' });
  assert.equal(state.web3formsCalls.length, 0, 'never email about a message that was not saved');
  assert.equal(state.updates.length, 0);
  assert.ok(!events().includes('contact_message_saved'));
});

test('5. notified but the status update fails: still 201, outcome logged explicitly', async () => {
  state.updateOne = async () => { throw new Error('not primary'); };

  const { status, body } = await submit();

  assertUnchangedSuccessResponse(status, body);
  assert.equal(state.web3formsCalls.length, 1);
  const failure = state.logs
    .map(({ level, text }) => { try { return { level, ...JSON.parse(text) }; } catch { return null; } })
    .find((entry) => entry?.event === 'contact_notification_status_update_failed');
  assert.ok(failure, 'status update failure is logged');
  assert.equal(failure.level, 'error');
  assert.equal(failure.notificationStatus, 'sent', 'the log records what actually happened');
  assert.equal(failure.messageId, String(state.saved[0]._id));
  assert.match(failure.error, /not primary/);
  assertNoSensitiveDataLogged();
});

test('5b. message deleted before the status update: logged, no error', async () => {
  state.updateOne = async () => ({ matchedCount: 0, modifiedCount: 0 });

  const { status } = await submit();

  assert.equal(status, 201);
  assert.ok(events().includes('contact_notification_status_not_updated'));
});

test('missing WEB3FORMS_ACCESS_KEY: recorded skipped, nothing sent', async () => {
  delete process.env.WEB3FORMS_ACCESS_KEY;

  const { status } = await submit();

  assert.equal(status, 201);
  assert.equal(state.web3formsCalls.length, 0);
  const { set } = lastUpdate();
  assert.equal(set['notification.status'], 'skipped');
  assert.equal(set['notification.attemptedAt'], undefined, 'nothing was attempted');
});

test('existing validation, duplicate detection and response formats are unchanged', async () => {
  const missing = await submit({ ...SUBMISSION, message: '   ' });
  assert.equal(missing.status, 400);
  assert.deepEqual(missing.body, { message: 'All fields are required' });

  const earlier = { _id: '64b000000000000000000001', name: SUBMISSION.name, email: SUBMISSION.email, createdAt: new Date().toISOString() };
  ContactMessage.findOne = () => ({ select: () => ({ lean: async () => earlier }) });
  const duplicate = await submit();
  assert.equal(duplicate.status, 200);
  assert.deepEqual(duplicate.body, { success: true, message: 'Message already received', data: earlier });

  assert.equal(state.saved.length, 0);
  assert.equal(state.web3formsCalls.length, 0, 'a duplicate never sends a second email');
});

test('6. existing messages without notification fields stay readable and valid', async () => {
  const legacy = {
    _id: '64b000000000000000000002',
    name: 'Legacy Sender',
    email: 'legacy@example.test',
    subject: 'Saved before tracking existed',
    message: 'Old message',
    read: false,
    replied: false,
    replyMessage: '',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };

  // Hydrated (as findByIdAndUpdate returns it): validates, and gains no invented status.
  const doc = ContactMessage.hydrate(legacy);
  await doc.validate();
  assert.equal(doc.notification?.status, undefined);
  assert.equal(doc.toJSON().notification, undefined, 'serialised exactly as before');

  // Through the real admin list route, auth middleware included.
  stub(User, 'findById', () => ({
    select: () => ({
      lean: async () => ({ _id: 'u1', role: 'admin', status: 'active', activeSessionId: 's1', activeSessionExpiresAt: null }),
    }),
  }));
  stub(ContactMessage, 'find', () => ({ sort: () => ({ limit: () => ({ skip: () => ({ lean: async () => [legacy] }) }) }) }));
  stub(ContactMessage, 'countDocuments', async () => 1);

  const token = jwt.sign({ userId: 'u1', sessionId: 's1' }, JWT_SECRET);
  const response = await realFetch(`${baseUrl}/api/contact`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.success, true);
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].subject, legacy.subject);
  assert.equal(body.data[0].notification, undefined);
  assert.deepEqual(body.pagination, { total: 1, limit: 50, skip: 0, hasMore: false });
});

test('schema rejects an invalid notification status', async () => {
  const doc = new ContactMessage({ ...SUBMISSION, notification: { status: 'delivered-ish' } });
  await assert.rejects(doc.validate(), /notification\.status/);
});
