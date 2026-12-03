const express = require('express');
const User = require('../models/User');
const AuditLog = require('../models/AuditLog');
const SystemConfig = require('../models/SystemConfig');
const Report = require('../models/Report');
const AffectedZone = require('../models/AffectedZone');
const RescueTeam = require('../models/RescueTeam');
const { DEFAULT_SYSTEM_CONFIG } = require('../config/defaults');
const { reclusterActiveReports } = require('../services/clusteringService');
const { rescoreAllZones } = require('../services/urgencyService');
const { ensureSeedData } = require('../services/seedService');

const router = express.Router();

// GET /api/admin/overview - Summary counts for Admin Panel & Dashboard
router.get('/overview', async (req, res, next) => {
  try {
    const [reportCount, duplicateCount, zoneCount, teamCount, overrideCount] = await Promise.all([
      Report.countDocuments(),
      Report.countDocuments({ isDuplicate: true }),
      AffectedZone.countDocuments(),
      RescueTeam.countDocuments(),
      AuditLog.countDocuments({ wasHumanOverride: true })
    ]);
    res.json({ reportCount, duplicateCount, zoneCount, teamCount, overrideCount });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/users - Manage Users
router.get('/users', async (req, res, next) => {
  try {
    const users = await User.find({}).sort({ role: 1, fullName: 1 });
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

router.post('/users', async (req, res, next) => {
  try {
    const user = await User.create({
      username: req.body.username || `user_${Date.now().toString().slice(-5)}`,
      fullName: req.body.fullName,
      role: req.body.role || 'Citizen',
      email: req.body.email || '',
      phone: req.body.phone || '',
      departmentOrWard: req.body.departmentOrWard || 'General Ward',
      active: true
    });
    await AuditLog.create({
      actorRole: 'Administrator',
      actorName: req.body.actorName || 'Administrator',
      actionType: 'USER_UPDATED',
      targetType: 'User',
      targetId: user.username,
      summary: `Created ${user.role} user: ${user.fullName}`
    });
    res.status(201).json({ user });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id', async (req, res, next) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.params.id,
      {
        ...(req.body.role ? { role: req.body.role } : {}),
        ...(typeof req.body.active === 'boolean' ? { active: req.body.active } : {}),
        ...(req.body.departmentOrWard ? { departmentOrWard: req.body.departmentOrWard } : {})
      },
      { new: true }
    );
    if (!user) return res.status(404).json({ error: 'User not found' });
    await AuditLog.create({
      actorRole: 'Administrator',
      actorName: req.body.actorName || 'Administrator',
      actionType: 'USER_UPDATED',
      targetType: 'User',
      targetId: user.username,
      summary: `Updated user ${user.fullName} (role=${user.role}, active=${user.active})`
    });
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/audit-logs - View Reports & Explainable Decision Logs
router.get('/audit-logs', async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.onlyOverrides === 'true') filter.wasHumanOverride = true;
    const logs = await AuditLog.find(filter).sort({ createdAt: -1 }).limit(100);
    res.json({ logs });
  } catch (err) {
    next(err);
  }
});

// GET /api/admin/config - Configure System
router.get('/config', async (req, res, next) => {
  try {
    let config = await SystemConfig.findOne({ configKey: 'default' });
    if (!config) config = await SystemConfig.create(DEFAULT_SYSTEM_CONFIG);
    res.json({ config });
  } catch (err) {
    next(err);
  }
});

// PUT /api/admin/config - Update clustering & urgency parameters and re-evaluate
router.put('/config', async (req, res, next) => {
  try {
    const updates = {
      ...(req.body.clusterRadiusKm !== undefined ? { clusterRadiusKm: Number(req.body.clusterRadiusKm) } : {}),
      ...(req.body.duplicateDistanceKm !== undefined ? { duplicateDistanceKm: Number(req.body.duplicateDistanceKm) } : {}),
      ...(req.body.duplicateTimeWindowMinutes !== undefined ? { duplicateTimeWindowMinutes: Number(req.body.duplicateTimeWindowMinutes) } : {}),
      ...(req.body.urgencyWeights ? { urgencyWeights: req.body.urgencyWeights } : {}),
      ...(req.body.urgencyThresholds ? { urgencyThresholds: req.body.urgencyThresholds } : {}),
      ...(req.body.weatherMode ? { weatherMode: req.body.weatherMode } : {}),
      ...(req.body.defaultMapLayer ? { defaultMapLayer: req.body.defaultMapLayer } : {}),
      ...(typeof req.body.highContrastDefault === 'boolean' ? { highContrastDefault: req.body.highContrastDefault } : {})
    };

    const config = await SystemConfig.findOneAndUpdate(
      { configKey: 'default' },
      { $set: updates },
      { new: true, upsert: true }
    );

    await AuditLog.create({
      actorRole: 'Administrator',
      actorName: req.body.actorName || 'Administrator',
      actionType: 'CONFIG_UPDATED',
      targetType: 'SystemConfig',
      targetId: 'default',
      summary: `Updated system configuration (clusterRadius=${config.clusterRadiusKm}km, weatherMode=${config.weatherMode})`,
      explanation: 'Triggered automatic re-clustering and urgency recalculation',
      newValue: updates
    });

    await reclusterActiveReports({ role: 'System', name: 'Config Update Recalculation' });
    await rescoreAllZones();

    res.json({ config });
  } catch (err) {
    next(err);
  }
});

// POST /api/admin/reset-demo - Reset & re-seed demo dataset cleanly
router.post('/reset-demo', async (req, res, next) => {
  try {
    await ensureSeedData({ forceReset: true });
    res.json({ ok: true, message: 'Demo database reset and re-seeded cleanly.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
