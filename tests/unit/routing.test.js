const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildFallbackRoutes,
  computePolylineDistanceKm,
  interpolateAlongRoute,
  computeBearingDeg
} = require('../../server/services/routingService');
const RescueTeam = require('../../server/models/RescueTeam');

test('buildFallbackRoutes produces primary and alternative road-corridor routes with valid distances', () => {
  const routes = buildFallbackRoutes(13.1085, 77.5890, 13.1012, 77.5958, 36);
  assert.equal(routes.length, 2);
  assert.equal(routes[0].isFallback, true);
  assert.ok(routes[0].waypoints.length >= 10);
  assert.ok(routes[0].distanceKm > 0);
  assert.ok(routes[1].distanceKm > 0);
  assert.ok(routes[0].durationMinutes >= 1);
});

test('interpolateAlongRoute moves smoothly from origin to destination and decreases remaining distance', () => {
  const waypoints = [
    { lat: 13.1000, lng: 77.5800 },
    { lat: 13.1050, lng: 77.5850 },
    { lat: 13.1100, lng: 77.5900 }
  ];
  const totalKm = computePolylineDistanceKm(waypoints);
  assert.ok(totalKm > 1.0);

  const atStart = interpolateAlongRoute(waypoints, 0);
  const atMid = interpolateAlongRoute(waypoints, 0.5);
  const atEnd = interpolateAlongRoute(waypoints, 1);

  assert.equal(atStart.lat, 13.1);
  assert.ok(Math.abs(atStart.remainingKm - totalKm) < 0.05);
  assert.ok(atMid.remainingKm < atStart.remainingKm && atMid.remainingKm > 0);
  assert.equal(atEnd.remainingKm, 0);
  assert.equal(atEnd.lat, 13.11);
  assert.equal(atEnd.lng, 77.59);
  assert.ok(computeBearingDeg(13.1, 77.58, 13.11, 77.59) >= 0);
});

test('RescueTeam.getTeamStatusLabel maps internal statuses to coordinator dashboard labels', () => {
  assert.equal(RescueTeam.getTeamStatusLabel('AVAILABLE'), 'Available');
  assert.equal(RescueTeam.getTeamStatusLabel('ASSIGNED'), 'Assigned');
  assert.equal(RescueTeam.getTeamStatusLabel('EN_ROUTE'), 'On the Way');
  assert.equal(RescueTeam.getTeamStatusLabel('ARRIVED'), 'Arrived');
  assert.equal(RescueTeam.getTeamStatusLabel('ON_SITE'), 'Arrived');
  assert.equal(RescueTeam.getTeamStatusLabel('MISSION_COMPLETED'), 'Mission Completed');
});
