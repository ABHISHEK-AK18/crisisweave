/**
 * Labeled synthetic/historical benchmark datasets for CrisisWeave evaluation:
 * - Clustering ground truth (Objective 2: >= 85% precision)
 * - Expert-labeled urgency priority list (Objective 3)
 */

const now = Date.now();
const min = 60000;

const LABELED_CLUSTERING_REPORTS = [
  // Zone A: Yelahanka Old Town Lake Flood (4 reports, 1 duplicate)
  { reportCode: 'T-A1', category: 'trapped', description: 'Family trapped on ground floor near Yelahanka Lake', location: { lat: 13.1008, lng: 77.5960 }, affectedPeopleCount: 5, reportedAt: new Date(now - 50 * min), expectedZone: 'YEL_LAKE' },
  { reportCode: 'T-A2', category: 'trapped', description: 'Family trapped on ground floor near Yelahanka Lake', location: { lat: 13.1011, lng: 77.5963 }, affectedPeopleCount: 5, reportedAt: new Date(now - 45 * min), expectedZone: 'YEL_LAKE', expectedDuplicate: true },
  { reportCode: 'T-A3', category: 'flood', description: 'Water overflowing main road at Yelahanka Lake', location: { lat: 13.1025, lng: 77.5948 }, affectedPeopleCount: 8, reportedAt: new Date(now - 40 * min), expectedZone: 'YEL_LAKE' },
  { reportCode: 'T-A4', category: 'road_blocked', description: 'Submerged bridge approach near Yelahanka Old Town', location: { lat: 13.1032, lng: 77.5955 }, affectedPeopleCount: 3, reportedAt: new Date(now - 35 * min), expectedZone: 'YEL_LAKE' },

  // Zone B: Peenya Industrial Fire (3 reports, 1 duplicate)
  { reportCode: 'T-B1', category: 'fire', description: 'Warehouse chemical fire and dense smoke in Peenya', location: { lat: 13.0285, lng: 77.5197 }, affectedPeopleCount: 14, reportedAt: new Date(now - 30 * min), expectedZone: 'PEENYA_FIRE' },
  { reportCode: 'T-B2', category: 'fire', description: 'Warehouse chemical fire smoke spreading in Peenya', location: { lat: 13.0289, lng: 77.5201 }, affectedPeopleCount: 14, reportedAt: new Date(now - 26 * min), expectedZone: 'PEENYA_FIRE', expectedDuplicate: true },
  { reportCode: 'T-B3', category: 'medical', description: 'Smoke inhalation casualties near Peenya shed', location: { lat: 13.0301, lng: 77.5210 }, affectedPeopleCount: 4, reportedAt: new Date(now - 22 * min), expectedZone: 'PEENYA_FIRE' },

  // Zone C: Hebbal Medical & Flood (3 reports)
  { reportCode: 'T-C1', category: 'medical', description: 'Dialysis patient stranded at Hebbal Flyover', location: { lat: 13.0358, lng: 77.5970 }, affectedPeopleCount: 2, reportedAt: new Date(now - 20 * min), expectedZone: 'HEBBAL' },
  { reportCode: 'T-C2', category: 'flood', description: 'Hebbal underpass flooded, buses stalled', location: { lat: 13.0372, lng: 77.5982 }, affectedPeopleCount: 12, reportedAt: new Date(now - 18 * min), expectedZone: 'HEBBAL' },
  { reportCode: 'T-C3', category: 'trapped', description: 'Passengers stuck on bus roof near Hebbal underpass', location: { lat: 13.0365, lng: 77.5976 }, affectedPeopleCount: 6, reportedAt: new Date(now - 16 * min), expectedZone: 'HEBBAL' },

  // Zone D: BMSIT&M Campus Road Clearance (2 reports)
  { reportCode: 'T-D1', category: 'road_blocked', description: 'Fallen tree blocking BMSIT&M gate road', location: { lat: 13.1339, lng: 77.5674 }, affectedPeopleCount: 2, reportedAt: new Date(now - 12 * min), expectedZone: 'BMSITM' },
  { reportCode: 'T-D2', category: 'utility_outage', description: 'Power lines snapped near BMSIT&M main gate', location: { lat: 13.1348, lng: 77.5681 }, affectedPeopleCount: 5, reportedAt: new Date(now - 10 * min), expectedZone: 'BMSITM' }
];

const EXPERT_URGENCY_CASES = [
  {
    zoneCode: 'EXP-1',
    primaryCategory: 'trapped',
    uniqueReportCount: 4,
    estimatedPeopleAffected: 18,
    firstReportedAt: new Date(now - 75 * min),
    reports: [
      { severityReported: 5, affectedPeopleCount: 10, accessibilityNeeds: { elderly: true, mobilityImpaired: true } },
      { severityReported: 5, affectedPeopleCount: 8, accessibilityNeeds: { medicalDependency: true } }
    ]
  },
  {
    zoneCode: 'EXP-2',
    primaryCategory: 'fire',
    uniqueReportCount: 3,
    estimatedPeopleAffected: 15,
    firstReportedAt: new Date(now - 45 * min),
    reports: [
      { severityReported: 5, affectedPeopleCount: 15, accessibilityNeeds: { childrenOrInfants: true } }
    ]
  },
  {
    zoneCode: 'EXP-3',
    primaryCategory: 'medical',
    uniqueReportCount: 2,
    estimatedPeopleAffected: 4,
    firstReportedAt: new Date(now - 35 * min),
    reports: [
      { severityReported: 4, affectedPeopleCount: 4, accessibilityNeeds: { elderly: true } }
    ]
  },
  {
    zoneCode: 'EXP-4',
    primaryCategory: 'flood',
    uniqueReportCount: 2,
    estimatedPeopleAffected: 8,
    firstReportedAt: new Date(now - 20 * min),
    reports: [
      { severityReported: 3, affectedPeopleCount: 8, accessibilityNeeds: {} }
    ]
  },
  {
    zoneCode: 'EXP-5',
    primaryCategory: 'utility_outage',
    uniqueReportCount: 1,
    estimatedPeopleAffected: 3,
    firstReportedAt: new Date(now - 10 * min),
    reports: [
      { severityReported: 2, affectedPeopleCount: 3, accessibilityNeeds: {} }
    ]
  }
];

const EXPERT_ORDERED_IDS = ['EXP-1', 'EXP-2', 'EXP-3', 'EXP-4', 'EXP-5'];

module.exports = {
  LABELED_CLUSTERING_REPORTS,
  EXPERT_URGENCY_CASES,
  EXPERT_ORDERED_IDS
};
