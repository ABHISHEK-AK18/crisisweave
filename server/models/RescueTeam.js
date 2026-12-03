const mongoose = require('mongoose');

const TEAM_STATUS_LABELS = {
  AVAILABLE: 'Available',
  ASSIGNED: 'Assigned',
  DISPATCHED: 'Assigned',
  EN_ROUTE: 'On the Way',
  ON_THE_WAY: 'On the Way',
  ARRIVED: 'Arrived',
  ON_SITE: 'Arrived',
  MISSION_COMPLETED: 'Mission Completed',
  RETURNING: 'Mission Completed',
  OFF_DUTY: 'Off Duty'
};

function getTeamStatusLabel(status) {
  return TEAM_STATUS_LABELS[status] || status || 'Available';
}

const WaypointSchema = new mongoose.Schema({
  lat: { type: Number, required: true },
  lng: { type: Number, required: true }
}, { _id: false });

const AlternativeRouteSchema = new mongoose.Schema({
  index: { type: Number, required: true },
  summary: { type: String, default: '' },
  distanceKm: { type: Number, default: 0 },
  durationMinutes: { type: Number, default: 0 },
  provider: { type: String, default: 'OSRM' },
  isFallback: { type: Boolean, default: false },
  waypoints: [WaypointSchema]
}, { _id: false });

const RescueTeamSchema = new mongoose.Schema({
  teamCode: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  specialization: {
    type: String,
    enum: ['flood_water', 'fire_hazmat', 'medical_ems', 'search_rescue', 'engineering_clearance'],
    required: true
  },
  personnelCount: { type: Number, default: 6 },
  vehicleType: { type: String, default: '4x4 Rescue Van' },
  status: {
    type: String,
    enum: [
      'AVAILABLE',
      'ASSIGNED',
      'DISPATCHED',
      'EN_ROUTE',
      'ON_THE_WAY',
      'ARRIVED',
      'ON_SITE',
      'MISSION_COMPLETED',
      'RETURNING',
      'OFF_DUTY'
    ],
    default: 'AVAILABLE'
  },
  trackingMode: {
    type: String,
    enum: ['SIMULATED', 'REAL_GPS'],
    default: 'SIMULATED'
  },
  simulationState: {
    type: String,
    enum: ['IDLE', 'RUNNING', 'PAUSED', 'COMPLETED'],
    default: 'IDLE'
  },
  simulationSpeed: { type: Number, min: 0.5, max: 10, default: 1 },
  baseLocation: {
    name: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true }
  },
  startLocation: {
    name: { type: String, default: '' },
    lat: { type: Number, default: null },
    lng: { type: Number, default: null }
  },
  currentLocation: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    headingDeg: { type: Number, default: 0 },
    speedKmph: { type: Number, default: 36 },
    updatedAt: { type: Date, default: Date.now }
  },
  gpsTelemetry: {
    accuracyMeters: { type: Number, default: null },
    lastGpsTimestamp: { type: Date, default: null },
    permissionGranted: { type: Boolean, default: false },
    fallbackReason: { type: String, default: '' }
  },
  assignedZoneId: { type: mongoose.Schema.Types.ObjectId, ref: 'AffectedZone', default: null },
  assignedReportId: { type: mongoose.Schema.Types.ObjectId, ref: 'Report', default: null },
  incidentDetails: {
    title: { type: String, default: '' },
    category: { type: String, default: '' },
    severity: { type: String, default: '' },
    description: { type: String, default: '' },
    address: { type: String, default: '' },
    affectedPeople: { type: Number, default: 0 },
    reportCode: { type: String, default: '' },
    hasAudioRecording: { type: Boolean, default: false }
  },
  targetLocation: {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    zoneName: { type: String, default: '' }
  },
  selectedRouteIndex: { type: Number, default: 0 },
  routeDistanceKm: { type: Number, default: 0 },
  routeDurationMinutes: { type: Number, default: 0 },
  routeProvider: { type: String, default: 'OSRM' },
  routeSummary: { type: String, default: '' },
  routeIsFallback: { type: Boolean, default: false },
  routeWaypoints: [WaypointSchema],
  alternativeRoutes: [AlternativeRouteSchema],
  progressPercent: { type: Number, min: 0, max: 100, default: 0 },
  etaMinutes: { type: Number, default: 0 },
  etaSeconds: { type: Number, default: 0 },
  distanceRemainingKm: { type: Number, default: 0 },
  carriedSupplies: [{
    itemName: String,
    quantity: Number,
    unit: String
  }],
  assignmentExplanation: { type: String, default: '' },
  assignedBy: { type: String, default: '' },
  wasManualOverride: { type: Boolean, default: false },
  arrivedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null }
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

RescueTeamSchema.virtual('statusLabel').get(function () {
  return getTeamStatusLabel(this.status);
});

const RescueTeam = mongoose.model('RescueTeam', RescueTeamSchema);
RescueTeam.getTeamStatusLabel = getTeamStatusLabel;
RescueTeam.TEAM_STATUS_LABELS = TEAM_STATUS_LABELS;

module.exports = RescueTeam;
