// Creates the four indexes the Mongoose schemas already declare but production never received.
//
// Why a migration: config/database.js sets bufferCommands:false, so Mongoose's automatic index
// build runs before the connection exists, fails, and is silently swallowed. Indexes are therefore
// managed explicitly here instead.
//
// Safety model:
//   1. Preflight on users (counts only): abort before creating anything if a unique index could
//      not be built or would not mean what the application assumes.
//   2. Plan every index against listIndexes() before creating any of them: skip exact matches,
//      abort on incompatible keys/options or name clashes. Nothing is dropped or replaced, ever.
//   3. Create user (unique) indexes first, then contact-message indexes.
//   4. up() is idempotent: re-running it after a partial failure skips what already exists and
//      creates only what is still missing.
//   5. down() is intentionally non-reversible: it refuses to run and touches nothing. Removing any
//      of these indexes must be a separately reviewed operation.
//
// The migration writes nothing except the indexes themselves (no tracking documents).
// Output is counts, collection names and index names only. No document field values are printed.

const MIGRATION_ID = '20261212233000-create-declared-indexes';

// Order matters: unique user indexes first.
const INDEXES = [
  { collection: 'users', key: { username: 1 }, name: 'username_1', options: { unique: true } },
  { collection: 'users', key: { email: 1 }, name: 'email_1', options: { unique: true } },
  { collection: 'contactmessages', key: { createdAt: -1 }, name: 'createdAt_-1', options: {} },
  { collection: 'contactmessages', key: { read: 1, createdAt: -1 }, name: 'read_1_createdAt_-1', options: {} },
];

// The index options that change an index's meaning (the same set Mongoose compares). Anything
// else, such as the legacy `background` flag, does not affect compatibility.
const RELEVANT_OPTIONS = ['unique', 'sparse', 'partialFilterExpression', 'expireAfterSeconds', 'collation'];

const log = (message) => console.log(`[${MIGRATION_ID}] ${message}`);

class MigrationAbort extends Error {
  constructor(message) {
    super(`[${MIGRATION_ID}] aborted: ${message}`);
    this.name = 'MigrationAbort';
  }
}

// ---------------------------------------------------------------------------------------------
// Index comparison helpers
// ---------------------------------------------------------------------------------------------

// Key order is significant for compound indexes, so compare as ordered [field, direction] pairs.
const keySignature = (key) => JSON.stringify(Object.entries(key));
const sameKey = (a, b) => keySignature(a) === keySignature(b);

// Canonical form of the relevant options: `unique: false` and an absent `unique` are the same.
const relevantOptions = (spec) => {
  const out = {};
  for (const option of RELEVANT_OPTIONS) {
    const value = spec[option];
    if (value === undefined || value === null) continue;
    if ((option === 'unique' || option === 'sparse') && value === false) continue;
    out[option] = value;
  }
  return JSON.stringify(Object.keys(out).sort().map((option) => [option, out[option]]));
};

const compatible = (existing, wanted) => relevantOptions(existing) === relevantOptions(wanted.options);

const describe = (spec) => `${spec.name} ${keySignature(spec.key)}`;

// listIndexes on a collection that does not exist yet fails with NamespaceNotFound (code 26).
const listIndexes = async (db, collectionName) => {
  try {
    return await db.collection(collectionName).listIndexes().toArray();
  } catch (error) {
    if (error && (error.code === 26 || error.codeName === 'NamespaceNotFound')) return [];
    throw error;
  }
};

// Decides, for every wanted index, whether to create or skip it. Throws on any conflict, before
// anything has been created.
const planIndexes = async (db) => {
  const plan = [];
  const problems = [];
  const existingByCollection = new Map();

  for (const wanted of INDEXES) {
    if (!existingByCollection.has(wanted.collection)) {
      existingByCollection.set(wanted.collection, await listIndexes(db, wanted.collection));
    }
    const existing = existingByCollection.get(wanted.collection);
    const sameKeyIndex = existing.find((index) => sameKey(index.key, wanted.key));
    const sameNameIndex = existing.find((index) => index.name === wanted.name);

    if (sameKeyIndex) {
      if (compatible(sameKeyIndex, wanted)) {
        plan.push({ ...wanted, action: 'skip', existingName: sameKeyIndex.name });
      } else {
        problems.push(`${wanted.collection}: key ${keySignature(wanted.key)} already indexed as "${sameKeyIndex.name}" with incompatible options ${relevantOptions(sameKeyIndex)} (wanted ${relevantOptions(wanted.options)})`);
      }
      continue;
    }
    if (sameNameIndex) {
      problems.push(`${wanted.collection}: index name "${wanted.name}" is already used by a different key ${keySignature(sameNameIndex.key)}`);
      continue;
    }
    plan.push({ ...wanted, action: 'create' });
  }

  if (problems.length > 0) {
    throw new MigrationAbort(`existing indexes conflict; nothing was created or dropped.\n  - ${problems.join('\n  - ')}`);
  }
  return plan;
};

