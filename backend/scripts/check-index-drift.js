#!/usr/bin/env node
// READ-ONLY index drift check: compares the indexes declared in the Mongoose models with the
// indexes that actually exist in the database, and exits non-zero when they differ.
//
//   npm run check:indexes          (uses MONGODB_URI and MONGODB_DB_NAME, exactly like the app)
//
// Exit codes: 0 = no drift, 1 = drift found, 2 = the check itself could not run.
//
// Read-only guarantees, layered so no single mistake can cause a write:
//   1. Models are compiled on a separate connection created with autoIndex:false and
//      autoCreate:false, so Mongoose never creates collections or indexes for them. The global
//      Mongoose defaults are set the same way *in this process only*, so requiring the model files
//      (which compile them on the default, never-connected connection) cannot do so either.
//      The application's own connection configuration (config/database.js) is not loaded or changed.
//   2. Before connecting, every mutating method of the MongoDB driver's Collection and Db classes
//      is replaced with one that throws, and Db#command only accepts read-only commands.
//   3. The check itself only calls Model.diffIndexes() and Model.listIndexes(), which list indexes
//      and compare them in memory.
// The report contains collection names, index names, keys and options only: never document data.
'use strict';

const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');

// ---------------------------------------------------------------------------------------------
// Write guards
// ---------------------------------------------------------------------------------------------
const BLOCKED_METHODS = {
  Collection: [
    'insertOne', 'insertMany', 'updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany',
    'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'bulkWrite',
    'initializeOrderedBulkOp', 'initializeUnorderedBulkOp',
    'createIndex', 'createIndexes', 'dropIndex', 'dropIndexes', 'drop', 'rename',
    'createSearchIndex', 'createSearchIndexes', 'dropSearchIndex', 'updateSearchIndex',
  ],
  Db: ['createCollection', 'dropCollection', 'dropDatabase', 'renameCollection', 'createIndex'],
};

// Commands the driver or Mongoose may legitimately send while connecting and listing indexes.
const READ_ONLY_COMMANDS = new Set([
  'ping', 'hello', 'ismaster', 'isMaster', 'buildInfo', 'buildinfo',
  'listIndexes', 'listCollections', 'serverStatus', 'connectionStatus', 'endSessions',
]);

class ReadOnlyViolation extends Error {
  constructor(operation) {
    super(`read-only drift check: ${operation} is blocked`);
    this.name = 'ReadOnlyViolation';
  }
}

const installWriteGuards = (mongo = mongoose.mongo) => {
  const installed = [];
  for (const [className, methods] of Object.entries(BLOCKED_METHODS)) {
    const proto = mongo[className]?.prototype;
    if (!proto) continue;
    for (const method of methods) {
      if (typeof proto[method] !== 'function') continue;
      proto[method] = function blockedWrite() { throw new ReadOnlyViolation(`${className}.${method}()`); };
      installed.push(`${className}.${method}`);
    }
  }

  const dbProto = mongo.Db?.prototype;
  if (dbProto && typeof dbProto.command === 'function' && !dbProto.command.__readOnlyGuard) {
    const command = dbProto.command;
    const guarded = function guardedCommand(cmd, ...rest) {
      const name = cmd && typeof cmd === 'object' ? Object.keys(cmd)[0] : String(cmd);
      if (!READ_ONLY_COMMANDS.has(name)) throw new ReadOnlyViolation(`Db.command(${name})`);
      return command.call(this, cmd, ...rest);
    };
    guarded.__readOnlyGuard = true;
    dbProto.command = guarded;
    installed.push('Db.command (read-only allowlist)');
  }
  return installed;
};

// ---------------------------------------------------------------------------------------------
// Drift classification
// ---------------------------------------------------------------------------------------------
// The options that change what an index means: the same set Mongoose's own comparison uses.
const RELEVANT_OPTIONS = ['unique', 'sparse', 'partialFilterExpression', 'expireAfterSeconds', 'collation'];

const keySignature = (key) => JSON.stringify(Object.entries(key));

const relevantOptions = (spec) => {
  const out = {};
  for (const option of RELEVANT_OPTIONS) {
    const value = spec?.[option];
    if (value === undefined || value === null) continue;
    if ((option === 'unique' || option === 'sparse') && value === false) continue;
    out[option] = value;
  }
  return out;
};

