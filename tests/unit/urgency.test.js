const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeUrgencyScorePure,
  validateAgainstExpertRanking
} = require('../../server/services/urgencyService');
const { DEFAULT_SYSTEM_CONFIG } = require('../../server/config/defaults');
const { EXPERT_URGENCY_CASES, EXPERT_ORDERED_IDS } = require('../dataset/benchmarkScenarios');

test('urgency scoring ranks zones closely to expert-labeled priority order', () => {
  const refNow = new Date();
  const scored = EXPERT_URGENCY_CASES.map((c) => {
    const res = computeUrgencyScorePure(c, c.reports, DEFAULT_SYSTEM_CONFIG, 70, refNow);
    return {
      zoneCode: c.zoneCode,
      urgencyScore: res.urgencyScore,
      urgencyLevel: res.urgencyLevel,
      breakdown: res.breakdown
    };
  });

  const validation = validateAgainstExpertRanking(scored, EXPERT_ORDERED_IDS);
  assert.ok(validation.spearmanRho >= 0.9, `Expected Spearman >= 0.9, got ${validation.spearmanRho}`);
  assert.equal(validation.top3MatchPct, 100);
});

test('urgency scoring boosts zones with accessibility & vulnerability needs and exposes breakdown', () => {
  const baseZone = {
    primaryCategory: 'flood',
    uniqueReportCount: 2,
    estimatedPeopleAffected: 5,
    firstReportedAt: new Date(Date.now() - 30 * 60000)
  };
  const standard = computeUrgencyScorePure(baseZone, [{ severityReported: 3, accessibilityNeeds: {} }]);
  const vulnerable = computeUrgencyScorePure(baseZone, [
    { severityReported: 3, accessibilityNeeds: { elderly: true, mobilityImpaired: true, medicalDependency: true } }
  ]);

  assert.ok(vulnerable.urgencyScore > standard.urgencyScore);
  assert.ok(vulnerable.breakdown.accessibilityScore > standard.breakdown.accessibilityScore);
  assert.ok(vulnerable.breakdown.explanation.includes('Vulnerability='));
});
