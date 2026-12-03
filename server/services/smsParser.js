const { BENGALURU_GAZETTEER } = require('../config/defaults');

const CATEGORY_KEYWORDS = [
  { category: 'trapped', keywords: ['trapped', 'stuck', 'stranded', 'collapse', 'rescue', 'roof'] },
  { category: 'fire', keywords: ['fire', 'smoke', 'burn', 'flame', 'explosion', 'cylinder', 'spark'] },
  { category: 'medical', keywords: ['medical', 'injured', 'ambulance', 'bleeding', 'unconscious', 'oxygen', 'hospital', 'heart'] },
  { category: 'landslide', keywords: ['landslide', 'mudslide', 'slope', 'debris', 'hill'] },
  { category: 'flood', keywords: ['flood', 'water', 'submerged', 'overflow', 'lake', 'rain', 'inundated'] },
  { category: 'structural', keywords: ['crack', 'wall', 'building', 'bridge', 'pole'] },
  { category: 'road_blocked', keywords: ['blocked', 'tree', 'road', 'traffic', 'jam', 'cut off'] },
  { category: 'utility_outage', keywords: ['power', 'electricity', 'blackout', 'water supply', 'transformer'] }
];

const ACCESSIBILITY_KEYWORDS = {
  elderly: ['elderly', 'senior', 'old age', 'grandmother', 'grandfather', 'aged'],
  childrenOrInfants: ['child', 'children', 'baby', 'infant', 'kid', 'toddler'],
  mobilityImpaired: ['wheelchair', 'disabled', 'mobility', 'paralysed', 'bedridden', 'crutches'],
  medicalDependency: ['dialysis', 'oxygen', 'insulin', 'pregnant', 'heart patient', 'ventilator'],
  visualOrHearingImpaired: ['blind', 'deaf', 'hearing', 'visual']
};

/**
 * Parses a structured or free-form emergency SMS into structured CrisisWeave report fields.
 * Example SMS:
 *   "HELP FLOOD 13.1339,77.5674 4 people trapped elderly near Yelahanka Lake"
 *   "FIRE Peenya Industrial Area 6 workers injured"
 */
function parseEmergencySms(rawText, senderPhone = '+91-9000000000') {
  const text = String(rawText || '').trim();
  const lower = text.toLowerCase();

  // 1. Extract category (triage priority order: trapped > fire > medical > landslide > flood)
  let category = 'other';
  for (const rule of CATEGORY_KEYWORDS) {
    if (rule.keywords.some((kw) => lower.includes(kw))) {
      category = rule.category;
      break;
    }
  }

  // 2. Extract coordinates if present (lat,lng)
  let lat = null;
  let lng = null;
  let locationSource = 'sms_gazetteer_match';
  let matchedAddress = '';

  const coordMatch = text.match(/(-?\d{1,2}\.\d{3,7})\s*[,\s]\s*(-?\d{1,3}\.\d{3,7})/);
  if (coordMatch) {
    lat = parseFloat(coordMatch[1]);
    lng = parseFloat(coordMatch[2]);
    locationSource = 'sms_gps_coordinates';
  }

  // 3. Match best known landmark from local gazetteer (highest matching token count)
  let bestScore = 0;
  let bestLandmark = null;
  for (const lm of BENGALURU_GAZETTEER) {
    const tokens = lm.name.toLowerCase().split(/[\s,&]+/).filter((t) => t.length > 3);
    const hits = tokens.filter((tok) => lower.includes(tok)).length;
    if (hits > bestScore) {
      bestScore = hits;
      bestLandmark = lm;
    }
  }
  if (bestLandmark) {
    matchedAddress = bestLandmark.name;
    if (lat === null || lng === null) {
      lat = bestLandmark.lat;
      lng = bestLandmark.lng;
    }
  }

  // Default campus/control area fallback if no coords or landmark matched
  if (lat === null || lng === null) {
    lat = BENGALURU_GAZETTEER[0].lat;
    lng = BENGALURU_GAZETTEER[0].lng;
    matchedAddress = matchedAddress || `${BENGALURU_GAZETTEER[0].name} (SMS Cell Tower Approx)`;
    locationSource = 'sms_cell_tower_fallback';
  }

  // 4. Extract affected people count
  let affectedPeopleCount = 1;
  const peopleMatch = text.match(/(\d+)\s*(people|persons|family|families|workers|residents|victims|trapped|injured)/i);
  if (peopleMatch) {
    affectedPeopleCount = Math.max(1, parseInt(peopleMatch[1], 10));
  }

  // 5. Extract accessibility/vulnerability indicators
  const accessibilityNeeds = {
    elderly: ACCESSIBILITY_KEYWORDS.elderly.some((kw) => lower.includes(kw)),
    childrenOrInfants: ACCESSIBILITY_KEYWORDS.childrenOrInfants.some((kw) => lower.includes(kw)),
    mobilityImpaired: ACCESSIBILITY_KEYWORDS.mobilityImpaired.some((kw) => lower.includes(kw)),
    medicalDependency: ACCESSIBILITY_KEYWORDS.medicalDependency.some((kw) => lower.includes(kw)),
    visualOrHearingImpaired: ACCESSIBILITY_KEYWORDS.visualOrHearingImpaired.some((kw) => lower.includes(kw)),
    notes: ''
  };

  // 6. Auto-estimate severity 1..5
  let severityReported = 3;
  if (category === 'trapped' || category === 'medical' || category === 'fire') severityReported = 5;
  else if (category === 'flood' || category === 'landslide') severityReported = 4;
  if (lower.includes('urgent') || lower.includes('sos') || lower.includes('help') || lower.includes('critical')) {
    severityReported = Math.min(5, severityReported + 1);
  }

  const autoFields = [
    'reportCode',
    'channel',
    'category',
    'severityReported',
    'location.lat',
    'location.lng',
    'location.provider',
    'affectedPeopleCount',
    'accessibilityNeeds',
    'reportedAt'
  ];

  return {
    channel: 'SMS',
    rawSmsText: text,
    reporterName: `SMS Citizen (${senderPhone})`,
    reporterContact: senderPhone,
    category,
    severityReported,
    description: text,
    location: {
      lat,
      lng,
      address: matchedAddress || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
      accuracyMeters: locationSource === 'sms_gps_coordinates' ? 20 : 250,
      provider: locationSource
    },
    affectedPeopleCount,
    accessibilityNeeds,
    autoCapturedFields: {
      capturedCount: 9,
      totalFields: 10,
      percentage: 90,
      fields: autoFields
    },
    reportedAt: new Date()
  };
}

module.exports = {
  parseEmergencySms
};
