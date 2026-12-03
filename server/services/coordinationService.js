const AffectedZone = require('../models/AffectedZone');
const RescueTeam = require('../models/RescueTeam');
const SupplyItem = require('../models/SupplyItem');
const Report = require('../models/Report');
const AuditLog = require('../models/AuditLog');
const { haversineKm } = require('./clusteringService');
const { buildGoogleMapsLinks } = require('./externalServices');

const CATEGORY_TO_SPECIALIZATION = {
  flood: 'flood_water',
  fire: 'fire_hazmat',
  medical: 'medical_ems',
  trapped: 'search_rescue',
  landslide: 'engineering_clearance',
  structural: 'engineering_clearance',
  road_blocked: 'engineering_clearance',
  utility_outage: 'engineering_clearance',
  other: 'search_rescue'
};

function computeBearingDeg(lat1, lng1, lat2, lng2) {
  const y = Math.sin(((lng2 - lng1) * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.cos(((lng2 - lng1) * Math.PI) / 180);
  return (Math.round((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

function buildRouteWaypoints(fromLat, fromLng, toLat, toLng, steps = 8) {
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Slight deterministic curve to mimic street corridor routing
    const curve = Math.sin(t * Math.PI) * 0.0022;
    points.push({
      lat: Number((fromLat + (toLat - fromLat) * t + curve).toFixed(6)),
      lng: Number((fromLng + (toLng - fromLng) * t - curve * 0.6).toFixed(6))
    });
  }
  return points;
}

/**
 * Recommends available rescue teams for a zone with transparent suitability scores & explanations.
 */
async function recommendTeamsForZone(zoneId) {
  const zone = await AffectedZone.findById(zoneId);
  if (!zone) {
    const err = new Error('Affected zone not found');
    err.statusCode = 404;
    throw err;
  }

  const teams = await RescueTeam.find({ status: 'AVAILABLE' });
  const preferredSpec = CATEGORY_TO_SPECIALIZATION[zone.primaryCategory] || 'search_rescue';

  const ranked = teams.map((team) => {
    const distKm = haversineKm(
      team.currentLocation.lat,
      team.currentLocation.lng,
      zone.centroid.lat,
      zone.centroid.lng
    );
    const speed = team.currentLocation.speedKmph || 36;
    const etaMinutes = Math.max(2, Math.round((distKm / speed) * 60));
    const specMatch = team.specialization === preferredSpec;
    const proximityScore = Math.max(0, 60 - distKm * 4);
    const specScore = specMatch ? 40 : 15;
    const totalMatchScore = Math.round(proximityScore + specScore);
    const googleLinks = buildGoogleMapsLinks(
      team.currentLocation.lat,
      team.currentLocation.lng,
      zone.centroid.lat,
      zone.centroid.lng
    );

    return {
      teamId: team._id,
      teamCode: team.teamCode,
      name: team.name,
      specialization: team.specialization,
      personnelCount: team.personnelCount,
      distanceKm: Number(distKm.toFixed(2)),
      etaMinutes,
      specMatch,
      suitabilityScore: totalMatchScore,
      googleMapsDirectionsUrl: googleLinks.directionsUrl,
      explanation: `${specMatch ? 'Exact specialization match' : 'Cross-trained backup'} (${team.specialization}) • ${distKm.toFixed(2)} km away (~${etaMinutes} min ETA)`
    };
  }).sort((a, b) => b.suitabilityScore - a.suitabilityScore);

  return { zone, recommendations: ranked };
}

/**
 * Dispatches a rescue team and optional supply allocations to an affected zone.
 * Records whether the coordinator accepted the top recommendation or chose a manual override.
 */
async function dispatchTeamToZone({ zoneId, teamId, supplyAllocations = [], actorName = 'Coordinator', overrideNote = '' }) {
  const zone = await AffectedZone.findById(zoneId);
  const team = await RescueTeam.findById(teamId);
  if (!zone || !team) {
    const err = new Error('Zone or Rescue Team not found');
    err.statusCode = 404;
    throw err;
  }
  if (team.status !== 'AVAILABLE' && String(team.assignedZoneId) !== String(zone._id)) {
    const err = new Error(`Team ${team.teamCode} is currently ${team.status}`);
    err.statusCode = 409;
    throw err;
  }

  const { recommendations } = await recommendTeamsForZone(zoneId);
  const topRec = recommendations[0];
  const wasManualOverride = Boolean(topRec && String(topRec.teamId) !== String(team._id));

  // Allocate supplies safely
  const carried = [];
  for (const alloc of supplyAllocations) {
    const qty = Math.max(0, Number(alloc.quantity) || 0);
    if (qty <= 0) continue;
    const item = await SupplyItem.findById(alloc.supplyId);
    if (item && item.quantityAvailable >= qty) {
      item.quantityAvailable -= qty;
      item.quantityAllocated += qty;
      await item.save();
      carried.push({ itemName: item.name, quantity: qty, unit: item.unit });
    }
  }

  const distKm = haversineKm(team.currentLocation.lat, team.currentLocation.lng, zone.centroid.lat, zone.centroid.lng);
  const etaMinutes = Math.max(2, Math.round((distKm / (team.currentLocation.speedKmph || 36)) * 60));
  const waypoints = buildRouteWaypoints(team.currentLocation.lat, team.currentLocation.lng, zone.centroid.lat, zone.centroid.lng);

  team.status = 'EN_ROUTE';
  team.assignedZoneId = zone._id;
  team.targetLocation = {
    lat: zone.centroid.lat,
    lng: zone.centroid.lng,
    zoneName: zone.name
  };
  team.routeWaypoints = waypoints;
  team.progressPercent = 8;
  team.distanceRemainingKm = Number(distKm.toFixed(2));
  team.etaMinutes = etaMinutes;
  team.currentLocation.headingDeg = computeBearingDeg(team.currentLocation.lat, team.currentLocation.lng, zone.centroid.lat, zone.centroid.lng);
  team.currentLocation.updatedAt = new Date();
  if (carried.length > 0) team.carriedSupplies = carried;
  team.assignedBy = actorName;
  team.wasManualOverride = wasManualOverride;
  team.assignmentExplanation = wasManualOverride
    ? `Coordinator manually selected ${team.teamCode} over ${topRec.teamCode}: ${overrideNote || 'Coordinator tactical judgment'}`
    : `Accepted top CrisisWeave recommendation (${topRec ? topRec.explanation : 'Nearest available unit'})`;
  await team.save();

  if (!zone.assignedTeamIds.some((id) => String(id) === String(team._id))) {
    zone.assignedTeamIds.push(team._id);
  }
  zone.responseStatus = 'RESCUE_EN_ROUTE';
  zone.dispatchedAt = zone.dispatchedAt || new Date();
  await zone.save();

  await Report.updateMany({ _id: { $in: zone.reportIds }, status: { $ne: 'RESOLVED' } }, { $set: { status: 'DISPATCHED' } });

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: 'TEAM_DISPATCHED',
    targetType: 'AffectedZone',
    targetId: zone.zoneCode,
    summary: `Dispatched ${team.teamCode} (${team.name}) to ${zone.zoneCode} (ETA ${etaMinutes}m)`,
    explanation: team.assignmentExplanation,
    wasHumanOverride: wasManualOverride,
    newValue: { teamCode: team.teamCode, carriedSupplies: carried }
  });

  return { zone, team };
}

/**
 * Advances GPS tracking telemetry along route waypoints for all EN_ROUTE teams.
 */
async function advanceLiveTrackingStep() {
  const movingTeams = await RescueTeam.find({ status: 'EN_ROUTE' });
  const updated = [];

  for (const team of movingTeams) {
    const nextProgress = Math.min(100, (team.progressPercent || 0) + 18);
    const waypoints = team.routeWaypoints || [];
    if (waypoints.length > 0) {
      const idx = Math.min(waypoints.length - 1, Math.floor((nextProgress / 100) * (waypoints.length - 1)));
      const pt = waypoints[idx];
      team.currentLocation.lat = pt.lat;
      team.currentLocation.lng = pt.lng;
      team.currentLocation.updatedAt = new Date();
    }

    if (team.targetLocation && Number.isFinite(team.targetLocation.lat)) {
      const remKm = haversineKm(team.currentLocation.lat, team.currentLocation.lng, team.targetLocation.lat, team.targetLocation.lng);
      team.distanceRemainingKm = Number(remKm.toFixed(2));
      team.etaMinutes = nextProgress >= 100 ? 0 : Math.max(1, Math.round((remKm / (team.currentLocation.speedKmph || 36)) * 60));
    }

    team.progressPercent = nextProgress;
    if (nextProgress >= 100) {
      team.status = 'ON_SITE';
      if (team.assignedZoneId) {
        await AffectedZone.findByIdAndUpdate(team.assignedZoneId, { responseStatus: 'ON_SITE' });
      }
    }
    await team.save();
    updated.push(team);
  }

  return updated;
}

async function updateTeamStatus(teamId, newStatus, actorName = 'Coordinator') {
  const team = await RescueTeam.findById(teamId);
  if (!team) {
    const err = new Error('Rescue team not found');
    err.statusCode = 404;
    throw err;
  }

  const prevStatus = team.status;
  team.status = newStatus;

  if (newStatus === 'AVAILABLE') {
    if (team.assignedZoneId) {
      await AffectedZone.findByIdAndUpdate(team.assignedZoneId, {
        responseStatus: 'RESOLVED',
        resolvedAt: new Date()
      });
      await Report.updateMany({ clusterId: team.assignedZoneId }, { $set: { status: 'RESOLVED' } });
    }
    team.assignedZoneId = null;
    team.targetLocation = { lat: null, lng: null, zoneName: '' };
    team.routeWaypoints = [];
    team.progressPercent = 0;
    team.etaMinutes = 0;
    team.distanceRemainingKm = 0;
    team.currentLocation.lat = team.baseLocation.lat;
    team.currentLocation.lng = team.baseLocation.lng;
    team.carriedSupplies = [];
  } else if (newStatus === 'ON_SITE' && team.assignedZoneId) {
    team.progressPercent = 100;
    team.etaMinutes = 0;
    await AffectedZone.findByIdAndUpdate(team.assignedZoneId, { responseStatus: 'ON_SITE' });
  }

  await team.save();

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: 'TEAM_STATUS_UPDATED',
    targetType: 'RescueTeam',
    targetId: team.teamCode,
    summary: `Updated ${team.teamCode} status: ${prevStatus} -> ${newStatus}`,
    wasHumanOverride: true
  });

  return team;
}

module.exports = {
  recommendTeamsForZone,
  dispatchTeamToZone,
  advanceLiveTrackingStep,
  updateTeamStatus
};
