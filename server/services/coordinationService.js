const AffectedZone = require('../models/AffectedZone');
const RescueTeam = require('../models/RescueTeam');
const SupplyItem = require('../models/SupplyItem');
const Report = require('../models/Report');
const AuditLog = require('../models/AuditLog');
const { haversineKm } = require('./clusteringService');
const { buildGoogleMapsLinks } = require('./externalServices');
const {
  calculateRoutes,
  computeBearingDeg,
  interpolateAlongRoute
} = require('./routingService');
const { emitEvent } = require('../socket');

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

let simulationTicker = null;
let tickerBusy = false;

function enrichTeamPayload(teamDoc) {
  if (!teamDoc) return null;
  const obj = typeof teamDoc.toObject === 'function' ? teamDoc.toObject({ virtuals: true }) : { ...teamDoc };
  obj.statusLabel = RescueTeam.getTeamStatusLabel(obj.status);
  obj.googleMapsLinks = buildGoogleMapsLinks(
    obj.currentLocation?.lat,
    obj.currentLocation?.lng,
    obj.targetLocation?.lat ?? obj.currentLocation?.lat,
    obj.targetLocation?.lng ?? obj.currentLocation?.lng
  );
  return obj;
}

function computeEtaFromDistance(distanceKm, speedKmph = 36) {
  const safeDist = Math.max(0, Number(distanceKm) || 0);
  const safeSpeed = Math.max(10, Number(speedKmph) || 36);
  if (safeDist <= 0.02) {
    return { etaMinutes: 0, etaSeconds: 0 };
  }
  const totalSeconds = Math.max(10, Math.round((safeDist / safeSpeed) * 3600));
  return {
    etaMinutes: Math.max(1, Math.round(totalSeconds / 60)),
    etaSeconds: totalSeconds
  };
}

/**
 * Recommends available rescue teams for a zone or emergency location with transparent suitability scores.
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
 * Assigns or dispatches a rescue team to an AffectedZone or specific Report.
 * Calculates OSRM road route + alternative routes and persists everything to MongoDB.
 */
