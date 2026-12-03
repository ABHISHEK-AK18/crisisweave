const mongoose = require('mongoose');

const SystemConfigSchema = new mongoose.Schema({
  configKey: { type: String, required: true, unique: true, default: 'default' },
  clusterRadiusKm: { type: Number, min: 0.1, max: 20, default: 0.9 },
  duplicateDistanceKm: { type: Number, min: 0.05, max: 5, default: 0.25 },
  duplicateTimeWindowMinutes: { type: Number, min: 5, max: 720, default: 90 },
  urgencyWeights: {
    category: { type: Number, default: 0.35 },
    density: { type: Number, default: 0.25 },
    elapsedTime: { type: Number, default: 0.20 },
    accessibility: { type: Number, default: 0.12 },
    weather: { type: Number, default: 0.08 }
  },
  urgencyThresholds: {
    critical: { type: Number, default: 75 },
    high: { type: Number, default: 55 },
    medium: { type: Number, default: 35 }
  },
  categoryBaseSeverity: { type: mongoose.Schema.Types.Mixed, default: {} },
  weatherMode: { type: String, enum: ['live_with_fallback', 'simulated_monsoon', 'simulated_dry'], default: 'live_with_fallback' },
  defaultMapLayer: { type: String, enum: ['google_roadmap', 'google_hybrid', 'osm_standard'], default: 'google_roadmap' },
  highContrastDefault: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model('SystemConfig', SystemConfigSchema);