// ---------------------------------------------------------------------------------------------
// Preflight: user uniqueness (counts only)
// ---------------------------------------------------------------------------------------------

const countDuplicateGroups = async (users, field, caseInsensitive) => {
  const value = { $ifNull: [`$${field}`, null] };
  const [result] = await users.aggregate([
    { $group: { _id: caseInsensitive ? { $toLower: value } : value, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $group: { _id: null, groups: { $sum: 1 }, documents: { $sum: '$n' } } },
  ]).toArray();
  return { groups: result?.groups || 0, documents: result?.documents || 0 };
};

// Missing, null, empty or non-string values. A unique index treats every missing value as null,
// so two such users would block the index; even one breaks the schema's `required` assumption.
const countInvalid = (users, field) => users.countDocuments({
  $or: [{ [field]: { $exists: false } }, { [field]: null }, { [field]: '' }, { [field]: { $not: { $type: 'string' } } }],
});

const preflightUsers = async (db) => {
  const users = db.collection('users');
  const problems = [];
  const warnings = [];

  for (const field of ['username', 'email']) {
    const exact = await countDuplicateGroups(users, field, false);
    const folded = await countDuplicateGroups(users, field, true);
    const invalid = await countInvalid(users, field);
    log(`preflight users.${field}: exactDuplicateGroups=${exact.groups} (documents=${exact.documents}), caseInsensitiveDuplicateGroups=${folded.groups} (documents=${folded.documents}), missingOrInvalid=${invalid}`);

    if (exact.groups > 0) problems.push(`users.${field} has ${exact.groups} duplicate value group(s) covering ${exact.documents} document(s); a unique index cannot be built`);
    if (invalid > 0) problems.push(`users.${field} is missing, null, empty or not a string in ${invalid} document(s)`);

    if (folded.groups > exact.groups) {
      // The unique index is case-sensitive, so case-only variants would not block it. Emails are
      // stored lowercase by the schema and compared that way, so a case variant is really a
      // duplicate account and must be resolved first. Usernames are case-sensitive by design.
      const message = `users.${field} has ${folded.groups - exact.groups} case-insensitive-only duplicate group(s)`;
      if (field === 'email') problems.push(`${message}; emails are treated case-insensitively by the application`);
      else warnings.push(`${message}; allowed (usernames are case-sensitive), but worth reviewing`);
    }
  }

  for (const warning of warnings) log(`warning: ${warning}`);
  if (problems.length > 0) {
    throw new MigrationAbort(`uniqueness preconditions failed; nothing was created.\n  - ${problems.join('\n  - ')}`);
  }
};

// ---------------------------------------------------------------------------------------------
// up / down
// ---------------------------------------------------------------------------------------------

async function up(db) {
  await preflightUsers(db);
  const plan = await planIndexes(db);

  for (const step of plan) {
    if (step.action === 'skip') {
      log(`skip ${step.collection}.${describe(step)}: already present as "${step.existingName}"`);
      continue;
    }
    await db.collection(step.collection).createIndex(step.key, { name: step.name, ...step.options });
    log(`created ${step.collection}.${describe(step)}${step.options.unique ? ' UNIQUE' : ''}`);
  }
  log(`done: created ${plan.filter((step) => step.action === 'create').length}, skipped ${plan.filter((step) => step.action === 'skip').length}`);
}

class MigrationNotReversible extends Error {
  constructor() {
    super(
      `[${MIGRATION_ID}] down() refused: this migration is intentionally non-reversible. ` +
      'No indexes were dropped and nothing was changed. The migration cannot tell indexes it created ' +
      'from identical ones that already existed, so an automatic rollback could remove indexes it does ' +
      'not own. Removing any of these indexes requires a separately reviewed operation.'
    );
    this.name = 'MigrationNotReversible';
  }
}

// Intentionally refuses. It does not touch `db` at all: no reads, no index drops, no writes.
async function down() {
  throw new MigrationNotReversible();
}

module.exports = {
  up,
  down,
  // Exposed for unit tests only; migrate-mongo uses up/down.
  _internal: { INDEXES, MIGRATION_ID, RELEVANT_OPTIONS, planIndexes, preflightUsers, relevantOptions, sameKey, MigrationAbort, MigrationNotReversible },
};
