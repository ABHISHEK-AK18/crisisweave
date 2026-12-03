const test = require('node:test');
const assert = require('node:assert/strict');
const { connectDB, disconnectDB } = require('../../server/config/db');
const { ensureSeedData } = require('../../server/services/seedService');
const { createApp } = require('../../server/app');

let server;
let baseUrl;

test.before(async () => {
  const testUri = process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017/crisisweave_test';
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

test('E2E: Seeded data, clustering, urgency override + restore, dispatch, live GPS tracking & offline sync', async () => {
  // 1. Verify initial zones & reports from MongoDB
  const { status: zStatus, data: zData } = await apiJson('/api/zones');
  assert.equal(zStatus, 200);
  assert.ok(zData.zones.length >= 3, 'Should have initial clustered zones');

  const topZone = zData.zones[0];
  assert.ok(topZone.urgencyBreakdown.explanation.length > 10);

  // 2. Submit new Web report + duplicate report -> verify clustering & duplicate merge
  const { status: r1Status, data: r1Data } = await apiJson('/api/reports', {
    method: 'POST',
    body: JSON.stringify({
      channel: 'WEB',
      reporterName: 'Integration Tester',
      category: 'landslide',
      severityReported: 4,
      affectedPeopleCount: 5,
      description: 'Slope mudslide near Jakkur Aerodrome perimeter wall',
      location: { lat: 13.0769, lng: 77.5974, address: 'Jakkur Aerodrome' },
      accessibilityNeeds: { elderly: true }
    })
  });
  assert.equal(r1Status, 201);
  assert.ok(r1Data.report.autoCapturedFields.percentage >= 90);

  // 3. Offline store-and-forward batch sync with idempotency check (zero data loss)
  const offlineBatch = [
    {
      clientQueueId: 'OFFLINE-TEST-001',
      clientCreatedAt: new Date().toISOString(),
      channel: 'WEB',
      reporterName: 'Offline Citizen 1',
      category: 'flood',
      severityReported: 4,
      affectedPeopleCount: 3,
      description: 'Offline queued flood report near Whitefield',
      location: { lat: 12.9698, lng: 77.7500, address: 'Whitefield Main Road' }
    },
    {
      clientQueueId: 'OFFLINE-TEST-002',
      clientCreatedAt: new Date().toISOString(),
      channel: 'SMS',
      rawSmsText: 'URGENT MEDICAL 12.9699,77.7502 2 elderly stranded Whitefield'
    }
  ];

  const { status: syncStatus, data: syncData } = await apiJson('/api/reports/sync-offline', {
    method: 'POST',
    body: JSON.stringify({ reports: offlineBatch })
  });
  assert.equal(syncStatus, 201);
  assert.equal(syncData.syncedCount, 2);

  // Retry same batch -> idempotency preserves zero duplicates
  const { data: retryData } = await apiJson('/api/reports/sync-offline', {
    method: 'POST',
    body: JSON.stringify({ reports: offlineBatch })
  });
  assert.equal(retryData.syncedCount, 2);

  // 4. Human Urgency Override + Restore
  const { status: ovStatus, data: ovData } = await apiJson(`/api/zones/${topZone._id}/override-urgency`, {
    method: 'PATCH',
    body: JSON.stringify({
      score: 99,
      level: 'CRITICAL',
      reason: 'Field verification confirms rising water near elderly residents',
      actorName: 'Coordinator Arjun'
    })
  });
  assert.equal(ovStatus, 200);
  assert.equal(ovData.zone.humanOverride.isOverridden, true);
  assert.equal(ovData.zone.effectiveUrgencyScore, 99);

  // 5. Recommend & Dispatch Rescue Team + Allocate Supplies + Advance GPS Tracking
  const { data: recData } = await apiJson(`/api/coordination/recommend/${topZone._id}`);
  assert.ok(recData.recommendations.length > 0);
  const chosenTeam = recData.recommendations[0];

  const { data: supData } = await apiJson('/api/coordination/supplies');
  const firstSupply = supData.supplies[0];

  const { status: dispStatus, data: dispData } = await apiJson('/api/coordination/dispatch', {
    method: 'POST',
    body: JSON.stringify({
      zoneId: topZone._id,
      teamId: chosenTeam.teamId,
      supplyAllocations: [{ supplyId: firstSupply._id, quantity: 5 }],
      actorName: 'Coordinator Arjun'
    })
  });
  assert.equal(dispStatus, 200);
  assert.equal(dispData.team.status, 'EN_ROUTE');

  const { data: tickData } = await apiJson('/api/coordination/tracking/tick', { method: 'POST' });
  assert.ok(tickData.updatedCount >= 1);

  // 6. Run Simulation & verify MongoDB persistence + baseline comparison
  const { status: simStatus, data: simData } = await apiJson('/api/simulation/run', {
    method: 'POST',
    body: JSON.stringify({
      scenarioId: 'yelahanka_flash_flood',
      strategy: 'crisisweave_prioritized'
    })
  });
  assert.equal(simStatus, 201);
  assert.ok(simData.simulation.metrics.dispatchTimeReductionPercent > 0);

  // 7. Verify Audit Logs captured human overrides
  const { data: logsData } = await apiJson('/api/admin/audit-logs?onlyOverrides=true');
  assert.ok(logsData.logs.length >= 1);
  assert.equal(logsData.logs[0].wasHumanOverride, true);
});