async function assignTeamToEmergency({
  zoneId = null,
  reportId = null,
  teamId,
  routeIndex = 0,
  initialStatus = 'ASSIGNED',
  trackingMode = 'SIMULATED',
  simulationSpeed = 1,
  supplyAllocations = [],
  actorName = 'Coordinator',
  overrideNote = ''
}) {
  let zone = zoneId ? await AffectedZone.findById(zoneId) : null;
  let report = reportId ? await Report.findById(reportId) : null;

  if (!zone && report && report.clusterId) {
    zone = await AffectedZone.findById(report.clusterId);
  }
  if (!zone && !report) {
    const err = new Error('Target emergency zone or report not found');
    err.statusCode = 404;
    throw err;
  }

  const team = await RescueTeam.findById(teamId);
  if (!team) {
    const err = new Error('Rescue Team not found');
    err.statusCode = 404;
    throw err;
  }

  const isSameZone = zone && team.assignedZoneId && String(team.assignedZoneId) === String(zone._id);
  const isSameReport = report && team.assignedReportId && String(team.assignedReportId) === String(report._id);
  const isFree = team.status === 'AVAILABLE' || team.status === 'MISSION_COMPLETED';
  if (!isFree && !isSameZone && !isSameReport) {
    const err = new Error(`Team ${team.teamCode} is currently ${RescueTeam.getTeamStatusLabel(team.status)}`);
    err.statusCode = 409;
    throw err;
  }

  // Resolve target coordinates & incident summary
  const targetLat = report?.location?.lat ?? zone.centroid.lat;
  const targetLng = report?.location?.lng ?? zone.centroid.lng;
  const targetName = report
    ? `${report.reportCode}: ${report.location?.address || zone?.name || 'Incident Site'}`
    : `${zone.zoneCode}: ${zone.name}`;

  let wasManualOverride = false;
  let topRec = null;
  if (zone) {
    const { recommendations } = await recommendTeamsForZone(zone._id);
    topRec = recommendations[0] || null;
    wasManualOverride = Boolean(topRec && String(topRec.teamId) !== String(team._id));
  }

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

  // Reset team to base if previous mission was completed
  if (team.status === 'MISSION_COMPLETED') {
    team.currentLocation.lat = team.baseLocation.lat;
    team.currentLocation.lng = team.baseLocation.lng;
  }

  const speedKmph = team.currentLocation.speedKmph || 36;
  const routingResult = await calculateRoutes(
    team.currentLocation.lat,
    team.currentLocation.lng,
    targetLat,
    targetLng,
    speedKmph
  );

  const chosenIdx = Math.max(0, Math.min(routingResult.routes.length - 1, Number(routeIndex) || 0));
  const selectedRoute = routingResult.routes[chosenIdx] || routingResult.primaryRoute;
  const { etaMinutes, etaSeconds } = computeEtaFromDistance(selectedRoute.distanceKm, speedKmph);

  // Check if linked report has an audio recording
  let linkedReport = report;
  if (!linkedReport && zone && Array.isArray(zone.reportIds) && zone.reportIds.length > 0) {
    linkedReport = await Report.findOne({ _id: { $in: zone.reportIds } }).sort({ reportedAt: -1 });
  }

  team.status = initialStatus;
  team.trackingMode = trackingMode === 'REAL_GPS' ? 'REAL_GPS' : 'SIMULATED';
  team.simulationState = initialStatus === 'EN_ROUTE' && team.trackingMode === 'SIMULATED' ? 'RUNNING' : 'IDLE';
  team.simulationSpeed = Math.max(0.5, Math.min(10, Number(simulationSpeed) || 1));
  team.assignedZoneId = zone ? zone._id : null;
  team.assignedReportId = linkedReport ? linkedReport._id : null;
  team.startLocation = {
    name: team.baseLocation?.name || 'Dispatch Origin',
    lat: team.currentLocation.lat,
    lng: team.currentLocation.lng
  };
  team.targetLocation = {
    lat: targetLat,
    lng: targetLng,
    zoneName: targetName
  };
  team.incidentDetails = {
    title: targetName,
    category: linkedReport?.category || zone?.primaryCategory || 'emergency',
    severity: zone?.effectiveUrgencyLevel || (linkedReport ? `Level ${linkedReport.severityReported}/5` : 'HIGH'),
    description: linkedReport?.description || zone?.clusteringExplanation || 'Citizen emergency reported',
    address: linkedReport?.location?.address || zone?.name || '',
    affectedPeople: linkedReport?.affectedPeopleCount || zone?.estimatedPeopleAffected || 1,
    reportCode: linkedReport?.reportCode || '',
    hasAudioRecording: Boolean(linkedReport?.voiceRecording?.hasAudio)
  };
  team.selectedRouteIndex = chosenIdx;
  team.routeDistanceKm = selectedRoute.distanceKm;
  team.routeDurationMinutes = selectedRoute.durationMinutes || etaMinutes;
  team.routeProvider = selectedRoute.provider || routingResult.provider;
  team.routeSummary = selectedRoute.summary || '';
  team.routeIsFallback = Boolean(selectedRoute.isFallback);
  team.routeWaypoints = selectedRoute.waypoints;
  team.alternativeRoutes = routingResult.routes;
  team.progressPercent = initialStatus === 'EN_ROUTE' ? 8 : 0;
  team.distanceRemainingKm = selectedRoute.distanceKm;
  team.etaMinutes = selectedRoute.durationMinutes || etaMinutes;
  team.etaSeconds = etaSeconds;
  team.arrivedAt = null;
  team.completedAt = null;
  team.currentLocation.headingDeg = computeBearingDeg(
    team.currentLocation.lat,
    team.currentLocation.lng,
    targetLat,
    targetLng
  );
  team.currentLocation.updatedAt = new Date();
  if (carried.length > 0) team.carriedSupplies = carried;
  team.assignedBy = actorName;
  team.wasManualOverride = wasManualOverride;
  team.assignmentExplanation = wasManualOverride && topRec
    ? `Coordinator manually selected ${team.teamCode} over ${topRec.teamCode}: ${overrideNote || 'Coordinator tactical judgment'}`
    : `Assigned ${team.teamCode} via ${selectedRoute.isFallback ? 'Fallback Road Corridor' : 'OSRM Road Routing'} (${selectedRoute.distanceKm} km, ~${team.etaMinutes} min)`;

  await team.save();

  if (zone) {
    if (!zone.assignedTeamIds.some((id) => String(id) === String(team._id))) {
      zone.assignedTeamIds.push(team._id);
    }
    zone.responseStatus = initialStatus === 'EN_ROUTE' ? 'RESCUE_EN_ROUTE' : 'TEAM_ASSIGNED';
    zone.dispatchedAt = zone.dispatchedAt || new Date();
    await zone.save();

    await Report.updateMany(
      { _id: { $in: zone.reportIds }, status: { $ne: 'RESOLVED' } },
      { $set: { status: 'DISPATCHED' } }
    );
  } else if (linkedReport) {
    linkedReport.status = 'DISPATCHED';
    await linkedReport.save();
  }

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: 'TEAM_DISPATCHED',
    targetType: zone ? 'AffectedZone' : 'Report',
    targetId: zone ? zone.zoneCode : (linkedReport?.reportCode || team.teamCode),
    summary: `Assigned ${team.teamCode} (${team.name}) to ${targetName} (${selectedRoute.distanceKm} km, ETA ${team.etaMinutes}m)`,
    explanation: team.assignmentExplanation,
    wasHumanOverride: wasManualOverride,
    newValue: {
      teamCode: team.teamCode,
      status: team.status,
      routeProvider: team.routeProvider,
      carriedSupplies: carried
    }
  });

  if (team.simulationState === 'RUNNING') {
    ensureSimulationTicker();
  }

  const enriched = enrichTeamPayload(team);
  emitEvent('team:assigned', { team: enriched, routingWarning: routingResult.warning });

  return {
    zone,
    report: linkedReport,
    team: enriched,
    routingWarning: routingResult.warning
  };
}

