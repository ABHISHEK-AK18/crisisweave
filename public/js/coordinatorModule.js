(function () {
  let currentZoneForOverride = null;
  let currentZoneForDispatch = null;
  let currentSupplies = [];
  let onRefreshCallback = null;
  let toastFn = null;

  function initCoordinatorModule(onRefresh, showToast) {
    onRefreshCallback = onRefresh;
    toastFn = showToast;

    // Merge zones UI
    const mergeBox = document.getElementById('merge-box');
    document.getElementById('open-merge-btn').addEventListener('click', () => mergeBox.classList.toggle('hidden'));
    document.getElementById('cancel-merge-btn').addEventListener('click', () => mergeBox.classList.add('hidden'));
    document.getElementById('confirm-merge-btn').addEventListener('click', async () => {
      const primaryZoneId = document.getElementById('merge-primary-select').value;
      const secondaryZoneId = document.getElementById('merge-secondary-select').value;
      const reason = document.getElementById('merge-reason-input').value.trim();
      try {
        await window.CrisisWeaveAPI.request('/api/zones/merge', {
          method: 'POST',
          body: JSON.stringify({
            primaryZoneId,
            secondaryZoneId,
            reason: reason || 'Coordinator manual merge',
            actorName: document.getElementById('role-select').value
          })
        });
        mergeBox.classList.add('hidden');
        toastFn('Merged zones and recalculated urgency.', 'success');
        await onRefreshCallback();
      } catch (err) {
        toastFn(err.message, 'error');
      }
    });

    // Urgency override modal
    const overrideModal = document.getElementById('override-modal');
    document.getElementById('close-override-modal').addEventListener('click', () => overrideModal.close());

    document.getElementById('override-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!currentZoneForOverride) return;
      try {
        await window.CrisisWeaveAPI.request(`/api/zones/${currentZoneForOverride._id}/override-urgency`, {
          method: 'PATCH',
          body: JSON.stringify({
            score: Number(document.getElementById('override-score-input').value),
            level: document.getElementById('override-level-select').value,
            reason: document.getElementById('override-reason-input').value.trim(),
            actorName: document.getElementById('role-select').value
          })
        });
        overrideModal.close();
        toastFn(`Applied human urgency override to ${currentZoneForOverride.zoneCode}.`, 'success');
        await onRefreshCallback();
      } catch (err) {
        toastFn(err.message, 'error');
      }
    });

    document.getElementById('restore-auto-score-btn').addEventListener('click', async () => {
      if (!currentZoneForOverride) return;
      try {
        await window.CrisisWeaveAPI.request(`/api/zones/${currentZoneForOverride._id}/override-urgency`, {
          method: 'DELETE'
        });
        overrideModal.close();
        toastFn(`Restored automated score for ${currentZoneForOverride.zoneCode}.`, 'success');
        await onRefreshCallback();
      } catch (err) {
        toastFn(err.message, 'error');
      }
    });

    // Dispatch modal
    const dispatchModal = document.getElementById('dispatch-modal');
    document.getElementById('close-dispatch-modal').addEventListener('click', () => dispatchModal.close());
    document.getElementById('dispatch-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!currentZoneForDispatch) return;
      const teamId = document.getElementById('dispatch-team-select').value;
      const overrideNote = document.getElementById('dispatch-override-note').value.trim();

      const supplyAllocations = [];
      document.querySelectorAll('#dispatch-supplies-picker input[data-supply-id]').forEach((inp) => {
        const qty = Number(inp.value) || 0;
        if (qty > 0) supplyAllocations.push({ supplyId: inp.dataset.supplyId, quantity: qty });
      });

      try {
        await window.CrisisWeaveAPI.request('/api/coordination/dispatch', {
          method: 'POST',
          body: JSON.stringify({
            zoneId: currentZoneForDispatch._id,
            teamId,
            supplyAllocations,
            overrideNote,
            actorName: document.getElementById('role-select').value
          })
        });
        dispatchModal.close();
        toastFn(`Dispatched rescue team to ${currentZoneForDispatch.zoneCode}!`, 'success');
        await onRefreshCallback();
      } catch (err) {
        toastFn(err.message, 'error');
      }
    });
  }

  function openOverrideModal(zone) {
    currentZoneForOverride = zone;
    document.getElementById('override-zone-info').textContent =
      `${zone.zoneCode} (${zone.name}) — Automated Score: ${zone.urgencyScore} (${zone.urgencyLevel})`;
    document.getElementById('override-score-input').value = zone.effectiveUrgencyScore;
    document.getElementById('override-level-select').value = zone.effectiveUrgencyLevel;
    document.getElementById('override-reason-input').value = zone.humanOverride?.reason || '';
    document.getElementById('override-modal').showModal();
  }

  async function openDispatchModal(zone) {
    currentZoneForDispatch = zone;
    try {
      const data = await window.CrisisWeaveAPI.request(`/api/coordination/recommend/${zone._id}`);
      const recs = data.recommendations || [];
      document.getElementById('dispatch-zone-summary').innerHTML =
        `<strong>${zone.zoneCode}: ${zone.name}</strong> &bull; Urgency: <b>${zone.effectiveUrgencyLevel} (${zone.effectiveUrgencyScore})</b> &bull; Est. People: ${zone.estimatedPeopleAffected}`;

      const teamSel = document.getElementById('dispatch-team-select');
      const recList = document.getElementById('dispatch-recommendations-list');

      if (recs.length === 0) {
        teamSel.innerHTML = '<option value="">No AVAILABLE teams right now</option>';
        recList.innerHTML = '<div class="hint-text">Mark an ON_SITE team AVAILABLE when mission completes.</div>';
      } else {
        teamSel.innerHTML = recs.map((r, i) =>
          `<option value="${r.teamId}">${i === 0 ? '[RECOMMENDED] ' : ''}${r.teamCode} — ${r.name} (${r.distanceKm} km, ~${r.etaMinutes} min)</option>`
        ).join('');
        recList.innerHTML = recs.map((r, i) => `
          <div class="report-chip">
            <strong>${i === 0 ? '★ Top Match: ' : ''}${r.teamCode}</strong> — ${r.explanation} (Score ${r.suitabilityScore})
          </div>
        `).join('');
      }

      const picker = document.getElementById('dispatch-supplies-picker');
      picker.innerHTML = currentSupplies.map((s) => `
        <div class="supply-pick-row">
          <span>${s.name} (<strong>${s.quantityAvailable}</strong> ${s.unit} at ${s.depotName})</span>
          <input type="number" min="0" max="${s.quantityAvailable}" value="0" data-supply-id="${s._id}" aria-label="Quantity for ${s.name}" />
        </div>
      `).join('');

      document.getElementById('dispatch-modal').showModal();
    } catch (err) {
      toastFn(err.message, 'error');
    }
  }

  function renderZones(zones = []) {
    const list = document.getElementById('zones-list');
    const mergeA = document.getElementById('merge-primary-select');
    const mergeB = document.getElementById('merge-secondary-select');

    const opts = zones.map((z) => `<option value="${z._id}">${z.zoneCode}: ${z.name}</option>`).join('');
    mergeA.innerHTML = opts;
    mergeB.innerHTML = opts;
    if (zones.length > 1) mergeB.selectedIndex = 1;

    if (zones.length === 0) {
      list.innerHTML = '<div class="info-callout">No affected zones detected yet.</div>';
      return;
    }

    list.innerHTML = '';
    zones.forEach((zone) => {
      const card = document.createElement('div');
      card.className = `zone-card ${zone.effectiveUrgencyLevel}`;

      const b = zone.urgencyBreakdown || {};
      const gMapUrl = `https://www.google.com/maps/search/?api=1&query=${zone.centroid.lat},${zone.centroid.lng}`;
      const overrideBadge = zone.humanOverride?.isOverridden
        ? `<span class="badge badge-override">Human Override (Auto: ${zone.urgencyScore})</span>`
        : '';

      const reportsHtml = (zone.reportIds || []).map((rep) => `
        <button type="button" class="report-chip ${rep.isDuplicate ? 'duplicate' : ''}" data-toggle-dup="${rep._id}" data-is-dup="${rep.isDuplicate}" title="Click to toggle duplicate status">
          ${rep.reportCode} (${rep.channel})${rep.isDuplicate ? ' [DUP]' : ''}
        </button>
      `).join('');

      card.innerHTML = `
        <div class="card-top">
          <div>
            <strong>${zone.zoneCode}: ${zone.name}</strong>
            <div class="hint-text">${zone.primaryCategory.toUpperCase()} &bull; ${zone.uniqueReportCount} unique (${zone.duplicateReportCount} dup merged) &bull; ~${zone.estimatedPeopleAffected} people &bull; Status: <strong>${zone.responseStatus}</strong></div>
          </div>
          <div style="text-align:right;">
            <span class="badge badge-${zone.effectiveUrgencyLevel}">${zone.effectiveUrgencyLevel} ${zone.effectiveUrgencyScore}/100</span>
            ${overrideBadge}
          </div>
        </div>
        <div class="breakdown-bar" title="Category / Density / Elapsed / Accessibility / Weather">
          <span style="width:${(b.categoryScore || 30) * 0.35}%;background:#dc2626;"></span>
          <span style="width:${(b.densityScore || 20) * 0.25}%;background:#ea580c;"></span>
          <span style="width:${(b.elapsedTimeScore || 20) * 0.20}%;background:#ca8a04;"></span>
          <span style="width:${(b.accessibilityScore || 10) * 0.12}%;background:#7c3aed;"></span>
          <span style="width:${(b.weatherScore || 10) * 0.08}%;background:#0284c7;"></span>
        </div>
        <div class="breakdown-text">${b.explanation || zone.clusteringExplanation || ''}</div>
        <div class="report-chips">${reportsHtml}</div>
        <div class="btn-row" style="margin-top:8px;">
          <button type="button" class="btn btn-primary btn-sm" data-dispatch-zone="${zone._id}">Dispatch Rescue Team</button>
          <button type="button" class="btn btn-outline btn-sm" data-override-zone="${zone._id}">Override Urgency</button>
          <button type="button" class="btn btn-outline btn-sm" data-focus-zone="${zone.centroid.lat},${zone.centroid.lng}">Focus Map</button>
          <a href="${gMapUrl}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Google Maps</a>
        </div>
      `;

      card.querySelector('[data-dispatch-zone]').addEventListener('click', () => openDispatchModal(zone));
      card.querySelector('[data-override-zone]').addEventListener('click', () => openOverrideModal(zone));
      card.querySelector('[data-focus-zone]').addEventListener('click', () => {
        window.CrisisWeaveMap.focusLocation(zone.centroid.lat, zone.centroid.lng, `${zone.zoneCode}: ${zone.name}`);
      });
      card.querySelectorAll('[data-toggle-dup]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const repId = btn.dataset.toggleDup;
          const currentlyDup = btn.dataset.isDup === 'true';
          try {
            await window.CrisisWeaveAPI.request(`/api/zones/reports/${repId}/duplicate`, {
              method: 'PATCH',
              body: JSON.stringify({
                isDuplicate: !currentlyDup,
                actorName: document.getElementById('role-select').value
              })
            });
            toastFn('Updated report duplicate classification.', 'success');
            await onRefreshCallback();
          } catch (err) {
            toastFn(err.message, 'error');
          }
        });
      });

      list.appendChild(card);
    });
  }

  function renderTeams(teams = []) {
    const list = document.getElementById('teams-list');
    list.innerHTML = '';
    teams.forEach((t) => {
      const card = document.createElement('div');
      card.className = 'item-card';
      const dirUrl = t.googleMapsLinks?.directionsUrl || `https://www.google.com/maps/search/?api=1&query=${t.currentLocation.lat},${t.currentLocation.lng}`;
      const suppliesStr = (t.carriedSupplies || []).map((s) => `${s.quantity} ${s.unit} ${s.itemName}`).join(', ');
      const statusText = t.statusLabel || t.status;
      const isAvail = t.status === 'AVAILABLE';

      card.innerHTML = `
        <div class="card-top">
          <strong>${t.teamCode}: ${t.name}</strong>
          <span class="badge ${isAvail ? 'badge-success' : 'badge-HIGH'}">${statusText}</span>
        </div>
        <div class="hint-text">
          Mode: <strong>${t.trackingMode === 'REAL_GPS' ? 'Real GPS' : 'Simulated'}</strong> &bull; Spec: ${t.specialization} &bull; Crew: ${t.personnelCount} &bull; Coords: ${t.currentLocation.lat.toFixed(4)}, ${t.currentLocation.lng.toFixed(4)}
          ${t.targetLocation?.zoneName ? `<br/>Target: <strong>${t.targetLocation.zoneName}</strong> &bull; Progress: ${Math.round(t.progressPercent || 0)}% &bull; Remaining: ${t.distanceRemainingKm} km (ETA ${t.etaMinutes}m)` : ''}
          ${suppliesStr ? `<br/>Supplies: ${suppliesStr}` : ''}
          ${t.assignmentExplanation ? `<br/><em>${t.assignmentExplanation}</em>` : ''}
        </div>
        <div class="btn-row" style="margin-top:6px;">
          <button type="button" class="btn btn-primary btn-sm" data-track-team="${t._id}">Track Operation</button>
          <a href="${dirUrl}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Google Maps</a>
          ${t.status === 'EN_ROUTE' ? `<button type="button" class="btn btn-outline btn-sm" data-status-btn="ARRIVED">Mark Arrived</button>` : ''}
          ${(t.status === 'ARRIVED' || t.status === 'ON_SITE') ? `<button type="button" class="btn btn-outline btn-sm" data-status-btn="MISSION_COMPLETED">Mission Completed</button>` : ''}
          ${t.status !== 'AVAILABLE' ? `<button type="button" class="btn btn-outline btn-sm" data-status-btn="AVAILABLE">Return Available</button>` : ''}
        </div>
      `;

      card.querySelector('[data-track-team]').addEventListener('click', () => {
        if (window.CrisisWeaveTracking) {
          window.CrisisWeaveTracking.selectTeam(t._id, true);
        }
      });

      card.querySelectorAll('[data-status-btn]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await window.CrisisWeaveAPI.request(`/api/coordination/teams/${t._id}/status`, {
              method: 'PATCH',
              body: JSON.stringify({
                status: btn.dataset.statusBtn,
                actorName: document.getElementById('role-select').value
              })
            });
            toastFn(`Updated ${t.teamCode} to ${btn.dataset.statusBtn}.`, 'success');
            await onRefreshCallback();
          } catch (err) {
            toastFn(err.message, 'error');
          }
        });
      });

      list.appendChild(card);
    });
  }

  function renderSupplies(supplies = []) {
    currentSupplies = supplies;
    const list = document.getElementById('supplies-list');
    list.innerHTML = '';
    supplies.forEach((s) => {
      const card = document.createElement('div');
      card.className = 'item-card';
      const lowStock = s.quantityAvailable <= s.reorderThreshold;
      card.innerHTML = `
        <div class="card-top">
          <strong>${s.name}</strong>
          <span class="badge ${lowStock ? 'badge-CRITICAL' : 'badge-success'}">${s.quantityAvailable} ${s.unit} avail</span>
        </div>
        <div class="hint-text">Depot: ${s.depotName} &bull; Allocated: ${s.quantityAllocated} ${s.unit} &bull; Category: ${s.category}</div>
        <div class="btn-row" style="margin-top:6px;">
          <button type="button" class="btn btn-outline btn-sm" data-restock="${s._id}">+25 Restock</button>
        </div>
      `;
      card.querySelector('[data-restock]').addEventListener('click', async () => {
        try {
          await window.CrisisWeaveAPI.request(`/api/coordination/supplies/${s._id}/restock`, {
            method: 'POST',
            body: JSON.stringify({ amount: 25 })
          });
          toastFn(`Restocked +25 ${s.unit} of ${s.name}.`, 'success');
          await onRefreshCallback();
        } catch (err) {
          toastFn(err.message, 'error');
        }
      });
      list.appendChild(card);
    });
  }

  window.CrisisWeaveCoordinator = {
    initCoordinatorModule,
    renderZones,
    renderTeams,
    renderSupplies
  };
})();
