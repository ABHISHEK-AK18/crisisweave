const mongoose = require('mongoose');

const SimulationRunSchema = new mongoose.Schema({
  runCode: { type: String, required: true, unique: true },
  scenarioId: { type: String, required: true },
  scenarioName: { type: String, required: true },
  disasterType: { type: String, enum: ['flood', 'fire', 'landslide'], required: true },
  strategy: { type: String, enum: ['crisisweave_prioritized', 'manual_baseline', 'custom'], default: 'crisisweave_prioritized' },
  parameters: {
    gridSize: { type: Number, default: 12 },
    ticks: { type: Number, default: 20 },
    spreadRate: { type: Number, default: 0.35 },
    windOrSlopeBias: { type: String, default: 'east' },
    teamCount: { type: Number, default: 4 },
    thresholdMinutes: { type: Number, default: 18 }
  },
  metrics: {
    avgReportToDispatchMinutes: { type: Number, default: 0 },
    baselineAvgReportToDispatchMinutes: { type: Number, default: 0 },
    dispatchTimeReductionPercent: { type: Number, default: 0 },
    highUrgencyReachedWithinThresholdPct: { type: Number, default: 0 },
    baselineHighUrgencyReachedPct: { type: Number, default: 0 },
    cellsAffectedFinal: { type: Number, default: 0 },
    cellsContainedOrRescued: { type: Number, default: 0 },
    peopleAssisted: { type: Number, default: 0 },
    resourceUtilizationPct: { type: Number, default: 0 }
  },
  timelineFrames: [{ type: mongoose.Schema.Types.Mixed }],
  zoneComparison: [{ type: mongoose.Schema.Types.Mixed }],
  createdBy: { type: String, default: 'Coordinator' }
}, { timestamps: true });

module.exports = mongoose.model('SimulationRun', SimulationRunSchema);
