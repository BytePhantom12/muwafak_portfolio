// Unit tests for migrations/20261212233000-create-declared-indexes.js.
// Offline: the migration receives an in-memory fake `db` that implements exactly the driver calls
// it makes and records every one. No MongoDB server is contacted.
// Run: node --test tests/indexMigration.test.js
'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../migrations/20261212233000-create-declared-indexes');

const { MigrationNotReversible } = migration._internal;

// Every mutating collection/db method a migration could plausibly call. The fake implements
// createIndex for real; all others only record the call so tests can prove they never happen.
const COLLECTION_WRITES = [
  'insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany',
  'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'bulkWrite',
  'dropIndex', 'dropIndexes', 'drop', 'rename', 'createIndexes',
];
const DB_WRITES = ['createCollection', 'dropCollection', 'dropDatabase', 'renameCollection', 'command'];

// ---- Fake database -----------------------------------------------------------------------------
const fieldOf = (pipeline) => {
  const id = pipeline[0].$group._id;
  const expr = id.$toLower ? id.$toLower : id;
  return { field: expr.$ifNull[0].slice(1), folded: Boolean(id.$toLower) };
};

const groupCounts = (docs, field, folded) => {
  const counts = new Map();
  for (const doc of docs) {
    let value = doc[field] ?? null;
    if (folded) value = value === null ? '' : String(value).toLowerCase();
    const key = JSON.stringify(value);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.values()].filter((n) => n > 1);
};

const isInvalid = (doc, field) => doc[field] === undefined || doc[field] === null || doc[field] === '' || typeof doc[field] !== 'string';

const createFakeDb = ({ users = [], indexes = {}, missingCollections = [], failCreate = {} } = {}) => {
  const calls = [];
  const state = {
    docs: { users },
    indexes: {
      users: [{ v: 2, key: { _id: 1 }, name: '_id_' }],
      contactmessages: [{ v: 2, key: { _id: 1 }, name: '_id_' }],
      ...structuredClone(indexes),
    },
  };
  for (const name of missingCollections) delete state.indexes[name];

  const collection = (name) => {
    const coll = {
      aggregate(pipeline) {
        calls.push(['aggregate', name]);
        const { field, folded } = fieldOf(pipeline);
        const dupes = groupCounts(state.docs[name] || [], field, folded);
        const result = dupes.length ? [{ _id: null, groups: dupes.length, documents: dupes.reduce((a, b) => a + b, 0) }] : [];
        return { toArray: async () => result };
      },
      async countDocuments(filter) {
        calls.push(['countDocuments', name]);
        const field = Object.keys(filter.$or[0])[0];
        return (state.docs[name] || []).filter((doc) => isInvalid(doc, field)).length;
      },
      listIndexes() {
        calls.push(['listIndexes', name]);
        return {
          toArray: async () => {
            if (!state.indexes[name]) throw Object.assign(new Error('ns does not exist'), { code: 26, codeName: 'NamespaceNotFound' });
            return structuredClone(state.indexes[name]);
          },
        };
      },
      async createIndex(key, options) {
        calls.push(['createIndex', name, options.name]);
        if (failCreate[options.name]) throw Object.assign(new Error('simulated createIndex failure'), { code: 11000 });
        state.indexes[name] = state.indexes[name] || [{ v: 2, key: { _id: 1 }, name: '_id_' }];
        state.indexes[name].push({ v: 2, key, name: options.name, ...(options.unique ? { unique: true } : {}) });
        return options.name;
      },
    };
    for (const method of COLLECTION_WRITES) coll[method] = async (...args) => { calls.push([method, name, args[0]]); };
    return coll;
  };

  const db = { collection };
  for (const method of DB_WRITES) db[method] = async (...args) => { calls.push([method, 'db', args[0]]); };

  return {
    db,
    calls,
    state,
    names: (coll) => (state.indexes[coll] || []).map((index) => index.name),
    created: () => calls.filter(([op]) => op === 'createIndex').map(([, coll, n]) => `${coll}.${n}`),
    writes: () => calls.filter(([op]) => COLLECTION_WRITES.includes(op) || DB_WRITES.includes(op)),
  };
};

