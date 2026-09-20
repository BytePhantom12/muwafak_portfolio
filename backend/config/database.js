const mongoose = require('mongoose');

mongoose.set('bufferCommands', false);

const mongoUri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DB_NAME || 'portfolio';
let connectionPromise = null;

const connectDB = async () => {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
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
