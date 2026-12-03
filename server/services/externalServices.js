const { BENGALURU_GAZETTEER } = require('../config/defaults');
const { getDBStatus } = require('../config/db');

/**
 * External Services Adapter (matches Fig. 1 External Services Layer):
 * 1. Weather Data (API) - Open-Meteo live query with deterministic monsoon/dry fallback
 * 2. Maps & Geolocation (Google Maps + OpenStreetMap + local gazetteer)
 * 3. Cloud Services (Hosting & Scaling telemetry / health)
 */

async function fetchWeatherData(lat = 13.1339, lng = 77.5674, mode = 'live_with_fallback') {
  if (mode === 'simulated_monsoon') {
    return {
      provider: 'CrisisWeave Weather Simulator (Monsoon Alert)',
      lat,
      lng,
      temperatureC: 23.4,
      rainfallMmHr: 42.5,
      windSpeedKmph: 34,
      humidityPct: 92,
      condition: 'Heavy Monsoon Downpour',
      weatherRiskScore: 88,
      advisory: 'High flood & landslide amplification risk',
      fetchedAt: new Date().toISOString()
    };
  }

  if (mode === 'simulated_dry') {
    return {
      provider: 'CrisisWeave Weather Simulator (Dry Heat)',
      lat,
      lng,
      temperatureC: 35.8,
      rainfallMmHr: 0,
      windSpeedKmph: 26,
      humidityPct: 28,
      condition: 'Hot & Windy (Elevated Fire Spread Risk)',
      weatherRiskScore: 70,
      advisory: 'Elevated fire spread velocity',
      fetchedAt: new Date().toISOString()
    };
  }

  // Try Open-Meteo API with short timeout; fall back gracefully if offline
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lng)}&current=temperature_2m,relative_humidity_2m,precipitation,rain,wind_speed_10m`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      const cur = data.current || {};
      const rain = Number(cur.rain ?? cur.precipitation ?? 0);
      const wind = Number(cur.wind_speed_10m ?? 12);
      const temp = Number(cur.temperature_2m ?? 26);
      const humidity = Number(cur.relative_humidity_2m ?? 65);

      let risk = 25;
      if (rain >= 20) risk = 90;
      else if (rain >= 5) risk = 68;
      else if (rain > 0) risk = 45;
      if (wind >= 35) risk = Math.min(100, risk + 20);
      if (temp >= 36 && humidity < 35) risk = Math.max(risk, 65);

      return {
        provider: 'Open-Meteo Live Weather API',
        lat,
        lng,
        temperatureC: temp,
        rainfallMmHr: rain,
        windSpeedKmph: wind,
        humidityPct: humidity,
        condition: rain > 5 ? 'Active Rainfall' : wind > 25 ? 'Windy Conditions' : 'Partly Cloudy / Clear',
        weatherRiskScore: Math.round(risk),
        advisory: rain > 5 ? 'Monitor low-lying drainage & flood clusters' : 'Standard situational monitoring',
        fetchedAt: new Date().toISOString()
      };
    }
  } catch (_) {
    // Graceful fallback when sandbox/offline network is unavailable
  }

  return {
    provider: 'Local Telemetry Fallback (Offline-Ready)',
    lat,
    lng,
    temperatureC: 25.2,
    rainfallMmHr: 14.5,
    windSpeedKmph: 21,
    humidityPct: 81,
    condition: 'Moderate Rain Squalls (Cached Forecast)',
    weatherRiskScore: 58,
    advisory: 'Moderate surface runoff risk in low-lying wards',
    fetchedAt: new Date().toISOString()
  };
}

function buildGoogleMapsLinks(originLat, originLng, destLat, destLng) {
  const hasOrigin = Number.isFinite(originLat) && Number.isFinite(originLng);
  const hasDest = Number.isFinite(destLat) && Number.isFinite(destLng);

  const viewUrl = hasDest
    ? `https://www.google.com/maps/search/?api=1&query=${destLat},${destLng}`
    : null;

  const directionsUrl = hasOrigin && hasDest
    ? `https://www.google.com/maps/dir/?api=1&origin=${originLat},${originLng}&destination=${destLat},${destLng}&travelmode=driving`
    : null;

  return { viewUrl, directionsUrl };
}

async function geocodeLocation(query) {
  const q = String(query || '').trim();
  if (!q) return [];

  const lower = q.toLowerCase();
  const localMatches = BENGALURU_GAZETTEER
    .filter((item) => item.name.toLowerCase().includes(lower) || item.district.toLowerCase().includes(lower))
    .map((item) => ({
      name: item.name,
      lat: item.lat,
      lng: item.lng,
      provider: 'Local Gazetteer (Offline-Safe)',
      googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${item.lat},${item.lng}`
    }));

  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (apiKey) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.results) && json.results.length > 0) {
          const gResults = json.results.slice(0, 5).map((r) => ({
            name: r.formatted_address,
            lat: r.geometry.location.lat,
            lng: r.geometry.location.lng,
            provider: 'Google Maps Geocoding API',
            googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${r.geometry.location.lat},${r.geometry.location.lng}`
          }));
          return [...gResults, ...localMatches];
        }
      }
    } catch (_) {
      // Fallback below
    }
  }

  // Try OpenStreetMap Nominatim if online
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'CrisisWeave-BMSITM-Prototype/1.0' }
    });
    clearTimeout(timer);
    if (res.ok) {
      const osmRows = await res.json();
      if (Array.isArray(osmRows) && osmRows.length > 0) {
        const mapped = osmRows.map((r) => ({
          name: r.display_name,
          lat: parseFloat(r.lat),
          lng: parseFloat(r.lon),
          provider: 'OpenStreetMap Nominatim',
          googleMapsUrl: `https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lon}`
        }));
        return [...localMatches, ...mapped];
      }
    }
  } catch (_) {
    // Offline fallback
  }

  return localMatches;
}

function getCloudServiceHealth() {
  const mem = process.memoryUsage();
  return {
    service: 'CrisisWeave Backend Services',
    status: 'HEALTHY',
    uptimeSeconds: Math.round(process.uptime()),
    nodeVersion: process.version,
    memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
    database: getDBStatus(),
    externalAdapters: {
      weatherApi: 'Open-Meteo + Simulator Fallback',
      mapsAndGeolocation: process.env.GOOGLE_MAPS_API_KEY
        ? 'Google Maps API + Leaflet/OSM + Deep-Link Tracking'
        : 'Leaflet.js + Google Maps Tiles/Tracking + OSM Nominatim + Gazetteer',
      cloudRuntime: 'Express.js Stateless API (Horizontal-Scale Ready)'
    },
    timestamp: new Date().toISOString()
  };
}

module.exports = {
  fetchWeatherData,
  buildGoogleMapsLinks,
  geocodeLocation,
  getCloudServiceHealth
};