const VALID_USER = { username: 'site-owner-7731', email: 'owner-7731@example.test' };
const PERSONAL = ['site-owner-7731', 'owner-7731@example.test', 'Twin-User', 'twin@example.test', 'TWIN@example.test'];

// ---- Log capture -------------------------------------------------------------------------------
let output;
const originalLog = console.log;
beforeEach(() => { output = []; console.log = (...args) => output.push(args.join(' ')); });
afterEach(() => { console.log = originalLog; });

const assertNoPersonalData = (extra = '') => {
  const everything = output.join('\n') + extra;
  for (const value of PERSONAL) assert.ok(!everything.includes(value), `output leaked "${value}"`);
};

const ALL_FOUR = ['users.username_1', 'users.email_1', 'contactmessages.createdAt_-1', 'contactmessages.read_1_createdAt_-1'];

// ---- up(): happy path ------------------------------------------------------------------------------
test('clean database: creates all four, unique user indexes first, and writes nothing else', async () => {
  const fake = createFakeDb({ users: [VALID_USER] });
  await migration.up(fake.db);

  assert.deepEqual(fake.created(), ALL_FOUR);
  const users = fake.state.indexes.users;
  assert.ok(users.find((i) => i.name === 'username_1').unique);
  assert.ok(users.find((i) => i.name === 'email_1').unique);
  assert.ok(!fake.state.indexes.contactmessages.find((i) => i.name === 'createdAt_-1').unique);
  assert.deepEqual(fake.state.indexes.contactmessages.find((i) => i.name === 'read_1_createdAt_-1').key, { read: 1, createdAt: -1 });
  assert.deepEqual(fake.writes(), [], 'no document writes, drops or tracking collections');
  assert.ok(!fake.calls.some(([op, coll]) => op === 'createIndex' && coll === 'portfolios'), 'never touches portfolios');
  assertNoPersonalData();
});

test('missing contactmessages collection is treated as having no indexes', async () => {
  const fake = createFakeDb({ users: [VALID_USER], missingCollections: ['contactmessages'] });
  await migration.up(fake.db);
  assert.deepEqual(fake.created(), ALL_FOUR);
});

// ---- up(): preflight aborts ------------------------------------------------------------------------
test('duplicate usernames abort before any index is created, reporting counts only', async () => {
  const fake = createFakeDb({ users: [VALID_USER, { username: 'site-owner-7731', email: 'other@example.test' }] });
  const error = await migration.up(fake.db).catch((e) => e);

  assert.equal(error.name, 'MigrationAbort');
  assert.match(error.message, /users\.username has 1 duplicate value group\(s\) covering 2 document\(s\)/);
  assert.deepEqual(fake.created(), []);
  assert.deepEqual(fake.writes(), []);
  assertNoPersonalData(error.message);
});

test('duplicate emails abort before any index is created', async () => {
  const fake = createFakeDb({ users: [VALID_USER, { username: 'second', email: 'owner-7731@example.test' }] });
  const error = await migration.up(fake.db).catch((e) => e);

  assert.equal(error.name, 'MigrationAbort');
  assert.match(error.message, /users\.email has 1 duplicate value group/);
  assert.deepEqual(fake.created(), []);
  assertNoPersonalData(error.message);
});

test('case-only email duplicates abort (emails are compared case-insensitively by the app)', async () => {
  const fake = createFakeDb({ users: [{ username: 'a', email: 'twin@example.test' }, { username: 'b', email: 'TWIN@example.test' }] });
  const error = await migration.up(fake.db).catch((e) => e);

  assert.equal(error.name, 'MigrationAbort');
  assert.match(error.message, /users\.email has 1 case-insensitive-only duplicate group/);
  assert.deepEqual(fake.created(), []);
  assertNoPersonalData(error.message);
});

test('case-only username duplicates are a warning, not an abort (usernames are case-sensitive)', async () => {
  const fake = createFakeDb({ users: [{ username: 'Twin-User', email: 'a@example.test' }, { username: 'twin-user', email: 'b@example.test' }] });
  await migration.up(fake.db);

  assert.ok(output.some((line) => /warning: users\.username has 1 case-insensitive-only duplicate group/.test(line)));
  assert.deepEqual(fake.created(), ALL_FOUR);
  assertNoPersonalData();
});