/**
 * Legacy-compatible dispatch wrapper used by existing dashboard & integration test.
 */
async function dispatchTeamToZone({ zoneId, teamId, supplyAllocations = [], actorName = 'Coordinator', overrideNote = '' }) {
  return assignTeamToEmergency({
    zoneId,
    teamId,
    initialStatus: 'EN_ROUTE',
    trackingMode: 'SIMULATED',
    supplyAllocations,
    actorName,
    overrideNote
  });
}

/**
 * Switches a team's active route to one of its OSRM alternative routes.
 */
async function selectAlternativeRoute(teamId, routeIndex, actorName = 'Coordinator') {
  const team = await RescueTeam.findById(teamId);
  if (!team) {
    const err = new Error('Rescue team not found');
    err.statusCode = 404;
    throw err;
  }

  const routes = team.alternativeRoutes || [];
  const idx = Number(routeIndex);
  const chosen = routes.find((r) => r.index === idx) || routes[idx];
  if (!chosen || !Array.isArray(chosen.waypoints) || chosen.waypoints.length < 2) {
    const err = new Error('Selected alternative route not found');
    err.statusCode = 404;
    throw err;
  }

  team.selectedRouteIndex = chosen.index;
  team.routeWaypoints = chosen.waypoints;
  team.routeDistanceKm = chosen.distanceKm;
  team.routeDurationMinutes = chosen.durationMinutes;
  team.routeSummary = chosen.summary;
  team.routeProvider = chosen.provider;
  team.routeIsFallback = Boolean(chosen.isFallback);

  const frac = Math.max(0, Math.min(1, (team.progressPercent || 0) / 100));
  const interp = interpolateAlongRoute(chosen.waypoints, frac);
  if (interp) {
    team.currentLocation.lat = interp.lat;
    team.currentLocation.lng = interp.lng;
    team.currentLocation.headingDeg = interp.headingDeg;
    team.currentLocation.updatedAt = new Date();
    team.distanceRemainingKm = interp.remainingKm;
    const { etaMinutes, etaSeconds } = computeEtaFromDistance(interp.remainingKm, team.currentLocation.speedKmph);
    team.etaMinutes = etaMinutes;
    team.etaSeconds = etaSeconds;
  }

  await team.save();

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: 'ROUTE_CHANGED',
    targetType: 'RescueTeam',
    targetId: team.teamCode,
    summary: `Switched ${team.teamCode} to Route #${chosen.index + 1}: ${chosen.summary} (${chosen.distanceKm} km)`,
    wasHumanOverride: true
  });

  const enriched = enrichTeamPayload(team);
  emitEvent('team:route_selected', { team: enriched });
  return enriched;
}

