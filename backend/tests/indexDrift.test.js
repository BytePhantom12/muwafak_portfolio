// Unit tests for scripts/check-index-drift.js.
// Offline: the real model schemas are compiled on a separate, never-connected Mongoose instance,
// and each model's collection is replaced by a recording fake that only serves listIndexes().
// The real Model.diffIndexes() runs against those fake indexes. No MongoDB server is contacted.
// Run: node --test tests/indexDrift.test.js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const drift = require('../scripts/check-index-drift');

// Requiring the script must not connect, install guards or run anything.
test('requiring the script has no side effects', () => {
  assert.equal(typeof mongoose.mongo.Collection.prototype.createIndex, 'function');
  assert.notEqual(mongoose.mongo.Collection.prototype.createIndex.name, 'blockedWrite');
  assert.equal(mongoose.connections.filter((c) => c.readyState !== 0).length, 0);
});

// ---- Harness: real schemas, fake index listings ------------------------------------------------------
const MUTATING = new Set([...drift.BLOCKED_METHODS.Collection, 'insert', 'update', 'remove', 'save', 'drop', 'createCollection']);

const isolated = new mongoose.Mongoose();
isolated.set('autoIndex', false);
isolated.set('autoCreate', false);
const schemas = {
  User: require('../models/User').schema,
  ContactMessage: require('../models/ContactMessage').schema,
  Portfolio: require('../models/Portfolio').schema,
};
const models = Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, isolated.model(name, schema)]));

const accessed = [];
// Replaces the model's collection with a recording proxy: listIndexes() is served from `indexes`,
// every other method access is recorded so the test can prove nothing mutating was touched.
const withIndexes = (model, indexes) => {
  const real = model.$__collection;
  model.$__collection = new Proxy(real, {
    get(target, prop, receiver) {
      if (prop === 'listIndexes') {
        accessed.push(`${model.modelName}.listIndexes`);
        return () => ({
          toArray: async () => {
            if (indexes === null) throw Object.assign(new Error('ns does not exist'), { codeName: 'NamespaceNotFound', code: 26 });
            return structuredClone(indexes);
          },
        });
      }
      if (prop === 'buffer') return false;
      const value = Reflect.get(target, prop, receiver);
      if (typeof value === 'function') accessed.push(`${model.modelName}.${String(prop)}`);
      return value;
    },
  });
  return model;
};

const ID = { v: 2, key: { _id: 1 }, name: '_id_' };
const DECLARED = {
  User: [ID, { v: 2, key: { username: 1 }, name: 'username_1', unique: true, background: true }, { v: 2, key: { email: 1 }, name: 'email_1', unique: true }],
  ContactMessage: [ID, { v: 2, key: { createdAt: -1 }, name: 'createdAt_-1' }, { v: 2, key: { read: 1, createdAt: -1 }, name: 'read_1_createdAt_-1' }],
  Portfolio: [ID],
};

const check = (indexesByModel) => drift.checkModels(
  Object.entries(indexesByModel).map(([name, indexes]) => withIndexes(models[name], indexes))
);

const byModel = (outcome) => Object.fromEntries(outcome.results.map((r) => [r.model, r]));

// ---- Tests -------------------------------------------------------------------------------------
test('database matching the declarations: no drift (legacy background flag is irrelevant)', async () => {
  const outcome = await check(DECLARED);
  assert.equal(outcome.drift, false);
  for (const r of outcome.results) assert.deepEqual([r.missing, r.extra, r.mismatched], [[], [], []]);
  assert.match(drift.formatReport(outcome, 'portfolio'), /Result: no drift/);
});

test('current production state (_id only): reports the four missing indexes', async () => {
  const outcome = await check({ User: [ID], ContactMessage: [ID], Portfolio: [ID] });
  const r = byModel(outcome);

  assert.equal(outcome.drift, true);
  assert.deepEqual(r.User.missing, [{ key: { username: 1 }, options: { unique: true } }, { key: { email: 1 }, options: { unique: true } }]);
  assert.deepEqual(r.ContactMessage.missing, [{ key: { createdAt: -1 }, options: {} }, { key: { read: 1, createdAt: -1 }, options: {} }]);
  assert.deepEqual(r.Portfolio, { model: 'Portfolio', collection: 'portfolios', missing: [], extra: [], mismatched: [] });
});

