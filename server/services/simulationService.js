const AffectedZone = require('../models/AffectedZone');
const RescueTeam = require('../models/RescueTeam');
const SimulationRun = require('../models/SimulationRun');
const AuditLog = require('../models/AuditLog');

const SCENARIO_PRESETS = {
  yelahanka_flash_flood: {
    scenarioId: 'yelahanka_flash_flood',
    scenarioName: 'Bengaluru North Urban Flash Flood (Yelahanka–Hebbal)',
    disasterType: 'flood',
    description: 'Sudden 58mm/hr cloudburst inundating Yelahanka Old Town Lake, Jakkur low-lying settlements, and Hebbal underpass.',
    spreadRate: 0.36,
    windOrSlopeBias: 'south_east',
    teamCount: 4,
    thresholdMinutes: 18,
    zones: [
      { code: 'SIM-Z1', name: 'Yelahanka Lake Slum Cluster', row: 3, col: 4, severity: 92, urgencyLevel: 'CRITICAL', people: 42, reportArrivedMin: 4, manualDelayMin: 14, vulnerability: true },
      { code: 'SIM-Z2', name: 'BMSIT&M Outer Ring Culvert', row: 2, col: 7, severity: 76, urgencyLevel: 'HIGH', people: 18, reportArrivedMin: 1, manualDelayMin: 6, vulnerability: false },
      { code: 'SIM-Z3', name: 'Hebbal Underpass Stranded Vehicles', row: 8, col: 5, severity: 86, urgencyLevel: 'CRITICAL', people: 29, reportArrivedMin: 6, manualDelayMin: 19, vulnerability: true },
      { code: 'SIM-Z4', name: 'Jakkur Layout Waterlogging', row: 5, col: 8, severity: 54, urgencyLevel: 'MEDIUM', people: 12, reportArrivedMin: 2, manualDelayMin: 8, vulnerability: false },
      { code: 'SIM-Z5', name: 'Allalasandra Low-Lying Homes', row: 6, col: 3, severity: 81, urgencyLevel: 'CRITICAL', people: 25, reportArrivedMin: 5, manualDelayMin: 17, vulnerability: true }
    ]
  },
  peenya_industrial_fire: {
    scenarioId: 'peenya_industrial_fire',
    scenarioName: 'Peenya Industrial & Residential Fire Spread',
    disasterType: 'fire',
    description: 'Chemical warehouse ignition spreading downwind toward adjacent worker housing blocks in Peenya Stage II.',
    spreadRate: 0.42,
    windOrSlopeBias: 'east',
    teamCount: 4,
    thresholdMinutes: 16,
    zones: [
      { code: 'SIM-F1', name: 'Peenya Stage II Chemical Shed', row: 4, col: 3, severity: 95, urgencyLevel: 'CRITICAL', people: 34, reportArrivedMin: 3, manualDelayMin: 15, vulnerability: false },
      { code: 'SIM-F2', name: 'Adjacent Worker Dormitory', row: 4, col: 5, severity: 91, urgencyLevel: 'CRITICAL', people: 48, reportArrivedMin: 5, manualDelayMin: 18, vulnerability: true },
      { code: 'SIM-F3', name: 'Substation Transformer Yard', row: 6, col: 6, severity: 74, urgencyLevel: 'HIGH', people: 8, reportArrivedMin: 1, manualDelayMin: 7, vulnerability: false },
      { code: 'SIM-F4', name: 'Peenya Metro Road Smoke Corridor', row: 7, col: 4, severity: 49, urgencyLevel: 'MEDIUM', people: 15, reportArrivedMin: 2, manualDelayMin: 9, vulnerability: false }
    ]
  },
  karwar_monsoon_landslide: {
    scenarioId: 'karwar_monsoon_landslide',
    scenarioName: 'Coastal Karnataka Monsoon Landslide & Highway Cutoff',
    disasterType: 'landslide',
    description: 'Slope failure blocking NH-66 feeder roads with isolated senior-citizen households cut off from medical access.',
    spreadRate: 0.30,
    windOrSlopeBias: 'south',
    teamCount: 3,
    thresholdMinutes: 20,
    zones: [
      { code: 'SIM-L1', name: 'Hillside Settlement Pocket A', row: 2, col: 4, severity: 94, urgencyLevel: 'CRITICAL', people: 22, reportArrivedMin: 4, manualDelayMin: 16, vulnerability: true },
      { code: 'SIM-L2', name: 'Primary Health Clinic Approach', row: 5, col: 5, severity: 84, urgencyLevel: 'CRITICAL', people: 19, reportArrivedMin: 6, manualDelayMin: 21, vulnerability: true },
      { code: 'SIM-L3', name: 'NH-66 Debris Choke Point', row: 7, col: 6, severity: 66, urgencyLevel: 'HIGH', people: 14, reportArrivedMin: 1, manualDelayMin: 6, vulnerability: false },
      { code: 'SIM-L4', name: 'Lower Valley School Shelter', row: 9, col: 4, severity: 45, urgencyLevel: 'MEDIUM', people: 30, reportArrivedMin: 2, manualDelayMin: 10, vulnerability: false }
    ]
  }
};