/**
 * Advances simulation/telemetry one step for moving teams.
 * - When called with `onlyRunning: true`, advances teams whose simulationState === 'RUNNING'.
 * - When called manually (`onlyRunning: false`), advances all EN_ROUTE / RUNNING simulated teams.
 */
async function advanceLiveTrackingStep({ onlyRunning = false, stepPercentOverride = null } = {}) {
  const query = onlyRunning
    ? { trackingMode: 'SIMULATED', simulationState: 'RUNNING', status: { $in: ['EN_ROUTE', 'ON_THE_WAY', 'ASSIGNED', 'DISPATCHED'] } }
    : { trackingMode: { $ne: 'REAL_GPS' }, status: { $in: ['EN_ROUTE', 'ON_THE_WAY'] } };

  const movingTeams = await RescueTeam.find(query);
  const updated = [];

  for (const team of movingTeams) {
    const waypoints = team.routeWaypoints || [];
    const baseDuration = Math.max(1, team.routeDurationMinutes || 6);
    const speedMult = Math.max(0.5, Math.min(10, team.simulationSpeed || 1));
    const autoStepPct = Math.max(1.8, Math.min(9, (100 / Math.max(18, baseDuration * 4)) * speedMult));
    const increment = stepPercentOverride !== null ? stepPercentOverride : (onlyRunning ? autoStepPct : 18);

    const nextProgress = Math.min(100, Number(((team.progressPercent || 0) + increment).toFixed(2)));
    team.progressPercent = nextProgress;
    team.status = 'EN_ROUTE';

    if (waypoints.length >= 2) {
      const interp = interpolateAlongRoute(waypoints, nextProgress / 100);
      if (interp) {
        team.currentLocation.lat = interp.lat;
        team.currentLocation.lng = interp.lng;
        team.currentLocation.headingDeg = interp.headingDeg;
        team.currentLocation.updatedAt = new Date();
        team.distanceRemainingKm = interp.remainingKm;
        const { etaMinutes, etaSeconds } = computeEtaFromDistance(interp.remainingKm, team.currentLocation.speedKmph);
        team.etaMinutes = nextProgress >= 100 ? 0 : etaMinutes;
        team.etaSeconds = nextProgress >= 100 ? 0 : etaSeconds;
      }
    } else if (team.targetLocation && Number.isFinite(team.targetLocation.lat)) {
      const remKm = haversineKm(team.currentLocation.lat, team.currentLocation.lng, team.targetLocation.lat, team.targetLocation.lng);
      team.distanceRemainingKm = Number(remKm.toFixed(2));
      const { etaMinutes, etaSeconds } = computeEtaFromDistance(remKm, team.currentLocation.speedKmph);
      team.etaMinutes = nextProgress >= 100 ? 0 : etaMinutes;
      team.etaSeconds = nextProgress >= 100 ? 0 : etaSeconds;
    }

    let arrivedNow = false;
    if (nextProgress >= 100) {
      team.status = 'ARRIVED';
      team.simulationState = 'COMPLETED';
      team.distanceRemainingKm = 0;
      team.etaMinutes = 0;
      team.etaSeconds = 0;
      team.arrivedAt = team.arrivedAt || new Date();
      arrivedNow = true;
      if (team.assignedZoneId) {
        await AffectedZone.findByIdAndUpdate(team.assignedZoneId, { responseStatus: 'ON_SITE' });
      }
    }

    await team.save();
    const enriched = enrichTeamPayload(team);
    updated.push(enriched);

    emitEvent('team:location_updated', { team: enriched });
    if (arrivedNow) {
      emitEvent('team:status_changed', { team: enriched, previousStatus: 'EN_ROUTE' });
    }
  }

  return updated;
}