test('a collection that does not exist yet reports its declared indexes as missing', async () => {
  const outcome = await check({ ContactMessage: null });
  assert.equal(byModel(outcome).ContactMessage.missing.length, 2);
});

test('extra indexes are reported (legacy read_1, an undeclared index on portfolios)', async () => {
  const outcome = await check({
    ContactMessage: [...DECLARED.ContactMessage, { v: 2, key: { read: 1 }, name: 'read_1' }],
    Portfolio: [ID, { v: 2, key: { 'profile.email': 1 }, name: 'profile.email_1' }],
  });
  const r = byModel(outcome);

  assert.equal(outcome.drift, true);
  assert.deepEqual(r.ContactMessage.extra, [{ name: 'read_1', key: { read: 1 }, options: {} }]);
  assert.deepEqual(r.ContactMessage.missing, []);
  assert.deepEqual(r.Portfolio.extra, [{ name: 'profile.email_1', key: { 'profile.email': 1 }, options: {} }]);
});

test('same key with different options is one MISMATCH, not a missing + extra pair', async () => {
  const outcome = await check({
    User: [ID, { v: 2, key: { username: 1 }, name: 'username_1' }, DECLARED.User[2]], // username not unique
    ContactMessage: [ID, { v: 2, key: { createdAt: -1 }, name: 'createdAt_-1', expireAfterSeconds: 60 }, DECLARED.ContactMessage[2]],
  });
  const r = byModel(outcome);

  assert.equal(outcome.drift, true);
  assert.deepEqual(r.User.mismatched, [{ name: 'username_1', key: { username: 1 }, declared: { unique: true }, actual: {} }]);
  assert.deepEqual([r.User.missing, r.User.extra], [[], []]);
  assert.deepEqual(r.ContactMessage.mismatched, [{ name: 'createdAt_-1', key: { createdAt: -1 }, declared: {}, actual: { expireAfterSeconds: 60 } }]);

  const report = drift.formatReport(outcome, 'portfolio');
  assert.match(report, /MISMATCH {3}username_1 \{"username":1\} declared \{"unique":true\} actual \{\}/);
  assert.match(report, /Result: DRIFT DETECTED/);
});

test('the check only ever lists indexes: no mutating collection method is accessed', async () => {
  accessed.length = 0;
  await check({ User: [ID], ContactMessage: [ID, { v: 2, key: { read: 1 }, name: 'read_1' }], Portfolio: [ID] });

  assert.ok(accessed.length > 0);
  const touched = accessed.filter((entry) => MUTATING.has(entry.split('.')[1]));
  assert.deepEqual(touched, [], `mutating methods accessed: ${touched.join(', ')}`);
  assert.ok(accessed.every((entry) => entry.endsWith('.listIndexes')), `unexpected access: ${accessed.join(', ')}`);
});

test('report is sanitised: collection and index metadata only', async () => {
  const outcome = await check({ User: [ID], ContactMessage: [ID], Portfolio: [ID] });
  const report = drift.formatReport(outcome, 'portfolio');
  assert.deepEqual(report.split('\n').slice(0, 1), ['Index drift check — database "portfolio"']);
  assert.ok(report.split('\n').every((line) => /^(Index drift check|  \w+ \(\w+\): |    (MISSING|EXTRA|MISMATCH) |Result: )/.test(line)), report);
});

test('guard list covers every index, document and collection mutation (fixed expectation, not self-referential)', () => {
  const mustBlock = {
    Collection: ['insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany',
      'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'bulkWrite',
      'createIndex', 'createIndexes', 'dropIndex', 'dropIndexes', 'drop', 'rename'],
    Db: ['createCollection', 'dropCollection', 'dropDatabase', 'renameCollection'],
  };
  for (const [className, methods] of Object.entries(mustBlock)) {
    for (const method of methods) {
      assert.ok(drift.BLOCKED_METHODS[className].includes(method), `${className}.${method} must be blocked`);
    }
  }
  for (const command of ['createIndexes', 'dropIndexes', 'insert', 'update', 'delete', 'drop', 'create', 'collMod', 'renameCollection', 'dropDatabase']) {
    assert.ok(!drift.READ_ONLY_COMMANDS.has(command), `command ${command} must not be allowed`);
  }
});

