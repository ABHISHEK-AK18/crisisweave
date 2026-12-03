const Report = require('../models/Report');
const AffectedZone = require('../models/AffectedZone');
const AuditLog = require('../models/AuditLog');
const SystemConfig = require('../models/SystemConfig');
const { DEFAULT_SYSTEM_CONFIG, BENGALURU_GAZETTEER } = require('../config/defaults');

const CATEGORY_PRIORITY_ORDER = [
  'trapped',
  'medical',
  'fire',
  'landslide',
  'flood',
  'structural',
  'road_blocked',
  'utility_outage',
  'other'
];

const COMPATIBILITY_GROUPS = [
  new Set(['flood', 'trapped', 'road_blocked', 'utility_outage']),
  new Set(['fire', 'medical', 'trapped', 'structural']),
  new Set(['landslide', 'structural', 'road_blocked', 'trapped']),
  new Set(['medical', 'trapped', 'other'])
];

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers.
 */
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function tokenize(text) {
  return new Set(
    String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !['the', 'and', 'for', 'near', 'with', 'are', 'help'].includes(w))
  );
}

function textSimilarity(textA, textB) {
  const a = tokenize(textA);
  const b = tokenize(textB);
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const w of a) {
    if (b.has(w)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function areCategoriesCompatible(catA, catB) {
  if (catA === catB) return true;
  return COMPATIBILITY_GROUPS.some((group) => group.has(catA) && group.has(catB));
}

function nearestLandmarkName(lat, lng) {
  let best = null;
  let bestDist = Infinity;
  for (const lm of BENGALURU_GAZETTEER) {
    const d = haversineKm(lat, lng, lm.lat, lm.lng);
    if (d < bestDist) {
      bestDist = d;
      best = lm;
    }
  }
  if (best && bestDist <= 3.0) {
    return `${best.name} Sector`;
  }
  return `Zone (${lat.toFixed(3)}, ${lng.toFixed(3)})`;
}

/**
 * Pure clustering + duplicate detection engine operating on plain report objects.
 * Exported directly so unit tests & benchmarks can evaluate precision without side effects.
 */
function clusterReportsPure(reports, options = {}) {
  const clusterRadiusKm = options.clusterRadiusKm ?? DEFAULT_SYSTEM_CONFIG.clusterRadiusKm;
  const duplicateDistanceKm = options.duplicateDistanceKm ?? DEFAULT_SYSTEM_CONFIG.duplicateDistanceKm;
  const duplicateTimeWindowMinutes = options.duplicateTimeWindowMinutes ?? DEFAULT_SYSTEM_CONFIG.duplicateTimeWindowMinutes;

  const sorted = [...reports].sort((a, b) => new Date(a.reportedAt) - new Date(b.reportedAt));
  const visited = new Set();
  const clusters = [];

  for (let i = 0; i < sorted.length; i++) {
    const seed = sorted[i];
    const seedId = String(seed._id || seed.reportCode || i);
    if (visited.has(seedId)) continue;

    // BFS connected-component spatial clustering within clusterRadiusKm
    const queue = [seed];
    const members = [];
    visited.add(seedId);

    while (queue.length > 0) {
      const current = queue.shift();
      members.push(current);

      for (let j = 0; j < sorted.length; j++) {
        const candidate = sorted[j];
        const candId = String(candidate._id || candidate.reportCode || j);
        if (visited.has(candId)) continue;

        const distKm = haversineKm(
          current.location.lat,
          current.location.lng,
          candidate.location.lat,
          candidate.location.lng
        );

        const compatible = areCategoriesCompatible(current.category, candidate.category);
        if (distKm <= clusterRadiusKm && (compatible || distKm <= clusterRadiusKm * 0.2)) {
          visited.add(candId);
          queue.push(candidate);
        }
      }
    }

    // Centroid calculation
    const latSum = members.reduce((acc, r) => acc + r.location.lat, 0);
    const lngSum = members.reduce((acc, r) => acc + r.location.lng, 0);
    const centroidLat = latSum / members.length;
    const centroidLng = lngSum / members.length;

    let maxDistKm = 0.15;
    for (const m of members) {
      const d = haversineKm(centroidLat, centroidLng, m.location.lat, m.location.lng);
      if (d > maxDistKm) maxDistKm = d;
    }

    // Duplicate detection within the cluster
    const duplicateAnnotations = new Map();
    const nonDuplicates = [];

    for (const report of members) {
      const rKey = String(report._id || report.reportCode);
      let matchedOriginal = null;
      let matchReason = '';

      for (const prev of nonDuplicates) {
        const dist = haversineKm(
          prev.location.lat,
          prev.location.lng,
          report.location.lat,
          report.location.lng
        );
        const timeDiffMin = Math.abs(new Date(report.reportedAt) - new Date(prev.reportedAt)) / 60000;
        const sim = textSimilarity(prev.description, report.description);
        const samePhone = Boolean(report.reporterContact && prev.reporterContact && report.reporterContact === prev.reporterContact);
        const sameCat = prev.category === report.category;

        if (dist <= duplicateDistanceKm && timeDiffMin <= duplicateTimeWindowMinutes && (sameCat || sim >= 0.35 || samePhone)) {
          matchedOriginal = prev;
          matchReason = `Within ${Math.round(dist * 1000)}m & ${Math.round(timeDiffMin)}m of ${prev.reportCode || 'prior report'} (category=${sameCat ? 'match' : 'related'}, textSim=${Math.round(sim * 100)}%)`;
          break;
        }
      }

      if (matchedOriginal) {
        duplicateAnnotations.set(rKey, {
          isDuplicate: true,
          duplicateOf: matchedOriginal._id || matchedOriginal.reportCode,
          duplicateReason: matchReason
        });
      } else {
        nonDuplicates.push(report);
        duplicateAnnotations.set(rKey, {
          isDuplicate: false,
          duplicateOf: null,
          duplicateReason: ''
        });
      }
    }

    // Primary category = highest-severity category present among unique reports
    let primaryCategory = 'other';
    let bestOrder = CATEGORY_PRIORITY_ORDER.length;
    for (const r of nonDuplicates) {
      const idx = CATEGORY_PRIORITY_ORDER.indexOf(r.category);
      if (idx !== -1 && idx < bestOrder) {
        bestOrder = idx;
        primaryCategory = r.category;
      }
    }

    const estimatedPeopleAffected = nonDuplicates.reduce((sum, r) => sum + (Number(r.affectedPeopleCount) || 1), 0);
    const accessibilityFlagCount = nonDuplicates.filter((r) => {
      const a = r.accessibilityNeeds || {};
      return a.elderly || a.childrenOrInfants || a.mobilityImpaired || a.medicalDependency || a.visualOrHearingImpaired;
    }).length;

    const firstReportedAt = new Date(Math.min(...members.map((m) => new Date(m.reportedAt).getTime())));
    const lastReportedAt = new Date(Math.max(...members.map((m) => new Date(m.reportedAt).getTime())));

    clusters.push({
      centroid: { lat: Number(centroidLat.toFixed(6)), lng: Number(centroidLng.toFixed(6)) },
      radiusMeters: Math.max(250, Math.round(maxDistKm * 1000 + 150)),
      name: `${nearestLandmarkName(centroidLat, centroidLng)} (${primaryCategory.replace('_', ' ')})`,
      primaryCategory,
      members,
      uniqueReportCount: nonDuplicates.length,
      duplicateReportCount: members.length - nonDuplicates.length,
      estimatedPeopleAffected,
      accessibilityFlagCount,
      firstReportedAt,
      lastReportedAt,
      duplicateAnnotations,
      explanation: `Grouped ${members.length} report(s) within ${clusterRadiusKm} km radius (${nonDuplicates.length} unique, ${members.length - nonDuplicates.length} duplicates merged). Primary hazard: ${primaryCategory}.`
    });
  }

  return clusters;
}

/**
 * Evaluates clustering precision against a labeled ground-truth dataset.
 * Uses pairwise co-membership precision (pair precision) + duplicate detection accuracy.
 */
function evaluateClusteringPrecision(reportsWithTrueZone, options = {}) {
  const clusters = clusterReportsPure(reportsWithTrueZone, options);
  const predictedMap = new Map();

  clusters.forEach((cl, idx) => {
    cl.members.forEach((m) => {
      predictedMap.set(String(m.reportCode || m._id), idx);
    });
  });

  let truePositives = 0;
  let falsePositives = 0;
  let falseNegatives = 0;

  for (let i = 0; i < reportsWithTrueZone.length; i++) {
    for (let j = i + 1; j < reportsWithTrueZone.length; j++) {
      const a = reportsWithTrueZone[i];
      const b = reportsWithTrueZone[j];
      const samePred = predictedMap.get(String(a.reportCode || a._id)) === predictedMap.get(String(b.reportCode || b._id));
      const sameTrue = a.expectedZone === b.expectedZone;

      if (samePred && sameTrue) truePositives += 1;
      else if (samePred && !sameTrue) falsePositives += 1;
      else if (!samePred && sameTrue) falseNegatives += 1;
    }
  }

  const precision = (truePositives + falsePositives) === 0 ? 1 : truePositives / (truePositives + falsePositives);
  const recall = (truePositives + falseNegatives) === 0 ? 1 : truePositives / (truePositives + falseNegatives);

  return {
    clusterCount: clusters.length,
    truePositives,
    falsePositives,
    falseNegatives,
    precisionPct: Number((precision * 100).toFixed(2)),
    recallPct: Number((recall * 100).toFixed(2))
  };
}

/**
 * Runs clustering against MongoDB reports and persists/updates AffectedZones while
 * preserving human overrides and manual cluster edits where applicable.
 */
async function reclusterActiveReports(actor = { role: 'System', name: 'Auto-Clustering Engine' }) {
  const configDoc = (await SystemConfig.findOne({ configKey: 'default' })) || DEFAULT_SYSTEM_CONFIG;
  const activeReports = await Report.find({ status: { $ne: 'ARCHIVED' } }).sort({ reportedAt: 1 });

  // Separate manually-pinned reports from auto-clustered reports
  const autoReports = activeReports.filter((r) => !r.manualClusterOverride);
  const clusters = clusterReportsPure(autoReports, {
    clusterRadiusKm: configDoc.clusterRadiusKm,
    duplicateDistanceKm: configDoc.duplicateDistanceKm,
    duplicateTimeWindowMinutes: configDoc.duplicateTimeWindowMinutes
  });

  // Load existing zones so matching clusters update in-place (preserving _id, zoneCode, overrides & dispatches)
  const existingZones = await AffectedZone.find({});
  const updatedZones = [];
  const matchedIds = new Set();

  const preservedZoneIds = new Set();
  for (const r of activeReports.filter((rep) => rep.manualClusterOverride && rep.clusterId)) {
    preservedZoneIds.add(String(r.clusterId));
  }

  let zoneSeq = existingZones.length + 1;

  for (const cl of clusters) {
    const memberIdSet = new Set(cl.members.map((m) => String(m._id)));
    let matchedZone = existingZones.find((z) => {
      if (matchedIds.has(String(z._id))) return false;
      const sharesReport = (z.reportIds || []).some((id) => memberIdSet.has(String(id)));
      const dist = haversineKm(z.centroid.lat, z.centroid.lng, cl.centroid.lat, cl.centroid.lng);
      return sharesReport || (dist <= configDoc.clusterRadiusKm * 0.85 && z.primaryCategory === cl.primaryCategory);
    });

    if (!matchedZone) {
      const zoneCode = `ZONE-${String(zoneSeq).padStart(3, '0')}-${Date.now().toString().slice(-4)}`;
      zoneSeq += 1;
      matchedZone = new AffectedZone({
        zoneCode,
        name: cl.name,
        primaryCategory: cl.primaryCategory,
        centroid: cl.centroid,
        radiusMeters: cl.radiusMeters,
        reportIds: cl.members.map((m) => m._id),
        uniqueReportCount: cl.uniqueReportCount,
        duplicateReportCount: cl.duplicateReportCount,
        estimatedPeopleAffected: cl.estimatedPeopleAffected,
        accessibilityFlagCount: cl.accessibilityFlagCount,
        firstReportedAt: cl.firstReportedAt,
        lastReportedAt: cl.lastReportedAt,
        clusteringExplanation: cl.explanation
      });
      await matchedZone.save();
      matchedIds.add(String(matchedZone._id));
    } else {
      matchedIds.add(String(matchedZone._id));
      const reportIdsForZone = matchedZone.manuallyModified
        ? Array.from(new Set([...matchedZone.reportIds.map(String), ...cl.members.map((m) => String(m._id))]))
        : cl.members.map((m) => m._id);
      matchedZone.reportIds = reportIdsForZone;
      matchedZone.primaryCategory = cl.primaryCategory;
      matchedZone.centroid = cl.centroid;
      matchedZone.radiusMeters = cl.radiusMeters;
      matchedZone.uniqueReportCount = cl.uniqueReportCount;
      matchedZone.duplicateReportCount = cl.duplicateReportCount;
      matchedZone.estimatedPeopleAffected = cl.estimatedPeopleAffected;
      matchedZone.accessibilityFlagCount = cl.accessibilityFlagCount;
      matchedZone.lastReportedAt = cl.lastReportedAt;
      matchedZone.clusteringExplanation = cl.explanation;
      await matchedZone.save();
    }

    // Update each member report with cluster link & duplicate markers
    for (const member of cl.members) {
      const ann = cl.duplicateAnnotations.get(String(member._id));
      member.clusterId = matchedZone._id;
      member.isDuplicate = ann ? ann.isDuplicate : false;
      member.duplicateOf = ann && ann.duplicateOf ? ann.duplicateOf : null;
      member.duplicateReason = ann ? ann.duplicateReason : '';
      member.clusterAssignmentReason = `Assigned to ${matchedZone.zoneCode} (${cl.explanation})`;
      if (member.status === 'NEW') member.status = 'CLUSTERED';
      await member.save();
    }

    updatedZones.push(matchedZone);
  }

  // Clean up only truly obsolete unassigned, non-overridden zones
  const keepIds = Array.from(new Set([...matchedIds, ...preservedZoneIds]));
  await AffectedZone.deleteMany({
    _id: { $nin: keepIds },
    manuallyModified: false,
    'humanOverride.isOverridden': false,
    responseStatus: 'UNASSIGNED'
  });

  await AuditLog.create({
    actorRole: actor.role || 'System',
    actorName: actor.name || 'Auto-Clustering Engine',
    actionType: 'AUTO_CLUSTERING',
    targetType: 'AffectedZone',
    summary: `Clustered ${autoReports.length} report(s) into ${clusters.length} affected zone(s)`,
    explanation: `Radius=${configDoc.clusterRadiusKm}km, DuplicateRadius=${configDoc.duplicateDistanceKm}km, Window=${configDoc.duplicateTimeWindowMinutes}min`,
    wasHumanOverride: false
  });

  return updatedZones;
}

module.exports = {
  haversineKm,
  textSimilarity,
  clusterReportsPure,
  evaluateClusteringPrecision,
  reclusterActiveReports
};
