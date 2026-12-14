// Request-level performance instrumentation. Produces exactly one structured `http_request` log
// line per request. Measurement only: nothing here changes a response, a query, a write or a cache.
//
// Per-request numbers live in an AsyncLocalStorage store, so database timings recorded deep inside
// Mongoose land on the request that caused them, even with several requests in flight at once.
//
// All timestamps come from performance.now(): milliseconds, monotonic, relative to process start.
const { AsyncLocalStorage } = require('async_hooks');
const crypto = require('crypto');
const mongoose = require('mongoose');

const requestContext = new AsyncLocalStorage();

// ---------------------------------------------------------------------------------------------
// Instance identity and cold starts
// ---------------------------------------------------------------------------------------------
// This module loads once per Node process, i.e. once per serverless instance. The first request
// it sees is the instance's first request, which is the only reliable cold-start signal available
// from inside the function. It cannot see Vercel's own provisioning before Node starts.
const INSTANCE_ID = crypto.randomBytes(4).toString('hex');
let instanceRequestCount = 0;
let moduleInitMs = null;

// Called at the end of server.js with the timestamp taken on its first line.
const markModuleInitComplete = (startedAt) => {
  moduleInitMs = round(performance.now() - startedAt);
};

const round = (value) => Math.round(value * 100) / 100;

// ---------------------------------------------------------------------------------------------
// Response byte counting
// ---------------------------------------------------------------------------------------------
const byteLength = (chunk, encoding) => {
  if (chunk == null || typeof chunk === 'function') return 0;
  if (typeof chunk === 'string') return Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : 'utf8');
  return chunk.byteLength || 0;
};

// Wraps res.write/res.end to count body bytes, passing every argument and return value through
// untouched. Where the wrapper sits decides what it counts: installed before compression() it sees
// the encoded bytes compression emits; installed after, it sees the raw body the app wrote.
const countBodyBytes = (res, store, field) => {
  const write = res.write;
  const end = res.end;
  res.write = function countedWrite(chunk, encoding, ...rest) {
    store[field] += byteLength(chunk, encoding);
    return write.call(this, chunk, encoding, ...rest);
  };
  res.end = function countedEnd(chunk, encoding, ...rest) {
    store[field] += byteLength(chunk, encoding);
    return end.call(this, chunk, encoding, ...rest);
  };
};

// ---------------------------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------------------------
const createStore = () => ({
  startedAt: performance.now(),
  dbConnect: null,
  db: { count: 0, errors: 0, intervals: [], detail: [] },
  serializationMs: 0,
  bodyBytes: 0,
  encodedBodyBytes: 0,
});

// Union of [start, end] intervals: wall-clock time during which at least one operation was in
// flight. Parallel queries (Promise.all) overlap, so this is what they actually cost the request.
const wallClockMs = (intervals) => {
  if (intervals.length === 0) return 0;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [currentStart, currentEnd] = sorted[0];
  for (const [start, end] of sorted.slice(1)) {
    if (start > currentEnd) {
      total += currentEnd - currentStart;
      [currentStart, currentEnd] = [start, end];
    } else {
      currentEnd = Math.max(currentEnd, end);
    }
  }
  return total + (currentEnd - currentStart);
};

// The matched route pattern with its mount point, e.g. /api/portfolio/projects/:id, so requests
// can be grouped without ids. Express clears the mount point if an error escapes a router to the
// app-level error handler; only then is the prefix missing (`path` is always exact).
const routePattern = (req) => {
  if (!req.route) return undefined;
  const routePath = Array.isArray(req.route.path) ? req.route.path.join('|') : String(req.route.path);
  const base = req.baseUrl || '';
  return base && routePath === '/' ? base : `${base}${routePath}`;
};

const buildLogEntry = (req, res, store, completed, cold, requestNumber) => {
  const entry = {
    event: 'http_request',
    method: req.method,
    // Path only: query strings are never logged, as they can carry tokens or cache-busters.
    path: (req.originalUrl || req.url || '').split('?')[0],
    route: routePattern(req),
    status: res.statusCode,
    durationMs: round(performance.now() - store.startedAt),
    completed,
    instanceId: INSTANCE_ID,
    coldStart: cold,
    instanceRequestNumber: requestNumber,
  };
  if (cold) {
    entry.moduleInitMs = moduleInitMs;
    entry.processAgeMs = round(store.startedAt);
  }

  if (store.dbConnect) Object.assign(entry, store.dbConnect);
  if (store.db.count > 0) {
    entry.dbOps = store.db.count;
    entry.dbQueryMs = round(wallClockMs(store.db.intervals));
    entry.dbQuerySumMs = round(store.db.intervals.reduce((sum, [start, end]) => sum + end - start, 0));
    entry.dbOpsDetail = store.db.detail;
    if (store.db.errors > 0) entry.dbOpErrors = store.db.errors;
  }

  if (store.serializationMs > 0) entry.serializationMs = round(store.serializationMs);
  entry.bodyBytes = store.bodyBytes;
  entry.encodedBodyBytes = store.encodedBodyBytes;
  const contentEncoding = res.getHeader('Content-Encoding');
  if (contentEncoding) entry.contentEncoding = String(contentEncoding);

  // Route-specific measurements (cache status, external API time) set by individual handlers.
  return { ...entry, ...(res.locals.performance || {}) };
};

