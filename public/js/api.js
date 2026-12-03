(function () {
  const OUTBOX_KEY = 'crisisweave_offline_outbox_v1';
  let simulatedOffline = false;

  function getOutbox() {
    try {
      const raw = localStorage.getItem(OUTBOX_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  function saveOutbox(items) {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('crisisweave:outbox-changed', { detail: { count: items.length } }));
  }

  function enqueueOfflineReport(reportPayload) {
    const outbox = getOutbox();
    const item = {
      ...reportPayload,
      clientQueueId: `CW-Q-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      clientCreatedAt: new Date().toISOString(),
      wasQueuedOffline: true
    };
    outbox.push(item);
    saveOutbox(outbox);
    return item;
  }

  function isOffline() {
    return simulatedOffline || (typeof navigator !== 'undefined' && navigator.onLine === false);
  }

  function setSimulatedOffline(flag) {
    simulatedOffline = Boolean(flag);
    window.dispatchEvent(new CustomEvent('crisisweave:network-changed', { detail: { offline: isOffline(), simulated: simulatedOffline } }));
  }

  async function request(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  async function submitOrQueueReport(reportPayload) {
    if (isOffline()) {
      const queued = enqueueOfflineReport(reportPayload);
      return { queuedOffline: true, item: queued };
    }
    try {
      const res = await request('/api/reports', {
        method: 'POST',
        body: JSON.stringify(reportPayload)
      });
      return { queuedOffline: false, ...res };
    } catch (err) {
      // Fallback store-and-forward on real network outage
      if (err instanceof TypeError || /network|fetch/i.test(err.message)) {
        const queued = enqueueOfflineReport(reportPayload);
        return { queuedOffline: true, item: queued };
      }
      throw err;
    }
  }

  async function syncOfflineOutbox() {
    const outbox = getOutbox();
    if (outbox.length === 0) return { syncedCount: 0 };
    if (isOffline()) {
      throw new Error('Cannot sync while network is offline. Restore connection first.');
    }
    const res = await request('/api/reports/sync-offline', {
      method: 'POST',
      body: JSON.stringify({ reports: outbox })
    });
    saveOutbox([]);
    return res;
  }

  window.CrisisWeaveAPI = {
    request,
    isOffline,
    setSimulatedOffline,
    getSimulatedOffline: () => simulatedOffline,
    getOutbox,
    enqueueOfflineReport,
    submitOrQueueReport,
    syncOfflineOutbox
  };
})();
