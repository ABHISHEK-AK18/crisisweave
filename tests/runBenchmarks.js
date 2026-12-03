const { evaluateClusteringPrecision, clusterReportsPure } = require('../server/services/clusteringService');
const { computeUrgencyScorePure, validateAgainstExpertRanking } = require('../server/services/urgencyService');
const { SCENARIO_PRESETS, runCellularSimulationPure } = require('../server/services/simulationService');
const { parseEmergencySms } = require('../server/services/smsParser');
const { DEFAULT_SYSTEM_CONFIG } = require('../server/config/defaults');
const {
  LABELED_CLUSTERING_REPORTS,
  EXPERT_URGENCY_CASES,
  EXPERT_ORDERED_IDS
} = require('./dataset/benchmarkScenarios');

function runAllBenchmarks() {
  console.log('=== CrisisWeave Quantitative Evaluation Benchmark (BMSIT&M CSE 2026-27) ===\n');

  // Objective 1: Auto-capture ratio
  const smsSample = parseEmergencySms('HELP FLOOD 13.1018,77.5955 5 people trapped elderly wheelchair near Yelahanka Lake');
  console.log(`[Objective 1] Citizen Reporting Auto-Capture: ${smsSample.autoCapturedFields.percentage}% (Target >= 90%)`);

  // Objective 2: Clustering precision & duplicate removal
  const clEval = evaluateClusteringPrecision(LABELED_CLUSTERING_REPORTS);
  const clusters = clusterReportsPure(LABELED_CLUSTERING_REPORTS);
  const dupCount = clusters.reduce((s, c) => s + c.duplicateReportCount, 0);
  console.log(`[Objective 2] Clustering Precision: ${clEval.precisionPct}% | Recall: ${clEval.recallPct}% | Duplicates Merged: ${dupCount} (Target >= 85%)`);

  // Objective 3: Urgency ranking validation against expert priority list
  const refNow = new Date();
  const scored = EXPERT_URGENCY_CASES.map((c) => {
    const res = computeUrgencyScorePure(c, c.reports, DEFAULT_SYSTEM_CONFIG, 70, refNow);
    return { zoneCode: c.zoneCode, urgencyScore: res.urgencyScore };
  });
  const rankEval = validateAgainstExpertRanking(scored, EXPERT_ORDERED_IDS);
  console.log(`[Objective 3] Urgency Expert-List Validation: Spearman rho = ${rankEval.spearmanRho}, Top-3 Match = ${rankEval.top3MatchPct}%`);

  // Objective 5 & 6: 3 Disaster Scenarios vs Manual Baseline
  console.log('\n[Objectives 5 & 6] Simulation Evaluation vs Manual Baseline:');
  for (const key of Object.keys(SCENARIO_PRESETS)) {
    const sim = runCellularSimulationPure(SCENARIO_PRESETS[key], { strategy: 'crisisweave_prioritized' });
    console.log(
      ` - ${sim.disasterType.toUpperCase()} (${sim.scenarioId}): ` +
      `Avg Dispatch ${sim.metrics.avgReportToDispatchMinutes}m vs ${sim.metrics.baselineAvgReportToDispatchMinutes}m baseline ` +
      `(-${sim.metrics.dispatchTimeReductionPercent}% reduction) | ` +
      `High-Urgency Reached <=${sim.parameters.thresholdMinutes}m: ${sim.metrics.highUrgencyReachedWithinThresholdPct}% vs ${sim.metrics.baselineHighUrgencyReachedPct}%`
    );
  }
}

runAllBenchmarks();
