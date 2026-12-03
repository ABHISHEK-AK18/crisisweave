const test = require('node:test');
const assert = require('node:assert/strict');
const {
  haversineKm,
  clusterReportsPure,
  evaluateClusteringPrecision
} = require('../../server/services/clusteringService');
const { LABELED_CLUSTERING_REPORTS } = require('../dataset/benchmarkScenarios');

test('haversineKm accurately computes distance between BMSIT&M and Yelahanka Lake', () => {
  const dist = haversineKm(13.1339, 77.5674, 13.1007, 77.5963);
  assert.ok(dist > 4.0 && dist < 5.5, `Expected ~4.8 km, got ${dist}`);
});

test('clustering groups reports into exact affected zones with >= 85% precision', () => {
  const evalResult = evaluateClusteringPrecision(LABELED_CLUSTERING_REPORTS);
  assert.equal(evalResult.clusterCount, 4);
  assert.ok(evalResult.precisionPct >= 85, `Precision ${evalResult.precisionPct}% should be >= 85%`);
  assert.ok(evalResult.recallPct >= 85, `Recall ${evalResult.recallPct}% should be >= 85%`);
});

test('duplicate detection merges duplicate reports without double-counting people', () => {
  const clusters = clusterReportsPure(LABELED_CLUSTERING_REPORTS);
  const totalDuplicates = clusters.reduce((s, c) => s + c.duplicateReportCount, 0);
  assert.ok(totalDuplicates >= 2, `Expected at least 2 duplicates merged, got ${totalDuplicates}`);

  const yelahankaCluster = clusters.find((c) => c.members.some((m) => m.reportCode === 'T-A1'));
  assert.ok(yelahankaCluster);
  assert.equal(yelahankaCluster.uniqueReportCount, 3);
  assert.equal(yelahankaCluster.duplicateReportCount, 1);
  // T-A1 (5) + T-A3 (8) + T-A4 (3) = 16 (duplicate T-A2 not double-counted)
  assert.equal(yelahankaCluster.estimatedPeopleAffected, 16);
});
