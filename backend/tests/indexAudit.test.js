// Unit tests for scripts/audit-index-usage.js. Offline: no MongoDB server is contacted.
// run() is only exercised with invalid arguments, which return before .env is loaded or any
// connection is attempted.
// Run: node --test tests/indexAudit.test.js
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const audit = require('../scripts/audit-index-usage');
const { ReadOnlyViolation } = require('../scripts/check-index-drift');

// ---- Plans ----------------------------------------------------------------------------------------
const COLLSCAN = { stage: 'COLLSCAN' };
const ixscan = (indexName) => ({ stage: 'FETCH', inputStage: { stage: 'IXSCAN', indexName } });
const explained = (winningPlan, stats = { totalKeysExamined: 0, totalDocsExamined: 3, nReturned: 0 }) => ({ queryPlanner: { winningPlan }, executionStats: stats });

// ---- Fake database --------------------------------------------------------------------------------
const WRITE_METHODS = ['insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany',
  'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'bulkWrite', 'createIndex', 'createIndexes',
  'dropIndex', 'dropIndexes', 'drop', 'rename'];
const SECRET_VALUES = ['synthetic-user-1', 'synthetic-1@rehearsal.invalid', 'Synthetic Sender', 'Synthetic message body'];

const createFakeDb = ({ indexed = false, collections = ['changelog', 'contactmessages', 'portfolios', 'users'] } = {}) => {
  const calls = [];
  const docs = { // present only to prove that no document values ever reach the report
    users: [{ username: SECRET_VALUES[0], email: SECRET_VALUES[1] }],
    contactmessages: [{ name: SECRET_VALUES[2], message: SECRET_VALUES[3] }],
    changelog: [{ fileName: '20260802075209-add-status-field-to-users.js' }],
  };
  const planFor = (name, filter) => {
    if (!indexed) return explained(name === 'users' && filter._id ? { stage: 'EXPRESS_IXSCAN' } : COLLSCAN);
    if (name === 'users') return explained(filter._id ? { stage: 'EXPRESS_IXSCAN' } : { stage: 'SUBPLAN', inputStage: { stage: 'OR', inputStages: [ixscan('username_1').inputStage, ixscan('email_1').inputStage] } });
    if (name === 'contactmessages') return explained(ixscan(filter.read === false ? 'read_1_createdAt_-1' : 'createdAt_-1'));
    return explained(COLLSCAN);
  };

  const collection = (name) => {
    const coll = {
      async indexes() { calls.push(['indexes', name]); return [{ v: 2, key: { _id: 1 }, name: '_id_' }]; },
      async countDocuments() { calls.push(['countDocuments', name]); return (docs[name] || []).length; },
      aggregate(pipeline) {
        calls.push(['aggregate', name, pipeline.map((s) => Object.keys(s)[0])]);
        return {
          toArray: async () => [{ distinct: 1, duplicateGroups: 0, documentsInDuplicates: 0 }],
          explain: async () => ({ stages: [{ $cursor: { queryPlanner: { winningPlan: { queryPlan: indexed ? ixscan('read_1_createdAt_-1') : COLLSCAN } } } }] }),
        };
      },
      find(filter, options) {
        calls.push(['find', name]);
        const cursor = {
          sort() { return cursor; }, skip() { return cursor; }, limit() { return cursor; },
          async explain(verbosity) { calls.push(['explain', name, verbosity]); return planFor(name, filter); },
          async toArray() {
            calls.push(['toArray', name, options?.projection]);
            return (docs[name] || []).map((d) => Object.fromEntries(Object.keys(options?.projection || {}).filter((k) => options.projection[k]).map((k) => [k, d[k]])));
          },
        };
        return cursor;
      },
    };
    for (const method of WRITE_METHODS) coll[method] = async () => { calls.push(['WRITE', name, method]); };
    return coll;
  };

  return {
    calls,
    db: {
      databaseName: 'portfolio_fake',
      listCollections() { calls.push(['listCollections']); return { toArray: async () => collections.map((n) => ({ name: n })) }; },
      collection,
      async command(cmd) { calls.push(['command', Object.keys(cmd)[0]]); return {}; },
      async dropDatabase() { calls.push(['WRITE', 'db', 'dropDatabase']); },
      async createCollection() { calls.push(['WRITE', 'db', 'createCollection']); },
    },
  };
};

