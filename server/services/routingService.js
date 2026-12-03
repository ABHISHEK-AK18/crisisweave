const { haversineKm } = require('./clusteringService');

const OSRM_BASE_URL = process.env.OSRM_BASE_URL || 'https://router.project-osrm.org';

/**
 * Computes compass bearing in degrees [0..359] from point A to point B.
 */
function computeBearingDeg(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (Math.round((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
}

/**
 * Computes total polyline distance in kilometers across an ordered array of {lat, lng}.
 */
function computePolylineDistanceKm(waypoints = []) {
  if (!Array.isArray(waypoints) || waypoints.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < waypoints.length; i++) {
    total += haversineKm(
      waypoints[i - 1].lat,
      waypoints[i - 1].lng,
      waypoints[i].lat,
      waypoints[i].lng
    );
  }
  return Number(total.toFixed(3));
}

/**
 * Interpolates a smooth position, bearing, and remaining distance along a polyline
 * for a given progress fraction in [0, 1].
 */
function interpolateAlongRoute(waypoints = [], fraction = 0) {
  if (!Array.isArray(waypoints) || waypoints.length === 0) {
    return null;
  }
  if (waypoints.length === 1) {
    return {
      lat: waypoints[0].lat,
      lng: waypoints[0].lng,
      headingDeg: 0,
      remainingKm: 0,
      traveledKm: 0,
      totalKm: 0
    };
  }

  const clamped = Math.max(0, Math.min(1, fraction));
  const segLengths = [];
  let totalKm = 0;
  for (let i = 1; i < waypoints.length; i++) {
    const d = haversineKm(waypoints[i - 1].lat, waypoints[i - 1].lng, waypoints[i].lat, waypoints[i].lng);
    segLengths.push(d);
    totalKm += d;
  }

  if (totalKm <= 0.0001) {
    const last = waypoints[waypoints.length - 1];
    return {
      lat: last.lat,
      lng: last.lng,
      headingDeg: 0,
      remainingKm: 0,
      traveledKm: 0,
      totalKm: 0
    };
  }

  const targetDist = totalKm * clamped;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i++) {
    const segLen = segLengths[i];
    if (acc + segLen >= targetDist || i === segLengths.length - 1) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      const localT = segLen > 0 ? Math.max(0, Math.min(1, (targetDist - acc) / segLen)) : 1;
      const lat = Number((a.lat + (b.lat - a.lat) * localT).toFixed(6));
      const lng = Number((a.lng + (b.lng - a.lng) * localT).toFixed(6));
      return {
        lat,
        lng,
        headingDeg: computeBearingDeg(a.lat, a.lng, b.lat, b.lng),
        remainingKm: Number(Math.max(0, totalKm - targetDist).toFixed(2)),
        traveledKm: Number(targetDist.toFixed(2)),
        totalKm: Number(totalKm.toFixed(2))
      };
    }
    acc += segLen;
  }

  const last = waypoints[waypoints.length - 1];
  return {
    lat: last.lat,
    lng: last.lng,
    headingDeg: 0,
    remainingKm: 0,
    traveledKm: Number(totalKm.toFixed(2)),
    totalKm: Number(totalKm.toFixed(2))
  };
}

/**
 * Generates deterministic multi-segment fallback road-corridor routes when OSRM is unreachable.
 * Clearly flagged as fallback so the coordinator sees when live OSRM road data is offline.
 */
function buildFallbackRoutes(fromLat, fromLng, toLat, toLng, speedKmph = 36) {
  const createCorridorWaypoints = (bendFactor, latFirst = true) => {
    const pts = [];
    const steps = 24;
    const dLat = toLat - fromLat;
    const dLng = toLng - fromLng;
    // Two-leg arterial bend to simulate road corridor turns instead of a straight line
    const midLat = latFirst
      ? fromLat + dLat * 0.65 + dLng * bendFactor
      : fromLat + dLat * 0.35 - dLng * bendFactor;
    const midLng = latFirst
      ? fromLng + dLng * 0.35 - dLat * bendFactor
      : fromLng + dLng * 0.65 + dLat * bendFactor;

    const half = Math.floor(steps / 2);
    for (let i = 0; i <= half; i++) {
      const t = i / half;
      const wiggle = Math.sin(t * Math.PI) * bendFactor * 0.35;
      pts.push({
        lat: Number((fromLat + (midLat - fromLat) * t + wiggle).toFixed(6)),
        lng: Number((fromLng + (midLng - fromLng) * t - wiggle * 0.5).toFixed(6))
      });
    }
    for (let i = 1; i <= steps - half; i++) {
      const t = i / (steps - half);
      const wiggle = Math.sin(t * Math.PI) * bendFactor * 0.25;
      pts.push({
        lat: Number((midLat + (toLat - midLat) * t - wiggle * 0.4).toFixed(6)),
        lng: Number((midLng + (toLng - midLng) * t + wiggle).toFixed(6))
      });
    }
    pts[0] = { lat: Number(fromLat.toFixed(6)), lng: Number(fromLng.toFixed(6)) };
    pts[pts.length - 1] = { lat: Number(toLat.toFixed(6)), lng: Number(toLng.toFixed(6)) };
    return pts;
  };

  const wpPrimary = createCorridorWaypoints(0.14, true);
  const wpAlt = createCorridorWaypoints(-0.22, false);

  const dist1 = Math.max(0.15, computePolylineDistanceKm(wpPrimary));
  const dist2 = Math.max(0.2, computePolylineDistanceKm(wpAlt));
  const safeSpeed = Math.max(15, Number(speedKmph) || 36);

  return [
    {
      index: 0,
      summary: 'Fallback Arterial Corridor A (OSRM Offline)',
      distanceKm: Number(dist1.toFixed(2)),
      durationMinutes: Math.max(1, Math.round((dist1 / safeSpeed) * 60)),
      provider: 'Fallback Road-Corridor Estimator (OSRM Unavailable)',
      isFallback: true,
      waypoints: wpPrimary
    },
    {
      index: 1,
      summary: 'Fallback Alternate Bypass Corridor B (OSRM Offline)',
      distanceKm: Number(dist2.toFixed(2)),
      durationMinutes: Math.max(1, Math.round((dist2 / safeSpeed) * 60) + 2),
      provider: 'Fallback Road-Corridor Estimator (OSRM Unavailable)',
      isFallback: true,
      waypoints: wpAlt
    }
  ];
}

function summarizeOsrmLegs(route) {
  const leg = route.legs && route.legs[0];
  if (leg && leg.summary) return leg.summary;
  if (leg && Array.isArray(leg.steps)) {
    const names = [...new Set(leg.steps.map((s) => s.name).filter(Boolean))].slice(0, 3);
    if (names.length > 0) return names.join(' -> ');
  }
  return 'OSRM Road Route';
}

/**
 * Queries OSRM Driving API for primary + alternative road routes between two coordinates.
 * Falls back gracefully to deterministic road-corridor routes if OSRM fails or times out.
 */
async function calculateRoutes(fromLat, fromLng, toLat, toLng, speedKmph = 36) {
  const lat1 = Number(fromLat);
  const lng1 = Number(fromLng);
  const lat2 = Number(toLat);
  const lng2 = Number(toLng);

  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) {
    const err = new Error('Valid origin and destination coordinates are required for routing.');
    err.statusCode = 400;
    throw err;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const url = `${OSRM_BASE_URL}/route/v1/driving/${lng1},${lat1};${lng2},${lat2}?overview=full&geometries=geojson&alternatives=true&steps=true`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'CrisisWeave-RescueTracker/1.0' }
    });
    clearTimeout(timer);

    if (res.ok) {
      const data = await res.json();
      if (data.code === 'Ok' && Array.isArray(data.routes) && data.routes.length > 0) {
        const routes = data.routes.slice(0, 3).map((r, idx) => {
          const coords = (r.geometry?.coordinates || []).map(([lng, lat]) => ({
            lat: Number(lat.toFixed(6)),
            lng: Number(lng.toFixed(6))
          }));
          const distanceKm = Number(((r.distance || 0) / 1000).toFixed(2));
          const durationMinutes = Math.max(1, Math.round((r.duration || 60) / 60));
          return {
            index: idx,
            summary: summarizeOsrmLegs(r),
            distanceKm,
            durationMinutes,
            provider: 'OSRM (OpenStreetMap Road Network)',
            isFallback: false,
            waypoints: coords.length >= 2 ? coords : [{ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 }]
          };
        });

        return {
          routes,
          primaryRoute: routes[0],
          provider: 'OSRM (OpenStreetMap Road Network)',
          isFallback: false,
          warning: null
        };
      }
    }
  } catch (_) {
    // Graceful fallback below when OSRM is offline or rate-limited
  }

  const fallbackRoutes = buildFallbackRoutes(lat1, lng1, lat2, lng2, speedKmph);
  return {
    routes: fallbackRoutes,
    primaryRoute: fallbackRoutes[0],
    provider: 'Fallback Road-Corridor Estimator (OSRM Unavailable)',
    isFallback: true,
    warning: 'Live OSRM routing service could not be reached. Displaying fallback road-corridor routes.'
  };
}

module.exports = {
  calculateRoutes,
  computeBearingDeg,
  computePolylineDistanceKm,
  interpolateAlongRoute,
  buildFallbackRoutes
};