function ensureSimulationTicker() {
  if (simulationTicker) return;
  simulationTicker = setInterval(async () => {
    if (tickerBusy) return;
    tickerBusy = true;
    try {
      const activeCount = await RescueTeam.countDocuments({
        trackingMode: 'SIMULATED',
        simulationState: 'RUNNING'
      });
      if (activeCount === 0) {
        stopSimulationTicker();
        return;
      }
      await advanceLiveTrackingStep({ onlyRunning: true });
    } catch (_) {
      // Keep ticker resilient across transient DB/socket issues
    } finally {
      tickerBusy = false;
    }
  }, 1000);

  if (typeof simulationTicker.unref === 'function') {
    simulationTicker.unref();
  }
}

function stopSimulationTicker() {
  if (simulationTicker) {
    clearInterval(simulationTicker);
    simulationTicker = null;
  }
}

/**
 * Controls simulation playback for a specific rescue team: start | pause | resume | reset.
 */
async function controlTeamSimulation(teamId, action, { speed = null, actorName = 'Coordinator' } = {}) {
  const team = await RescueTeam.findById(teamId);
  if (!team) {
    const err = new Error('Rescue team not found');
    err.statusCode = 404;
    throw err;
  }
  if (!team.targetLocation || !Number.isFinite(team.targetLocation.lat)) {
    const err = new Error(`Team ${team.teamCode} has no assigned emergency route yet.`);
    err.statusCode = 400;
    throw err;
  }

  if (speed !== null && Number.isFinite(Number(speed))) {
    team.simulationSpeed = Math.max(0.5, Math.min(10, Number(speed)));
  }

  const act = String(action || '').toLowerCase();
  if (act === 'start') {
    team.trackingMode = 'SIMULATED';
    if (team.progressPercent >= 100 || team.status === 'ARRIVED' || team.status === 'ON_SITE') {
      const origin = team.startLocation?.lat ? team.startLocation : team.baseLocation;
      team.currentLocation.lat = origin.lat;
      team.currentLocation.lng = origin.lng;
      team.progressPercent = 0;
      team.arrivedAt = null;
    }
    team.status = 'EN_ROUTE';
    team.simulationState = 'RUNNING';
    if (team.assignedZoneId) {
      await AffectedZone.findByIdAndUpdate(team.assignedZoneId, { responseStatus: 'RESCUE_EN_ROUTE' });
    }
  } else if (act === 'pause') {
    team.simulationState = 'PAUSED';
  } else if (act === 'resume') {
    team.trackingMode = 'SIMULATED';
    if (team.progressPercent < 100) {
      team.status = 'EN_ROUTE';
      team.simulationState = 'RUNNING';
    }
  } else if (act === 'reset') {
    const origin = team.startLocation?.lat ? team.startLocation : team.baseLocation;
    team.trackingMode = 'SIMULATED';
    team.simulationState = 'IDLE';
    team.status = 'ASSIGNED';
    team.progressPercent = 0;
    team.arrivedAt = null;
    team.currentLocation.lat = origin.lat;
    team.currentLocation.lng = origin.lng;
    team.currentLocation.headingDeg = computeBearingDeg(origin.lat, origin.lng, team.targetLocation.lat, team.targetLocation.lng);
    team.currentLocation.updatedAt = new Date();
    team.distanceRemainingKm = team.routeDistanceKm || Number(haversineKm(origin.lat, origin.lng, team.targetLocation.lat, team.targetLocation.lng).toFixed(2));
    const { etaMinutes, etaSeconds } = computeEtaFromDistance(team.distanceRemainingKm, team.currentLocation.speedKmph);
    team.etaMinutes = team.routeDurationMinutes || etaMinutes;
    team.etaSeconds = etaSeconds;
    if (team.assignedZoneId) {
      await AffectedZone.findByIdAndUpdate(team.assignedZoneId, { responseStatus: 'TEAM_ASSIGNED' });
    }
  } else if (act !== 'speed') {
    const err = new Error(`Unsupported simulation action: ${action}`);
    err.statusCode = 400;
    throw err;
  }

  await team.save();
  if (team.simulationState === 'RUNNING') {
    ensureSimulationTicker();
  }

  const enriched = enrichTeamPayload(team);
  emitEvent('simulation:state', { team: enriched, action: act, actorName });
  emitEvent('team:location_updated', { team: enriched });
  emitEvent('team:status_changed', { team: enriched });
  return enriched;
}