test('write guards: every mutating driver method throws; Db.command allows only read-only commands', async () => {
  // Guards are installed on a throwaway copy of the driver classes, not the real prototypes.
  class Collection {}
  class Db {}
  for (const method of [...drift.BLOCKED_METHODS.Collection]) Collection.prototype[method] = () => 'executed';
  for (const method of drift.BLOCKED_METHODS.Db) Db.prototype[method] = () => 'executed';
  const executedCommands = [];
  Db.prototype.command = (cmd) => { executedCommands.push(Object.keys(cmd)[0]); return 'ok'; };

  const installed = drift.installWriteGuards({ Collection, Db });
  assert.equal(installed.length, drift.BLOCKED_METHODS.Collection.length + drift.BLOCKED_METHODS.Db.length + 1);

  for (const method of drift.BLOCKED_METHODS.Collection) {
    assert.throws(() => Collection.prototype[method].call({}), drift.ReadOnlyViolation, `Collection.${method}`);
  }
  for (const method of drift.BLOCKED_METHODS.Db) {
    assert.throws(() => Db.prototype[method].call({}), drift.ReadOnlyViolation, `Db.${method}`);
  }
  for (const cmd of [{ createIndexes: 'users' }, { dropIndexes: 'users' }, { insert: 'users' }, { update: 'users' }, { delete: 'users' }, { drop: 'users' }, { collMod: 'users' }]) {
    assert.throws(() => Db.prototype.command.call({}, cmd), drift.ReadOnlyViolation, JSON.stringify(cmd));
  }
  assert.equal(Db.prototype.command.call({}, { ping: 1 }), 'ok');
  assert.equal(Db.prototype.command.call({}, { listIndexes: 'users' }), 'ok');
  assert.deepEqual(executedCommands, ['ping', 'listIndexes'], 'blocked commands never reached the driver');
});

test('loadModels: compiles every model file onto the read-only connection, and init() does nothing', async () => {
  // A never-opened connection configured as run() configures it (createConnection copies the
  // autoIndex/autoCreate options into connection.config).
  const connection = isolated.createConnection();
  connection.config.autoIndex = false;
  connection.config.autoCreate = false;

  const loaded = drift.loadModels(connection);

  assert.deepEqual(loaded.map((m) => m.modelName).sort(), ['ContactMessage', 'Portfolio', 'User']);
  assert.ok(loaded.every((m) => m.db === connection), 'compiled on the given connection, not the default one');
  assert.equal(mongoose.get('autoIndex'), false, 'process-local default disables automatic index builds');
  assert.equal(mongoose.get('autoCreate'), false, 'process-local default disables automatic collection creation');

  // With both disabled, Mongoose's automatic init() resolves at once without touching the
  // collection; if it tried to create anything it would wait for (or fail on) a connection.
  const settled = await Promise.race([
    Promise.all(loaded.map((m) => m.init())).then(() => 'resolved'),
    new Promise((resolve) => setTimeout(() => resolve('pending'), 300)),
  ]);
  assert.equal(settled, 'resolved');
});

test('the real driver classes expose every method the guard blocks (guard list is not stale)', () => {
  const missing = drift.BLOCKED_METHODS.Collection.filter((m) => typeof mongoose.mongo.Collection.prototype[m] !== 'function'
    && !['createSearchIndex', 'createSearchIndexes', 'dropSearchIndex', 'updateSearchIndex'].includes(m));
  assert.deepEqual(missing, []);
  for (const m of drift.BLOCKED_METHODS.Db) {
    if (m === 'createIndex') continue;
    assert.equal(typeof mongoose.mongo.Db.prototype[m], 'function', `Db.${m}`);
  }
});
