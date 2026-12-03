const express = require('express');
const SimulationRun = require('../models/SimulationRun');
const { SCENARIO_PRESETS, executeAndSaveSimulation } = require('../services/simulationService');

const router = express.Router();

// GET /api/simulation/scenarios - Available disaster simulation scenarios
router.get('/scenarios', (req, res) => {
  const presets = Object.values(SCENARIO_PRESETS).map((s) => ({
    scenarioId: s.scenarioId,
    scenarioName: s.scenarioName,
    disasterType: s.disasterType,
    description: s.description,
    spreadRate: s.spreadRate,
    windOrSlopeBias: s.windOrSlopeBias,
    teamCount: s.teamCount,
    thresholdMinutes: s.thresholdMinutes,
    zoneCount: s.zones.length
  }));
  presets.unshift({
    scenarioId: 'live_mongodb_state',
    scenarioName: 'Live Active Incident Snapshot (From MongoDB)',
    disasterType: 'flood',
    description: 'Projects current active Affected Zones & Rescue Teams from MongoDB into the Cellular Automaton simulator.',
    spreadRate: 0.35,
    windOrSlopeBias: 'east',
    teamCount: 4,
    thresholdMinutes: 18,
    zoneCount: null
  });
  res.json({ scenarios: presets });
});

// GET /api/simulation/runs - Historical simulation runs saved in MongoDB
router.get('/runs', async (req, res, next) => {
  try {
    const runs = await SimulationRun.find({}).sort({ createdAt: -1 }).limit(15);
    res.json({ runs });
  } catch (err) {
    next(err);
  }
});

// POST /api/simulation/run - Execute simulation and persist result + baseline comparison
router.post('/run', async (req, res, next) => {
  try {
    const saved = await executeAndSaveSimulation(req.body || {});
    res.status(201).json({ simulation: saved });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