const runAudit = async (fake) => {
  const lines = [];
  await audit.auditDatabase(fake.db, (line) => lines.push(line));
  return lines.join('\n');
};

// ---- Arguments ------------------------------------------------------------------------------------
test('requiring the script has no side effects', () => {
  assert.equal(typeof audit.run, 'function');
});

test('the database must be named explicitly; system databases and bad names are refused', () => {
  assert.throws(() => audit.parseArgs([]), /name at least one database/);
  assert.throws(() => audit.parseArgs(['--db']), /requires a database name/);
  assert.throws(() => audit.parseArgs(['--db', '--db']), /requires a database name/);
  for (const name of ['admin', 'local', 'config']) assert.throws(() => audit.parseArgs(['--db', name]), /system database/);
  assert.throws(() => audit.parseArgs(['--db', 'a.b']), /invalid database name/);
  assert.throws(() => audit.parseArgs(['--db', 'x y']), /invalid database name/);
  assert.throws(() => audit.parseArgs(['portfolio']), /unknown argument/);
  assert.deepEqual(audit.parseArgs(['--db', 'portfolio', '--db=test', '--db', 'portfolio']).databases, ['portfolio', 'test']);
});

test('run() with invalid arguments exits 2 before loading .env or connecting', async () => {
  const before = process.env.MONGODB_URI;
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.equal(await audit.run([]), 2);
    assert.equal(await audit.run(['--db', 'admin']), 2);
  } finally {
    console.error = originalError;
  }
  assert.equal(process.env.MONGODB_URI, before, '.env was not loaded');
});

// ---- Guards ---------------------------------------------------------------------------------------
test('aggregation guard refuses $out and $merge anywhere in a pipeline', () => {
  assert.throws(() => audit.assertReadOnlyPipeline([{ $match: {} }, { $out: 'x' }], 'Collection'), ReadOnlyViolation);
  assert.throws(() => audit.assertReadOnlyPipeline([{ $merge: { into: 'x' } }], 'Db'), ReadOnlyViolation);
  assert.doesNotThrow(() => audit.assertReadOnlyPipeline([{ $match: {} }, { $group: { _id: null } }, { $lookup: {} }], 'Collection'));
});

test('installAuditGuards: drift-checker write guards plus the aggregation guard, on fake driver classes', () => {
  const made = [];
  class Collection {
    insertOne() { made.push('insertOne'); } createIndex() { made.push('createIndex'); } dropIndex() { made.push('dropIndex'); }
    aggregate(pipeline) { made.push('aggregate'); return pipeline; }
  }
  class Db {
    command(cmd) { made.push(Object.keys(cmd)[0]); return cmd; } dropDatabase() { made.push('dropDatabase'); }
    aggregate(pipeline) { made.push('db.aggregate'); return pipeline; }
  }
  const installed = audit.installAuditGuards({ Collection, Db });
  assert.ok(installed.includes('Collection.aggregate (no $out/$merge)'));
  assert.ok(installed.includes('Db.aggregate (no $out/$merge)'));

  const c = new Collection();
  const d = new Db();
  for (const fn of [() => c.insertOne({}), () => c.createIndex({ a: 1 }), () => c.dropIndex('a_1'), () => d.dropDatabase(),
    () => c.aggregate([{ $out: 'x' }]), () => d.aggregate([{ $merge: { into: 'x' } }]),
    () => d.command({ explain: { update: 'x' } }), () => d.command({ dropIndexes: 'x' })]) {
    assert.throws(fn, ReadOnlyViolation);
  }
  assert.deepEqual(made, [], 'no blocked call reached the original method');

  c.aggregate([{ $match: {} }]);
  d.command({ buildInfo: 1 });
  assert.deepEqual(made, ['aggregate', 'buildInfo'], 'read-only calls still pass through');

  // Idempotent: a second install does not double-wrap.
  const again = audit.installAuditGuards({ Collection, Db });
  assert.ok(!again.some((s) => s.includes('aggregate')));
});

