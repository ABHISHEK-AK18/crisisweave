require('dotenv').config();
const { connectDB } = require('./config/db');
const { ensureSeedData } = require('./services/seedService');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  try {
    await connectDB();
    console.log('[CrisisWeave] Connected to MongoDB:', process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/crisisweave');

    await ensureSeedData();
    console.log('[CrisisWeave] Database seed & initial clustering verified.');

    const app = createApp();
    app.listen(PORT, () => {
      console.log(`[CrisisWeave] Web Application & API running at http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('[CrisisWeave] Failed to start server:', err.message);
    process.exit(1);
  }
}

startServer();
