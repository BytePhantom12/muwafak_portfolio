#!/usr/bin/env node
// READ-ONLY index and query-plan audit: records which indexes exist and how the application's
// queries are executed (index scan vs collection scan). Run it before and after an index change
// to measure the effect instead of assuming it.
//
//   npm run audit:indexes -- --db portfolio            (one or more --db flags are required)
//   npm run audit:indexes -- --db portfolio --db test
//
// MONGODB_URI comes from the environment (or backend/.env). The database is never taken from
// MONGODB_DB_NAME or a default: every audited database must be named explicitly with --db.
//
// Exit codes: 0 = audit completed, 2 = the audit could not run (bad arguments, connection or
// guard failure).
//
// Read-only guarantees, layered:
//   1. The drift checker's write guards are installed before connecting: every mutating driver
//      method throws and Db#command accepts only read-only commands.
//   2. Aggregations are additionally refused if any stage could write ($out, $merge).
//   3. The audit itself only lists collections and indexes, counts, runs read-only aggregations
//      and explains read queries built from placeholder values.
// Note: explain('executionStats') executes the read query on the server (no writes), so it costs
// the same as running that query once.
//
// The report contains database, collection and index names, counts and plan shapes only: never
// usernames, emails, names, message text or other document values.
'use strict';

const path = require('path');
const mongoose = require('mongoose');
const { installWriteGuards, ReadOnlyViolation } = require('./check-index-drift');

const PROTECTED_DATABASES = new Set(['admin', 'local', 'config']);
const WRITING_STAGES = ['$out', '$merge'];
const PLACEHOLDER = 'no-such-value-placeholder';
const PLACEHOLDER_ID = '000000000000000000000000';

// ---------------------------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------------------------
class UsageError extends Error {
  constructor(message) { super(message); this.name = 'UsageError'; }
}

const parseArgs = (argv) => {
  const databases = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--db') {
      const name = argv[i + 1];
      if (!name || name.startsWith('--')) throw new UsageError('--db requires a database name');
      databases.push(name);
      i += 1;
    } else if (arg.startsWith('--db=')) {
      databases.push(arg.slice('--db='.length));
    } else {
      throw new UsageError(`unknown argument "${arg}"`);
    }
  }
  if (databases.length === 0) throw new UsageError('name at least one database with --db <name>');
  for (const name of databases) {
    if (!/^[A-Za-z0-9_-]+$/.test(name)) throw new UsageError(`invalid database name "${name}"`);
    if (PROTECTED_DATABASES.has(name)) throw new UsageError(`refusing to audit system database "${name}"`);
  }
  return { databases: [...new Set(databases)] };
};

// ---------------------------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------------------------
const assertReadOnlyPipeline = (pipeline, where) => {
  for (const stage of Array.isArray(pipeline) ? pipeline : []) {
    const name = stage && typeof stage === 'object' ? Object.keys(stage)[0] : undefined;
    if (WRITING_STAGES.includes(name)) throw new ReadOnlyViolation(`${where}.aggregate() with ${name}`);
  }
};

const installAuditGuards = (mongo = mongoose.mongo) => {
  const installed = installWriteGuards(mongo);
  for (const className of ['Collection', 'Db']) {
    const proto = mongo[className]?.prototype;
    if (!proto || typeof proto.aggregate !== 'function' || proto.aggregate.__readOnlyPipelineGuard) continue;
    const aggregate = proto.aggregate;
    const guarded = function guardedAggregate(pipeline, ...rest) {
      assertReadOnlyPipeline(pipeline, className);
      return aggregate.call(this, pipeline, ...rest);
    };
    guarded.__readOnlyPipelineGuard = true;
    proto.aggregate = guarded;
    installed.push(`${className}.aggregate (no $out/$merge)`);
  }
  return installed;
};

// ---------------------------------------------------------------------------------------------
// Plan formatting
// ---------------------------------------------------------------------------------------------
// Flattens a winning plan into "STAGE(index) <- STAGE <- ..." (classic and SBE plan shapes).
const planStages = (plan) => {
  const out = [];
  const walk = (node) => {
    if (!node) return;
    out.push(node.stage + (node.indexName ? `(${node.indexName})` : ''));
    walk(node.inputStage);
    (node.inputStages || []).forEach(walk);
    if (node.queryPlan) walk(node.queryPlan);
  };
  walk(plan);
  return out.join(' <- ') || 'unknown';
};

const winningPlanOf = (explained) => {
  const planner = explained?.queryPlanner || explained?.stages?.[0]?.$cursor?.queryPlanner;
  const plan = planner?.winningPlan;
  return plan?.queryPlan || plan;
};

const describeExplain = (explained) => {
  const stats = explained?.executionStats;
  const counts = stats
    ? ` | keysExamined=${stats.totalKeysExamined} docsExamined=${stats.totalDocsExamined} returned=${stats.nReturned}`
    : '';
  return `${planStages(winningPlanOf(explained))}${counts}`;
};