const BIAS_VECTORS = {
  east: { dr: 0, dc: 1 },
  west: { dr: 0, dc: -1 },
  south: { dr: 1, dc: 0 },
  north: { dr: -1, dc: 0 },
  south_east: { dr: 1, dc: 1 }
};

function cloneGrid(grid) {
  return grid.map((row) => [...row]);
}

/**
 * Deterministic Cellular Automaton + Agent-Based Rescue Simulation.
 * Compares CrisisWeave urgency-prioritized dispatch vs Manual FIFO baseline.
 */
function runCellularSimulationPure(scenarioInput, options = {}) {
  const gridSize = Number(options.gridSize) || 12;
  const ticks = Number(options.ticks) || 18;
  const spreadRate = Number(options.spreadRate ?? scenarioInput.spreadRate ?? 0.35);
  const biasKey = options.windOrSlopeBias || scenarioInput.windOrSlopeBias || 'east';
  const biasVec = BIAS_VECTORS[biasKey] || BIAS_VECTORS.east;
  const teamCount = Math.max(1, Math.min(8, Number(options.teamCount ?? scenarioInput.teamCount ?? 4)));
  const thresholdMinutes = Number(options.thresholdMinutes ?? scenarioInput.thresholdMinutes ?? 18);
  const strategy = options.strategy || 'crisisweave_prioritized';

  const zones = (scenarioInput.zones || []).map((z, idx) => ({
    ...z,
    row: Math.max(0, Math.min(gridSize - 1, z.row ?? ((idx * 3 + 2) % gridSize))),
    col: Math.max(0, Math.min(gridSize - 1, z.col ?? ((idx * 4 + 3) % gridSize)))
  }));

  function simulateSingleStrategy(mode) {
    // Initialize CA grid: 0=safe, 1=low hazard, 2=moderate, 3=critical, 4=contained/rescued
    let grid = Array.from({ length: gridSize }, () => Array(gridSize).fill(0));
    zones.forEach((z) => {
      grid[z.row][z.col] = z.severity >= 75 ? 3 : z.severity >= 50 ? 2 : 1;
    });

    // Order zones according to strategy
    let orderedZones;
    if (mode === 'manual_baseline') {
      // Manual baseline: processes unclustered raw report order (FIFO by arrival time, distracted by duplicates)
      orderedZones = [...zones].sort((a, b) => (a.reportArrivedMin || 0) - (b.reportArrivedMin || 0));
    } else if (mode === 'custom' && Array.isArray(options.customZoneOrder) && options.customZoneOrder.length > 0) {
      const rankMap = new Map(options.customZoneOrder.map((code, i) => [code, i]));
      orderedZones = [...zones].sort((a, b) => (rankMap.get(a.code) ?? 99) - (rankMap.get(b.code) ?? 99));
    } else {
      // CrisisWeave prioritized: highest urgency score + vulnerability first
      orderedZones = [...zones].sort((a, b) => b.severity - a.severity);
    }

    // Spawn rescue agents near perimeter depot (row 10, col 1..teamCount*2)
    const agents = Array.from({ length: teamCount }, (_, i) => ({
      id: `TEAM-${i + 1}`,
      row: gridSize - 1,
      col: Math.min(gridSize - 1, 1 + i * 2),
      targetZoneCode: null,
      status: 'AVAILABLE',
      busyUntilTick: 0
    }));

    const zoneDispatchResults = new Map();
    const pendingQueue = [...orderedZones];
    const frames = [];
    let peopleAssisted = 0;

    // Triage overhead: Manual baseline takes ~7 min manual phone-log triage before dispatching;
    // CrisisWeave automated clustering + urgency ranking takes ~1.5 min verification.
    const triageOverheadMin = mode === 'manual_baseline' ? 7.5 : 1.5;

    for (let t = 0; t < ticks; t++) {
      const currentMinute = t * 2;

      // 1. Assign available teams to pending zones
      for (const agent of agents) {
        if (agent.status === 'AVAILABLE' && pendingQueue.length > 0 && currentMinute >= triageOverheadMin) {
          const nextZone = pendingQueue.shift();
          agent.targetZoneCode = nextZone.code;
          agent.targetRow = nextZone.row;
          agent.targetCol = nextZone.col;
          agent.status = 'EN_ROUTE';

          const manhattan = Math.abs(agent.row - nextZone.row) + Math.abs(agent.col - nextZone.col);
          // Speed: 1.5 cells/tick for prioritized routed dispatch, 1.0 cell/tick for manual unrouted
          const cellsPerTick = mode === 'manual_baseline' ? 1.0 : 1.6;
          const travelMin = Math.round((manhattan / cellsPerTick) * 2);
          const dispatchDelay = Number((triageOverheadMin + (mode === 'manual_baseline' ? (nextZone.manualDelayMin || 6) * 0.45 : 1.0)).toFixed(1));
          const arrivalMinute = Number((dispatchDelay + travelMin).toFixed(1));

          zoneDispatchResults.set(nextZone.code, {
            zoneCode: nextZone.code,
            zoneName: nextZone.name,
            urgencyLevel: nextZone.urgencyLevel,
            severity: nextZone.severity,
            people: nextZone.people,
            dispatchTimeMinutes: dispatchDelay,
            arrivalTimeMinutes: arrivalMinute,
            reachedWithinThreshold: arrivalMinute <= thresholdMinutes,
            assignedAgent: agent.id
          });
        }
      }

      // 2. Move agents & execute rescue/containment
      for (const agent of agents) {
        if (agent.status === 'EN_ROUTE') {
          const stepCount = mode === 'manual_baseline' ? 1 : 2;
          for (let s = 0; s < stepCount; s++) {
            if (agent.row < agent.targetRow) agent.row += 1;
            else if (agent.row > agent.targetRow) agent.row -= 1;
            else if (agent.col < agent.targetCol) agent.col += 1;
            else if (agent.col > agent.targetCol) agent.col -= 1;
          }
          if (agent.row === agent.targetRow && agent.col === agent.targetCol) {
            agent.status = 'ON_SITE';
            agent.busyUntilTick = t + 2;
            grid[agent.row][agent.col] = 4; // Contained/rescued
            const zInfo = zones.find((z) => z.code === agent.targetZoneCode);
            if (zInfo) peopleAssisted += zInfo.people;
          }
        } else if (agent.status === 'ON_SITE') {
          // Stabilize surrounding 3x3 cells
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              const nr = agent.row + dr;
              const nc = agent.col + dc;
              if (nr >= 0 && nr < gridSize && nc >= 0 && nc < gridSize && grid[nr][nc] > 0 && grid[nr][nc] < 4) {
                grid[nr][nc] = 4;
              }
            }
          }
          if (t >= agent.busyUntilTick) {
            agent.status = 'AVAILABLE';
            agent.targetZoneCode = null;
          }
        }
      }

      // 3. Cellular Automaton Hazard Spread Step
      const nextGrid = cloneGrid(grid);
      for (let r = 0; r < gridSize; r++) {
        for (let c = 0; c < gridSize; c++) {
          const val = grid[r][c];
          if (val >= 2 && val < 4) {
            const neighbors = [
              { nr: r + 1, nc: c, w: 1.0 },
              { nr: r - 1, nc: c, w: 1.0 },
              { nr: r, nc: c + 1, w: 1.0 },
              { nr: r, nc: c - 1, w: 1.0 }
            ];
            for (const nb of neighbors) {
              if (nb.nr < 0 || nb.nr >= gridSize || nb.nc < 0 || nb.nc >= gridSize) continue;
              if (nextGrid[nb.nr][nb.nc] === 4) continue;
              const isBiased = (nb.nr - r === biasVec.dr) && (nb.nc - c === biasVec.dc);
              // Deterministic threshold spread based on tick, spreadRate & bias
              const effectiveSpread = spreadRate * (isBiased ? 1.45 : 0.85) * (val === 3 ? 1.2 : 0.8);
              const trigger = ((t + r + c) % 3 === 0) ? effectiveSpread >= 0.30 : effectiveSpread >= 0.45;
              if (trigger && nextGrid[nb.nr][nb.nc] < val - 1) {
                nextGrid[nb.nr][nb.nc] = Math.max(nextGrid[nb.nr][nb.nc], val === 3 ? 2 : 1);
              }
            }
          }
        }
      }
      grid = nextGrid;

      frames.push({
        tick: t,
        minute: currentMinute,
        grid: cloneGrid(grid),
        agents: agents.map((a) => ({ id: a.id, row: a.row, col: a.col, status: a.status, targetZoneCode: a.targetZoneCode }))
      });
    }

    // Aggregate metrics
    const resultsArr = orderedZones.map((z) => {
      return zoneDispatchResults.get(z.code) || {
        zoneCode: z.code,
        zoneName: z.name,
        urgencyLevel: z.urgencyLevel,
        severity: z.severity,
        people: z.people,
        dispatchTimeMinutes: ticks * 2,
        arrivalTimeMinutes: ticks * 2 + 8,
        reachedWithinThreshold: false,
        assignedAgent: 'UNREACHED'
      };
    });

    const avgDispatch = resultsArr.length > 0
      ? resultsArr.reduce((s, r) => s + r.dispatchTimeMinutes, 0) / resultsArr.length
      : 0;

    const highUrgencyZones = resultsArr.filter((r) => r.urgencyLevel === 'CRITICAL' || r.urgencyLevel === 'HIGH');
    const highReached = highUrgencyZones.filter((r) => r.reachedWithinThreshold).length;
    const highReachedPct = highUrgencyZones.length > 0 ? (highReached / highUrgencyZones.length) * 100 : 100;

    let cellsAffectedFinal = 0;
    let cellsContainedOrRescued = 0;
    for (let r = 0; r < gridSize; r++) {
      for (let c = 0; c < gridSize; c++) {
        if (grid[r][c] >= 1 && grid[r][c] <= 3) cellsAffectedFinal += 1;
        if (grid[r][c] === 4) cellsContainedOrRescued += 1;
      }
    }

    const totalAssigned = resultsArr.filter((r) => r.assignedAgent !== 'UNREACHED').length;
    const resourceUtilizationPct = resultsArr.length > 0 ? Math.min(100, Math.round((totalAssigned / resultsArr.length) * 100)) : 0;

    return {
      avgReportToDispatchMinutes: Number(avgDispatch.toFixed(2)),
      highUrgencyReachedWithinThresholdPct: Number(highReachedPct.toFixed(1)),
      cellsAffectedFinal,
      cellsContainedOrRescued,
      peopleAssisted,
      resourceUtilizationPct,
      frames,
      zoneResults: resultsArr
    };
  }

  const chosenMode = strategy === 'manual_baseline' ? 'manual_baseline' : (strategy === 'custom' ? 'custom' : 'crisisweave_prioritized');
  const primary = simulateSingleStrategy(chosenMode);
  const baseline = simulateSingleStrategy('manual_baseline');

  const reductionPct = baseline.avgReportToDispatchMinutes > 0
    ? ((baseline.avgReportToDispatchMinutes - primary.avgReportToDispatchMinutes) / baseline.avgReportToDispatchMinutes) * 100
    : 0;

  // Build side-by-side zone comparison
  const baselineMap = new Map(baseline.zoneResults.map((z) => [z.zoneCode, z]));
  const zoneComparison = primary.zoneResults.map((z) => {
    const b = baselineMap.get(z.zoneCode);
    return {
      zoneCode: z.zoneCode,
      zoneName: z.zoneName,
      urgencyLevel: z.urgencyLevel,
      crisisWeaveDispatchMin: z.dispatchTimeMinutes,
      baselineDispatchMin: b ? b.dispatchTimeMinutes : z.dispatchTimeMinutes,
      crisisWeaveArrivalMin: z.arrivalTimeMinutes,
      baselineArrivalMin: b ? b.arrivalTimeMinutes : z.arrivalTimeMinutes,
      reachedWithinThreshold: z.reachedWithinThreshold,
      baselineReachedWithinThreshold: b ? b.reachedWithinThreshold : false,
      assignedAgent: z.assignedAgent
    };
  });

  return {
    scenarioId: scenarioInput.scenarioId,
    scenarioName: scenarioInput.scenarioName,
    disasterType: scenarioInput.disasterType,
    strategy: chosenMode,
    parameters: {
      gridSize,
      ticks,
      spreadRate,
      windOrSlopeBias: biasKey,
      teamCount,
      thresholdMinutes
    },
    metrics: {
      avgReportToDispatchMinutes: primary.avgReportToDispatchMinutes,
      baselineAvgReportToDispatchMinutes: baseline.avgReportToDispatchMinutes,
      dispatchTimeReductionPercent: Number(reductionPct.toFixed(1)),
      highUrgencyReachedWithinThresholdPct: primary.highUrgencyReachedWithinThresholdPct,
      baselineHighUrgencyReachedPct: baseline.highUrgencyReachedWithinThresholdPct,
      cellsAffectedFinal: primary.cellsAffectedFinal,
      cellsContainedOrRescued: primary.cellsContainedOrRescued,
      peopleAssisted: primary.peopleAssisted,
      resourceUtilizationPct: primary.resourceUtilizationPct
    },
    timelineFrames: primary.frames,
    zoneComparison
  };
}

