const AffectedZone = require('../models/AffectedZone');
const Report = require('../models/Report');
const SystemConfig = require('../models/SystemConfig');
const AuditLog = require('../models/AuditLog');
const { DEFAULT_SYSTEM_CONFIG } = require('../config/defaults');
const { fetchWeatherData } = require('./externalServices');

function scoreToLevel(score, thresholds = DEFAULT_SYSTEM_CONFIG.urgencyThresholds) {
  if (score >= thresholds.critical) return 'CRITICAL';
  if (score >= thresholds.high) return 'HIGH';
  if (score >= thresholds.medium) return 'MEDIUM';
  return 'LOW';
}

/**
 * Pure explainable urgency scoring model (Objective 3).
 * Uses: report category & severity, report density, elapsed time since first report,
 * accessibility/vulnerability factor, and external weather risk.
 */
function computeUrgencyScorePure(zoneInput, reportsInZone = [], config = DEFAULT_SYSTEM_CONFIG, weatherRiskScore = 50, referenceNow = new Date()) {
  const weights = config.urgencyWeights || DEFAULT_SYSTEM_CONFIG.urgencyWeights;
  const severityMap = { ...DEFAULT_SYSTEM_CONFIG.categoryBaseSeverity, ...(config.categoryBaseSeverity || {}) };
  const thresholds = config.urgencyThresholds || DEFAULT_SYSTEM_CONFIG.urgencyThresholds;

  const uniqueReports = reportsInZone.filter((r) => !r.isDuplicate);
  const activeReports = uniqueReports.length > 0 ? uniqueReports : reportsInZone;

  // 1. Category & reported severity (0-100)
  const baseCat = severityMap[zoneInput.primaryCategory] ?? 50;
  const avgReportedSev = activeReports.length > 0
    ? activeReports.reduce((s, r) => s + ((Number(r.severityReported) || 3) * 20), 0) / activeReports.length
    : baseCat;
  const categoryScore = Math.min(100, Math.round(baseCat * 0.65 + avgReportedSev * 0.35));

  // 2. Report density & affected people count (0-100)
  const uniqueCount = zoneInput.uniqueReportCount || activeReports.length || 1;
  const peopleCount = zoneInput.estimatedPeopleAffected || activeReports.reduce((s, r) => s + (r.affectedPeopleCount || 1), 0);
  const densityScore = Math.min(100, Math.round(Math.min(60, uniqueCount * 15) + Math.min(40, peopleCount * 3)));

  // 3. Elapsed time since first report (0-100) — escalates when unaddressed
  const firstAt = new Date(zoneInput.firstReportedAt || referenceNow);
  const elapsedMinutes = Math.max(0, (new Date(referenceNow) - firstAt) / 60000);
  const elapsedTimeScore = Math.min(100, Math.round((elapsedMinutes / 120) * 100));

  // 4. Accessibility & Social Inclusion vulnerability factor (0-100)
  let vulnPoints = 0;
  for (const r of activeReports) {
    const a = r.accessibilityNeeds || {};
    if (a.mobilityImpaired) vulnPoints += 30;
    if (a.medicalDependency) vulnPoints += 30;
    if (a.elderly) vulnPoints += 20;
    if (a.childrenOrInfants) vulnPoints += 20;
    if (a.visualOrHearingImpaired) vulnPoints += 20;
  }
  const accessibilityScore = Math.min(100, Math.max(zoneInput.accessibilityFlagCount ? 25 : 0, vulnPoints));

  // 5. Weather risk amplification (0-100)
  let effectiveWeather = Number(weatherRiskScore) || 40;
  if (['flood', 'landslide'].includes(zoneInput.primaryCategory)) {
    effectiveWeather = Math.min(100, Math.round(effectiveWeather * 1.15));
  }

  const totalScore = Math.round(
    categoryScore * weights.category +
    densityScore * weights.density +
    elapsedTimeScore * weights.elapsedTime +
    accessibilityScore * weights.accessibility +
    effectiveWeather * weights.weather
  );

  const boundedScore = Math.max(1, Math.min(100, totalScore));
  const level = scoreToLevel(boundedScore, thresholds);

  const explanation = [
    `Category(${zoneInput.primaryCategory})=${categoryScore}×${weights.category}`,
    `Density(${uniqueCount} reports, ${peopleCount} people)=${densityScore}×${weights.density}`,
    `Elapsed(${Math.round(elapsedMinutes)}m)=${elapsedTimeScore}×${weights.elapsedTime}`,
    `Vulnerability=${accessibilityScore}×${weights.accessibility}`,
    `WeatherRisk=${effectiveWeather}×${weights.weather}`,
    `=> ${boundedScore}/100 (${level})`
  ].join(' | ');

  return {
    urgencyScore: boundedScore,
    urgencyLevel: level,
    breakdown: {
      categoryScore,
      densityScore,
      elapsedTimeScore,
      accessibilityScore,
      weatherScore: effectiveWeather,
      weightsSnapshot: weights,
      explanation
    }
  };
}

/**
 * Validates urgency ranking against an expert-labeled priority list using Spearman rank correlation
 * and Top-K priority agreement.
 */