// First middleware of the app, ahead of compression(): starts the clock, opens the per-request
// store, counts encoded bytes and writes the log line when the response ends.
const instrumentRequest = (req, res, next) => {
  const store = createStore();
  instanceRequestCount += 1;
  const requestNumber = instanceRequestCount;
  const cold = requestNumber === 1;

  try {
    countBodyBytes(res, store, 'encodedBodyBytes');
  } catch { /* instrumentation must never block a request */ }

  let logged = false;
  const log = () => {
    if (logged) return;
    logged = true;
    try {
      // 'close' without 'finish' means the client went away before the response completed.
      console.info(JSON.stringify(buildLogEntry(req, res, store, res.writableFinished, cold, requestNumber)));
    } catch (error) {
      console.error(JSON.stringify({ event: 'http_request_log_failed', error: error?.message }));
    }
  };
  res.once('finish', log);
  res.once('close', log);

  requestContext.run(store, next);
};

// Installed directly after compression(): counts the raw body the app produced and times
// res.json (JSON.stringify plus handing the body to the response stream).
const instrumentResponseBody = (req, res, next) => {
  const store = requestContext.getStore();
  if (store) {
    try {
      countBodyBytes(res, store, 'bodyBytes');
      const json = res.json;
      res.json = function timedJson(...args) {
        const startedAt = performance.now();
        try {
          return json.apply(this, args);
        } finally {
          store.serializationMs += performance.now() - startedAt;
        }
      };
    } catch { /* instrumentation must never block a request */ }
  }
  next();
};

// For handlers that serialise by hand (the portfolio snapshot), so it is not counted twice.
const recordSerialization = (ms) => {
  const store = requestContext.getStore();
  if (store) store.serializationMs += ms;
};

// ---------------------------------------------------------------------------------------------
// Database connection timing (called by config/database.js)
// ---------------------------------------------------------------------------------------------
const recordDbConnect = (outcome, startedAt, error) => {
  const store = requestContext.getStore();
  if (!store) return;
  store.dbConnect = { dbConnect: outcome, dbConnectMs: round(performance.now() - startedAt) };
  const readyState = mongoose.connection.readyState;
  if (outcome !== 'failed' && readyState !== 1) store.dbConnect.dbReadyState = readyState;
  // Error class only: driver messages can carry cluster host names.
  if (error) store.dbConnect.dbConnectError = error.name || 'Error';
};

// ---------------------------------------------------------------------------------------------
// Database operation timing (Mongoose global plugin)
// ---------------------------------------------------------------------------------------------
const QUERY_OPS = [
  'find', 'findOne', 'countDocuments', 'estimatedDocumentCount', 'distinct',
  'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany',
  'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace',
];
const MAX_OP_DETAIL = 10;
const OP_TIMER = Symbol('dbOpTimer');

// The store is captured when the operation starts rather than looked up when it ends, so the
// timing is attributed correctly however the driver schedules its completion callbacks.
const startOp = (target) => {
  const store = requestContext.getStore();
  if (store) target[OP_TIMER] = { store, startedAt: performance.now() };
};

const finishOp = (target, modelName, op, failed) => {
  const timer = target[OP_TIMER];
  if (!timer) return;
  target[OP_TIMER] = undefined;
  const endedAt = performance.now();
  const { db } = timer.store;
  db.count += 1;
  if (failed) db.errors += 1;
  db.intervals.push([timer.startedAt, endedAt]);
  if (db.detail.length < MAX_OP_DETAIL) {
    db.detail.push(`${modelName}.${op}${failed ? '!' : ''}:${round(endedAt - timer.startedAt)}`);
  }
};

const queryModel = (query) => query.model?.modelName || 'unknown';

// Hooks only record timestamps; error hooks pass the original error straight on, so results,
// errors, validation and writes are exactly as before. Each op is measured once: from Mongoose
// starting the operation (after any earlier pre hooks such as validation) to its result being
// ready (after hydration for non-lean reads).
const dbTimingPlugin = (schema) => {
  schema.pre(QUERY_OPS, function startQueryTimer() { startOp(this); });
  schema.post(QUERY_OPS, function endQueryTimer() { finishOp(this, queryModel(this), this.op, false); });
  schema.post(QUERY_OPS, function failQueryTimer(error, result, next) {
    finishOp(this, queryModel(this), this.op, true);
    next(error);
  });

  // Subdocuments run their own save hooks inside the parent's save; only top-level documents
  // touch the database, so only they are timed.
  schema.pre('save', function startSaveTimer() { if (!this.$isSubdocument) startOp(this); });
  schema.post('save', function endSaveTimer() { finishOp(this, this.constructor.modelName, 'save', false); });
  schema.post('save', function failSaveTimer(error, doc, next) {
    finishOp(this, this.constructor.modelName, 'save', true);
    next(error);
  });
};

// Must run before any model is compiled: global plugins apply only to models created afterwards.
let pluginRegistered = false;
const registerDbTiming = () => {
  if (pluginRegistered) return;
  pluginRegistered = true;
  mongoose.plugin(dbTimingPlugin);
};

module.exports = {
  requestContext,
  instrumentRequest,
  instrumentResponseBody,
  recordSerialization,
  recordDbConnect,
  registerDbTiming,
  markModuleInitComplete,
  INSTANCE_ID,
};
