const express = require('express');
const AffectedZone = require('../models/AffectedZone');
const Report = require('../models/Report');
const AuditLog = require('../models/AuditLog');
const { reclusterActiveReports } = require('../services/clusteringService');
const { rescoreAllZones, overrideZoneUrgency, clearZoneOverride } = require('../services/urgencyService');

const router = express.Router();

// GET /api/zones - Sorted by effective urgency score (with breakdown & reports)
router.get('/', async (req, res, next) => {
  try {
    const zones = await AffectedZone.find({})
      .populate('assignedTeamIds', 'teamCode name status etaMinutes distanceRemainingKm currentLocation trackingMode simulationState')
      .populate('reportIds', 'reportCode channel category severityReported description location affectedPeopleCount accessibilityNeeds isDuplicate duplicateReason reportedAt status voiceRecording')
      .sort({ effectiveUrgencyScore: -1, lastReportedAt: -1 });
    res.json({ zones });
  } catch (err) {
    next(err);
  }
});

// POST /api/zones/recluster - Trigger clustering + urgency scoring pipeline
router.post('/recluster', async (req, res, next) => {
  try {
    await reclusterActiveReports({ role: 'Coordinator', name: req.body.actorName || 'Coordinator' });
    const zones = await rescoreAllZones();
    res.json({ zones });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/zones/:id/override-urgency - Human coordinator override
router.patch('/:id/override-urgency', async (req, res, next) => {
  try {
    const updated = await overrideZoneUrgency(req.params.id, {
      score: req.body.score,
      level: req.body.level,
      reason: req.body.reason,
      actorName: req.body.actorName || 'Coordinator'
    });
    res.json({ zone: updated });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/zones/:id/override-urgency - Restore automated urgency score
router.delete('/:id/override-urgency', async (req, res, next) => {
  try {
    const updated = await clearZoneOverride(req.params.id, req.query.actorName || 'Coordinator');
    res.json({ zone: updated });
  } catch (err) {
    next(err);
  }
});

// POST /api/zones/merge - Human coordinator merges two zones
router.post('/merge', async (req, res, next) => {
  try {
    const { primaryZoneId, secondaryZoneId, actorName = 'Coordinator', reason = 'Coordinator spatial merge' } = req.body;
    const primary = await AffectedZone.findById(primaryZoneId);
    const secondary = await AffectedZone.findById(secondaryZoneId);
    if (!primary || !secondary || String(primary._id) === String(secondary._id)) {
      return res.status(400).json({ error: 'Two distinct valid zones are required to merge.' });
    }

    const mergedReportIds = Array.from(new Set([
      ...primary.reportIds.map(String),
      ...secondary.reportIds.map(String)
    ]));

    primary.reportIds = mergedReportIds;
    primary.centroid = {
      lat: Number(((primary.centroid.lat + secondary.centroid.lat) / 2).toFixed(6)),
      lng: Number(((primary.centroid.lng + secondary.centroid.lng) / 2).toFixed(6))
    };
    primary.radiusMeters = Math.max(primary.radiusMeters, secondary.radiusMeters) + 150;
    primary.uniqueReportCount += secondary.uniqueReportCount;
    primary.duplicateReportCount += secondary.duplicateReportCount;
    primary.estimatedPeopleAffected += secondary.estimatedPeopleAffected;
    primary.manuallyModified = true;
    primary.clusteringExplanation = `Merged ${secondary.zoneCode} into ${primary.zoneCode} by ${actorName}: ${reason}`;
    await primary.save();

    await Report.updateMany(
      { _id: { $in: secondary.reportIds } },
      { $set: { clusterId: primary._id, manualClusterOverride: true } }
    );
    await AffectedZone.findByIdAndDelete(secondary._id);

    await AuditLog.create({
      actorRole: 'Coordinator',
      actorName,
      actionType: 'MANUAL_CLUSTER_EDIT',
      targetType: 'AffectedZone',
      targetId: primary.zoneCode,
      summary: `Merged ${secondary.zoneCode} into ${primary.zoneCode}`,
      explanation: reason,
      wasHumanOverride: true
    });

    const zones = await rescoreAllZones();
    res.json({ mergedZoneId: primary._id, zones });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/zones/reports/:reportId/duplicate - Human toggle duplicate flag
router.patch('/reports/:reportId/duplicate', async (req, res, next) => {
  try {
    const report = await Report.findById(req.params.reportId);
    if (!report) return res.status(404).json({ error: 'Report not found' });

    const prev = report.isDuplicate;
    report.isDuplicate = Boolean(req.body.isDuplicate);
    report.duplicateReason = report.isDuplicate
      ? (req.body.reason || 'Marked duplicate by human coordinator')
      : 'Unmarked duplicate by human coordinator';
    report.manualClusterOverride = true;
    await report.save();

    if (report.clusterId) {
      const zoneReports = await Report.find({ clusterId: report.clusterId });
      const uniqueReports = zoneReports.filter((r) => !r.isDuplicate);
      await AffectedZone.findByIdAndUpdate(report.clusterId, {
        uniqueReportCount: uniqueReports.length,
        duplicateReportCount: zoneReports.length - uniqueReports.length,
        estimatedPeopleAffected: uniqueReports.reduce((s, r) => s + (r.affectedPeopleCount || 1), 0),
        manuallyModified: true
      });
    }

    await AuditLog.create({
      actorRole: 'Coordinator',
      actorName: req.body.actorName || 'Coordinator',
      actionType: 'MANUAL_CLUSTER_EDIT',
      targetType: 'Report',
      targetId: report.reportCode,
      summary: `Toggled duplicate status on ${report.reportCode}: ${prev} -> ${report.isDuplicate}`,
      explanation: report.duplicateReason,
      wasHumanOverride: true
    });

    const zones = await rescoreAllZones();
    res.json({ report, zones });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
