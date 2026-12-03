const express = require('express');
const RescueTeam = require('../models/RescueTeam');
const SupplyItem = require('../models/SupplyItem');
const {
  recommendTeamsForZone,
  dispatchTeamToZone,
  advanceLiveTrackingStep,
  updateTeamStatus
} = require('../services/coordinationService');
const { buildGoogleMapsLinks } = require('../services/externalServices');

const router = express.Router();

// GET /api/coordination/teams - All rescue teams with Google Maps live tracking URLs
router.get('/teams', async (req, res, next) => {
  try {
    const teams = await RescueTeam.find({})
      .populate('assignedZoneId', 'zoneCode name effectiveUrgencyLevel centroid')
      .sort({ teamCode: 1 });

    const enriched = teams.map((t) => {
      const obj = t.toObject();
      obj.googleMapsLinks = buildGoogleMapsLinks(
        obj.currentLocation?.lat,
        obj.currentLocation?.lng,
        obj.targetLocation?.lat ?? obj.currentLocation?.lat,
        obj.targetLocation?.lng ?? obj.currentLocation?.lng
      );
      return obj;
    });

    res.json({ teams: enriched });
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

// POST /api/coordination/dispatch - Assign rescue team + supplies to zone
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

// POST /api/coordination/tracking/tick - Advance live GPS coordinates of en-route rescue teams
router.post('/tracking/tick', async (req, res, next) => {
  try {
    const updated = await advanceLiveTrackingStep();
    res.json({ updatedCount: updated.length, teams: updated });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/coordination/teams/:id/status - Manual team status update (ON_SITE / AVAILABLE / OFF_DUTY)
router.patch('/teams/:id/status', async (req, res, next) => {
  try {
    const updated = await updateTeamStatus(req.params.id, req.body.status, req.body.actorName || 'Coordinator');
    res.json({ team: updated });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
