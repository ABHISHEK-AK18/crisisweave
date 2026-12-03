const express = require('express');
const Report = require('../models/Report');
const AuditLog = require('../models/AuditLog');
const { parseEmergencySms } = require('../services/smsParser');
const { reclusterActiveReports } = require('../services/clusteringService');
const { rescoreAllZones } = require('../services/urgencyService');
const { emitEvent } = require('../socket');

const router = express.Router();

function makeReportCode() {
  return `RPT-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
}

function buildReportPayload(body) {
  const isSms = body.channel === 'SMS' && body.rawSmsText;
  if (isSms) {
    const parsed = parseEmergencySms(body.rawSmsText, body.reporterContact || '+91-9000000000');
    return {
      ...parsed,
      reportCode: body.reportCode || makeReportCode()
    };
  }

  const lat = Number(body.location?.lat ?? body.lat);
  const lng = Number(body.location?.lng ?? body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    const err = new Error('Valid latitude and longitude coordinates are required.');
    err.statusCode = 400;
    throw err;
  }

  const autoFields = [
    'reportCode',
    'channel',
    'location.lat',
    'location.lng',
    'location.accuracyMeters',
    'location.provider',
    'reportedAt',
    'severityReported',
    'accessibilityNeeds',
    'status'
  ];

  return {
    reportCode: body.reportCode || makeReportCode(),
    channel: body.channel || (body.wasQueuedOffline ? 'OFFLINE_SYNC' : 'WEB'),
    reporterName: body.reporterName || 'Anonymous Citizen',
    reporterContact: body.reporterContact || '',
    category: body.category || 'other',
    severityReported: Math.min(5, Math.max(1, Number(body.severityReported) || 3)),
    description: String(body.description || '').trim() || 'Emergency assistance requested',
    location: {
      lat,
      lng,
      address: body.location?.address || body.address || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      accuracyMeters: Number(body.location?.accuracyMeters) || 25,
      provider: body.location?.provider || 'browser_gps'
    },
    affectedPeopleCount: Math.max(1, Number(body.affectedPeopleCount) || 1),
    accessibilityNeeds: {
      elderly: Boolean(body.accessibilityNeeds?.elderly),
      childrenOrInfants: Boolean(body.accessibilityNeeds?.childrenOrInfants),
      mobilityImpaired: Boolean(body.accessibilityNeeds?.mobilityImpaired),
      medicalDependency: Boolean(body.accessibilityNeeds?.medicalDependency),
      visualOrHearingImpaired: Boolean(body.accessibilityNeeds?.visualOrHearingImpaired),
      notes: String(body.accessibilityNeeds?.notes || '')
    },
    autoCapturedFields: {
      capturedCount: 9,
      totalFields: 10,
      percentage: Number(body.autoCapturedPct) || 90,
      fields: autoFields
    },
    offlineMeta: {
      wasQueuedOffline: Boolean(body.wasQueuedOffline || body.offlineMeta?.wasQueuedOffline),
      clientCreatedAt: body.clientCreatedAt ? new Date(body.clientCreatedAt) : new Date(),
      syncedAt: body.wasQueuedOffline ? new Date() : null,
      clientQueueId: body.clientQueueId || body.offlineMeta?.clientQueueId || ''
    },
    voiceRecording: body.voiceRecording && body.voiceRecording.audioDataUrl
      ? {
          hasAudio: true,
          mimeType: String(body.voiceRecording.mimeType || 'audio/webm'),
          durationSeconds: Math.max(0, Number(body.voiceRecording.durationSeconds) || 0),
          transcript: String(body.voiceRecording.transcript || ''),
          audioDataUrl: String(body.voiceRecording.audioDataUrl),
          recordedAt: body.voiceRecording.recordedAt ? new Date(body.voiceRecording.recordedAt) : new Date()
        }
      : { hasAudio: false },
    reportedAt: body.reportedAt ? new Date(body.reportedAt) : new Date()
  };
}

// GET /api/reports - List all reports with cluster references
router.get('/', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.category) filter.category = req.query.category;
    if (req.query.channel) filter.channel = req.query.channel;

    const reports = await Report.find(filter)
      .populate('clusterId', 'zoneCode name effectiveUrgencyScore effectiveUrgencyLevel')
      .sort({ reportedAt: -1 });
    res.json({ reports });
  } catch (err) {
    next(err);
  }
});

// POST /api/reports - Submit Web or SMS emergency report, then auto-cluster & re-score
router.post('/', async (req, res, next) => {
  try {
    const payload = buildReportPayload(req.body);
    const created = await Report.create(payload);

    await AuditLog.create({
      actorRole: 'Citizen',
      actorName: created.reporterName,
      actionType: created.offlineMeta?.wasQueuedOffline ? 'OFFLINE_SYNC' : 'REPORT_SUBMITTED',
      targetType: 'Report',
      targetId: created.reportCode,
      summary: `${created.channel} report (${created.category}) received at ${created.location.address}`,
      explanation: `Auto-captured ${created.autoCapturedFields.percentage}% fields (${created.autoCapturedFields.fields.join(', ')})`
    });

    await reclusterActiveReports({ role: 'System', name: 'Auto-Clustering Pipeline' });
    const zones = await rescoreAllZones();
    const updatedReport = await Report.findById(created._id).populate('clusterId');

    emitEvent('report:created', { report: updatedReport, zonesUpdated: zones.length });

    res.status(201).json({
      report: updatedReport,
      zonesUpdated: zones.length
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/reports/sync-offline - Batch store-and-forward sync from offline browser queue
router.post('/sync-offline', async (req, res, next) => {
  try {
    const items = Array.isArray(req.body.reports) ? req.body.reports : [];
    if (items.length === 0) {
      return res.json({ syncedCount: 0, reports: [] });
    }

    const savedReports = [];
    for (const raw of items) {
      // Idempotency check via clientQueueId so retries never duplicate stored reports
      if (raw.clientQueueId) {
        const existing = await Report.findOne({ 'offlineMeta.clientQueueId': raw.clientQueueId });
        if (existing) {
          savedReports.push(existing);
          continue;
        }
      }
      const payload = buildReportPayload({
        ...raw,
        channel: raw.channel === 'SMS' ? 'SMS' : 'OFFLINE_SYNC',
        wasQueuedOffline: true
      });
      const created = await Report.create(payload);
      savedReports.push(created);

      await AuditLog.create({
        actorRole: 'Citizen',
        actorName: created.reporterName,
        actionType: 'OFFLINE_SYNC',
        targetType: 'Report',
        targetId: created.reportCode,
        summary: `Synced offline-queued report ${created.reportCode} (${created.category}) without data loss`,
        explanation: `Client queued at ${created.offlineMeta.clientCreatedAt?.toISOString()}`
      });
    }

    await reclusterActiveReports({ role: 'System', name: 'Offline Sync Clustering' });
    const zones = await rescoreAllZones();

    emitEvent('reports:synced', { syncedCount: savedReports.length, zonesUpdated: zones.length });

    res.status(201).json({
      syncedCount: savedReports.length,
      reports: savedReports,
      zonesUpdated: zones.length
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/reports/parse-sms-preview - Preview parsed SMS fields before submitting
router.post('/parse-sms-preview', (req, res) => {
  const parsed = parseEmergencySms(req.body.rawSmsText || '', req.body.reporterContact || '+91-9000000000');
  res.json({ parsed });
});

module.exports = router;
