const express = require('express');
const SystemConfig = require('../models/SystemConfig');
const { DEFAULT_SYSTEM_CONFIG, BENGALURU_GAZETTEER } = require('../config/defaults');
const { fetchWeatherData, geocodeLocation, getCloudServiceHealth } = require('../services/externalServices');

const router = express.Router();

// GET /api/external/weather - Weather Data (API)
router.get('/weather', async (req, res, next) => {
  try {
    const config = (await SystemConfig.findOne({ configKey: 'default' })) || DEFAULT_SYSTEM_CONFIG;
    const lat = Number(req.query.lat) || 13.1339;
    const lng = Number(req.query.lng) || 77.5674;
    const weather = await fetchWeatherData(lat, lng, req.query.mode || config.weatherMode);
    res.json({ weather });
  } catch (err) {
    next(err);
  }
});

// GET /api/external/geocode?q=... - Maps & Geolocation Search (Google Maps / OSM / Gazetteer)
router.get('/geocode', async (req, res, next) => {
  try {
    const results = await geocodeLocation(req.query.q || '');
    res.json({ results, gazetteer: BENGALURU_GAZETTEER });
  } catch (err) {
    next(err);
  }
});

// GET /api/external/health - Cloud Services Health & DB Telemetry
router.get('/health', (req, res) => {
  res.json(getCloudServiceHealth());
});

module.exports = router;
