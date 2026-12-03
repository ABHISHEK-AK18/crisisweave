(function () {
  let map = null;
  let activeTileLayer = null;
  let zonesLayer = null;
  let reportsLayer = null;
  let teamsLayer = null;
  let depotsLayer = null;
  let searchPinLayer = null;

  const TILE_PROVIDERS = {
    google_roadmap: {
      url: 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
      attribution: '&copy; Google Maps Data (Tracking Layer)'
    },
    google_hybrid: {
      url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
      attribution: '&copy; Google Maps Satellite Hybrid'
    },
    osm_standard: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors'
    }
  };

  const URGENCY_COLORS = {
    CRITICAL: '#b91c1c',
    HIGH: '#ea580c',
    MEDIUM: '#ca8a04',
    LOW: '#0284c7'
  };

  function initMap(defaultLayer = 'google_roadmap') {
    if (map) return map;
    map = L.map('main-map').setView([13.085, 77.575], 12);
    setMapLayer(defaultLayer);

    zonesLayer = L.layerGroup().addTo(map);
    reportsLayer = L.layerGroup().addTo(map);
    teamsLayer = L.layerGroup().addTo(map);
    depotsLayer = L.layerGroup().addTo(map);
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
    const spec = TILE_PROVIDERS[layerKey] || TILE_PROVIDERS.google_roadmap;
    if (activeTileLayer) map.removeLayer(activeTileLayer);
    activeTileLayer = L.tileLayer(spec.url, {
      maxZoom: 19,
      attribution: spec.attribution
    }).addTo(map);
  }

  function renderData({ zones = [], reports = [], teams = [], supplies = [] }) {
    if (!map) return;
    zonesLayer.clearLayers();
    reportsLayer.clearLayers();
    teamsLayer.clearLayers();
    depotsLayer.clearLayers();

    // 1. Affected Zones
    zones.forEach((zone) => {
      const color = URGENCY_COLORS[zone.effectiveUrgencyLevel] || '#0f4c81';
      const circle = L.circle([zone.centroid.lat, zone.centroid.lng], {
        radius: zone.radiusMeters || 450,
        color,
        fillColor: color,
        fillOpacity: 0.22,
        weight: 2.5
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

    // 2. Individual Citizen Reports
    reports.forEach((rep) => {
      if (!rep.location) return;
      const marker = L.circleMarker([rep.location.lat, rep.location.lng], {
        radius: rep.isDuplicate ? 5 : 7,
        color: rep.isDuplicate ? '#475569' : '#0f172a',
        fillColor: rep.isDuplicate ? '#94a3b8' : '#ef4444',
        fillOpacity: rep.isDuplicate ? 0.65 : 0.9,
        weight: 1.5
      });
      marker.bindPopup(`
        <strong>${rep.reportCode}</strong> (${rep.channel})<br/>
        Category: ${rep.category} ${rep.isDuplicate ? '<br/><b>[Merged Duplicate]</b>' : ''}<br/>
        ${rep.description}
      `);
      marker.addTo(reportsLayer);
    });

    // 3. Rescue Teams + Live Route Polylines
    teams.forEach((team) => {
      if (!team.currentLocation) return;
      const iconHtml = `<div style="background:#2563eb;color:#fff;border:2px solid #fff;border-radius:6px;padding:2px 6px;font-size:11px;font-weight:700;box-shadow:0 2px 6px rgba(0,0,0,.35);white-space:nowrap;">${team.teamCode}</div>`;
      const icon = L.divIcon({
        className: 'team-map-badge',
        html: iconHtml,
        iconSize: [54, 22],
        iconAnchor: [27, 11]
      });

      const marker = L.marker([team.currentLocation.lat, team.currentLocation.lng], { icon });
      const dirUrl = team.googleMapsLinks?.directionsUrl || `https://www.google.com/maps/search/?api=1&query=${team.currentLocation.lat},${team.currentLocation.lng}`;
      marker.bindPopup(`
        <strong>${team.teamCode}: ${team.name}</strong><br/>
        Status: <b>${team.status}</b><br/>
        ${team.targetLocation?.zoneName ? `Target: ${team.targetLocation.zoneName}<br/>ETA: ${team.etaMinutes} min (${team.distanceRemainingKm} km)<br/>` : ''}
        <a href="${dirUrl}" target="_blank" rel="noopener">Track Route in Google Maps</a>
      `);
      marker.addTo(teamsLayer);

      if (team.status === 'EN_ROUTE' && Array.isArray(team.routeWaypoints) && team.routeWaypoints.length > 1) {
        const latlngs = team.routeWaypoints.map((p) => [p.lat, p.lng]);
        L.polyline(latlngs, {
          color: '#2563eb',
          weight: 3,
          dashArray: '6, 6'
        }).addTo(teamsLayer);
      }
    });

    // 4. Unique Supply Depots
    const seenDepots = new Set();
    supplies.forEach((sup) => {
      if (!sup.depotLocation || seenDepots.has(sup.depotName)) return;
      seenDepots.add(sup.depotName);
      const depotMarker = L.circleMarker([sup.depotLocation.lat, sup.depotLocation.lng], {
        radius: 7,
        color: '#0f766e',
        fillColor: '#14b8a6',
        fillOpacity: 0.9,
        weight: 2
      });
      depotMarker.bindPopup(`<strong>Depot: ${sup.depotName}</strong><br/>Sample Stock: ${sup.name} (${sup.quantityAvailable} ${sup.unit})`);
      depotMarker.addTo(depotsLayer);
    });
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
    focusLocation,
    refreshSize
  };
})();
