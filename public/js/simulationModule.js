(function () {
  let activeSimulation = null;
  let playTimer = null;
  let toastFn = null;

  let isSubmittingSim = false;

  async function initSimulationModule(showToast) {
    toastFn = showToast;
    await loadScenarios();
    await loadRuns();

    document.getElementById('sim-scenario').addEventListener('change', (e) => {
      const opt = e.target.selectedOptions[0];
      if (!opt) return;
      if (opt.dataset.spread) document.getElementById('sim-spread').value = opt.dataset.spread;
      if (opt.dataset.bias) document.getElementById('sim-bias').value = opt.dataset.bias;
      if (opt.dataset.teams) document.getElementById('sim-teams').value = opt.dataset.teams;
      if (opt.dataset.threshold) document.getElementById('sim-threshold').value = opt.dataset.threshold;
    });

    document.getElementById('simulation-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (isSubmittingSim) return;
      isSubmittingSim = true;
      try {
        const res = await window.CrisisWeaveAPI.request('/api/simulation/run', {
          method: 'POST',
          body: JSON.stringify({
            scenarioId: document.getElementById('sim-scenario').value,
            strategy: document.getElementById('sim-strategy').value,
            windOrSlopeBias: document.getElementById('sim-bias').value,
            spreadRate: Number(document.getElementById('sim-spread').value),
            teamCount: Number(document.getElementById('sim-teams').value),
            thresholdMinutes: Number(document.getElementById('sim-threshold').value),
            actorName: document.getElementById('role-select').value
          })
        });
        displaySimulation(res.simulation);
        await loadRuns();
        toastFn(`Simulation ${res.simulation.runCode} completed & stored in MongoDB.`, 'success');
      } catch (err) {
        toastFn(err.message, 'error');
      } finally {
        isSubmittingSim = false;
      }
    });

    const slider = document.getElementById('sim-tick-slider');
    slider.addEventListener('input', () => {
      renderFrame(Number(slider.value));
    });

    const playBtn = document.getElementById('sim-play-btn');
    playBtn.addEventListener('click', () => {
      if (!activeSimulation || !activeSimulation.timelineFrames?.length) return;
      if (playTimer) {
        clearInterval(playTimer);
        playTimer = null;
        playBtn.textContent = 'Play';
        return;
      }
      playBtn.textContent = 'Pause';
      playTimer = setInterval(() => {
        const next = (Number(slider.value) + 1) % activeSimulation.timelineFrames.length;
        slider.value = next;
        renderFrame(next);
        if (next === activeSimulation.timelineFrames.length - 1) {
          clearInterval(playTimer);
          playTimer = null;
          playBtn.textContent = 'Play';
        }
      }, 420);
    });

    document.getElementById('export-sim-btn').addEventListener('click', () => {
      if (!activeSimulation) {
        toastFn('Run a simulation first to export results.', 'error');
        return;
      }
      const blob = new Blob([JSON.stringify(activeSimulation, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeSimulation.runCode || 'crisisweave-simulation'}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  async function loadScenarios() {
    try {
      const data = await window.CrisisWeaveAPI.request('/api/simulation/scenarios');
      const sel = document.getElementById('sim-scenario');
      sel.innerHTML = (data.scenarios || []).map((s) => `
        <option value="${s.scenarioId}" data-spread="${s.spreadRate}" data-bias="${s.windOrSlopeBias}" data-teams="${s.teamCount}" data-threshold="${s.thresholdMinutes}">
          [${s.disasterType.toUpperCase()}] ${s.scenarioName}
        </option>
      `).join('');
      if (sel.options.length > 1) sel.selectedIndex = 1;
    } catch (_) {}
  }

  async function loadRuns() {
    try {
      const data = await window.CrisisWeaveAPI.request('/api/simulation/runs');
      const runs = data.runs || [];
      const list = document.getElementById('sim-history-list');
      list.innerHTML = runs.length === 0
        ? '<div class="hint-text">No simulation runs saved yet.</div>'
        : runs.slice(0, 6).map((r) => `
          <div class="item-card">
            <div class="card-top">
              <strong>${r.runCode} &bull; ${r.scenarioName}</strong>
              <span class="badge badge-success">-${r.metrics.dispatchTimeReductionPercent}% dispatch time</span>
            </div>
            <div class="hint-text">
              Strategy: ${r.strategy} &bull; Avg Dispatch: ${r.metrics.avgReportToDispatchMinutes}m vs ${r.metrics.baselineAvgReportToDispatchMinutes}m baseline &bull;
              High-Urgency Reached: ${r.metrics.highUrgencyReachedWithinThresholdPct}%
            </div>
          </div>
        `).join('');

      if (!activeSimulation && runs.length > 0) {
        displaySimulation(runs[0]);
      }
    } catch (_) {}
  }

  function displaySimulation(sim) {
    activeSimulation = sim;
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
      document.getElementById('sim-play-btn').textContent = 'Play';
    }

    const m = sim.metrics || {};
    document.getElementById('sim-metrics-summary').innerHTML = `
      <div class="metric-box">
        <span class="kpi-label">Avg Report-to-Dispatch Time</span>
        <strong class="kpi-value">${m.avgReportToDispatchMinutes} min</strong>
        <span class="kpi-sub">Manual baseline: ${m.baselineAvgReportToDispatchMinutes} min (<strong>${m.dispatchTimeReductionPercent}% reduction</strong>)</span>
      </div>
      <div class="metric-box">
        <span class="kpi-label">High-Urgency Reached (&le;${sim.parameters?.thresholdMinutes || 18}m)</span>
        <strong class="kpi-value">${m.highUrgencyReachedWithinThresholdPct}%</strong>
        <span class="kpi-sub">Manual baseline: ${m.baselineHighUrgencyReachedPct}%</span>
      </div>
      <div class="metric-box">
        <span class="kpi-label">People Assisted / Cells Contained</span>
        <strong class="kpi-value">${m.peopleAssisted} people</strong>
        <span class="kpi-sub">${m.cellsContainedOrRescued} contained vs ${m.cellsAffectedFinal} hazard cells</span>
      </div>
      <div class="metric-box">
        <span class="kpi-label">Resource Utilization</span>
        <strong class="kpi-value">${m.resourceUtilizationPct}%</strong>
        <span class="kpi-sub">Disaster: ${sim.disasterType.toUpperCase()} (${sim.strategy})</span>
      </div>
    `;

    const tbody = document.querySelector('#sim-comparison-table tbody');
    tbody.innerHTML = (sim.zoneComparison || []).map((z) => `
      <tr>
        <td><strong>${z.zoneCode}</strong><br/><span class="hint-text">${z.zoneName}</span></td>
        <td><span class="badge badge-${z.urgencyLevel}">${z.urgencyLevel}</span></td>
        <td>${z.crisisWeaveDispatchMin} min (${z.assignedAgent})</td>
        <td>${z.baselineDispatchMin} min</td>
        <td>${z.crisisWeaveArrivalMin} min ${z.reachedWithinThreshold ? '✓' : '✗'} <span class="hint-text">(Base: ${z.baselineArrivalMin}m)</span></td>
      </tr>
    `).join('');

    const slider = document.getElementById('sim-tick-slider');
    const frameCount = sim.timelineFrames?.length || 1;
    slider.max = Math.max(0, frameCount - 1);
    slider.value = 0;
    renderFrame(0);
  }

  function renderFrame(tickIndex) {
    const gridEl = document.getElementById('sim-grid');
    if (!activeSimulation || !activeSimulation.timelineFrames?.[tickIndex]) {
      gridEl.innerHTML = '';
      return;
    }
    const frame = activeSimulation.timelineFrames[tickIndex];
    document.getElementById('sim-tick-label').textContent = `Tick ${frame.tick} (${frame.minute} min)`;

    const agentMap = new Map();
    (frame.agents || []).forEach((a) => {
      agentMap.set(`${a.row},${a.col}`, a.id.replace('TEAM-', 'T'));
    });

    const cellsHtml = [];
    for (let r = 0; r < frame.grid.length; r++) {
      for (let c = 0; c < frame.grid[r].length; c++) {
        const val = frame.grid[r][c];
        const agentTag = agentMap.get(`${r},${c}`);
        cellsHtml.push(
          `<div class="ca-cell state-${val} ${agentTag ? 'has-agent' : ''}" title="Row ${r}, Col ${c}: state=${val}">${agentTag || ''}</div>`
        );
      }
    }
    gridEl.innerHTML = cellsHtml.join('');
  }

  window.CrisisWeaveSim = {
    initSimulationModule,
    loadRuns
  };
})();