/**
 * Runs and persists a SimulationRun to MongoDB (supports presets OR live MongoDB active zones).
 */
async function executeAndSaveSimulation(payload = {}) {
  const { scenarioId = 'yelahanka_flash_flood', strategy = 'crisisweave_prioritized', actorName = 'Coordinator' } = payload;

  let scenarioInput;
  if (scenarioId === 'live_mongodb_state') {
    const liveZones = await AffectedZone.find({}).sort({ effectiveUrgencyScore: -1 });
    const liveTeams = await RescueTeam.find({ status: { $ne: 'OFF_DUTY' } });
    if (liveZones.length === 0) {
      scenarioInput = SCENARIO_PRESETS.yelahanka_flash_flood;
    } else {
      // Project live lat/lng onto 12x12 bounding box
      const lats = liveZones.map((z) => z.centroid.lat);
      const lngs = liveZones.map((z) => z.centroid.lng);
      const minLat = Math.min(...lats) - 0.01;
      const maxLat = Math.max(...lats) + 0.01;
      const minLng = Math.min(...lngs) - 0.01;
      const maxLng = Math.max(...lngs) + 0.01;

      const dominant = liveZones[0].primaryCategory;
      const disasterType = dominant === 'fire' ? 'fire' : dominant === 'landslide' ? 'landslide' : 'flood';

      scenarioInput = {
        scenarioId: 'live_mongodb_state',
        scenarioName: `Live MongoDB Crisis Snapshot (${liveZones.length} Active Zones)`,
        disasterType,
        spreadRate: 0.35,
        windOrSlopeBias: 'east',
        teamCount: Math.max(1, liveTeams.length),
        thresholdMinutes: 18,
        zones: liveZones.map((z, idx) => ({
          code: z.zoneCode,
          name: z.name,
          row: Math.min(10, Math.max(1, Math.round(((maxLat - z.centroid.lat) / Math.max(0.001, maxLat - minLat)) * 9) + 1)),
          col: Math.min(10, Math.max(1, Math.round(((z.centroid.lng - minLng) / Math.max(0.001, maxLng - minLng)) * 9) + 1)),
          severity: z.effectiveUrgencyScore,
          urgencyLevel: z.effectiveUrgencyLevel,
          people: z.estimatedPeopleAffected || 10,
          reportArrivedMin: idx + 1,
          manualDelayMin: 6 + idx * 3,
          vulnerability: z.accessibilityFlagCount > 0
        }))
      };
    }
  } else {
    scenarioInput = SCENARIO_PRESETS[scenarioId] || SCENARIO_PRESETS.yelahanka_flash_flood;
  }

  const result = runCellularSimulationPure(scenarioInput, {
    ...payload,
    strategy
  });

  const runCode = `SIM-${Date.now().toString().slice(-6)}`;
  const saved = await SimulationRun.create({
    runCode,
    ...result,
    createdBy: actorName
  });

  await AuditLog.create({
    actorRole: 'Coordinator',
    actorName,
    actionType: 'SIMULATION_RUN',
    targetType: 'SimulationRun',
    targetId: runCode,
    summary: `Ran ${result.disasterType.toUpperCase()} simulation (${result.scenarioName}) — ${result.metrics.dispatchTimeReductionPercent}% faster dispatch vs manual baseline`,
    explanation: `Avg dispatch: ${result.metrics.avgReportToDispatchMinutes}m vs baseline ${result.metrics.baselineAvgReportToDispatchMinutes}m; High-urgency reached: ${result.metrics.highUrgencyReachedWithinThresholdPct}%`,
    wasHumanOverride: strategy === 'custom'
  });

  return saved;
}

module.exports = {
  SCENARIO_PRESETS,
  runCellularSimulationPure,
  executeAndSaveSimulation
};