test('the real driver exposes the aggregate methods the guard wraps', () => {
  const { mongo } = require('mongoose');
  assert.equal(typeof mongo.Collection.prototype.aggregate, 'function');
  assert.equal(typeof mongo.Db.prototype.aggregate, 'function');
});

// ---- Plan formatting ------------------------------------------------------------------------------
test('planStages flattens classic, OR and SBE plan shapes', () => {
  assert.equal(audit.planStages({ stage: 'SORT', inputStage: COLLSCAN }), 'SORT <- COLLSCAN');
  assert.equal(audit.planStages(ixscan('createdAt_-1')), 'FETCH <- IXSCAN(createdAt_-1)');
  assert.equal(audit.planStages({ stage: 'SUBPLAN', inputStage: { stage: 'OR', inputStages: [{ stage: 'IXSCAN', indexName: 'username_1' }, { stage: 'IXSCAN', indexName: 'email_1' }] } }),
    'SUBPLAN <- OR <- IXSCAN(username_1) <- IXSCAN(email_1)');
  assert.equal(audit.planStages(undefined), 'unknown');
  assert.equal(audit.describeExplain({ stages: [{ $cursor: { queryPlanner: { winningPlan: { queryPlan: { stage: 'GROUP', inputStage: COLLSCAN } } } } }] }), 'GROUP <- COLLSCAN');
  assert.equal(audit.describeExplain(explained(COLLSCAN, { totalKeysExamined: 0, totalDocsExamined: 7, nReturned: 0 })), 'COLLSCAN | keysExamined=0 docsExamined=7 returned=0');
});

// ---- Audit ----------------------------------------------------------------------------------------
test('audit is read-only: no write method or command, and only changelog file names are fetched', async () => {
  const fake = createFakeDb();
  await runAudit(fake);
  assert.deepEqual(fake.calls.filter(([op]) => op === 'WRITE' || op === 'command'), []);
  const fetched = fake.calls.filter(([op]) => op === 'toArray');
  assert.deepEqual(fetched, [['toArray', 'changelog', { _id: 0, fileName: 1 }]]);
  for (const [, , stages] of fake.calls.filter(([op]) => op === 'aggregate')) {
    assert.ok(!stages.some((s) => audit.WRITING_STAGES.includes(s)));
  }
  assert.ok(fake.calls.filter(([op]) => op === 'explain').every(([, , verbosity]) => verbosity === 'executionStats'));
});

test('report has counts and plan shapes only, never document values', async () => {
  const report = await runAudit(createFakeDb());
  for (const value of SECRET_VALUES) assert.ok(!report.includes(value), `leaked "${value}"`);
  assert.match(report, /##### database: portfolio_fake/);
  assert.match(report, /users: docs=1 \| indexes: _id_=\{"_id":1\}/);
  assert.match(report, /users\.email \(case-insensitive\): distinct=1 duplicateGroups=0/);
  assert.match(report, /migrate-mongo changelog: 20260802075209-add-status-field-to-users\.js/);
});

test('before/after: the same audit shows collection scans before and index scans after', async () => {
  const before = await runAudit(createFakeDb({ indexed: false }));
  const after = await runAudit(createFakeDb({ indexed: true }));
  assert.match(before, /login\/register \$or\s+: COLLSCAN/);
  assert.match(before, /contact list \(all\)\s+: COLLSCAN/);
  assert.match(before, /unread countDocuments\s+: COLLSCAN/);
  assert.match(before, /auth findById\s+: EXPRESS_IXSCAN/);
  assert.match(after, /login\/register \$or\s+: SUBPLAN <- OR <- IXSCAN\(username_1\) <- IXSCAN\(email_1\)/);
  assert.match(after, /contact list \(all\)\s+: FETCH <- IXSCAN\(createdAt_-1\)/);
  assert.match(after, /contact list \(read=false\)\s+: FETCH <- IXSCAN\(read_1_createdAt_-1\)/);
  assert.match(after, /unread countDocuments\s+: FETCH <- IXSCAN\(read_1_createdAt_-1\)/);
});

test('a database without collections is reported without failing', async () => {
  const report = await runAudit(createFakeDb({ collections: [] }));
  assert.match(report, /\(no collections\)/);
  assert.ok(!/migrate-mongo changelog/.test(report));
});
