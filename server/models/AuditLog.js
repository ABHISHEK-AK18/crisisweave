const mongoose = require('mongoose');

const AuditLogSchema = new mongoose.Schema({
  actorRole: { type: String, enum: ['Citizen', 'Coordinator', 'Administrator', 'System'], required: true },
  actorName: { type: String, required: true },
  actionType: {
    type: String,
    enum: [
      'REPORT_SUBMITTED',
      'OFFLINE_SYNC',
      'AUTO_CLUSTERING',
      'MANUAL_CLUSTER_EDIT',
      'AUTO_URGENCY_SCORE',
      'HUMAN_URGENCY_OVERRIDE',
      'TEAM_DISPATCHED',
      'TEAM_STATUS_UPDATED',
      'ROUTE_CHANGED',
      'GPS_MODE_CHANGED',
      'MISSION_COMPLETED',
      'SIMULATION_RUN',
      'CONFIG_UPDATED',
      'USER_UPDATED'
    ],
    required: true
  },
  targetType: { type: String, default: 'System' },
  targetId: { type: String, default: '' },
  summary: { type: String, required: true },
  explanation: { type: String, default: '' },
  wasHumanOverride: { type: Boolean, default: false },
  previousValue: { type: mongoose.Schema.Types.Mixed, default: null },
  newValue: { type: mongoose.Schema.Types.Mixed, default: null }
}, { timestamps: true });

module.exports = mongoose.model('AuditLog', AuditLogSchema);