// ---------------------------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------------------------
const formatIndex = (index) => `${index.name}=${JSON.stringify(index.key)}`
  + `${index.unique ? ' UNIQUE' : ''}${index.sparse ? ' SPARSE' : ''}`
  + `${index.expireAfterSeconds != null ? ' TTL' : ''}${index.partialFilterExpression ? ' PARTIAL' : ''}`;

const duplicateStats = async (users, field, caseInsensitive) => {
  const value = { $ifNull: [`$${field}`, null] };
  const [result] = await users.aggregate([
    { $group: { _id: caseInsensitive ? { $toLower: value } : value, n: { $sum: 1 } } },
    { $group: {
      _id: null,
      distinct: { $sum: 1 },
      duplicateGroups: { $sum: { $cond: [{ $gt: ['$n', 1] }, 1, 0] } },
      documentsInDuplicates: { $sum: { $cond: [{ $gt: ['$n', 1] }, '$n', 0] } },
    } },
  ]).toArray();
  return result || { distinct: 0, duplicateGroups: 0, documentsInDuplicates: 0 };
};

const auditDatabase = async (db, log) => {
  log(`\n##### database: ${db.databaseName}`);
  const collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).sort();
  if (collections.length === 0) log('  (no collections)');
  for (const name of collections) {
    const collection = db.collection(name);
    const indexes = await collection.indexes();
    log(`  ${name}: docs=${await collection.countDocuments()} | indexes: ${indexes.map(formatIndex).join(', ')}`);
  }

  const users = db.collection('users');
  for (const [field, caseInsensitive] of [['username', false], ['username', true], ['email', false], ['email', true]]) {
    const s = await duplicateStats(users, field, caseInsensitive);
    log(`  users.${field}${caseInsensitive ? ' (case-insensitive)' : ''}: distinct=${s.distinct} duplicateGroups=${s.duplicateGroups} docsInDuplicates=${s.documentsInDuplicates}`);
  }
  const missing = (field) => users.countDocuments({ $or: [{ [field]: { $exists: false } }, { [field]: null }] });
  log(`  users missing/null: username=${await missing('username')} email=${await missing('email')}`);

  const messages = db.collection('contactmessages');
  log(`  contactmessages unread=${await messages.countDocuments({ read: false })}`);

  log('  -- query plans for the application\'s query shapes (placeholder values) --');
  const explain = async (label, cursor) => log(`  ${label.padEnd(26)}: ${describeExplain(await cursor.explain('executionStats'))}`);
  await explain('login/register $or', users.find({ $or: [{ username: PLACEHOLDER }, { email: PLACEHOLDER }] }));
  await explain('auth findById', users.find({ _id: new mongoose.mongo.ObjectId(PLACEHOLDER_ID) }));
  await explain('contact duplicate check', messages.find({
    name: PLACEHOLDER, email: PLACEHOLDER, subject: PLACEHOLDER, message: PLACEHOLDER,
    createdAt: { $gte: new Date(Date.now() - 5 * 60 * 1000) },
  }));
  await explain('contact list (all)', messages.find({}).sort({ createdAt: -1 }).skip(0).limit(50));
  await explain('contact list (read=false)', messages.find({ read: false }).sort({ createdAt: -1 }).skip(0).limit(50));
  const unread = await messages.aggregate([{ $match: { read: false } }, { $group: { _id: 1, n: { $sum: 1 } } }]).explain('queryPlanner');
  log(`  ${'unread countDocuments'.padEnd(26)}: ${describeExplain(unread)}`);
  await explain('portfolio findOne({})', db.collection('portfolios').find({}).limit(1));

  if (collections.includes('changelog')) {
    const applied = await db.collection('changelog').find({}, { projection: { _id: 0, fileName: 1 } }).toArray();
    log(`  migrate-mongo changelog: ${applied.map((entry) => entry.fileName).join(', ') || '(empty)'}`);
  }
};

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------
const run = async (argv = process.argv.slice(2), log = console.log) => {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`Index usage audit: ${error.message}`);
    console.error('Usage: node scripts/audit-index-usage.js --db <name> [--db <name> ...]');
    return 2;
  }

  require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI is not configured');
    return 2;
  }

  mongoose.set('autoIndex', false); // process-local; no models are compiled by this script
  mongoose.set('autoCreate', false);
  installAuditGuards();
  const client = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  try {
    await client.connect();
    for (const name of options.databases) await auditDatabase(client.db(name), log);
    const { version } = await client.db(options.databases[0]).command({ buildInfo: 1 });
    log(`\nserver version: ${version} | audited at ${new Date().toISOString()}`);
    return 0;
  } catch (error) {
    // Error class and message only; driver messages do not include credentials.
    console.error(`Index usage audit failed: ${error.name}: ${error.message}`);
    return 2;
  } finally {
    await client.close().catch(() => {});
  }
};

if (require.main === module) {
  run().then((code) => { process.exitCode = code; });
}

module.exports = { parseArgs, planStages, describeExplain, installAuditGuards, assertReadOnlyPipeline, auditDatabase, run, UsageError, WRITING_STAGES };