test('missing or null usernames abort', async () => {
  for (const bad of [{ email: 'x@example.test' }, { username: null, email: 'x@example.test' }]) {
    const fake = createFakeDb({ users: [VALID_USER, bad] });
    const error = await migration.up(fake.db).catch((e) => e);
    assert.equal(error.name, 'MigrationAbort');
    assert.match(error.message, /users\.username is missing, null, empty or not a string in 1 document/);
    assert.deepEqual(fake.created(), []);
  }
});

test('empty or non-string emails abort', async () => {
  for (const bad of [{ username: 'x', email: '' }, { username: 'y', email: 42 }]) {
    const fake = createFakeDb({ users: [VALID_USER, bad] });
    const error = await migration.up(fake.db).catch((e) => e);
    assert.equal(error.name, 'MigrationAbort');
    assert.match(error.message, /users\.email is missing, null, empty or not a string in 1 document/);
    assert.deepEqual(fake.created(), []);
  }
});

// ---- up(): existing-index handling ------------------------------------------------------------------
test('existing compatible indexes are skipped and keep their names', async () => {
  const fake = createFakeDb({
    users: [VALID_USER],
    indexes: {
      users: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { username: 1 }, name: 'username_1', unique: true, background: true }],
      contactmessages: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { createdAt: -1 }, name: 'created_desc' }],
    },
  });
  await migration.up(fake.db);

  assert.deepEqual(fake.created(), ['users.email_1', 'contactmessages.read_1_createdAt_-1']);
  assert.ok(fake.names('contactmessages').includes('created_desc'), 'differently named compatible index untouched');
  assert.deepEqual(fake.writes(), [], 'skipping never drops, renames or rewrites');
  assert.ok(output.some((line) => line.includes('skip users.username_1')));
});

test('same key with incompatible options aborts before anything is created', async () => {
  const cases = [
    { users: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { username: 1 }, name: 'username_1' }] }, // not unique
    { users: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { email: 1 }, name: 'email_1', unique: true, sparse: true }] },
    { contactmessages: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { createdAt: -1 }, name: 'createdAt_-1', expireAfterSeconds: 3600 }] },
  ];
  for (const indexes of cases) {
    const fake = createFakeDb({ users: [VALID_USER], indexes });
    const error = await migration.up(fake.db).catch((e) => e);
    assert.equal(error.name, 'MigrationAbort');
    assert.match(error.message, /incompatible options/);
    assert.deepEqual(fake.created(), [], 'aborts during planning, before creating the user indexes');
    assert.deepEqual(fake.writes(), [], 'never drops or replaces');
  }
});

test('an index name used by a different key aborts before anything is created', async () => {
  const fake = createFakeDb({
    users: [VALID_USER],
    indexes: { contactmessages: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { createdAt: 1 }, name: 'createdAt_-1' }] },
  });
  const error = await migration.up(fake.db).catch((e) => e);

  assert.equal(error.name, 'MigrationAbort');
  assert.match(error.message, /index name "createdAt_-1" is already used by a different key/);
  assert.deepEqual(fake.created(), []);
});

test('compound key order matters: {createdAt, read} is not {read, createdAt}', async () => {
  const fake = createFakeDb({
    users: [VALID_USER],
    indexes: { contactmessages: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { createdAt: -1, read: 1 }, name: 'other_order' }] },
  });
  await migration.up(fake.db);
  assert.ok(fake.created().includes('contactmessages.read_1_createdAt_-1'));
});

// ---- Partial failure and idempotent re-run --------------------------------------------------------
test('partial failure stops at the failing index; later indexes are not attempted', async () => {
  const fake = createFakeDb({ users: [VALID_USER], failCreate: { 'createdAt_-1': true } });
  const error = await migration.up(fake.db).catch((e) => e);

  assert.match(error.message, /simulated createIndex failure/);
  assert.deepEqual(fake.created(), ['users.username_1', 'users.email_1', 'contactmessages.createdAt_-1']);
  assert.ok(!fake.names('contactmessages').includes('read_1_createdAt_-1'), 'later indexes not attempted');
  assert.deepEqual(fake.writes(), [], 'a failure triggers no cleanup drops');
});

