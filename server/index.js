require('dotenv').config();
const http = require('http');
const { connectDB } = require('./config/db');
const { ensureSeedData } = require('./services/seedService');
const { createApp } = require('./app');
const { initSocket } = require('./socket');
const { updateTeamRealGps, ensureSimulationTicker } = require('./services/coordinationService');
const RescueTeam = require('./models/RescueTeam');

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  try {
    await connectDB();
    console.log('[CrisisWeave] Connected to MongoDB:', process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/crisisweave');

    await ensureSeedData();
    console.log('[CrisisWeave] Database seed & initial clustering verified.');

    const app = createApp();
    const httpServer = http.createServer(app);

    initSocket(httpServer, {
      onTeamGpsUpdate: async (payload) => {
        if (!payload || !payload.teamId) return null;
        return updateTeamRealGps(payload.teamId, payload);
      }
    });

    const runningCount = await RescueTeam.countDocuments({
      trackingMode: 'SIMULATED',
      simulationState: 'RUNNING'
    });
    if (runningCount > 0) {
      ensureSimulationTicker();
    }

    httpServer.listen(PORT, () => {
      console.log(`[CrisisWeave] Web Application, Socket.IO & API running at http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('[CrisisWeave] Failed to start server:', err.message);
    process.exit(1);
  }
}

startServer();