/**
 * Updates a team's live coordinates from real Browser Geolocation (clearly separated from simulation).
 */
async function updateTeamRealGps(teamId, { lat, lng, accuracyMeters = null, speedKmph = null, headingDeg = null, fallbackReason = '' }) {
  const team = await RescueTeam.findById(teamId);
  if (!team) {
    const err = new Error('Rescue team not found');
    err.statusCode = 404;
    throw err;
  }

  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    const err = new Error('Valid GPS latitude and longitude are required.');
    err.statusCode = 400;
    throw err;
  }

  team.trackingMode = 'REAL_GPS';
  team.simulationState = 'IDLE';
  team.currentLocation.lat = Number(nLat.toFixed(6));
  team.currentLocation.lng = Number(nLng.toFixed(6));
  if (Number.isFinite(Number(headingDeg))) {
    team.currentLocation.headingDeg = Number(headingDeg);
  }
  if (Number.isFinite(Number(speedKmph)) && Number(speedKmph) > 0) {
    team.currentLocation.speedKmph = Number(speedKmph);
  }
  team.currentLocation.updatedAt = new Date();
  team.gpsTelemetry = {
    accuracyMeters: Number.isFinite(Number(accuracyMeters)) ? Number(accuracyMeters) : null,
    lastGpsTimestamp: new Date(),
    permissionGranted: true,
    fallbackReason: fallbackReason || ''
  };

  if (team.targetLocation && Number.isFinite(team.targetLocation.lat)) {
    const remKm = haversineKm(nLat, nLng, team.targetLocation.lat, team.targetLocation.lng);
    team.distanceRemainingKm = Number(remKm.toFixed(2));
    const totalKm = Math.max(remKm, team.routeDistanceKm || remKm || 0.1);
    team.progressPercent = Math.min(100, Math.max(0, Math.round(((totalKm - remKm) / totalKm) * 100)));

    if (remKm <= 0.06) {
      team.status = 'ARRIVED';
      team.etaMinutes = 0;
      team.etaSeconds = 0;
      team.distanceRemainingKm = 0;
      team.progressPercent = 100;
      team.arrivedAt = team.arrivedAt || new Date();
    } else {
      if (team.status === 'ASSIGNED' || team.status === 'DISPATCHED') {
        team.status = 'EN_ROUTE';
      }
      const { etaMinutes, etaSeconds } = computeEtaFromDistance(remKm, team.currentLocation.speedKmph);
      team.etaMinutes = etaMinutes;
      team.etaSeconds = etaSeconds;
    }
  }

  await team.save();
  const enriched = enrichTeamPayload(team);
  emitEvent('team:location_updated', { team: enriched });
  return enriched;
}

/**
 * Switches tracking mode between SIMULATED and REAL_GPS (for graceful GPS fallback logging).
 */