test('a partially completed migration can be re-run safely: skips what exists, creates the rest', async () => {
  const first = createFakeDb({
    users: [VALID_USER],
    indexes: { users: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { username: 1 }, name: 'username_1', unique: true }] },
    failCreate: { 'createdAt_-1': true },
  });
  await assert.rejects(migration.up(first.db), /simulated createIndex failure/);
  assert.deepEqual(first.names('users'), ['_id_', 'username_1', 'email_1']);
  assert.deepEqual(first.names('contactmessages'), ['_id_']);

  // Second run against the same index state, with the failure gone.
  const retry = createFakeDb({ users: [VALID_USER] });
  retry.state.indexes = first.state.indexes;
  await migration.up(retry.db);
  assert.deepEqual(retry.created(), ['contactmessages.createdAt_-1', 'contactmessages.read_1_createdAt_-1']);
  assert.ok(output.some((line) => line.includes('skip users.username_1')));
  assert.ok(output.some((line) => line.includes('skip users.email_1')));
  assert.deepEqual(retry.writes(), []);

  // Third run: everything present, nothing created, nothing duplicated.
  const third = createFakeDb({ users: [VALID_USER] });
  third.state.indexes = retry.state.indexes;
  await migration.up(third.db);
  assert.deepEqual(third.created(), []);
  assert.deepEqual(third.names('users'), ['_id_', 'username_1', 'email_1']);
  assert.deepEqual(third.names('contactmessages'), ['_id_', 'createdAt_-1', 'read_1_createdAt_-1']);
  assert.ok(output.some((line) => line.includes('done: created 0, skipped 4')));
});

test('partially applied state plus a conflicting index: re-run aborts before creating any missing index', async () => {
  const fake = createFakeDb({
    users: [VALID_USER],
    indexes: {
      users: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { username: 1 }, name: 'username_1', unique: true }],
      contactmessages: [{ v: 2, key: { _id: 1 }, name: '_id_' }, { v: 2, key: { createdAt: -1 }, name: 'createdAt_-1', sparse: true }],
    },
  });
  const error = await migration.up(fake.db).catch((e) => e);
  assert.equal(error.name, 'MigrationAbort');
  assert.deepEqual(fake.created(), [], 'email_1 is not created even though it comes first');
});

// ---- down(): intentionally non-reversible ----------------------------------------------------------
test('down() refuses to run with a clear non-reversible error', async () => {
  const fake = createFakeDb({ users: [VALID_USER] });
  await migration.up(fake.db);

  const error = await migration.down(fake.db).catch((e) => e);
  assert.ok(error instanceof MigrationNotReversible);
  assert.equal(error.name, 'MigrationNotReversible');
  assert.match(error.message, /intentionally non-reversible/);
  assert.match(error.message, /No indexes were dropped/);
  assert.match(error.message, /separately reviewed operation/);
  await assert.rejects(migration.down(fake.db), MigrationNotReversible, 'refuses every time');
});

test('down() never calls any index-drop or collection-write operation; all indexes survive', async () => {
  const fake = createFakeDb({ users: [VALID_USER] });
  await migration.up(fake.db);
  const before = structuredClone(fake.state.indexes);
  const callsBefore = fake.calls.length;

  await assert.rejects(migration.down(fake.db), MigrationNotReversible);
  assert.deepEqual(fake.calls.slice(callsBefore), [], 'down() made no driver calls at all');
  assert.deepEqual(fake.writes(), []);
  assert.deepEqual(fake.state.indexes, before);
});

test('down() does not touch the db handle at all (any property access would fail the test)', async () => {
  const touched = [];
  const tripwire = new Proxy({}, {
    get(_target, prop) { touched.push(String(prop)); throw new Error(`down() accessed db.${String(prop)}`); },
    has(_target, prop) { touched.push(String(prop)); return false; },
  });
  const error = await migration.down(tripwire).catch((e) => e);
  assert.equal(error.name, 'MigrationNotReversible', 'refused by design, not by the tripwire');
  assert.deepEqual(touched, []);
});
