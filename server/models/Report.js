const mongoose = require('mongoose');

const ReportSchema = new mongoose.Schema({
  reportCode: { type: String, required: true, unique: true },
  channel: { type: String, enum: ['WEB', 'SMS', 'OFFLINE_SYNC'], default: 'WEB' },
  rawSmsText: { type: String, default: '' },
  reporterName: { type: String, default: 'Anonymous Citizen' },
  reporterContact: { type: String, default: '' },
  category: {
    type: String,
    enum: ['trapped', 'medical', 'fire', 'landslide', 'flood', 'structural', 'road_blocked', 'utility_outage', 'other'],
    required: true
  },
  severityReported: { type: Number, min: 1, max: 5, default: 3 },
  description: { type: String, required: true },
  location: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    address: { type: String, default: '' },
    accuracyMeters: { type: Number, default: 25 },
    provider: { type: String, default: 'browser_gps' }
  },
  affectedPeopleCount: { type: Number, min: 1, default: 1 },
  accessibilityNeeds: {
    elderly: { type: Boolean, default: false },
    childrenOrInfants: { type: Boolean, default: false },
    mobilityImpaired: { type: Boolean, default: false },
    medicalDependency: { type: Boolean, default: false },
    visualOrHearingImpaired: { type: Boolean, default: false },
    notes: { type: String, default: '' }
  },
  autoCapturedFields: {
    capturedCount: { type: Number, default: 0 },
    totalFields: { type: Number, default: 10 },
    percentage: { type: Number, default: 90 },
    fields: [{ type: String }]
  },
  offlineMeta: {
    wasQueuedOffline: { type: Boolean, default: false },
    clientCreatedAt: { type: Date },
    syncedAt: { type: Date },
    clientQueueId: { type: String, default: '' }
  },
  voiceRecording: {
    hasAudio: { type: Boolean, default: false },
    mimeType: { type: String, default: '' },
    durationSeconds: { type: Number, default: 0 },
    transcript: { type: String, default: '' },
    audioDataUrl: { type: String, default: '' },
    recordedAt: { type: Date, default: null }
  },
  clusterId: { type: mongoose.Schema.Types.ObjectId, ref: 'AffectedZone', default: null },
  isDuplicate: { type: Boolean, default: false },
  duplicateOf: { type: mongoose.Schema.Types.ObjectId, ref: 'Report', default: null },
  duplicateReason: { type: String, default: '' },
  clusterAssignmentReason: { type: String, default: '' },
  manualClusterOverride: { type: Boolean, default: false },
  status: {
    type: String,
    enum: ['NEW', 'CLUSTERED', 'DISPATCHED', 'RESOLVED', 'ARCHIVED'],
    default: 'NEW'
  },
  reportedAt: { type: Date, default: Date.now }
}, { timestamps: true });

module.exports = mongoose.model('Report', ReportSchema);
