(function () {
  let onRefreshCallback = null;
  let toastFn = null;

  function initAdminModule(onRefresh, showToast) {
    onRefreshCallback = onRefresh;
    toastFn = showToast;

    document.getElementById('admin-config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        clusterRadiusKm: Number(document.getElementById('cfg-cluster-radius').value),
        duplicateDistanceKm: Number(document.getElementById('cfg-dup-radius').value),
        duplicateTimeWindowMinutes: Number(document.getElementById('cfg-dup-window').value),
        urgencyWeights: {
          category: Number(document.getElementById('cfg-w-cat').value),
          density: Number(document.getElementById('cfg-w-den').value),
          elapsedTime: Number(document.getElementById('cfg-w-ela').value),
          accessibility: Number(document.getElementById('cfg-w-acc').value),
          weather: Number(document.getElementById('cfg-w-wea').value)
        },
        weatherMode: document.getElementById('cfg-weather-mode').value,
        defaultMapLayer: document.getElementById('cfg-map-layer').value,
        actorName: document.getElementById('role-select').value
      };

      try {
        await window.CrisisWeaveAPI.request('/api/admin/config', {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        window.CrisisWeaveMap.setMapLayer(payload.defaultMapLayer);
        document.getElementById('map-layer-select').value = payload.defaultMapLayer;
        toastFn('System config saved & zones re-clustered/re-scored.', 'success');
        await onRefreshCallback();
      } catch (err) {
        toastFn(err.message, 'error');
      }
    });

    document.getElementById('add-user-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await window.CrisisWeaveAPI.request('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify({
            fullName: document.getElementById('new-user-name').value.trim(),
            role: document.getElementById('new-user-role').value,
            departmentOrWard: document.getElementById('new-user-ward').value.trim() || 'Bengaluru North'
          })
        });
        document.getElementById('new-user-name').value = '';
        toastFn('Added user to MongoDB.', 'success');
        await loadAdminData();
      } catch (err) {
        toastFn(err.message, 'error');
      }
    });

    document.getElementById('filter-overrides-only').addEventListener('change', loadAdminData);

    document.getElementById('reset-demo-btn').addEventListener('click', async () => {
      try {
        await window.CrisisWeaveAPI.request('/api/admin/reset-demo', { method: 'POST' });
        toastFn('Demo MongoDB dataset reset & re-seeded cleanly.', 'success');
        await onRefreshCallback();
      } catch (err) {
        toastFn(err.message, 'error');
      }
    });
  }

  async function loadAdminData() {
    try {
      const onlyOverrides = document.getElementById('filter-overrides-only').checked;
      const [cfgRes, usersRes, logsRes, healthRes] = await Promise.all([
        window.CrisisWeaveAPI.request('/api/admin/config'),
        window.CrisisWeaveAPI.request('/api/admin/users'),
        window.CrisisWeaveAPI.request(`/api/admin/audit-logs?onlyOverrides=${onlyOverrides}`),
        window.CrisisWeaveAPI.request('/api/external/health')
      ]);

      const cfg = cfgRes.config;
      if (cfg) {
        document.getElementById('cfg-cluster-radius').value = cfg.clusterRadiusKm;
        document.getElementById('cfg-dup-radius').value = cfg.duplicateDistanceKm;
        document.getElementById('cfg-dup-window').value = cfg.duplicateTimeWindowMinutes;
        document.getElementById('cfg-w-cat').value = cfg.urgencyWeights.category;
        document.getElementById('cfg-w-den').value = cfg.urgencyWeights.density;
        document.getElementById('cfg-w-ela').value = cfg.urgencyWeights.elapsedTime;
        document.getElementById('cfg-w-acc').value = cfg.urgencyWeights.accessibility;
        document.getElementById('cfg-w-wea').value = cfg.urgencyWeights.weather;
        document.getElementById('cfg-weather-mode').value = cfg.weatherMode;
        document.getElementById('cfg-map-layer').value = cfg.defaultMapLayer;
      }

      const usersList = document.getElementById('users-list');
      usersList.innerHTML = (usersRes.users || []).map((u) => `
        <div class="item-card">
          <div class="card-top">
            <strong>${u.fullName}</strong>
            <span class="badge">${u.role} &bull; ${u.active ? 'Active' : 'Inactive'}</span>
          </div>
          <div class="hint-text">@${u.username} &bull; ${u.departmentOrWard}</div>
        </div>
      `).join('');

      document.getElementById('cloud-health-box').innerHTML = `
        <strong>Database Layer:</strong> MongoDB (${healthRes.database?.state || 'connected'} @ ${healthRes.database?.name || 'crisisweave'}) &bull;
        <strong>Maps:</strong> ${healthRes.externalAdapters?.mapsAndGeolocation} &bull;
        <strong>Weather:</strong> ${healthRes.externalAdapters?.weatherApi}
      `;

      const logsList = document.getElementById('audit-logs-list');
      logsList.innerHTML = (logsRes.logs || []).map((log) => `
        <div class="item-card">
          <div class="card-top">
            <strong>${log.actionType}</strong>
            <span>
              <span class="badge">${log.actorRole}: ${log.actorName}</span>
              ${log.wasHumanOverride ? '<span class="badge badge-override">HUMAN OVERRIDE</span>' : ''}
            </span>
          </div>
          <p style="margin:4px 0;font-size:0.86rem;">${log.summary}</p>
          ${log.explanation ? `<div class="hint-text">${log.explanation}</div>` : ''}
          <div class="hint-text">${new Date(log.createdAt).toLocaleString()}</div>
        </div>
      `).join('');
    } catch (err) {
      toastFn(err.message, 'error');
    }
  }

  window.CrisisWeaveAdmin = {
    initAdminModule,
    loadAdminData
  };
})();
