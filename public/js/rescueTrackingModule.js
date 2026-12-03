(function () {
  let state = {
    teams: [],
    zones: [],
    reports: [],
    selectedTeamId: null,
    previewRoutes: [],
    previewWarning: null,
    selectedPreviewIndex: 0
  };

  let gpsWatchId = null;
  let gpsTeamId = null;
  let socketRef = null;
  let onRefreshCallback = null;
  let toastFn = null;

  function formatEtaClock(etaSeconds, etaMinutes, status) {
    if (status === 'ARRIVED' || status === 'ON_SITE') return 'Arrived';
    if (status === 'MISSION_COMPLETED') return 'Completed';
    if (status === 'AVAILABLE') return '--';
    const sec = Number(etaSeconds);
    if (Number.isFinite(sec) && sec > 0) {
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      return `${Math.max(1, Math.round(sec / 60))} min (${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')})`;
    }
    const mins = Number(etaMinutes) || 0;
    return mins > 0 ? `${mins} min` : 'Arriving';
  }

  function statusBadgeClass(status) {
    switch (status) {
      case 'AVAILABLE': return 'badge-status-available';
      case 'ASSIGNED':
      case 'DISPATCHED': return 'badge-status-assigned';
      case 'EN_ROUTE':
      case 'ON_THE_WAY': return 'badge-status-enroute';
      case 'ARRIVED':
      case 'ON_SITE': return 'badge-status-arrived';
      case 'MISSION_COMPLETED':
      case 'RETURNING': return 'badge-status-completed';
      default: return '';
    }
  }

  function getSelectedTeam() {
    if (state.teams.length === 0) return null;
    let found = state.teams.find((t) => String(t._id) === String(state.selectedTeamId));
    if (!found) {
      // Auto-select first active team if any, otherwise first team
      found = state.teams.find((t) => t.status !== 'AVAILABLE') || state.teams[0];
      state.selectedTeamId = found ? String(found._id) : null;
    }
    return found;
  }

  function parseEmergencySelection(val) {
    if (!val) return null;
    const [kind, id] = val.split(':');
    if (kind === 'zone') {
      const z = state.zones.find((item) => String(item._id) === id);
      if (!z) return null;
      return { zoneId: z._id, reportId: null, lat: z.centroid.lat, lng: z.centroid.lng, label: `${z.zoneCode}: ${z.name}` };
    }
    if (kind === 'report') {
      const r = state.reports.find((item) => String(item._id) === id);
      if (!r) return null;
      return {
        zoneId: r.clusterId?._id || r.clusterId || null,
        reportId: r._id,
        lat: r.location.lat,
        lng: r.location.lng,
        label: `${r.reportCode}: ${r.location.address || r.category}`
      };
    }
    return null;
  }

  function renderAssignmentControls() {
    const emergencySelect = document.getElementById('rot-emergency-select');
    const teamSelect = document.getElementById('rot-team-select');
    if (!emergencySelect || !teamSelect) return;

    const prevEmergency = emergencySelect.value;
    const prevTeam = teamSelect.value;

    const activeZones = state.zones.filter((z) => z.responseStatus !== 'RESOLVED');
    const activeReports = state.reports.filter((r) => r.status !== 'RESOLVED' && !r.isDuplicate).slice(0, 20);

    let emergencyOptions = '<option value="">-- Select Incident / Emergency --</option>';
    if (activeReports.length > 0) {
      emergencyOptions += '<optgroup label="Citizen Emergency Reports">';
      activeReports.forEach((r) => {
        const audioTag = r.voiceRecording?.hasAudio ? ' [Voice]' : '';
        emergencyOptions += `<option value="report:${r._id}">${r.reportCode} • ${r.category.toUpperCase()}${audioTag} — ${r.location?.address || 'Pinned Site'}</option>`;
      });
      emergencyOptions += '</optgroup>';
    }
    if (activeZones.length > 0) {
      emergencyOptions += '<optgroup label="Clustered Affected Zones">';
      activeZones.forEach((z) => {
        emergencyOptions += `<option value="zone:${z._id}">${z.zoneCode} [${z.effectiveUrgencyLevel}] — ${z.name}</option>`;
      });
      emergencyOptions += '</optgroup>';
    }
    emergencySelect.innerHTML = emergencyOptions;
    if (prevEmergency && emergencySelect.querySelector(`option[value="${prevEmergency}"]`)) {
      emergencySelect.value = prevEmergency;
    } else if (activeReports.length > 0) {
      emergencySelect.value = `report:${activeReports[0]._id}`;
    } else if (activeZones.length > 0) {
      emergencySelect.value = `zone:${activeZones[0]._id}`;
    }

    const availableTeams = state.teams.filter((t) => t.status === 'AVAILABLE' || t.status === 'MISSION_COMPLETED');
    if (availableTeams.length === 0) {
      teamSelect.innerHTML = '<option value="">All rescue teams are currently deployed</option>';
    } else {
      teamSelect.innerHTML = availableTeams.map((t) =>
        `<option value="${t._id}">${t.teamCode} — ${t.name} (${t.statusLabel || t.status})</option>`
      ).join('');
      if (prevTeam && teamSelect.querySelector(`option[value="${prevTeam}"]`)) {
        teamSelect.value = prevTeam;
      }
    }
  }

  function renderPreviewBox() {
    const box = document.getElementById('rot-preview-box');
    if (!box) return;
    if (!state.previewRoutes || state.previewRoutes.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    box.classList.remove('hidden');
    const warnHtml = state.previewWarning
      ? `<div class="rot-warning-note">${state.previewWarning}</div>`
      : '';
    const chipsHtml = state.previewRoutes.map((r, idx) => `
      <button type="button" class="rot-route-chip ${idx === state.selectedPreviewIndex ? 'active' : ''}" data-preview-idx="${idx}">
        <strong>Route ${idx + 1}</strong>: ${r.distanceKm} km &bull; ~${r.durationMinutes} min
        <span class="hint-text" style="display:block;">${r.summary || 'Road route'}</span>
      </button>
    `).join('');

    box.innerHTML = `
      <div style="font-size:0.8rem;font-weight:700;margin-bottom:4px;">OSRM Route Preview (Select preferred route before assigning):</div>
      ${warnHtml}
      <div class="rot-routes-grid">${chipsHtml}</div>
    `;

    box.querySelectorAll('[data-preview-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedPreviewIndex = Number(btn.dataset.previewIdx);
        renderPreviewBox();
      });
    });
  }

  function renderTeamSelectorList() {
    const container = document.getElementById('rot-teams-switcher');
    if (!container) return;
    const selected = getSelectedTeam();

    container.innerHTML = state.teams.map((t) => {
      const isSelected = selected && String(t._id) === String(selected._id);
      const statusText = t.statusLabel || t.status;
      const isActive = t.status !== 'AVAILABLE';
      return `
        <button type="button" class="rot-team-pill ${isSelected ? 'selected' : ''}" data-select-team="${t._id}">
          <div class="rot-pill-top">
            <strong>${t.teamCode}</strong>
            <span class="badge ${statusBadgeClass(t.status)}">${statusText}</span>
          </div>
          <div class="rot-pill-name">${t.name}</div>
          <div class="rot-pill-meta">
            ${isActive ? `${t.distanceRemainingKm ?? 0} km &bull; ${formatEtaClock(t.etaSeconds, t.etaMinutes, t.status)}` : 'Ready at base'}
          </div>
        </button>
      `;
    }).join('');

    container.querySelectorAll('[data-select-team]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectTeam(btn.dataset.selectTeam, true);
      });
    });
  }

  function updateMapHud(team) {
    const hud = document.getElementById('map-live-hud');
    if (!hud) return;
    if (!team || team.status === 'AVAILABLE' || !team.targetLocation?.lat) {
      hud.classList.add('hidden');
      return;
    }

    hud.classList.remove('hidden');
    const isRealGps = team.trackingMode === 'REAL_GPS';
    const statusText = team.statusLabel || team.status;
    const pct = Math.min(100, Math.max(0, Math.round(team.progressPercent || 0)));

    hud.innerHTML = `
      <div class="hud-top">
        <div>
          <span class="hud-team">${team.teamCode} &bull; ${team.name}</span>
          <span class="badge ${statusBadgeClass(team.status)}">${statusText}</span>
        </div>
        <span class="badge ${isRealGps ? 'badge-gps-real' : 'badge-gps-sim'}">
          ${isRealGps ? 'LIVE BROWSER GPS' : 'SIMULATED ROUTE'}
        </span>
      </div>
      <div class="hud-metrics">
        <div><span class="hud-label">ETA</span><strong>${formatEtaClock(team.etaSeconds, team.etaMinutes, team.status)}</strong></div>
        <div><span class="hud-label">Remaining</span><strong>${Number(team.distanceRemainingKm ?? 0).toFixed(2)} km</strong></div>
        <div><span class="hud-label">Progress</span><strong>${pct}%</strong></div>
      </div>
      <div class="hud-progress-track"><div class="hud-progress-fill" style="width:${pct}%"></div></div>
      <div class="hud-dest">To: <strong>${team.targetLocation.zoneName || 'Incident Location'}</strong></div>
    `;
  }

  function renderSelectedTeamDetails() {
    const container = document.getElementById('rot-selected-detail');
    if (!container) return;
    const team = getSelectedTeam();
    updateMapHud(team);

    if (!team) {
      container.innerHTML = '<div class="info-callout">No rescue teams available.</div>';
      return;
    }

    const statusText = team.statusLabel || team.status;
    const isAssigned = team.status !== 'AVAILABLE' && team.targetLocation && Number.isFinite(team.targetLocation.lat);
    const isRealGps = team.trackingMode === 'REAL_GPS';
    const isRunning = team.simulationState === 'RUNNING';
    const isPaused = team.simulationState === 'PAUSED';
    const isGpsStreamingHere = gpsWatchId !== null && String(gpsTeamId) === String(team._id);
    const pct = Math.min(100, Math.max(0, Math.round(team.progressPercent || 0)));

    // Find linked report audio if any
    let linkedAudio = null;
    if (team.assignedReportId && typeof team.assignedReportId === 'object' && team.assignedReportId.voiceRecording?.hasAudio) {
      linkedAudio = team.assignedReportId.voiceRecording;
    } else if (team.assignedZoneId) {
      const z = state.zones.find((item) => String(item._id) === String(team.assignedZoneId._id || team.assignedZoneId));
      const repWithAudio = z?.reportIds?.find((r) => r.voiceRecording?.hasAudio);
      if (repWithAudio) linkedAudio = repWithAudio.voiceRecording;
    }

    const altRoutes = team.alternativeRoutes || [];
    const altHtml = altRoutes.length > 0
      ? `
        <div class="rot-section">
          <div class="rot-section-title">
            Road Routes (${team.routeIsFallback ? 'Fallback Corridor Mode' : 'OSRM Routing'})
          </div>
          ${team.routeIsFallback ? '<div class="rot-warning-note">OSRM live server unavailable; using fallback road-corridor estimate.</div>' : ''}
          <div class="rot-routes-grid">
            ${altRoutes.map((r) => `
              <button type="button" class="rot-route-chip ${r.index === team.selectedRouteIndex ? 'active' : ''}" data-switch-route="${r.index}">
                <strong>Route ${r.index + 1} ${r.index === 0 ? '(Primary)' : '(Alt)'}</strong>: ${r.distanceKm} km &bull; ~${r.durationMinutes} min
                <span class="hint-text" style="display:block;">${r.summary || 'Road corridor'}</span>
              </button>
            `).join('')}
          </div>
        </div>
      `
      : '';

    const audioHtml = linkedAudio && linkedAudio.audioDataUrl
      ? `
        <div class="rot-audio-box">
          <strong>Citizen Emergency Voice Recording (${linkedAudio.durationSeconds || 0}s):</strong>
          ${linkedAudio.transcript ? `<div class="hint-text">"${linkedAudio.transcript}"</div>` : ''}
          <audio controls src="${linkedAudio.audioDataUrl}" style="width:100%;margin-top:4px;height:34px;"></audio>
        </div>
      `
      : '';

    container.innerHTML = `
      <div class="rot-detail-card">
        <div class="card-top">
          <div>
            <h4 style="margin:0;">${team.teamCode} &mdash; ${team.name}</h4>
            <div class="hint-text">${team.vehicleType} &bull; Crew: ${team.personnelCount} &bull; Spec: ${team.specialization}</div>
          </div>
          <span class="badge ${statusBadgeClass(team.status)}">${statusText}</span>
        </div>

        <div class="rot-mode-banner ${isRealGps ? 'real' : 'sim'}">
          <strong>Tracking Mode:</strong>
          ${isRealGps
            ? `Real Browser GPS ${team.gpsTelemetry?.accuracyMeters ? `(±${Math.round(team.gpsTelemetry.accuracyMeters)}m)` : ''}`
            : `Simulated Route Movement (${team.simulationSpeed || 1}x speed)`}
          ${team.gpsTelemetry?.fallbackReason ? `<div class="hint-text">${team.gpsTelemetry.fallbackReason}</div>` : ''}
        </div>

        ${isAssigned ? `
          <div class="rot-kpi-row">
            <div class="rot-kpi">
              <span class="kpi-label">Distance Remaining</span>
              <strong>${Number(team.distanceRemainingKm ?? 0).toFixed(2)} km</strong>
            </div>
            <div class="rot-kpi">
              <span class="kpi-label">Estimated Arrival (ETA)</span>
              <strong>${formatEtaClock(team.etaSeconds, team.etaMinutes, team.status)}</strong>
            </div>
          </div>

          <div class="hud-progress-track" style="margin:6px 0;"><div class="hud-progress-fill" style="width:${pct}%"></div></div>

          <div class="rot-coords-grid">
            <div>
              <span class="kpi-label">Current Team Location</span>
              <div>${team.currentLocation.lat.toFixed(5)}, ${team.currentLocation.lng.toFixed(5)}</div>
            </div>
            <div>
              <span class="kpi-label">Incident Location</span>
              <div>${team.targetLocation.lat.toFixed(5)}, ${team.targetLocation.lng.toFixed(5)}</div>
            </div>
          </div>

          <div class="rot-incident-box">
            <strong>Assigned Emergency:</strong> ${team.incidentDetails?.title || team.targetLocation.zoneName}<br/>
            <span class="hint-text">
              Category: <b>${String(team.incidentDetails?.category || '').toUpperCase()}</b> &bull;
              Severity: <b>${team.incidentDetails?.severity || 'HIGH'}</b> &bull;
              People: ${team.incidentDetails?.affectedPeople || 1}
            </span>
            <p style="margin:4px 0 0;font-size:0.82rem;">${team.incidentDetails?.description || ''}</p>
            ${audioHtml}
          </div>

          ${altHtml}

          <div class="rot-section">
            <div class="rot-section-title">Simulation Playback &amp; Real GPS Controls</div>
            <div class="btn-row">
              <button type="button" class="btn btn-primary btn-sm" id="rot-sim-start" ${isRunning ? 'disabled' : ''}>Start</button>
              <button type="button" class="btn btn-outline btn-sm" id="rot-sim-pause" ${!isRunning ? 'disabled' : ''}>Pause</button>
              <button type="button" class="btn btn-outline btn-sm" id="rot-sim-resume" ${!isPaused ? 'disabled' : ''}>Resume</button>
              <button type="button" class="btn btn-outline btn-sm" id="rot-sim-reset">Reset</button>
              <select id="rot-sim-speed" aria-label="Simulation Speed" style="width:auto;padding:4px 8px;font-size:0.8rem;">
                <option value="1" ${Number(team.simulationSpeed) === 1 ? 'selected' : ''}>1x Speed</option>
                <option value="2" ${Number(team.simulationSpeed) === 2 ? 'selected' : ''}>2x Speed</option>
                <option value="5" ${Number(team.simulationSpeed) === 5 ? 'selected' : ''}>5x Speed</option>
              </select>
            </div>
            <div class="btn-row" style="margin-top:6px;">
              <button type="button" class="btn ${isGpsStreamingHere ? 'btn-danger' : 'btn-outline'} btn-sm" id="rot-gps-toggle">
                ${isGpsStreamingHere ? 'Stop Real Browser GPS' : 'Use Real Browser GPS'}
              </button>
              <button type="button" class="btn btn-outline btn-sm" id="rot-focus-map">Center Map on Route</button>
            </div>
          </div>

          <div class="rot-section">
            <div class="rot-section-title">Mission Lifecycle Status</div>
            <div class="btn-row">
              <button type="button" class="btn btn-outline btn-sm" data-rot-status="ARRIVED" ${team.status === 'ARRIVED' || team.status === 'ON_SITE' ? 'disabled' : ''}>Mark Arrived</button>
              <button type="button" class="btn btn-primary btn-sm" data-rot-status="MISSION_COMPLETED" ${team.status === 'MISSION_COMPLETED' ? 'disabled' : ''}>Mission Completed</button>
              <button type="button" class="btn btn-outline btn-sm" data-rot-status="AVAILABLE">Reset to Available</button>
            </div>
          </div>
        ` : `
          <div class="info-callout" style="margin-top:10px;">
            <strong>${team.teamCode}</strong> is currently <b>Available</b> at ${team.baseLocation?.name || 'Base Station'} (${team.currentLocation.lat.toFixed(4)}, ${team.currentLocation.lng.toFixed(4)}).
            Select an emergency above and click <b>Assign Team</b> to calculate an OSRM route and begin live tracking.
          </div>
        `}
      </div>
    `;

    // Wire route switching
    container.querySelectorAll('[data-switch-route]').forEach((btn) => {
      btn.addEventListener('click', () => switchTeamRoute(team._id, Number(btn.dataset.switchRoute)));
    });

    // Wire simulation controls
    const startBtn = document.getElementById('rot-sim-start');
    const pauseBtn = document.getElementById('rot-sim-pause');
    const resumeBtn = document.getElementById('rot-sim-resume');
    const resetBtn = document.getElementById('rot-sim-reset');
    const speedSel = document.getElementById('rot-sim-speed');
    const gpsBtn = document.getElementById('rot-gps-toggle');
    const focusBtn = document.getElementById('rot-focus-map');

    if (startBtn) startBtn.addEventListener('click', () => sendSimulationAction(team._id, 'start'));
    if (pauseBtn) pauseBtn.addEventListener('click', () => sendSimulationAction(team._id, 'pause'));
    if (resumeBtn) resumeBtn.addEventListener('click', () => sendSimulationAction(team._id, 'resume'));
    if (resetBtn) resetBtn.addEventListener('click', () => sendSimulationAction(team._id, 'reset'));
    if (speedSel) speedSel.addEventListener('change', () => sendSimulationAction(team._id, 'speed', Number(speedSel.value)));
    if (gpsBtn) gpsBtn.addEventListener('click', () => toggleRealBrowserGps(team._id));
    if (focusBtn) focusBtn.addEventListener('click', () => window.CrisisWeaveMap.focusTeamOperation(team));

    container.querySelectorAll('[data-rot-status]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const newStatus = btn.dataset.rotStatus;
          if (gpsWatchId !== null && String(gpsTeamId) === String(team._id) && newStatus === 'AVAILABLE') {
            stopBrowserGps();
          }
          await window.CrisisWeaveAPI.request(`/api/coordination/teams/${team._id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({
              status: newStatus,
              actorName: document.getElementById('role-select')?.value || 'Coordinator'
            })
          });
          toastFn(`Team ${team.teamCode} status updated to ${newStatus.replace('_', ' ')}.`, 'success');
          await onRefreshCallback();
        } catch (err) {
          toastFn(err.message, 'error');
        }
      });
    });
  }

  async function sendSimulationAction(teamId, action, speedOverride = null) {
    try {
      stopBrowserGps();
      const speedEl = document.getElementById('rot-sim-speed');
      const speed = speedOverride ?? (speedEl ? Number(speedEl.value) : 1);
      const res = await window.CrisisWeaveAPI.request(`/api/coordination/teams/${teamId}/simulation`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          speed,
          actorName: document.getElementById('role-select')?.value || 'Coordinator'
        })
      });
      upsertTeamInState(res.team);
      if (action === 'start') toastFn(`Started route simulation for ${res.team.teamCode}.`, 'success');
      if (action === 'pause') toastFn(`Paused simulation for ${res.team.teamCode}.`);
      if (action === 'resume') toastFn(`Resumed simulation for ${res.team.teamCode}.`, 'success');
      if (action === 'reset') toastFn(`Reset ${res.team.teamCode} to route origin.`);
    } catch (err) {
      toastFn(err.message, 'error');
    }
  }

  async function switchTeamRoute(teamId, routeIndex) {
    try {
      const res = await window.CrisisWeaveAPI.request(`/api/coordination/teams/${teamId}/route`, {
        method: 'PATCH',
        body: JSON.stringify({
          routeIndex,
          actorName: document.getElementById('role-select')?.value || 'Coordinator'
        })
      });
      upsertTeamInState(res.team);
      window.CrisisWeaveMap.focusTeamOperation(res.team);
      toastFn(`Switched ${res.team.teamCode} to Route #${routeIndex + 1}.`, 'success');
    } catch (err) {
      toastFn(err.message, 'error');
    }
  }

  function stopBrowserGps() {
    if (gpsWatchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchId);
    }
    gpsWatchId = null;
    gpsTeamId = null;
  }

  async function toggleRealBrowserGps(teamId) {
    if (gpsWatchId !== null && String(gpsTeamId) === String(teamId)) {
      stopBrowserGps();
      await window.CrisisWeaveAPI.request(`/api/coordination/teams/${teamId}/gps`, {
        method: 'PATCH',
        body: JSON.stringify({
          trackingMode: 'SIMULATED',
          fallbackReason: 'Coordinator switched back to Simulated Route Mode'
        })
      }).catch(() => {});
      toastFn('Stopped Real Browser GPS; switched back to Simulation Mode.');
      renderSelectedTeamDetails();
      return;
    }

    if (!navigator.geolocation) {
      await window.CrisisWeaveAPI.request(`/api/coordination/teams/${teamId}/gps`, {
        method: 'PATCH',
        body: JSON.stringify({
          trackingMode: 'SIMULATED',
          fallbackReason: 'Browser Geolocation API unavailable on this device'
        })
      }).catch(() => {});
      toastFn('Browser Geolocation unavailable — remaining in Simulation Mode.', 'error');
      return;
    }

    stopBrowserGps();
    gpsTeamId = teamId;
    toastFn('Requesting Browser Geolocation permission for Real GPS tracking...');

    gpsWatchId = navigator.geolocation.watchPosition(
      async (pos) => {
        const payload = {
          teamId,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy,
          headingDeg: pos.coords.heading,
          speedKmph: pos.coords.speed ? Math.round(pos.coords.speed * 3.6) : null
        };
        if (socketRef && socketRef.connected) {
          socketRef.emit('team:gps_update', payload, (ack) => {
            if (ack && ack.ok && ack.team) upsertTeamInState(ack.team);
          });
        } else {
          const res = await window.CrisisWeaveAPI.request(`/api/coordination/teams/${teamId}/gps`, {
            method: 'PATCH',
            body: JSON.stringify(payload)
          }).catch(() => null);
          if (res?.team) upsertTeamInState(res.team);
        }
      },
      async (err) => {
        stopBrowserGps();
        const reason = err.code === 1
          ? 'Location permission denied — falling back to Simulation Mode'
          : 'GPS signal unavailable — falling back to Simulation Mode';
        await window.CrisisWeaveAPI.request(`/api/coordination/teams/${teamId}/gps`, {
          method: 'PATCH',
          body: JSON.stringify({ trackingMode: 'SIMULATED', fallbackReason: reason })
        }).catch(() => {});
        toastFn(reason, 'error');
        await onRefreshCallback();
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 8000 }
    );
    renderSelectedTeamDetails();
  }

  function upsertTeamInState(updatedTeam) {
    if (!updatedTeam) return;
    const idx = state.teams.findIndex((t) => String(t._id) === String(updatedTeam._id));
    if (idx >= 0) {
      state.teams[idx] = updatedTeam;
    } else {
      state.teams.push(updatedTeam);
    }
    window.CrisisWeaveMap.updateTeamsLive(state.teams);
    renderTeamSelectorList();
    renderSelectedTeamDetails();
    if (window.CrisisWeaveCoordinator && window.CrisisWeaveCoordinator.renderTeams) {
      window.CrisisWeaveCoordinator.renderTeams(state.teams);
    }
  }

  function selectTeam(teamId, fitMap = false) {
    state.selectedTeamId = teamId ? String(teamId) : null;
    window.CrisisWeaveMap.setSelectedTeam(state.selectedTeamId, fitMap);
    renderTeamSelectorList();
    renderSelectedTeamDetails();
  }

  function initRescueTrackingModule({ socket, onRefresh, showToast }) {
    socketRef = socket;
    onRefreshCallback = onRefresh;
    toastFn = showToast;

    const previewBtn = document.getElementById('rot-preview-route-btn');
    const assignBtn = document.getElementById('rot-assign-btn');
    const startAllBtn = document.getElementById('rot-assign-start-btn');

    if (previewBtn) {
      previewBtn.addEventListener('click', async () => {
        const emSel = parseEmergencySelection(document.getElementById('rot-emergency-select').value);
        const teamId = document.getElementById('rot-team-select').value;
        const team = state.teams.find((t) => String(t._id) === teamId);
        if (!emSel || !team) {
          toastFn('Select both an emergency incident and an available rescue team.', 'error');
          return;
        }
        try {
          const data = await window.CrisisWeaveAPI.request(
            `/api/coordination/route?fromLat=${team.currentLocation.lat}&fromLng=${team.currentLocation.lng}&toLat=${emSel.lat}&toLng=${emSel.lng}&speedKmph=${team.currentLocation.speedKmph || 36}`
          );
          state.previewRoutes = data.routes || [];
          state.previewWarning = data.warning || null;
          state.selectedPreviewIndex = 0;
          renderPreviewBox();
          window.CrisisWeaveMap.showRoutePreview(
            state.previewRoutes,
            team.currentLocation,
            { lat: emSel.lat, lng: emSel.lng }
          );
          toastFn(
            data.isFallback
              ? 'OSRM unreachable; showing fallback road-corridor routes.'
              : `Calculated ${state.previewRoutes.length} OSRM road route(s).`,
            data.isFallback ? 'error' : 'success'
          );
        } catch (err) {
          toastFn(err.message, 'error');
        }
      });
    }

    async function handleAssign(autoStart) {
      const emSel = parseEmergencySelection(document.getElementById('rot-emergency-select').value);
      const teamId = document.getElementById('rot-team-select').value;
      if (!emSel || !teamId) {
        toastFn('Select an emergency and an available rescue team to assign.', 'error');
        return;
      }
      try {
        const res = await window.CrisisWeaveAPI.request('/api/coordination/assign', {
          method: 'POST',
          body: JSON.stringify({
            zoneId: emSel.zoneId,
            reportId: emSel.reportId,
            teamId,
            routeIndex: state.selectedPreviewIndex || 0,
            initialStatus: autoStart ? 'EN_ROUTE' : 'ASSIGNED',
            trackingMode: 'SIMULATED',
            actorName: document.getElementById('role-select')?.value || 'Coordinator'
          })
        });
        state.previewRoutes = [];
        state.previewWarning = null;
        renderPreviewBox();
        window.CrisisWeaveMap.clearRoutePreview();
        state.selectedTeamId = String(res.team._id);
        window.CrisisWeaveMap.setSelectedTeam(state.selectedTeamId, true);
        if (res.routingWarning) {
          toastFn(res.routingWarning, 'error');
        } else {
          toastFn(
            autoStart
              ? `Assigned ${res.team.teamCode} and started live route simulation!`
              : `Assigned ${res.team.teamCode} (${res.team.routeDistanceKm} km, ETA ${res.team.etaMinutes} min). Click Start to simulate movement.`,
            'success'
          );
        }
        await onRefreshCallback();
      } catch (err) {
        toastFn(err.message, 'error');
      }
    }

    if (assignBtn) assignBtn.addEventListener('click', () => handleAssign(false));
    if (startAllBtn) startAllBtn.addEventListener('click', () => handleAssign(true));

    // Map click events for team & alt route selection
    window.addEventListener('crisisweave:select-team', (e) => {
      if (e.detail?.teamId) selectTeam(e.detail.teamId, true);
    });
    window.addEventListener('crisisweave:select-alt-route', (e) => {
      if (e.detail?.teamId && Number.isFinite(e.detail.routeIndex)) {
        switchTeamRoute(e.detail.teamId, e.detail.routeIndex);
      }
    });

    // Socket.IO live listeners
    if (socketRef) {
      socketRef.on('team:location_updated', (payload) => {
        if (payload?.team) upsertTeamInState(payload.team);
      });
      socketRef.on('team:status_changed', (payload) => {
        if (payload?.team) {
          upsertTeamInState(payload.team);
          if (payload.team.status === 'ARRIVED') {
            toastFn(`${payload.team.teamCode} has ARRIVED at ${payload.team.targetLocation?.zoneName || 'the emergency location'}!`, 'success');
          }
        }
      });
      socketRef.on('team:route_selected', (payload) => {
        if (payload?.team) upsertTeamInState(payload.team);
      });
      socketRef.on('team:assigned', (payload) => {
        if (payload?.team) upsertTeamInState(payload.team);
      });
      socketRef.on('report:created', () => {
        if (onRefreshCallback) onRefreshCallback();
      });
      socketRef.on('reports:synced', () => {
        if (onRefreshCallback) onRefreshCallback();
      });
    }
  }

  function updateData({ teams = [], zones = [], reports = [] }) {
    state.teams = teams;
    state.zones = zones;
    state.reports = reports;
    const selected = getSelectedTeam();
    if (selected) {
      window.CrisisWeaveMap.setSelectedTeam(selected._id, false);
    }
    renderAssignmentControls();
    renderTeamSelectorList();
    renderSelectedTeamDetails();
  }

  window.CrisisWeaveTracking = {
    initRescueTrackingModule,
    updateData,
    selectTeam,
    upsertTeamInState,
    formatEtaClock
  };
})();