function validateAgainstExpertRanking(zonesWithScores, expertOrderedZoneIds) {
  const predictedOrder = [...zonesWithScores]
    .sort((a, b) => (b.effectiveUrgencyScore ?? b.urgencyScore) - (a.effectiveUrgencyScore ?? a.urgencyScore))
    .map((z) => String(z.zoneCode || z.id));

  const n = expertOrderedZoneIds.length;
  if (n < 2) {
    return { spearmanRho: 1, top3MatchPct: 100, predictedOrder };
  }

  let sumD2 = 0;
  for (let i = 0; i < n; i++) {
    const id = String(expertOrderedZoneIds[i]);
    const predRank = predictedOrder.indexOf(id);
    const diff = i - (predRank === -1 ? n - 1 : predRank);
    sumD2 += diff * diff;
  }

  const spearmanRho = 1 - (6 * sumD2) / (n * (n * n - 1));
  const topK = Math.min(3, n);
  const expertTop = new Set(expertOrderedZoneIds.slice(0, topK).map(String));
  const predTopMatches = predictedOrder.slice(0, topK).filter((id) => expertTop.has(id)).length;

  return {
    spearmanRho: Number(spearmanRho.toFixed(3)),
    top3MatchPct: Number(((predTopMatches / topK) * 100).toFixed(1)),
    predictedOrder,
    expertOrder: expertOrderedZoneIds
  };
}

/**
 * Re-scores all active AffectedZones in MongoDB while preserving coordinator overrides.
 */
async function rescoreAllZones(referenceNow = new Date()) {
  const config = (await SystemConfig.findOne({ configKey: 'default' })) || DEFAULT_SYSTEM_CONFIG;
  const zones = await AffectedZone.find({});
  const weather = await fetchWeatherData(13.1339, 77.5674, config.weatherMode);

  for (const zone of zones) {
    const reports = await Report.find({ _id: { $in: zone.reportIds } });
    const scored = computeUrgencyScorePure(zone, reports, config, weather.weatherRiskScore, referenceNow);

    zone.urgencyScore = scored.urgencyScore;
    zone.urgencyLevel = scored.urgencyLevel;
    zone.urgencyBreakdown = scored.breakdown;

    if (zone.humanOverride && zone.humanOverride.isOverridden && zone.humanOverride.overriddenScore !== null) {
      zone.effectiveUrgencyScore = zone.humanOverride.overriddenScore;
      zone.effectiveUrgencyLevel = zone.humanOverride.overriddenLevel || scoreToLevel(zone.humanOverride.overriddenScore, config.urgencyThresholds);
    } else {
      zone.effectiveUrgencyScore = scored.urgencyScore;
      zone.effectiveUrgencyLevel = scored.urgencyLevel;
    }

    await zone.save();
  }

  return zones.sort((a, b) => b.effectiveUrgencyScore - a.effectiveUrgencyScore);
}

/**
 * Human Coordinator override of urgency score/level with full audit log.
 */
async function overrideZoneUrgency(zoneId, { score, level, reason, actorName = 'Coordinator' }) {
  const zone = await AffectedZone.findById(zoneId);
  if (!zone) {
    const err = new Error('Affected zone not found');
    err.statusCode = 404;
    throw err;
  }

  const config = (await SystemConfig.findOne({ configKey: 'default' })) || DEFAULT_SYSTEM_CONFIG;
  const numericScore = Math.max(1, Math.min(100, Number(score)));
  const resolvedLevel = level || scoreToLevel(numericScore, config.urgencyThresholds);

  const prev = {
    effectiveUrgencyScore: zone.effectiveUrgencyScore,
    effectiveUrgencyLevel: zone.effectiveUrgencyLevel
  };

  zone.humanOverride = {
    isOverridden: true,
    overriddenScore: numericScore,
    overriddenLevel: resolvedLevel,
    reason: reason || 'Coordinator situational judgment override',
    overriddenBy: actorName,
    overriddenAt: new Date()
  };
  zone.effectiveUrgencyScore = numericScore;
  zone.effectiveUrgencyLevel = resolvedLevel;
  await zone.save();

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: 'HUMAN_URGENCY_OVERRIDE',
    targetType: 'AffectedZone',
    targetId: zone.zoneCode,
    summary: `Coordinator overrode ${zone.zoneCode} urgency from ${prev.effectiveUrgencyScore} (${prev.effectiveUrgencyLevel}) to ${numericScore} (${resolvedLevel})`,
    explanation: zone.humanOverride.reason,
    wasHumanOverride: true,
    previousValue: prev,
    newValue: { effectiveUrgencyScore: numericScore, effectiveUrgencyLevel: resolvedLevel }
  });

  return zone;
}

async function clearZoneOverride(zoneId, actorName = 'Coordinator') {
  const zone = await AffectedZone.findById(zoneId);
  if (!zone) {
    const err = new Error('Affected zone not found');
    err.statusCode = 404;
    throw err;
  }
  const prev = { ...zone.humanOverride };
  zone.humanOverride = {
    isOverridden: false,
    overriddenScore: null,
    overriddenLevel: null,
    reason: '',
    overriddenBy: '',
    overriddenAt: null
  };
  zone.effectiveUrgencyScore = zone.urgencyScore;
  zone.effectiveUrgencyLevel = zone.urgencyLevel;
  await zone.save();

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: 'HUMAN_URGENCY_OVERRIDE',
    targetType: 'AffectedZone',
    targetId: zone.zoneCode,
    summary: `Restored automated urgency score (${zone.urgencyScore}) for ${zone.zoneCode}`,
    explanation: 'Human override cleared by coordinator',
    wasHumanOverride: true,
    previousValue: prev,
    newValue: { effectiveUrgencyScore: zone.urgencyScore, effectiveUrgencyLevel: zone.urgencyLevel }
  });

  return zone;
}

module.exports = {
  scoreToLevel,
  computeUrgencyScorePure,
  validateAgainstExpertRanking,
  rescoreAllZones,
  overrideZoneUrgency,
  clearZoneOverride
};
