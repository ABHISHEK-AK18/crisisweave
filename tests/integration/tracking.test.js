const test = require('node:test');
const assert = require('node:assert/strict');
const { connectDB, disconnectDB } = require('../../server/config/db');
const { ensureSeedData } = require('../../server/services/seedService');
const { createApp } = require('../../server/app');
const { stopSimulationTicker } = require('../../server/services/coordinationService');

let server;
let baseUrl;

test.before(async () => {
  const testUri = process.env.MONGODB_TRACKING_TEST_URI || 'mongodb://127.0.0.1:27017/crisisweave_tracking_test';
  await connectDB(testUri);
  await ensureSeedData({ forceReset: true });

  const app = createApp();
  await new Promise((resolve) => {
    server = app.listen(0, () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  stopSimulationTicker();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
});

async function apiJson(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('Rescue Operations Tracking: voice report, assignment, route switch, simulation controls, arrival & GPS mode', async () => {
  // 1. Submit emergency report with voice audio recording payload
  const { status: repStatus, data: repData } = await apiJson('/api/reports', {
    method: 'POST',
    body: JSON.stringify({
      channel: 'WEB',
      reporterName: 'Voice Reporter',
      category: 'flood',
      severityReported: 5,
      affectedPeopleCount: 4,
      description: 'Water rising rapidly near Yelahanka bus stand',
      location: { lat: 13.1005, lng: 77.5960, address: 'Yelahanka Bus Stand' },
      voiceRecording: {
        hasAudio: true,
        mimeType: 'audio/webm',
        durationSeconds: 6,
        transcript: 'Water rising rapidly near Yelahanka bus stand',
        audioDataUrl: 'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwH/////////'
      }
    })
  });
  assert.equal(repStatus, 201);
  assert.equal(repData.report.voiceRecording.hasAudio, true);
  assert.equal(repData.report.voiceRecording.durationSeconds, 6);

  // 2. Fetch teams & assign an available team to the new report
  const { data: teamsData } = await apiJson('/api/coordination/teams');
  const availTeam = teamsData.teams.find((t) => t.status === 'AVAILABLE');
  assert.ok(availTeam);

  const { status: assignStatus, data: assignData } = await apiJson('/api/coordination/assign', {
    method: 'POST',
    body: JSON.stringify({
      reportId: repData.report._id,
      teamId: availTeam._id,
      initialStatus: 'ASSIGNED',
      trackingMode: 'SIMULATED',
      simulationSpeed: 5
    })
  });
  assert.equal(assignStatus, 200);
  assert.equal(assignData.team.status, 'ASSIGNED');
  assert.equal(assignData.team.statusLabel, 'Assigned');
  assert.ok(assignData.team.routeWaypoints.length >= 2);
  assert.ok(assignData.team.alternativeRoutes.length >= 1);
  assert.equal(assignData.team.incidentDetails.hasAudioRecording, true);

  // 3. Switch to alternative route if more than one route exists
  if (assignData.team.alternativeRoutes.length > 1) {
    const { status: routeStatus, data: routeData } = await apiJson(`/api/coordination/teams/${availTeam._id}/route`, {
      method: 'PATCH',
      body: JSON.stringify({ routeIndex: 1 })
    });
    assert.equal(routeStatus, 200);
    assert.equal(routeData.team.selectedRouteIndex, 1);
  }

  // 4. Simulation controls: Start -> Pause -> Resume -> Reset -> Start & advance to Arrived
  const { status: startStatus, data: startData } = await apiJson(`/api/coordination/teams/${availTeam._id}/simulation`, {
    method: 'POST',
    body: JSON.stringify({ action: 'start', speed: 5 })
  });
  assert.equal(startStatus, 200);
  assert.equal(startData.team.status, 'EN_ROUTE');
  assert.equal(startData.team.statusLabel, 'On the Way');
  assert.equal(startData.team.simulationState, 'RUNNING');

  const { data: pauseData } = await apiJson(`/api/coordination/teams/${availTeam._id}/simulation`, {
    method: 'POST',
    body: JSON.stringify({ action: 'pause' })
  });
  assert.equal(pauseData.team.simulationState, 'PAUSED');

  const { data: resetData } = await apiJson(`/api/coordination/teams/${availTeam._id}/simulation`, {
    method: 'POST',
    body: JSON.stringify({ action: 'reset' })
  });
  assert.equal(resetData.team.status, 'ASSIGNED');
  assert.equal(resetData.team.progressPercent, 0);

  await apiJson(`/api/coordination/teams/${availTeam._id}/simulation`, {
    method: 'POST',
    body: JSON.stringify({ action: 'resume' })
  });

  // Advance ticks until arrival
  let latestTeam = null;
  for (let i = 0; i < 8; i++) {
    await apiJson('/api/coordination/tracking/tick', { method: 'POST', body: JSON.stringify({ onlyRunning: false }) });
    const { data: checkTeams } = await apiJson('/api/coordination/teams');
    latestTeam = checkTeams.teams.find((t) => t._id === availTeam._id);
    if (latestTeam.status === 'ARRIVED') break;
  }
  assert.equal(latestTeam.status, 'ARRIVED');
  assert.equal(latestTeam.statusLabel, 'Arrived');
  assert.equal(latestTeam.distanceRemainingKm, 0);

  // 5. Real Browser GPS mode update check (distinguished from simulated)
  const { status: gpsStatus, data: gpsData } = await apiJson(`/api/coordination/teams/${availTeam._id}/gps`, {
    method: 'PATCH',
    body: JSON.stringify({
      lat: 13.1010,
      lng: 77.5962,
      accuracyMeters: 12
    })
  });
  assert.equal(gpsStatus, 200);
  assert.equal(gpsData.team.trackingMode, 'REAL_GPS');

  // 6. Complete Mission & Return to Available
  const { data: compData } = await apiJson(`/api/coordination/teams/${availTeam._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'MISSION_COMPLETED' })
  });
  assert.equal(compData.team.status, 'MISSION_COMPLETED');
  assert.equal(compData.team.statusLabel, 'Mission Completed');

  const { data: availAgain } = await apiJson(`/api/coordination/teams/${availTeam._id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status: 'AVAILABLE' })
  });
  assert.equal(availAgain.team.status, 'AVAILABLE');
  assert.equal(availAgain.team.statusLabel, 'Available');
});
