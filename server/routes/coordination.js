const express = require('express');
const RescueTeam = require('../models/RescueTeam');
const SupplyItem = require('../models/SupplyItem');
const {
  recommendTeamsForZone,
  assignTeamToEmergency,
  dispatchTeamToZone,
  selectAlternativeRoute,
  advanceLiveTrackingStep,
  controlTeamSimulation,
  updateTeamRealGps,
  setTeamTrackingMode,
  updateTeamStatus,
  enrichTeamPayload
} = require('../services/coordinationService');
const { calculateRoutes } = require('../services/routingService');

const router = express.Router();

// GET /api/coordination/teams - All rescue teams with live tracking metadata & status labels
router.get('/teams', async (req, res, next) => {
  try {
    const teams = await RescueTeam.find({})
      .populate('assignedZoneId', 'zoneCode name effectiveUrgencyLevel centroid primaryCategory estimatedPeopleAffected')
      .populate('assignedReportId', 'reportCode category severityReported description location voiceRecording affectedPeopleCount')
      .sort({ teamCode: 1 });

    const enriched = teams.map(enrichTeamPayload);
    res.json({ teams: enriched });
  } catch (err) {
    next(err);
  }
});

// GET /api/coordination/route - Preview OSRM road route + alternatives between two points
router.get('/route', async (req, res, next) => {
  try {
    const { fromLat, fromLng, toLat, toLng, speedKmph } = req.query;
    const result = await calculateRoutes(fromLat, fromLng, toLat, toLng, speedKmph);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/coordination/supplies - All relief supplies & depot stock
router.get('/supplies', async (req, res, next) => {
  try {
    const supplies = await SupplyItem.find({}).sort({ category: 1, sku: 1 });
    res.json({ supplies });
  } catch (err) {
    next(err);
  }
});

// POST /api/coordination/supplies/:id/restock - Restock depot supply item
router.post('/supplies/:id/restock', async (req, res, next) => {
  try {
    const amount = Math.max(1, Number(req.body.amount) || 25);
    const item = await SupplyItem.findByIdAndUpdate(
      req.params.id,
      { $inc: { quantityAvailable: amount } },
      { new: true }
    );
    if (!item) return res.status(404).json({ error: 'Supply item not found' });
    res.json({ item });
  } catch (err) {
    next(err);
  }
});

// GET /api/coordination/recommend/:zoneId - Explainable team recommendations for a zone
router.get('/recommend/:zoneId', async (req, res, next) => {
  try {
    const result = await recommendTeamsForZone(req.params.zoneId);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/coordination/assign - Assign rescue team to emergency report or zone with OSRM route
router.post('/assign', async (req, res, next) => {
  try {
    const result = await assignTeamToEmergency({
      zoneId: req.body.zoneId || null,
      reportId: req.body.reportId || null,
      teamId: req.body.teamId,
      routeIndex: req.body.routeIndex || 0,
      initialStatus: req.body.initialStatus || 'ASSIGNED',
      trackingMode: req.body.trackingMode || 'SIMULATED',
      simulationSpeed: req.body.simulationSpeed || 1,
      supplyAllocations: req.body.supplyAllocations || [],
      actorName: req.body.actorName || 'Coordinator',
      overrideNote: req.body.overrideNote || ''
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/coordination/dispatch - Assign rescue team + supplies to zone (immediately EN_ROUTE)
router.post('/dispatch', async (req, res, next) => {
  try {
    const result = await dispatchTeamToZone({
      zoneId: req.body.zoneId,
      teamId: req.body.teamId,
      supplyAllocations: req.body.supplyAllocations || [],
      actorName: req.body.actorName || 'Coordinator',
      overrideNote: req.body.overrideNote || ''
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// POST /api/coordination/teams/:id/simulation - Start, pause, resume, or reset team simulation
router.post('/teams/:id/simulation', async (req, res, next) => {
  try {
    const team = await controlTeamSimulation(req.params.id, req.body.action, {
      speed: req.body.speed ?? null,
      actorName: req.body.actorName || 'Coordinator'
    });
    res.json({ team });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/coordination/teams/:id/route - Switch active route to an alternative route
router.patch('/teams/:id/route', async (req, res, next) => {
  try {
    const team = await selectAlternativeRoute(
      req.params.id,
      req.body.routeIndex,
      req.body.actorName || 'Coordinator'
    );
    res.json({ team });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/coordination/teams/:id/gps - Update real browser GPS or switch tracking mode
router.patch('/teams/:id/gps', async (req, res, next) => {
  try {
    if (req.body.lat !== undefined && req.body.lng !== undefined) {
      const team = await updateTeamRealGps(req.params.id, req.body);
      return res.json({ team });
    }
    const team = await setTeamTrackingMode(
      req.params.id,
      req.body.trackingMode || 'SIMULATED',
      req.body.fallbackReason || '',
      req.body.actorName || 'Coordinator'
    );
    res.json({ team });
  } catch (err) {
    next(err);
  }
});

// POST /api/coordination/tracking/tick - Advance live coordinates of en-route rescue teams
router.post('/tracking/tick', async (req, res, next) => {
  try {
    const updated = await advanceLiveTrackingStep({
      onlyRunning: Boolean(req.body?.onlyRunning)
    });
    res.json({ updatedCount: updated.length, teams: updated });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/coordination/teams/:id/status - Manual team status update
router.patch('/teams/:id/status', async (req, res, next) => {
  try {
    const updated = await updateTeamStatus(
      req.params.id,
      req.body.status,
      req.body.actorName || 'Coordinator'
    );
    res.json({ team: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
