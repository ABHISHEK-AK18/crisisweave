(function () {
  let map = null;
  let activeTileLayer = null;
  let zonesLayer = null;
  let reportsLayer = null;
  let routesLayer = null;
  let incidentsLayer = null;
  let teamsLayer = null;
  let depotsLayer = null;
  let searchPinLayer = null;
  let previewLayer = null;

  const teamMarkersById = new Map();
  const teamAnimHandles = new Map();
  let selectedTeamId = null;
  let lastRenderState = { zones: [], reports: [], teams: [], supplies: [] };

  const TILE_PROVIDERS = {
    osm_standard: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors'
    },
    google_roadmap: {
      url: 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
      attribution: '&copy; Google Maps Data (Tracking Layer)'
    },
    google_hybrid: {
      url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
      attribution: '&copy; Google Maps Satellite Hybrid'
    }
  };

  const URGENCY_COLORS = {
    CRITICAL: '#b91c1c',
    HIGH: '#ea580c',
    MEDIUM: '#ca8a04',
    LOW: '#0284c7'
  };

  function initMap(defaultLayer = 'osm_standard') {
    if (map) return map;
    map = L.map('main-map', { zoomControl: true }).setView([13.085, 77.575], 12);
    setMapLayer(defaultLayer);

    zonesLayer = L.layerGroup().addTo(map);
    reportsLayer = L.layerGroup().addTo(map);
    depotsLayer = L.layerGroup().addTo(map);
    routesLayer = L.layerGroup().addTo(map);
    incidentsLayer = L.layerGroup().addTo(map);
    teamsLayer = L.layerGroup().addTo(map);
    previewLayer = L.layerGroup().addTo(map);
    searchPinLayer = L.layerGroup().addTo(map);

    map.on('click', (e) => {
      window.dispatchEvent(new CustomEvent('crisisweave:map-clicked', {
        detail: { lat: Number(e.latlng.lat.toFixed(6)), lng: Number(e.latlng.lng.toFixed(6)) }
      }));
    });

    return map;
  }

  function setMapLayer(layerKey) {
    if (!map) return;
    const spec = TILE_PROVIDERS[layerKey] || TILE_PROVIDERS.osm_standard;
    if (activeTileLayer) map.removeLayer(activeTileLayer);
    activeTileLayer = L.tileLayer(spec.url, {
      maxZoom: 19,
      attribution: spec.attribution
    }).addTo(map);
  }

  function animateMarkerTo(teamId, marker, targetLatLng, durationMs = 850) {
    if (teamAnimHandles.has(teamId)) {
      cancelAnimationFrame(teamAnimHandles.get(teamId));
      teamAnimHandles.delete(teamId);
    }
    const start = marker.getLatLng();
    const dLat = targetLatLng[0] - start.lat;
    const dLng = targetLatLng[1] - start.lng;
    if (Math.abs(dLat) < 1e-6 && Math.abs(dLng) < 1e-6) {
      marker.setLatLng(targetLatLng);
      return;
    }

    const startTime = performance.now();
    function step(now) {
      const t = Math.min(1, (now - startTime) / durationMs);
      const ease = t; // Linear constant-speed glide along road waypoints
      marker.setLatLng([start.lat + dLat * ease, start.lng + dLng * ease]);
      if (t < 1) {
        teamAnimHandles.set(teamId, requestAnimationFrame(step));
      } else {
        teamAnimHandles.delete(teamId);
      }
    }
    teamAnimHandles.set(teamId, requestAnimationFrame(step));
  }

  function buildTeamIcon(team, isSelected) {
    const isMoving = team.status === 'EN_ROUTE' || team.status === 'ON_THE_WAY';
    const isArrived = team.status === 'ARRIVED' || team.status === 'ON_SITE';
    const isCompleted = team.status === 'MISSION_COMPLETED';
    const heading = Number(team.currentLocation?.headingDeg) || 0;

    let bg = '#2563eb';
    if (team.status === 'AVAILABLE') bg = '#1d4ed8';
    else if (isArrived) bg = '#15803d';
    else if (isCompleted) bg = '#0f766e';

    const ringClass = isMoving ? 'cw-team-moving' : '';
    const selectedClass = isSelected ? 'cw-team-selected' : '';
    const modeTag = team.trackingMode === 'REAL_GPS' ? 'GPS' : 'SIM';

    const html = `
      <div class="cw-team-marker ${ringClass} ${selectedClass}" style="background:${bg};">
        <span class="cw-team-arrow" style="transform:rotate(${heading}deg);" aria-hidden="true">&#9650;</span>
        <span class="cw-team-code">${team.teamCode}</span>
        ${team.status !== 'AVAILABLE' ? `<span class="cw-team-mode">${modeTag}</span>` : ''}
      </div>
    `;
    return L.divIcon({
      className: 'cw-team-divicon',
      html,
      iconSize: [86, 28],
      iconAnchor: [43, 14]
    });
  }

  function buildIncidentIcon(label, isSelectedTarget) {
    const html = `
      <div class="cw-incident-pin ${isSelectedTarget ? 'is-focused' : ''}">
        <span class="cw-incident-pulse"></span>
        <span class="cw-incident-core">!</span>
        ${label ? `<span class="cw-incident-tag">${label}</span>` : ''}
      </div>
    `;
    return L.divIcon({
      className: 'cw-incident-divicon',
      html,
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });
  }

  function setSelectedTeam(teamId, fitToRoute = false) {
    selectedTeamId = teamId ? String(teamId) : null;
    renderRoutesAndTeams(lastRenderState.teams);
    if (fitToRoute && selectedTeamId) {
      const team = lastRenderState.teams.find((t) => String(t._id) === selectedTeamId);
      if (team) focusTeamOperation(team);
    }
  }

  function focusTeamOperation(team) {
    if (!map || !team) return;
    const pts = [];
    if (team.currentLocation?.lat) pts.push([team.currentLocation.lat, team.currentLocation.lng]);
    if (team.targetLocation?.lat) pts.push([team.targetLocation.lat, team.targetLocation.lng]);
    if (Array.isArray(team.routeWaypoints)) {
      team.routeWaypoints.forEach((p) => pts.push([p.lat, p.lng]));
    }
    if (pts.length >= 2) {
      map.fitBounds(L.latLngBounds(pts), { padding: [55, 55], maxZoom: 15 });
    } else if (pts.length === 1) {
      map.setView(pts[0], 14);
    }
  }

  function renderRoutesAndTeams(teams = []) {
    if (!map) return;
    routesLayer.clearLayers();
    incidentsLayer.clearLayers();

    const activeIds = new Set(teams.map((t) => String(t._id)));
    for (const [id, marker] of teamMarkersById.entries()) {
      if (!activeIds.has(id)) {
        teamsLayer.removeLayer(marker);
        teamMarkersById.delete(id);
      }
    }

    teams.forEach((team) => {
      const id = String(team._id);
      const isSelected = selectedTeamId && id === String(selectedTeamId);
      const hasAssignment = team.status !== 'AVAILABLE' && team.targetLocation && Number.isFinite(team.targetLocation.lat);

      // 1. Target Red Emergency / Incident Pin for active operations
      if (hasAssignment) {
        const incMarker = L.marker([team.targetLocation.lat, team.targetLocation.lng], {
          icon: buildIncidentIcon(team.teamCode, isSelected),
          zIndexOffset: isSelected ? 700 : 300
        });
        incMarker.bindPopup(`
          <div style="min-width:190px;">
            <strong style="color:#dc2626;">Incident Target (${team.teamCode})</strong><br/>
            <b>${team.targetLocation.zoneName || 'Emergency Site'}</b><br/>
            Status: <b>${team.statusLabel || team.status}</b><br/>
            Remaining: ${team.distanceRemainingKm ?? 0} km &bull; ETA: ${team.etaMinutes ?? 0} min
          </div>
        `);
        incMarker.on('click', () => {
          window.dispatchEvent(new CustomEvent('crisisweave:select-team', { detail: { teamId: id } }));
        });
        incMarker.addTo(incidentsLayer);
      }

      // 2. Alternative Routes (only for selected team so map stays clean)
      if (isSelected && hasAssignment && Array.isArray(team.alternativeRoutes) && team.alternativeRoutes.length > 1) {
        team.alternativeRoutes.forEach((alt) => {
          if (alt.index === team.selectedRouteIndex || !Array.isArray(alt.waypoints) || alt.waypoints.length < 2) return;
          const altLatLngs = alt.waypoints.map((p) => [p.lat, p.lng]);
          const altLine = L.polyline(altLatLngs, {
            color: '#64748b',
            weight: 4,
            opacity: 0.72,
            dashArray: '8, 8'
          });
          altLine.bindTooltip(
            `Alt Route #${alt.index + 1}: ${alt.distanceKm} km (~${alt.durationMinutes} min) — Click to switch`,
            { sticky: true }
          );
          altLine.on('click', () => {
            window.dispatchEvent(new CustomEvent('crisisweave:select-alt-route', {
              detail: { teamId: id, routeIndex: alt.index }
            }));
          });
          altLine.addTo(routesLayer);
        });
      }

      // 3. Active Route Polyline (Road Route from Team -> Emergency)
      if (hasAssignment && Array.isArray(team.routeWaypoints) && team.routeWaypoints.length > 1) {
        const latlngs = team.routeWaypoints.map((p) => [p.lat, p.lng]);

        // White outer casing for selected route (delivery-app style)
        if (isSelected) {
          L.polyline(latlngs, {
            color: '#ffffff',
            weight: 9,
            opacity: 0.9
          }).addTo(routesLayer);
        }

        const routeLine = L.polyline(latlngs, {
          color: isSelected ? '#2563eb' : '#3b82f6',
          weight: isSelected ? 5.5 : 3,
          opacity: isSelected ? 0.95 : 0.45,
          dashArray: isSelected ? null : '6, 6'
        });
        routeLine.bindTooltip(
          `${team.teamCode} Route (${team.routeSummary || 'OSRM'}): ${team.routeDistanceKm || team.distanceRemainingKm} km`,
          { sticky: true }
        );
        routeLine.on('click', () => {
          window.dispatchEvent(new CustomEvent('crisisweave:select-team', { detail: { teamId: id } }));
        });
        routeLine.addTo(routesLayer);
      }

      // 4. Blue Rescue Team Marker (smoothly animated)
      if (team.currentLocation && Number.isFinite(team.currentLocation.lat)) {
        const pos = [team.currentLocation.lat, team.currentLocation.lng];
        let marker = teamMarkersById.get(id);
        const icon = buildTeamIcon(team, isSelected);
        if (!marker) {
          marker = L.marker(pos, { icon, zIndexOffset: isSelected ? 900 : 500 }).addTo(teamsLayer);
          marker.on('click', () => {
            window.dispatchEvent(new CustomEvent('crisisweave:select-team', { detail: { teamId: id } }));
          });
          teamMarkersById.set(id, marker);
        } else {
          marker.setIcon(icon);
          marker.setZIndexOffset(isSelected ? 900 : 500);
          animateMarkerTo(id, marker, pos, 850);
        }

        const dirUrl = team.googleMapsLinks?.directionsUrl || `https://www.google.com/maps/search/?api=1&query=${pos[0]},${pos[1]}`;
        const statusText = team.statusLabel || team.status;
        marker.bindPopup(`
          <div style="min-width:200px;">
            <strong style="color:#1d4ed8;">${team.teamCode}: ${team.name}</strong><br/>
            Status: <b>${statusText}</b> (${team.trackingMode === 'REAL_GPS' ? 'Live GPS' : 'Simulated'})<br/>
            ${hasAssignment ? `Destination: ${team.targetLocation.zoneName}<br/>Remaining: <b>${team.distanceRemainingKm} km</b> &bull; ETA: <b>${team.etaMinutes} min</b><br/>` : 'Standing by at base<br/>'}
            <a href="${dirUrl}" target="_blank" rel="noopener">Open in Google Maps</a>
          </div>
        `);
      }
    });
  }

  function showRoutePreview(routes = [], origin = null, dest = null) {
    if (!map) return;
    previewLayer.clearLayers();
    if (!Array.isArray(routes) || routes.length === 0) return;

    const boundsPts = [];
    routes.forEach((r, idx) => {
      if (!Array.isArray(r.waypoints) || r.waypoints.length < 2) return;
      const latlngs = r.waypoints.map((p) => {
        boundsPts.push([p.lat, p.lng]);
        return [p.lat, p.lng];
      });
      const isPrimary = idx === 0;
      const line = L.polyline(latlngs, {
        color: isPrimary ? '#0ea5e9' : '#64748b',
        weight: isPrimary ? 5 : 3.5,
        opacity: isPrimary ? 0.9 : 0.7,
        dashArray: isPrimary ? '10, 6' : '6, 8'
      }).addTo(previewLayer);
      line.bindTooltip(`Preview Route #${idx + 1}: ${r.distanceKm} km (~${r.durationMinutes} min)`, { sticky: true });
    });

    if (origin && Number.isFinite(origin.lat)) {
      boundsPts.push([origin.lat, origin.lng]);
    }
    if (dest && Number.isFinite(dest.lat)) {
      L.marker([dest.lat, dest.lng], { icon: buildIncidentIcon('NEW', true) }).addTo(previewLayer);
      boundsPts.push([dest.lat, dest.lng]);
    }
    if (boundsPts.length >= 2) {
      map.fitBounds(L.latLngBounds(boundsPts), { padding: [55, 55], maxZoom: 15 });
    }
  }

  function clearRoutePreview() {
    if (previewLayer) previewLayer.clearLayers();
  }

  function renderData({ zones = [], reports = [], teams = [], supplies = [] }) {
    if (!map) return;
    lastRenderState = { zones, reports, teams, supplies };

    zonesLayer.clearLayers();
    reportsLayer.clearLayers();
    depotsLayer.clearLayers();

    // 1. Affected Zones
    zones.forEach((zone) => {
      const color = URGENCY_COLORS[zone.effectiveUrgencyLevel] || '#0f4c81';
      const circle = L.circle([zone.centroid.lat, zone.centroid.lng], {
        radius: zone.radiusMeters || 450,
        color,
        fillColor: color,
        fillOpacity: 0.16,
        weight: 2
      });

      const gMapUrl = `https://www.google.com/maps/search/?api=1&query=${zone.centroid.lat},${zone.centroid.lng}`;
      circle.bindPopup(`
        <strong>${zone.zoneCode}: ${zone.name}</strong><br/>
        Urgency: <b>${zone.effectiveUrgencyLevel} (${zone.effectiveUrgencyScore}/100)</b><br/>
        Reports: ${zone.uniqueReportCount} unique (${zone.duplicateReportCount} duplicates)<br/>
        People affected: ~${zone.estimatedPeopleAffected}<br/>
        Status: ${zone.responseStatus}<br/>
        <a href="${gMapUrl}" target="_blank" rel="noopener">Open in Google Maps</a>
      `);
      circle.addTo(zonesLayer);
    });

    // 2. Individual Citizen Reports (Red Markers for active emergencies)
    reports.forEach((rep) => {
      if (!rep.location) return;
      const isResolved = rep.status === 'RESOLVED';
      const marker = L.circleMarker([rep.location.lat, rep.location.lng], {
        radius: rep.isDuplicate ? 5 : 8,
        color: rep.isDuplicate ? '#475569' : (isResolved ? '#16a34a' : '#991b1b'),
        fillColor: rep.isDuplicate ? '#94a3b8' : (isResolved ? '#22c55e' : '#ef4444'),
        fillOpacity: rep.isDuplicate ? 0.6 : 0.92,
        weight: 2
      });
      marker.bindPopup(`
        <strong>${rep.reportCode}</strong> (${rep.channel})<br/>
        Category: <b>${rep.category.toUpperCase()}</b> ${rep.isDuplicate ? '<br/><b>[Merged Duplicate]</b>' : ''}<br/>
        ${rep.description}
        ${rep.voiceRecording?.hasAudio ? '<br/><em>Includes Voice Audio Recording</em>' : ''}
      `);
      marker.addTo(reportsLayer);
    });

    // 3. Rescue Teams + Routes + Incident Target Pins
    renderRoutesAndTeams(teams);

    // 4. Unique Supply Depots
    const seenDepots = new Set();
    supplies.forEach((sup) => {
      if (!sup.depotLocation || seenDepots.has(sup.depotName)) return;
      seenDepots.add(sup.depotName);
      const depotMarker = L.circleMarker([sup.depotLocation.lat, sup.depotLocation.lng], {
        radius: 6,
        color: '#0f766e',
        fillColor: '#14b8a6',
        fillOpacity: 0.9,
        weight: 2
      });
      depotMarker.bindPopup(`<strong>Depot: ${sup.depotName}</strong><br/>Sample Stock: ${sup.name} (${sup.quantityAvailable} ${sup.unit})`);
      depotMarker.addTo(depotsLayer);
    });
  }

  function updateTeamsLive(teams = []) {
    lastRenderState.teams = teams;
    renderRoutesAndTeams(teams);
  }

  function focusLocation(lat, lng, label) {
    if (!map) return;
    searchPinLayer.clearLayers();
    map.setView([lat, lng], 14);
    if (label) {
      L.marker([lat, lng]).addTo(searchPinLayer).bindPopup(`<strong>${label}</strong><br/>${lat.toFixed(4)}, ${lng.toFixed(4)}`).openPopup();
    }
  }

  function refreshSize() {
    if (map) setTimeout(() => map.invalidateSize(), 120);
  }

  window.CrisisWeaveMap = {
    initMap,
    setMapLayer,
    renderData,
    updateTeamsLive,
    setSelectedTeam,
    focusTeamOperation,
    showRoutePreview,
    clearRoutePreview,
    focusLocation,
    refreshSize
  };
})();