async function setTeamTrackingMode(teamId, trackingMode, fallbackReason = '', actorName = 'Coordinator') {
  const team = await RescueTeam.findById(teamId);
  if (!team) {
    const err = new Error('Rescue team not found');
    err.statusCode = 404;
    throw err;
  }

  team.trackingMode = trackingMode === 'REAL_GPS' ? 'REAL_GPS' : 'SIMULATED';
  if (team.trackingMode === 'REAL_GPS') {
    team.simulationState = 'IDLE';
  }
  team.gpsTelemetry = {
    ...(team.gpsTelemetry || {}),
    permissionGranted: team.trackingMode === 'REAL_GPS',
    fallbackReason: fallbackReason || ''
  };
  await team.save();

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: 'GPS_MODE_CHANGED',
    targetType: 'RescueTeam',
    targetId: team.teamCode,
    summary: `Set ${team.teamCode} tracking mode to ${team.trackingMode}${fallbackReason ? ` (${fallbackReason})` : ''}`
  });

  const enriched = enrichTeamPayload(team);
  emitEvent('team:location_updated', { team: enriched });
  return enriched;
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
    if (team.assignedReportId) {
      await Report.findByIdAndUpdate(team.assignedReportId, { status: 'RESOLVED' });
    }
    team.assignedZoneId = null;
    team.assignedReportId = null;
    team.incidentDetails = {
      title: '',
      category: '',
      severity: '',
      description: '',
      address: '',
      affectedPeople: 0,
      reportCode: '',
      hasAudioRecording: false
    };
    team.targetLocation = { lat: null, lng: null, zoneName: '' };
    team.startLocation = { lat: null, lng: null, name: '' };
    team.routeWaypoints = [];
    team.alternativeRoutes = [];
    team.selectedRouteIndex = 0;
    team.routeDistanceKm = 0;
    team.routeDurationMinutes = 0;
    team.routeSummary = '';
    team.progressPercent = 0;
    team.etaMinutes = 0;
    team.etaSeconds = 0;
    team.distanceRemainingKm = 0;
    team.simulationState = 'IDLE';
    team.trackingMode = 'SIMULATED';
    team.arrivedAt = null;
    team.completedAt = null;
    team.currentLocation.lat = team.baseLocation.lat;
    team.currentLocation.lng = team.baseLocation.lng;
    team.carriedSupplies = [];
  } else if ((newStatus === 'ARRIVED' || newStatus === 'ON_SITE') && team.targetLocation?.lat) {
    team.progressPercent = 100;
    team.etaMinutes = 0;
    team.etaSeconds = 0;
    team.distanceRemainingKm = 0;
    team.simulationState = 'COMPLETED';
    team.arrivedAt = team.arrivedAt || new Date();
    team.currentLocation.lat = team.targetLocation.lat;
    team.currentLocation.lng = team.targetLocation.lng;
    if (team.assignedZoneId) {
      await AffectedZone.findByIdAndUpdate(team.assignedZoneId, { responseStatus: 'ON_SITE' });
    }
  } else if (newStatus === 'MISSION_COMPLETED') {
    team.simulationState = 'COMPLETED';
    team.progressPercent = 100;
    team.etaMinutes = 0;
    team.etaSeconds = 0;
    team.distanceRemainingKm = 0;
    team.completedAt = new Date();
    if (team.assignedZoneId) {
      await AffectedZone.findByIdAndUpdate(team.assignedZoneId, {
        responseStatus: 'RESOLVED',
        resolvedAt: new Date()
      });
      await Report.updateMany({ clusterId: team.assignedZoneId }, { $set: { status: 'RESOLVED' } });
    }
    if (team.assignedReportId) {
      await Report.findByIdAndUpdate(team.assignedReportId, { status: 'RESOLVED' });
    }
  }

  await team.save();

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: newStatus === 'MISSION_COMPLETED' ? 'MISSION_COMPLETED' : 'TEAM_STATUS_UPDATED',
    targetType: 'RescueTeam',
    targetId: team.teamCode,
    summary: `Updated ${team.teamCode} status: ${RescueTeam.getTeamStatusLabel(prevStatus)} -> ${RescueTeam.getTeamStatusLabel(newStatus)}`,
    wasHumanOverride: true
  });

  const enriched = enrichTeamPayload(team);
  emitEvent('team:status_changed', { team: enriched, previousStatus: prevStatus });
  emitEvent('team:location_updated', { team: enriched });
  return enriched;
}

module.exports = {
  recommendTeamsForZone,
  assignTeamToEmergency,
  dispatchTeamToZone,
  selectAlternativeRoute,
  advanceLiveTrackingStep,
  controlTeamSimulation,
  updateTeamRealGps,
  setTeamTrackingMode,
  updateTeamStatus,
  ensureSimulationTicker,
  stopSimulationTicker,
  enrichTeamPayload
};
