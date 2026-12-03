(function () {
  function initCitizenModule(onDataChanged, showToast) {
    const webModeBtn = document.getElementById('mode-web-btn');
    const smsModeBtn = document.getElementById('mode-sms-btn');
    const webForm = document.getElementById('citizen-report-form');
    const smsForm = document.getElementById('sms-report-form');

    const catButtons = document.querySelectorAll('#category-picker .cat-btn');
    const catInput = document.getElementById('report-category');
    const sevInput = document.getElementById('report-severity');
    const sevLabel = document.getElementById('severity-label');
    const detectGpsBtn = document.getElementById('detect-gps-btn');
    const presetSelect = document.getElementById('preset-landmark-select');
    const latInput = document.getElementById('report-lat');
    const lngInput = document.getElementById('report-lng');
    const addrInput = document.getElementById('report-address');

    const previewSmsBtn = document.getElementById('preview-sms-btn');
    const smsPreviewOut = document.getElementById('sms-preview-output');
    const manualSyncBtn = document.getElementById('manual-sync-btn');

    const citizenVoiceRec = window.CrisisWeaveVoiceRecorder
      ? window.CrisisWeaveVoiceRecorder.createVoiceRecorderWidget({
          startBtnId: 'cit-rec-start',
          stopBtnId: 'cit-rec-stop',
          clearBtnId: 'cit-rec-clear',
          statusElId: 'cit-rec-status',
          timerElId: 'cit-rec-timer',
          audioElId: 'cit-rec-audio',
          transcriptTargetId: 'report-description',
          onToast: showToast
        })
      : null;

    const dashVoiceRec = window.CrisisWeaveVoiceRecorder
      ? window.CrisisWeaveVoiceRecorder.createVoiceRecorderWidget({
          startBtnId: 'dash-rec-start',
          stopBtnId: 'dash-rec-stop',
          clearBtnId: 'dash-rec-clear',
          statusElId: 'dash-rec-status',
          timerElId: 'dash-rec-timer',
          audioElId: 'dash-rec-audio',
          transcriptTargetId: 'qr-description',
          onToast: showToast
        })
      : null;

    // Mode switch
    webModeBtn.addEventListener('click', () => {
      webModeBtn.classList.add('active');
      smsModeBtn.classList.remove('active');
      webForm.classList.remove('hidden');
      smsForm.classList.add('hidden');
    });

    smsModeBtn.addEventListener('click', () => {
      smsModeBtn.classList.add('active');
      webModeBtn.classList.remove('active');
      smsForm.classList.remove('hidden');
      webForm.classList.add('hidden');
    });

    // Category buttons
    catButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        catButtons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        catInput.value = btn.dataset.cat;
      });
    });

    sevInput.addEventListener('input', () => {
      const labels = {
        1: 'Level 1 / 5 (Minor)',
        2: 'Level 2 / 5 (Moderate)',
        3: 'Level 3 / 5 (Urgent)',
        4: 'Level 4 / 5 (High Urgency)',
        5: 'Level 5 / 5 (Life-Threatening)'
      };
      sevLabel.textContent = labels[sevInput.value] || `Level ${sevInput.value} / 5`;
    });

    detectGpsBtn.addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('Browser Geolocation unavailable; pick a landmark or click the map.', 'error');
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          latInput.value = pos.coords.latitude.toFixed(6);
          lngInput.value = pos.coords.longitude.toFixed(6);
          addrInput.value = `GPS Fix (±${Math.round(pos.coords.accuracy)}m)`;
          showToast('GPS location auto-captured.', 'success');
        },
        () => {
          showToast('GPS permission declined — using selected landmark coordinates.', 'error');
        },
        { timeout: 4000 }
      );
    });

    presetSelect.addEventListener('change', () => {
      if (!presetSelect.value) return;
      const [coords, name] = presetSelect.value.split('|');
      const [lat, lng] = coords.split(',');
      latInput.value = lat;
      lngInput.value = lng;
      addrInput.value = name;
    });

    window.addEventListener('crisisweave:map-clicked', (e) => {
      latInput.value = e.detail.lat;
      lngInput.value = e.detail.lng;
      addrInput.value = `Map Pin (${e.detail.lat}, ${e.detail.lng})`;
    });

    // Submit Web Report (online or offline store-and-forward)
    webForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const voiceRecording = citizenVoiceRec ? citizenVoiceRec.getRecording() : null;
      const payload = {
        channel: 'WEB',
        reporterName: document.getElementById('report-name').value.trim() || 'Anonymous Citizen',
        reporterContact: document.getElementById('report-phone').value.trim(),
        category: catInput.value,
        severityReported: Number(sevInput.value),
        affectedPeopleCount: Number(document.getElementById('report-people').value) || 1,
        description: document.getElementById('report-description').value.trim(),
        location: {
          lat: Number(latInput.value),
          lng: Number(lngInput.value),
          address: addrInput.value.trim(),
          provider: 'browser_gps'
        },
        accessibilityNeeds: {
          elderly: document.getElementById('acc-elderly').checked,
          childrenOrInfants: document.getElementById('acc-children').checked,
          mobilityImpaired: document.getElementById('acc-mobility').checked,
          medicalDependency: document.getElementById('acc-medical').checked,
          visualOrHearingImpaired: document.getElementById('acc-sensory').checked
        },
        ...(voiceRecording ? { voiceRecording } : {})
      };

      try {
        const res = await window.CrisisWeaveAPI.submitOrQueueReport(payload);
        if (res.queuedOffline) {
          showToast(`Network offline: Report saved in local outbox (${res.item.clientQueueId}).`, 'success');
        } else {
          showToast(`Submitted ${res.report.reportCode} and updated affected zones!`, 'success');
        }
        document.getElementById('report-description').value = '';
        if (citizenVoiceRec) citizenVoiceRec.reset();
        renderOutbox();
        await onDataChanged();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Dashboard Quick Emergency Report + Voice Recording Modal
    const quickModal = document.getElementById('quick-report-modal');
    const openQuickBtn = document.getElementById('open-quick-report-btn');
    const dashQuickBtn = document.getElementById('dash-quick-sos-btn');
    const closeQuickBtn = document.getElementById('close-quick-report-modal');
    const quickForm = document.getElementById('quick-report-form');

    function openQuickReportModal() {
      if (quickModal) quickModal.showModal();
    }
    if (openQuickBtn) openQuickBtn.addEventListener('click', openQuickReportModal);
    if (dashQuickBtn) dashQuickBtn.addEventListener('click', openQuickReportModal);
    if (closeQuickBtn) {
      closeQuickBtn.addEventListener('click', () => {
        if (dashVoiceRec) dashVoiceRec.reset();
        quickModal.close();
      });
    }

    const qrGpsBtn = document.getElementById('qr-gps-btn');
    if (qrGpsBtn) {
      qrGpsBtn.addEventListener('click', () => {
        if (!navigator.geolocation) {
          showToast('Browser Geolocation unavailable; pick a landmark below.', 'error');
          return;
        }
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            document.getElementById('qr-lat').value = pos.coords.latitude.toFixed(6);
            document.getElementById('qr-lng').value = pos.coords.longitude.toFixed(6);
            document.getElementById('qr-address').value = `GPS Fix (±${Math.round(pos.coords.accuracy)}m)`;
            showToast('Captured GPS coordinates for emergency report.', 'success');
          },
          () => showToast('GPS permission denied — using selected landmark coordinates.', 'error'),
          { timeout: 4000 }
        );
      });
    }

    const qrLandmark = document.getElementById('qr-landmark-select');
    if (qrLandmark) {
      qrLandmark.addEventListener('change', () => {
        if (!qrLandmark.value) return;
        const [coords, name] = qrLandmark.value.split('|');
        const [lat, lng] = coords.split(',');
        document.getElementById('qr-lat').value = lat;
        document.getElementById('qr-lng').value = lng;
        document.getElementById('qr-address').value = name;
      });
    }

    if (quickForm) {
      quickForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const voiceRecording = dashVoiceRec ? dashVoiceRec.getRecording() : null;
        const payload = {
          channel: 'WEB',
          reporterName: document.getElementById('qr-name').value.trim() || 'Citizen (Dashboard SOS)',
          category: document.getElementById('qr-category').value,
          severityReported: Number(document.getElementById('qr-severity').value) || 4,
          affectedPeopleCount: Number(document.getElementById('qr-people').value) || 1,
          description: document.getElementById('qr-description').value.trim(),
          location: {
            lat: Number(document.getElementById('qr-lat').value),
            lng: Number(document.getElementById('qr-lng').value),
            address: document.getElementById('qr-address').value.trim(),
            provider: 'browser_gps'
          },
          ...(voiceRecording ? { voiceRecording } : {})
        };
        try {
          const res = await window.CrisisWeaveAPI.submitOrQueueReport(payload);
          if (res.queuedOffline) {
            showToast(`Network offline: Emergency report queued locally (${res.item.clientQueueId}).`, 'success');
          } else {
            showToast(`Emergency ${res.report.reportCode} reported and added to Coordinator Dashboard!`, 'success');
          }
          document.getElementById('qr-description').value = '';
          if (dashVoiceRec) dashVoiceRec.reset();
          quickModal.close();
          renderOutbox();
          await onDataChanged();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }

    // SMS samples & preview
    document.querySelectorAll('.sms-sample-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('sms-body').value = btn.dataset.sms;
      });
    });

    previewSmsBtn.addEventListener('click', async () => {
      const rawSmsText = document.getElementById('sms-body').value;
      const reporterContact = document.getElementById('sms-phone').value;
      try {
        const data = await window.CrisisWeaveAPI.request('/api/reports/parse-sms-preview', {
          method: 'POST',
          body: JSON.stringify({ rawSmsText, reporterContact })
        });
        smsPreviewOut.textContent = JSON.stringify(data.parsed, null, 2);
      } catch (err) {
        smsPreviewOut.textContent = err.message;
      }
    });

    smsForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        channel: 'SMS',
        reporterContact: document.getElementById('sms-phone').value.trim(),
        rawSmsText: document.getElementById('sms-body').value.trim(),
        category: 'other',
        description: document.getElementById('sms-body').value.trim(),
        location: { lat: 13.1339, lng: 77.5674, address: 'SMS Auto-Parsed' }
      };
      try {
        const res = await window.CrisisWeaveAPI.submitOrQueueReport(payload);
        if (res.queuedOffline) {
          showToast('Network offline: SMS report queued safely in local outbox.', 'success');
        } else {
          showToast(`SMS Report ${res.report.reportCode} parsed & clustered!`, 'success');
        }
        renderOutbox();
        await onDataChanged();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    manualSyncBtn.addEventListener('click', async () => {
      try {
        const res = await window.CrisisWeaveAPI.syncOfflineOutbox();
        showToast(`Synced ${res.syncedCount} offline report(s) to MongoDB with zero data loss.`, 'success');
        renderOutbox();
        await onDataChanged();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    renderOutbox();
    window.addEventListener('crisisweave:outbox-changed', renderOutbox);
  }

  function renderOutbox() {
    const outbox = window.CrisisWeaveAPI.getOutbox();
    const list = document.getElementById('outbox-items-list');
    document.getElementById('outbox-count').textContent = outbox.length;
    document.getElementById('outbox-card-count').textContent = outbox.length;

    const syncHeaderBtn = document.getElementById('sync-outbox-btn');
    if (outbox.length > 0) syncHeaderBtn.classList.remove('hidden');
    else syncHeaderBtn.classList.add('hidden');

    list.innerHTML = outbox.length === 0
      ? '<li>No pending offline reports.</li>'
      : outbox.map((item) => `<li><strong>${item.channel}</strong> [${item.category}] — ${item.description.slice(0, 70)} <em>(queued ${new Date(item.clientCreatedAt).toLocaleTimeString()})</em></li>`).join('');
  }

  function renderRecentReports(reports = []) {
    const container = document.getElementById('recent-reports-list');
    container.innerHTML = reports.slice(0, 15).map((r) => `
      <div class="item-card">
        <div class="card-top">
          <strong>${r.reportCode} &bull; ${r.category.toUpperCase()}</strong>
          <span class="badge">${r.channel} &bull; ${r.autoCapturedFields?.percentage || 90}% auto</span>
        </div>
        <p style="margin:4px 0;font-size:0.86rem;">${r.description}</p>
        ${r.voiceRecording?.hasAudio && r.voiceRecording?.audioDataUrl ? `<audio controls src="${r.voiceRecording.audioDataUrl}" style="width:100%;height:34px;margin:4px 0;"></audio>` : ''}
        <div class="hint-text">
          Location: ${r.location?.address || ''} &bull; People: ${r.affectedPeopleCount}
          ${r.voiceRecording?.hasAudio ? ` &bull; <strong>[Voice Audio ${r.voiceRecording.durationSeconds || 0}s]</strong>` : ''}
          ${r.isDuplicate ? ' &bull; <strong>[Merged as Duplicate]</strong>' : ''}
          ${r.offlineMeta?.wasQueuedOffline ? ' &bull; <strong>[Offline Synced]</strong>' : ''}
        </div>
      </div>
    `).join('');
  }

  window.CrisisWeaveCitizen = {
    initCitizenModule,
    renderOutbox,
    renderRecentReports
  };
})();
