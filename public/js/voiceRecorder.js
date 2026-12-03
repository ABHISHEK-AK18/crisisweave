(function () {
  function formatSeconds(sec) {
    const s = Math.max(0, Math.floor(sec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function createVoiceRecorderWidget({
    startBtnId,
    stopBtnId,
    clearBtnId,
    statusElId,
    timerElId,
    audioElId,
    transcriptTargetId,
    onToast
  }) {
    const startBtn = document.getElementById(startBtnId);
    const stopBtn = document.getElementById(stopBtnId);
    const clearBtn = document.getElementById(clearBtnId);
    const statusEl = document.getElementById(statusElId);
    const timerEl = document.getElementById(timerElId);
    const audioEl = document.getElementById(audioElId);
    const transcriptTarget = transcriptTargetId ? document.getElementById(transcriptTargetId) : null;

    let mediaRecorder = null;
    let mediaStream = null;
    let chunks = [];
    let timerInterval = null;
    let startTime = 0;
    let recognition = null;
    let currentRecording = null;

    function updateUiState(state, message) {
      if (statusEl) {
        statusEl.textContent = message;
        statusEl.dataset.state = state;
      }
      if (startBtn) startBtn.disabled = state === 'recording';
      if (stopBtn) stopBtn.disabled = state !== 'recording';
      if (clearBtn) clearBtn.classList.toggle('hidden', !currentRecording && state !== 'recording');
      if (audioEl) audioEl.classList.toggle('hidden', !currentRecording);
    }

    function stopMediaTracks() {
      if (mediaStream) {
        mediaStream.getTracks().forEach((t) => t.stop());
        mediaStream = null;
      }
      if (recognition) {
        try {
          recognition.stop();
        } catch (_) {}
        recognition = null;
      }
      if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
      }
    }

    function resetRecording() {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      }
      stopMediaTracks();
      chunks = [];
      currentRecording = null;
      if (audioEl) {
        audioEl.removeAttribute('src');
        audioEl.load();
      }
      if (timerEl) timerEl.textContent = '00:00';
      updateUiState('idle', 'Ready to record emergency voice note (optional).');
    }

    async function startRecording() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof MediaRecorder === 'undefined') {
        const msg = 'Audio recording is not supported in this browser. You can still type your emergency report.';
        updateUiState('error', msg);
        if (onToast) onToast(msg, 'error');
        return;
      }

      try {
        chunks = [];
        currentRecording = null;
        mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
        const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
        mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);

        let liveTranscript = '';
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SpeechRec) {
          try {
            recognition = new SpeechRec();
            recognition.continuous = true;
            recognition.interimResults = true;
            recognition.lang = 'en-IN';
            recognition.onresult = (event) => {
              let full = '';
              for (let i = 0; i < event.results.length; i++) {
                full += event.results[i][0].transcript + ' ';
              }
              liveTranscript = full.trim();
              if (transcriptTarget && liveTranscript) {
                transcriptTarget.value = liveTranscript;
              }
            };
            recognition.onerror = () => {};
            recognition.start();
          } catch (_) {
            recognition = null;
          }
        }

        mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            chunks.push(e.data);
          }
        };

        mediaRecorder.onstop = () => {
          const elapsedSec = Math.max(1, Math.round((Date.now() - startTime) / 1000));
          const finalMime = mediaRecorder.mimeType || mimeType || 'audio/webm';
          const blob = new Blob(chunks, { type: finalMime });
          stopMediaTracks();

          const reader = new FileReader();
          reader.onloadend = () => {
            const dataUrl = String(reader.result || '');
            currentRecording = {
              hasAudio: Boolean(dataUrl),
              mimeType: finalMime,
              durationSeconds: elapsedSec,
              transcript: liveTranscript || (transcriptTarget ? transcriptTarget.value.trim() : ''),
              audioDataUrl: dataUrl,
              recordedAt: new Date().toISOString()
            };
            if (audioEl && dataUrl) {
              audioEl.src = dataUrl;
            }
            if (transcriptTarget && !transcriptTarget.value.trim()) {
              transcriptTarget.value = `Voice emergency recorded (${formatSeconds(elapsedSec)})`;
            }
            updateUiState('recorded', `Recorded ${formatSeconds(elapsedSec)} emergency audio clip. Ready to submit.`);
            if (onToast) onToast(`Voice emergency recorded (${formatSeconds(elapsedSec)}).`, 'success');
          };
          reader.readAsDataURL(blob);
        };

        startTime = Date.now();
        if (timerEl) timerEl.textContent = '00:00';
        timerInterval = setInterval(() => {
          const sec = (Date.now() - startTime) / 1000;
          if (timerEl) timerEl.textContent = formatSeconds(sec);
          if (sec >= 45 && mediaRecorder && mediaRecorder.state === 'recording') {
            mediaRecorder.stop();
          }
        }, 250);

        mediaRecorder.start(250);
        updateUiState('recording', 'Recording emergency audio... Speak clearly and click Stop when finished.');
      } catch (err) {
        stopMediaTracks();
        const denied = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
        const msg = denied
          ? 'Microphone permission denied. Please allow mic access or submit a text/SMS report.'
          : `Could not access microphone (${err.message}).`;
        updateUiState('error', msg);
        if (onToast) onToast(msg, 'error');
      }
    }

    function stopRecording() {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      }
    }

    if (startBtn) startBtn.addEventListener('click', startRecording);
    if (stopBtn) stopBtn.addEventListener('click', stopRecording);
    if (clearBtn) clearBtn.addEventListener('click', resetRecording);

    updateUiState('idle', 'Ready to record emergency voice note (optional).');

    return {
      getRecording: () => currentRecording,
      reset: resetRecording
    };
  }

  window.CrisisWeaveVoiceRecorder = {
    createVoiceRecorderWidget,
    formatSeconds
  };
})();