// diffIndexes() reports a changed index as both "to drop" (the existing one) and "to create"
// (the declared one). Pair those up by key so a mismatch is reported once, as a mismatch.
const classifyDrift = ({ toDrop, toCreate }, dbIndexes) => {
  const byName = new Map(dbIndexes.map((index) => [index.name, index]));
  const dropCandidates = toDrop.map((name) => byName.get(name)).filter(Boolean);
  const pairedDrops = new Set();
  const missing = [];
  const mismatched = [];

  for (const entry of toCreate) {
    // [key, options] with { indexOptionsToCreate: true }; a bare key object otherwise.
    const [key, options] = Array.isArray(entry) ? entry : [entry, {}];
    const existing = dropCandidates.find((index) => keySignature(index.key) === keySignature(key) && !pairedDrops.has(index.name));
    if (existing) {
      pairedDrops.add(existing.name);
      mismatched.push({ name: existing.name, key, declared: relevantOptions(options), actual: relevantOptions(existing) });
    } else {
      missing.push({ key, options: relevantOptions(options) });
    }
  }

  const extra = toDrop
    .filter((name) => !pairedDrops.has(name))
    .map((name) => ({ name, key: byName.get(name)?.key, options: relevantOptions(byName.get(name)) }));

  return { missing, extra, mismatched };
};

const listIndexesOrEmpty = async (model) => {
  try {
    return await model.listIndexes();
  } catch (error) {
    if (error?.codeName === 'NamespaceNotFound' || error?.code === 26) return [];
    throw error;
  }
};

const checkModels = async (models) => {
  const results = [];
  for (const model of models) {
    // Read-only: lists the collection's indexes and compares them with the schema in memory.
    const diff = await model.diffIndexes({ indexOptionsToCreate: true });
    const dbIndexes = await listIndexesOrEmpty(model);
    results.push({ model: model.modelName, collection: model.collection.collectionName, ...classifyDrift(diff, dbIndexes) });
  }
  const drift = results.some((r) => r.missing.length || r.extra.length || r.mismatched.length);
  return { results, drift };
};

const fmtOptions = (options) => (Object.keys(options || {}).length ? ` ${JSON.stringify(options)}` : '');

const formatReport = ({ results, drift }, dbName) => {
  const lines = [`Index drift check — database "${dbName}"`];
  for (const r of results) {
    const count = r.missing.length + r.extra.length + r.mismatched.length;
    lines.push(`  ${r.collection} (${r.model}): ${count === 0 ? 'OK' : `${count} difference(s)`}`);
    for (const m of r.missing) lines.push(`    MISSING    ${JSON.stringify(m.key)}${fmtOptions(m.options)}`);
    for (const m of r.mismatched) lines.push(`    MISMATCH   ${m.name} ${JSON.stringify(m.key)} declared${fmtOptions(m.declared) || ' {}'} actual${fmtOptions(m.actual) || ' {}'}`);
    for (const e of r.extra) lines.push(`    EXTRA      ${e.name} ${JSON.stringify(e.key)}${fmtOptions(e.options)}`);
  }
  lines.push(drift ? 'Result: DRIFT DETECTED' : 'Result: no drift');
  return lines.join('\n');
};

// ---------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------
const MODELS_DIR = path.join(__dirname, '..', 'models');

// Compiles every model file's schema onto the given (read-only) connection.
const loadModels = (connection) => {
  // Process-local: requiring a model file compiles it on the default connection, which this
  // script never opens. These make that compilation inert as well.
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  return fs.readdirSync(MODELS_DIR)
    .filter((file) => file.endsWith('.js'))
    .sort()
    .map((file) => require(path.join(MODELS_DIR, file)))
    .map((model) => connection.model(model.modelName, model.schema, model.collection.collectionName));
};

const run = async () => {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.MONGODB_DB_NAME || 'portfolio';
  if (!uri) {
    console.error('MONGODB_URI is not configured');
    return 2;
  }

  installWriteGuards();
  const connection = mongoose.createConnection(uri, {
    dbName,
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 8000,
  });
  try {
    await connection.asPromise();
    const models = loadModels(connection);
    const outcome = await checkModels(models);
    console.log(formatReport(outcome, dbName));
    return outcome.drift ? 1 : 0;
  } catch (error) {
    // Error class and message only; driver messages do not include credentials.
    console.error(`Index drift check failed: ${error.name}: ${error.message}`);
    return 2;
  } finally {
    await connection.close().catch(() => {});
  }
};

if (require.main === module) {
  run().then((code) => { process.exitCode = code; });
}

module.exports = { installWriteGuards, classifyDrift, checkModels, formatReport, loadModels, relevantOptions, BLOCKED_METHODS, READ_ONLY_COMMANDS, ReadOnlyViolation };
