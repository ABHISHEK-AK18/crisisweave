const test = require('node:test');
const assert = require('node:assert/strict');
const { SCENARIO_PRESETS, runCellularSimulationPure } = require('../../server/services/simulationService');

test('simulation supports flood, fire, and landslide and outperforms manual baseline', () => {
  const scenarioKeys = ['yelahanka_flash_flood', 'peenya_industrial_fire', 'karwar_monsoon_landslide'];

  for (const key of scenarioKeys) {
    const preset = SCENARIO_PRESETS[key];
    const sim = runCellularSimulationPure(preset, { strategy: 'crisisweave_prioritized' });

    assert.ok(sim.timelineFrames.length > 0, `Expected timeline frames for ${key}`);
    assert.ok(
      sim.metrics.dispatchTimeReductionPercent > 0,
      `Expected positive dispatch reduction for ${key}, got ${sim.metrics.dispatchTimeReductionPercent}%`
    );
    assert.ok(
      sim.metrics.highUrgencyReachedWithinThresholdPct >= sim.metrics.baselineHighUrgencyReachedPct,
      `Expected CrisisWeave high-urgency reach >= baseline for ${key}`
    );
    assert.ok(sim.metrics.cellsContainedOrRescued > 0);
  }
});
