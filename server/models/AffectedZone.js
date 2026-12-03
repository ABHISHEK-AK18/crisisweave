const mongoose = require('mongoose');

const AffectedZoneSchema = new mongoose.Schema({
  zoneCode: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  primaryCategory: {
    type: String,
    enum: ['trapped', 'medical', 'fire', 'landslide', 'flood', 'structural', 'road_blocked', 'utility_outage', 'other'],
    required: true
  },
  centroid: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true }
  },
  radiusMeters: { type: Number, default: 450 },
  reportIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Report' }],
  uniqueReportCount: { type: Number, default: 0 },
  duplicateReportCount: { type: Number, default: 0 },
  estimatedPeopleAffected: { type: Number, default: 0 },
  accessibilityFlagCount: { type: Number, default: 0 },
  firstReportedAt: { type: Date, default: Date.now },
  lastReportedAt: { type: Date, default: Date.now },

  // Explainable automated urgency scoring
  urgencyScore: { type: Number, min: 0, max: 100, default: 0 },
  urgencyLevel: { type: String, enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], default: 'MEDIUM' },
  urgencyBreakdown: {
    categoryScore: { type: Number, default: 0 },
    densityScore: { type: Number, default: 0 },
    elapsedTimeScore: { type: Number, default: 0 },
    accessibilityScore: { type: Number, default: 0 },
    weatherScore: { type: Number, default: 0 },
    weightsSnapshot: { type: Object, default: {} },
    explanation: { type: String, default: '' }
  },

  // Human-in-the-loop override
  humanOverride: {
    isOverridden: { type: Boolean, default: false },
    overriddenScore: { type: Number, default: null },
    overriddenLevel: { type: String, enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', null], default: null },
    reason: { type: String, default: '' },
    overriddenBy: { type: String, default: '' },
    overriddenAt: { type: Date, default: null }
  },

  effectiveUrgencyScore: { type: Number, min: 0, max: 100, default: 0 },
  effectiveUrgencyLevel: { type: String, enum: ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'], default: 'MEDIUM' },

  // Clustering explainability
  clusteringExplanation: { type: String, default: '' },
  manuallyModified: { type: Boolean, default: false },

  // Coordination status
  responseStatus: {
    type: String,
    enum: ['UNASSIGNED', 'TEAM_ASSIGNED', 'RESCUE_EN_ROUTE', 'ON_SITE', 'RESOLVED'],
    default: 'UNASSIGNED'
  },
  assignedTeamIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'RescueTeam' }],
  dispatchedAt: { type: Date, default: null },
  resolvedAt: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.model('AffectedZone', AffectedZoneSchema);
