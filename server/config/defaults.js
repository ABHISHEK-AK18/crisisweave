/**
 * Default CrisisWeave configuration, urgency weights, category definitions,
 * and Bengaluru/Karnataka reference landmarks for offline/fallback geocoding.
 */

const DEFAULT_SYSTEM_CONFIG = {
  configKey: 'default',
  clusterRadiusKm: 0.9,
  duplicateDistanceKm: 0.25,
  duplicateTimeWindowMinutes: 90,
  urgencyWeights: {
    category: 0.35,
    density: 0.25,
    elapsedTime: 0.20,
    accessibility: 0.12,
    weather: 0.08
  },
  urgencyThresholds: {
    critical: 75,
    high: 55,
    medium: 35
  },
  categoryBaseSeverity: {
    trapped: 95,
    medical: 90,
    fire: 88,
    landslide: 85,
    flood: 78,
    structural: 75,
    road_blocked: 55,
    utility_outage: 45,
    other: 40
  },
  weatherMode: 'live_with_fallback',
  defaultMapLayer: 'google_roadmap',
  highContrastDefault: false
};

const BENGALURU_GAZETTEER = [
  { name: 'BMSIT&M Campus, Yelahanka', lat: 13.1339, lng: 77.5674, district: 'Bengaluru North' },
  { name: 'Yelahanka Old Town Lake', lat: 13.1007, lng: 77.5963, district: 'Bengaluru North' },
  { name: 'Yelahanka New Town', lat: 13.0992, lng: 77.5818, district: 'Bengaluru North' },
  { name: 'Hebbal Flyover & Lake', lat: 13.0358, lng: 77.5970, district: 'Bengaluru North' },
  { name: 'Peenya Industrial Area', lat: 13.0285, lng: 77.5197, district: 'Bengaluru West' },
  { name: 'Majestic / KSR Railway Station', lat: 12.9767, lng: 77.5713, district: 'Bengaluru Central' },
  { name: 'Koramangala 4th Block', lat: 12.9352, lng: 77.6245, district: 'Bengaluru South' },
  { name: 'Bellandur Lake Zone', lat: 12.9279, lng: 77.6762, district: 'Bengaluru East' },
  { name: 'Whitefield Main Road', lat: 12.9698, lng: 77.7500, district: 'Bengaluru East' },
  { name: 'Electronic City Phase 1', lat: 12.8452, lng: 77.6602, district: 'Bengaluru South' },
  { name: 'Jakkur Aerodrome', lat: 13.0767, lng: 77.5972, district: 'Bengaluru North' },
  { name: 'Byatarayanapura', lat: 13.0623, lng: 77.5945, district: 'Bengaluru North' }
];

module.exports = {
  DEFAULT_SYSTEM_CONFIG,
  BENGALURU_GAZETTEER
};
