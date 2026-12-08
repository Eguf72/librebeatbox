/**
 * LibreBeatbox - Client-side Application (Pi Display Touch Interface)
 * Socket.IO-basierte Realtime-Verbindung zum Server
 * Optimiert für Raspberry Pi 1st Gen Display (640×480)
 */

(function () {
  'use strict';

  // ── State ──
  let socket = null;
  let activeSource = null;
  let currentTrack = null;
  let volume = 75;
  let muted = false;
  let visualizerActive = false;
  let isPlaying = false;

  // ── Verbindungsstatus im UI ──
  function setStatus(mode, text) {
    const el = document.getElementById('connection-status');
    if (!el) return;
    el.textContent = text;
    el.className = 'status-indicator ' + (
      mode === 'connected' ? 'status-connected' :
      mode === 'error' ? 'status-error' : 'status-connecting'
    );
  }

  // ── Socket.IO Verbindung ──
  function connect() {
    if (typeof io === 'undefined') {
      setStatus('error', 'Socket.IO nicht geladen');
      return;
    }

    setStatus('connecting', 'Verbinde mit LibreBeatbox…');
    socket = io({
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 2000,
      timeout: 8000
    });

    socket.on('connect', () => {
      console.log('✅ Verbunden mit LibreBeatbox');
      setStatus('connected', 'Verbunden – LibreBeatbox');
      socket.emit('player/connect');
    });

    socket.on('disconnect', () => {
      console.warn('🔌 Verbindung getrennt');
      setStatus('connecting', 'Verbindung getrennt – warte…');
    });

    socket.on('connect_error', (err) => {
      console.error('Verbindungsfehler:', err && err.message);
      setStatus('error', 'Server nicht erreichbar');
    });

    // ── Server-Events → UI ──
    socket.on('playerStatus', (msg) => {
      if (typeof msg.volume === 'number') {
        volume = msg.volume;
        muted = !!msg.muted;
        updateVolumeUI();
      }
      if (typeof msg.isPlaying === 'boolean') {
        isPlaying = msg.isPlaying;
        updatePlaybackButton();
      }
      if (msg.activeSource) setActiveSource(msg.activeSource, true); // no re-emit loop
    });

    socket.on('sourceChanged', (msg) => {
      console.log('🔀 Quelle:', msg.sourceId);
      setActiveSource(msg.sourceId, true);
    });

    socket.on('trackPlaying', (msg) => {
      console.log('▶️ Wiedergabe:', msg.track && msg.track.title);
      currentTrack = msg.track || null;
      isPlaying = true;
      updatePlaybackButton();
      updateNowPlaying();
      startVisualizer();
    });

    socket.on('trackPaused', (msg) => {
      console.log('⏸️ Wiedergabe pausiert', msg && msg.stopped ? '(gestoppt)' : '');
      isPlaying = false;
      updatePlaybackButton();
      stopVisualizer();
    });

    socket.on('volumeChanged', (msg) => {
      volume = msg.value;
      muted = !!msg.muted;
      updateVolumeUI();
    });
  }

  // ── Befehle an den Server ──
  function sendCommand(event, payload) {
    if (!socket || !socket.connected) {
      console.warn('⚠️ Nicht verbunden – Befehl verworfen:', event);
      return false;
    }
    socket.emit(event, payload || {});
    return true;
  }

  // ── UI-Aktualisierung ──
  function updateNowPlaying() {
    const box = document.getElementById('now-playing');
    if (!box) return;

    if (currentTrack && (currentTrack.title || currentTrack.name)) {
      box.style.display = 'block';
      const titleEl = box.querySelector('.track-title');
      const artistEl = box.querySelector('.track-artist');
      if (titleEl) titleEl.textContent = currentTrack.title || currentTrack.name;
      if (artistEl) artistEl.textContent = currentTrack.artist || '';
    } else {
      box.style.display = 'none';
    }
  }

  function updatePlaybackButton() {
    const btn = document.getElementById('play-pause-btn');
    if (btn) btn.textContent = isPlaying ? '⏸ PAUSE' : '▶️ PLAY';
  }

  function updateVolumeUI() {
    const slider = document.getElementById('volume-slider');
    if (slider) slider.value = volume;

    const level = document.getElementById('volume-level');
    if (level) level.textContent = volume + '%';

    const muteEl = document.getElementById('volume-mute-indicator');
    if (muteEl) muteEl.style.display = muted || volume === 0 ? 'block' : 'none';
  }

  function setActiveSource(sourceId, fromServer) {
    if (!sourceId) return;
    activeSource = sourceId;

    document.querySelectorAll('.source-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.source === sourceId);
    });

    if (!fromServer && sourceId) sendCommand('source/switch', { sourceId });
  }

  // ── Steuerung ──
  function togglePlayPause() {
    if (isPlaying) {
      sendCommand('player/pause');
    } else {
      sendCommand('player/play');
    }
  }

  function stopPlayer() {
    sendCommand('player/stop');
    isPlaying = false;
    updatePlaybackButton();
  }

  function nextTrack() {
    sendCommand('player/next');
  }

  // ── Visueller Equalizer (Canvas Balken) ──
  let visualizerFrame = null;

  function startVisualizer() {
    const canvas = document.getElementById('visualizer-canvas');
    if (!canvas) return;
    canvas.width = canvas.clientWidth || 480;
    canvas.height = canvas.clientHeight || 120;

    visualizerActive = true;
    const ctx = canvas.getContext('2d');
    const bars = 24;
    let tick = 0;

    function renderBarData() {
      // Deko-Visualizer (Web Audio FFT folgt in Phase 3)
      if (!visualizerActive) return;
      tick += 1;
      ctx.fillStyle = 'rgba(26, 26, 46, 0.35)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const barWidth = canvas.width / bars;
      for (let i = 0; i < bars; i++) {
        const h = (Math.abs(Math.sin(tick * 0.08 + i * 0.6)) * 0.8 + 0.15) * canvas.height;
        const hue = 280 + i * 4;
        ctx.fillStyle = `hsl(${hue}, 75%, 55%)`;
        ctx.fillRect(i * barWidth + 2, canvas.height - h, barWidth - 4, h);
      }
      visualizerFrame = requestAnimationFrame(renderBarData);
    }

    renderBarData();
  }

  function stopVisualizer() {
    visualizerActive = false;
    if (visualizerFrame) {
      cancelAnimationFrame(visualizerFrame);
      visualizerFrame = null;
    }
  }

  // ── Event-Verkabelung (Touch + Maus) ──
  function bindUI() {
    // Source-Buttons
    document.querySelectorAll('.source-btn').forEach((btn) => {
      btn.addEventListener('click', () => setActiveSource(btn.dataset.source, false));
      btn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        setActiveSource(btn.dataset.source, false);
      }, { passive: false });
    });

    // Play/Pause
    const playBtn = document.getElementById('play-pause-btn');
    if (playBtn) {
      playBtn.addEventListener('click', togglePlayPause);
      playBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        togglePlayPause();
      }, { passive: false });
    }

    // Stop
    const stopBtn = document.querySelector('.btn-stop');
    if (stopBtn) {
      stopBtn.addEventListener('click', stopPlayer);
      stopBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        stopPlayer();
      }, { passive: false });
    }

    // Next
    const nextBtn = document.querySelector('.btn-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', nextTrack);
      nextBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        nextTrack();
      }, { passive: false });
    }

    // Volume-Slider (native input + Touch-Fallback)
    const slider = document.getElementById('volume-slider');
    if (slider) {
      slider.addEventListener('input', () => {
        const val = parseInt(slider.value, 10);
        volume = val;
        muted = val === 0;
        updateVolumeUI();
        sendCommand('volume/set', { level: val, muted });
      });

      slider.addEventListener('touchend', () => {
        sendCommand('volume/set', { level: volume, muted });
      });
    }

    // Refresh-Button
    const refreshBtn = document.querySelector('.refresh-btn-inline, [title="Refresh Connection"]');
    if (refreshBtn) refreshBtn.addEventListener('click', () => window.location.reload());

    updateVolumeUI();
    updatePlaybackButton();
  }

  // ── Init ──
  document.addEventListener('DOMContentLoaded', () => {
    console.log('🎵 LibreBeatbox Client wird gestartet…');
    bindUI();
    connect();
  });
})();
