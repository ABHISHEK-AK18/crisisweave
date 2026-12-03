(function () {
  let autoTrackTimer = null;
  let socket = null;

  function showToast(message, type = 'info') {
    const region = document.getElementById('toast-region');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    region.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function switchTab(tabName) {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('active', panel.id === `tab-${tabName}`);
    });
    if (tabName === 'dashboard') {
      window.CrisisWeaveMap.refreshSize();
    }
    if (tabName === 'admin') {
      window.CrisisWeaveAdmin.loadAdminData();
    }
  }

  async function refreshAllData() {
    try {
      const [overview, zonesRes, reportsRes, teamsRes, suppliesRes, weatherRes] = await Promise.all([
        window.CrisisWeaveAPI.request('/api/admin/overview'),
        window.CrisisWeaveAPI.request('/api/zones'),
        window.CrisisWeaveAPI.request('/api/reports'),
        window.CrisisWeaveAPI.request('/api/coordination/teams'),
        window.CrisisWeaveAPI.request('/api/coordination/supplies'),
        window.CrisisWeaveAPI.request('/api/external/weather')
      ]);

      const zones = zonesRes.zones || [];
      const reports = reportsRes.reports || [];
      const teams = teamsRes.teams || [];
      const supplies = suppliesRes.supplies || [];
      const weather = weatherRes.weather;

      // Update KPI strip
      document.getElementById('kpi-reports').textContent = overview.reportCount;
      document.getElementById('kpi-duplicates').textContent = `${overview.duplicateCount} duplicates merged`;
      document.getElementById('kpi-zones').textContent = overview.zoneCount;
      const critCount = zones.filter((z) => z.effectiveUrgencyLevel === 'CRITICAL').length;
      document.getElementById('kpi-critical').textContent = `${critCount} critical priority`;
      document.getElementById('kpi-teams').textContent = overview.teamCount;
      const activeTeams = teams.filter((t) => t.status === 'EN_ROUTE' || t.status === 'ON_SITE').length;
      document.getElementById('kpi-enroute').textContent = `${activeTeams} en-route / on-site`;
      document.getElementById('kpi-overrides').textContent = overview.overrideCount;

      if (weather) {
        document.getElementById('weather-summary').textContent =
          `Weather: ${weather.condition} • ${weather.temperatureC}°C • Rain ${weather.rainfallMmHr}mm/hr (Risk ${weather.weatherRiskScore}/100)`;
      }

      window.CrisisWeaveCoordinator.renderZones(zones);
      window.CrisisWeaveCoordinator.renderTeams(teams);
      window.CrisisWeaveCoordinator.renderSupplies(supplies);
      window.CrisisWeaveCitizen.renderRecentReports(reports);
      window.CrisisWeaveMap.renderData({ zones, reports, teams, supplies });
      if (window.CrisisWeaveTracking) {
        window.CrisisWeaveTracking.updateData({ teams, zones, reports });
      }
    } catch (err) {
      if (!window.CrisisWeaveAPI.isOffline()) {
        showToast(`Refresh error: ${err.message}`, 'error');
      }
    }
  }

  function updateNetworkIndicator() {
    const offline = window.CrisisWeaveAPI.isOffline();
    const btn = document.getElementById('toggle-offline-btn');
    const dot = document.getElementById('network-status-dot');
    const label = document.getElementById('network-status-label');
    btn.setAttribute('aria-pressed', String(offline));
    dot.classList.toggle('offline', offline);
    dot.classList.toggle('online', !offline);
    label.textContent = offline ? 'Offline (Outage Sim)' : 'Online';
  }

  async function bootstrap() {
    window.CrisisWeaveMap.initMap('osm_standard');

    // Initialize Socket.IO real-time channel
    const socketBadge = document.getElementById('socket-status-badge');
    if (typeof window.io === 'function') {
      socket = window.io();
      socket.on('connect', () => {
        if (socketBadge) {
          socketBadge.textContent = 'Socket.IO Live';
          socketBadge.className = 'badge badge-success';
        }
      });
      socket.on('disconnect', () => {
        if (socketBadge) {
          socketBadge.textContent = 'Reconnecting...';
          socketBadge.className = 'badge badge-HIGH';
        }
      });
    } else if (socketBadge) {
      socketBadge.textContent = 'REST Polling';
    }

    // Navigation tabs
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Role switcher convenience (switches default active tab context)
    document.getElementById('role-select').addEventListener('change', (e) => {
      const role = e.target.value;
      if (role === 'Citizen') switchTab('reporting');
      else if (role === 'Administrator') switchTab('admin');
      else switchTab('dashboard');
      showToast(`Switched active persona to ${role}.`);
    });

    // Accessibility controls
    document.getElementById('toggle-contrast-btn').addEventListener('click', (e) => {
      const active = document.body.classList.toggle('high-contrast');
      e.currentTarget.setAttribute('aria-pressed', String(active));
    });

    document.getElementById('toggle-textsize-btn').addEventListener('click', (e) => {
      const active = document.body.classList.toggle('large-text');
      e.currentTarget.setAttribute('aria-pressed', String(active));
    });

    // Offline simulation + auto-sync
    document.getElementById('toggle-offline-btn').addEventListener('click', async () => {
      const next = !window.CrisisWeaveAPI.getSimulatedOffline();
      window.CrisisWeaveAPI.setSimulatedOffline(next);
      updateNetworkIndicator();
      if (!next && window.CrisisWeaveAPI.getOutbox().length > 0) {
        try {
          const res = await window.CrisisWeaveAPI.syncOfflineOutbox();
          showToast(`Connection restored: Auto-synced ${res.syncedCount} offline report(s) to MongoDB!`, 'success');
          window.CrisisWeaveCitizen.renderOutbox();
          await refreshAllData();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    });

    document.getElementById('sync-outbox-btn').addEventListener('click', async () => {
      try {
        const res = await window.CrisisWeaveAPI.syncOfflineOutbox();
        showToast(`Synced ${res.syncedCount} report(s) to MongoDB.`, 'success');
        window.CrisisWeaveCitizen.renderOutbox();
        await refreshAllData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    window.addEventListener('online', async () => {
      updateNetworkIndicator();
      if (!window.CrisisWeaveAPI.getSimulatedOffline() && window.CrisisWeaveAPI.getOutbox().length > 0) {
        const res = await window.CrisisWeaveAPI.syncOfflineOutbox();
        showToast(`Back online: Synced ${res.syncedCount} offline report(s).`, 'success');
        await refreshAllData();
      }
    });
    window.addEventListener('offline', updateNetworkIndicator);

    // Map layer & tracking controls
    document.getElementById('map-layer-select').addEventListener('change', (e) => {
      window.CrisisWeaveMap.setMapLayer(e.target.value);
    });

    document.getElementById('advance-tracking-btn').addEventListener('click', async () => {
      try {
        const res = await window.CrisisWeaveAPI.request('/api/coordination/tracking/tick', { method: 'POST' });
        if (res.updatedCount === 0) {
          showToast('No EN_ROUTE teams currently moving. Dispatch a team to track live GPS movement.');
        } else {
          showToast(`Updated live GPS position for ${res.updatedCount} rescue unit(s).`, 'success');
        }
        await refreshAllData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('auto-track-btn').addEventListener('click', (e) => {
      const btn = e.currentTarget;
      if (autoTrackTimer) {
        clearInterval(autoTrackTimer);
        autoTrackTimer = null;
        btn.textContent = 'Auto-Track: OFF';
        btn.setAttribute('aria-pressed', 'false');
      } else {
        btn.textContent = 'Auto-Track: ON';
        btn.setAttribute('aria-pressed', 'true');
        autoTrackTimer = setInterval(async () => {
          await window.CrisisWeaveAPI.request('/api/coordination/tracking/tick', { method: 'POST' }).catch(() => {});
          await refreshAllData();
        }, 3000);
      }
    });

    document.getElementById('map-search-btn').addEventListener('click', async () => {
      const q = document.getElementById('map-search-input').value.trim();
      if (!q) return;
      try {
        const data = await window.CrisisWeaveAPI.request(`/api/external/geocode?q=${encodeURIComponent(q)}`);
        const first = data.results?.[0];
        if (first) {
          window.CrisisWeaveMap.focusLocation(first.lat, first.lng, `${first.name} (${first.provider})`);
          showToast(`Located via ${first.provider}`, 'success');
        } else {
          showToast('No matching landmark found. Try Yelahanka, Hebbal, Peenya, or BMSIT&M.', 'error');
        }
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    document.getElementById('recluster-btn').addEventListener('click', async () => {
      try {
        await window.CrisisWeaveAPI.request('/api/zones/recluster', {
          method: 'POST',
          body: JSON.stringify({ actorName: document.getElementById('role-select').value })
        });
        showToast('Re-clustered active reports & recalculated urgency scores.', 'success');
        await refreshAllData();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    window.CrisisWeaveCitizen.initCitizenModule(refreshAllData, showToast);
    window.CrisisWeaveCoordinator.initCoordinatorModule(refreshAllData, showToast);
    if (window.CrisisWeaveTracking) {
      window.CrisisWeaveTracking.initRescueTrackingModule({
        socket,
        onRefresh: refreshAllData,
        showToast
      });
    }
    await window.CrisisWeaveSim.initSimulationModule(showToast);
    window.CrisisWeaveAdmin.initAdminModule(refreshAllData, showToast);

    updateNetworkIndicator();
    await refreshAllData();
  }

  document.addEventListener('DOMContentLoaded', bootstrap);
})();
