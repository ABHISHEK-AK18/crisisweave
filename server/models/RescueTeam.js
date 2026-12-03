const mongoose = require('mongoose');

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
    enum: ['AVAILABLE', 'DISPATCHED', 'EN_ROUTE', 'ON_SITE', 'RETURNING', 'OFF_DUTY'],
    default: 'AVAILABLE'
  },
  baseLocation: {
    name: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true }
  },
  currentLocation: {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    headingDeg: { type: Number, default: 0 },
    speedKmph: { type: Number, default: 36 },
    updatedAt: { type: Date, default: Date.now }
  },
  assignedZoneId: { type: mongoose.Schema.Types.ObjectId, ref: 'AffectedZone', default: null },
  targetLocation: {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    zoneName: { type: String, default: '' }
  },
  routeWaypoints: [{
    lat: Number,
    lng: Number
  }],
  progressPercent: { type: Number, min: 0, max: 100, default: 0 },
  etaMinutes: { type: Number, default: 0 },
  distanceRemainingKm: { type: Number, default: 0 },
  carriedSupplies: [{
    itemName: String,
    quantity: Number,
    unit: String
  }],
  assignmentExplanation: { type: String, default: '' },
  assignedBy: { type: String, default: '' },
  wasManualOverride: { type: Boolean, default: false }
}, { timestamps: true });

module.exports = mongoose.model('RescueTeam', RescueTeamSchema);
