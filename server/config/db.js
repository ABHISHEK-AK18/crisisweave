const mongoose = require('mongoose');

let activeUri = null;

/**
 * Connects to the configured MongoDB database.
 * Uses MONGODB_URI or defaults to local MongoDB crisisweave database.
 */
async function connectDB(uriOverride) {
  const uri = uriOverride || process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/crisisweave';

  if (mongoose.connection.readyState === 1 && activeUri === uri) {
    return mongoose.connection;
  }

  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: process.env.NODE_ENV === 'production' ? 20000 : 5000,
    family: 0
  });
  activeUri = uri;
  return mongoose.connection;
}

async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    activeUri = null;
  }
}

function getDBStatus() {
  const states = {
    0: 'disconnected',
    1: 'connected',
    2: 'connecting',
    3: 'disconnecting'
  };
  return {
    state: states[mongoose.connection.readyState] || 'unknown',
    readyState: mongoose.connection.readyState,
    host: mongoose.connection.host || null,
    name: mongoose.connection.name || null
  };
}

module.exports = {
  connectDB,
  disconnectDB,
  getDBStatus
};
