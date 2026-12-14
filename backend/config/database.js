const mongoose = require('mongoose');
const { recordDbConnect, registerDbTiming } = require('./requestMetrics');

mongoose.set('bufferCommands', false);
// This module is required before any route or model, so the timing plugin reaches every model.
registerDbTiming();

const mongoUri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DB_NAME || 'portfolio';
let connectionPromise = null;

// Connection-state changes are rare, so these log once per transition rather than per driver event.
mongoose.connection.on('disconnected', () => {
  console.warn(JSON.stringify({ event: 'db_disconnected' }));
});
mongoose.connection.on('reconnected', () => {
  console.info(JSON.stringify({ event: 'db_reconnected' }));
});

// Wraps connect() purely to time it. Outcomes, recorded on the current request's log line:
//   ready   - already connected; nothing to wait for.
//   new     - this request opened the connection (cold instance, or after a failed attempt).
//   awaited - another request's connection attempt was in flight, and this one waited for it.
//             After a lost connection the old promise is already resolved, so the wait is ~0 and
//             `dbReadyState` (not 1) shows the request went ahead while the driver reconnects.
//   failed  - connecting threw; the request receives the existing 503.
const connectDB = async () => {
  const startedAt = performance.now();
  if (mongoose.connection.readyState === 1) {
    recordDbConnect('ready', startedAt);
    return mongoose.connection;
  }
  const outcome = connectionPromise ? 'awaited' : 'new';
  try {
    const connection = await openConnection();
    recordDbConnect(outcome, startedAt);
    return connection;
  } catch (error) {
    recordDbConnect('failed', startedAt, error);
    throw error;
  }
};

const openConnection = async () => {
  if (!mongoUri) throw new Error('MONGODB_URI is not configured');

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(mongoUri, {
      dbName: databaseName,
      serverSelectionTimeoutMS: 5000,
      // Serverless invocations are single-request; a large pool just costs handshakes.
      maxPoolSize: 10,
      minPoolSize: 0,
      // Keep sockets warm between invocations so a warm instance skips the TCP/TLS handshake.
      maxIdleTimeMS: 60000,
      // zlib ships with Node, so this needs no optional native dependency. Portfolio documents
      // are mostly repeated keys and URLs, which compress well over the wire from Atlas.
      compressors: ['zlib'],
      zlibCompressionLevel: 6,
    }).catch((error) => {
      connectionPromise = null;
      throw error;
    });
  }

  await connectionPromise;
  return mongoose.connection;
};

const requireDatabase = async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error('Database unavailable:', error.message);
    res.status(503).json({ message: 'Database service unavailable' });
  }
};

module.exports = { connectDB, requireDatabase };
