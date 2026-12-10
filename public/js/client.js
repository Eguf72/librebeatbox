/**
 * LibreBeatbox – Client-App (Pi Display Touch-Interface)
 *
 * Struktur:
 *   Hauptmenü ─┬─ Lokale Dateien   (Ordner-Browser + Tracks)
 *              ├─ Internet Radio   (Stationen, Streams)
 *              ├─ Spotify          (Status/Platzhalter, OAuth folgt)
 *              └─ Einstellungen    (Lautstärke, Audio, HA, Über)
 *
 * Regeln:
 *   - ⌂ oben links: IMMER zurück ins Hauptmenü
 *   - Now-Playing-Bar: nur im Hauptmenü sichtbar (läuft ein Track)
 *   - Track angetippt → Player-Seite (Cover, VU-Meter, Steuerung)
 *   - "◀ Zurück" im Player: zur vorherigen Liste
 */
(function () {
  'use strict';

  // ════════ STATE ════════
  const state = {
    socket: null,
    connected: false,
    screen: 'home',            // home|local|radio|spotify|settings|player
    playerReturn: 'home',      // wohin "◀ Zurück" im Player führt
    track: null,               // {title, artist, cover, source, ...}
    isPlaying: false,
    volume: 75,
    muted: false,
    activeSource: null,

    // Wiedergabe-Kontext für Next/Prev
    listContext: { type: null, items: [], index: -1 },

    localDir: '',
    stations: [],
  };

  // ════════ KURZ-HELFER ════════
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const SCREEN_TITLES = {
    home: 'LibreBeatbox',
    local: 'Lokale Dateien',
    radio: 'Internet Radio',
    spotify: 'Spotify',
    settings: 'Einstellungen',
    player: '▶ Wiedergabe',
  };

  const SOURCE_LABELS = {
    local: 'Lokale Datei',
    spotify: 'Spotify',
    radio: 'Radio',
  };

  let toastTimer = null;
  function toast(msg, kind = '') {
    const el = $('#toast');
    el.textContent = msg;
    el.className = kind;                 // '' | 'err' | 'ok'
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  async function api(path, opts = {}, timeoutMs = 8000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(path, { ...opts, signal: ctrl.signal });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || `HTTP ${res.status}`);
      return json;
    } finally {
      clearTimeout(timer);
    }
  }

  // ════════ ICONS (SVG, kein Emoji-Font nötig) ════════
  const LB = window.LB_ICONS || { get: () => '' };

  function hydrateIcons() {
    document.querySelectorAll('[data-icon]').forEach((el) => {
      el.innerHTML = LB.get(el.dataset.icon);
    });
  }

  // ════════ NAVIGATION ════════
  function showScreen(name) {
    state.screen = name;

    $$('.screen').forEach((s) => s.classList.add('hidden'));
    $('#screen-' + name).classList.remove('hidden');

    $('#screen-title').textContent = SCREEN_TITLES[name] || 'LibreBeatbox';

    // Now-Playing-Bar: NUR im Hauptmenü
    const npb = $('#now-playing-bar');
    if (name === 'home' && state.track) {
      npb.classList.remove('hidden');
      npb.classList.toggle('paused', !state.isPlaying);
    } else {
      npb.classList.add('hidden');
    }

    // Player: "◀ Zurück"-Chip zeigen, Oszilloskop steuern
    const backChip = $('#btn-back');
    if (name === 'player') {
      backChip.classList.remove('hidden');
      window._meter && window._meter.setActive(state.isPlaying);
    } else {
      backChip.classList.add('hidden');
      window._meter && window._meter.setActive(false);
    }

    // Screenspezifische Daten nachladen
    if (name === 'local') loadLocalDir(state.localDir || '');
    if (name === 'radio') loadStations(false);
    if (name === 'spotify') loadSpotifyStatus();
    if (name === 'settings') loadSettings();
  }

  function goHome() {
    showScreen('home');
  }

  function openPlayer(returnTo) {
    state.playerReturn = returnTo || state.playerReturn || 'home';
    renderPlayer();
    showScreen('player');
  }

  // ════════ SOCKET.IO ════════
  function connect() {
    if (typeof io === 'undefined') { setConn('error'); return; }

    state.socket = io({ transports: ['websocket', 'polling'], reconnection: true, reconnectionDelay: 2000, timeout: 8000 });

    state.socket.on('connect', () => { setConn('connected'); state.socket.emit('player/connect'); refreshCurrentTrack(); });
    state.socket.on('disconnect', () => setConn('connecting'));
    state.socket.on('connect_error', () => setConn('error'));

    state.socket.on('playerStatus', (msg) => {
      if (typeof msg.volume === 'number') { state.volume = msg.volume; state.muted = !!msg.muted; syncVolumeUI(); }
      if (typeof msg.isPlaying === 'boolean') setPlaying(msg.isPlaying);
      if (msg.track) { state.track = msg.track; state.activeSource = msg.activeSource || null; renderTrackUI(); }
      if (msg.activeSource) { state.activeSource = msg.activeSource; }
    });

    state.socket.on('trackPlaying', (msg) => {
      state.isPlaying = true;
      state.playStartAt = Date.now();
      if (msg && msg.track) state.track = msg.track;
      if (msg && msg.source) state.activeSource = msg.source;
      renderTrackUI();
      if (state.screen === 'player') { renderPlayer(); window._meter && window._meter.setActive(true); }
      updateNPB();
    });

    state.socket.on('trackPaused', () => {
      state.isPlaying = false;
      state.playStartAt = null;
      renderTrackUI();
      if (state.screen === 'player') window._meter && window._meter.setActive(false);
      updateNPB();
    });

    state.socket.on('sourceChanged', (msg) => {
      if (msg && msg.sourceId) state.activeSource = msg.sourceId;
    });

    state.socket.on('volumeChanged', (msg) => {
      if (typeof msg.value === 'number') state.volume = msg.value;
      state.muted = !!msg.muted;
      syncVolumeUI();
    });
  }

  function setConn(mode) {
    state.connected = mode === 'connected';
    const dot = $('#conn-dot');
    dot.className = mode;
  }

  function refreshCurrentTrack() {
    api('/api/sources/current-track')
      .then((data) => { if (data.track) { state.track = data.track; renderTrackUI(); } })
      .catch(() => {});
  }

  // ════════ WIEDERGABE-STEUERUNG ════════
  function sendSocket(event, payload) {
    if (!state.socket || !state.socket.connected) { toast('Nicht verbunden', 'err'); return false; }
    state.socket.emit(event, payload || {});
    return true;
  }

  function setPlaying(v) {
    state.isPlaying = !!v;
    renderTrackUI();
  }

  function togglePlayPause() {
    if (state.isPlaying) sendSocket('player/pause');
    else sendSocket('player/play');
  }

  function stopPlayback() {
    sendSocket('player/stop');
    sendSocket('volume/set', { level: state.volume, muted: state.muted });
    state.isPlaying = false;
    state.playStartAt = null;
    renderTrackUI();
    if (state.screen === "player" && window._meter) window._meter.setActive(false);
    updateNPB();
  }

  /** Im Listen-Kontext blättern (Next/Prev) */
  function skip(dir) {
    const ctx = state.listContext;
    if (!ctx.type || ctx.index < 0 || !ctx.items.length) { toast('Keine Warteliste', 'err'); return; }
    const next = ctx.index + dir;
    if (next < 0 || next >= ctx.items.length) { toast('Am Ende der Liste'); return; }
    playFromContext(next);
  }

  function playFromContext(index) {
    const ctx = state.listContext;
    const item = ctx.items[index];
    if (!item) return;
    ctx.index = index;

    if (ctx.type === 'local') {
      playLocalFile(item.path, ctx, index);
    } else if (ctx.type === 'radio') {
      playRadioStation(item.id, ctx, index);
    }
  }

  async function playLocalFile(path, ctx, index) {
    try {
      if (ctx) state.listContext = ctx;
      const res = await api('/api/local/play-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path }),
      });
      // Track direkt aus Liste setzen (Event folgt ebenso) – inkl. Format/Cover
      const item = state.localItems && state.localItems.find((t) => t.path === path) || null;
      if (item) {
        state.track = {
          title: item.title,
          artist: item.artist || '',
          source: 'local',
          cover: item.cover || null,
          format: item.type || null,
        };
        state.activeSource = 'local';
        state.playStartAt = Date.now();
        renderTrackUI();
      }
      openPlayer(state.screen === 'player' ? state.playerReturn : 'local');
      toast('Wird abgespielt: ' + (item ? item.title : 'Track'), 'ok');
    } catch (e) {
      toast(e.message || 'Wiedergabe fehlgeschlagen', 'err');
    }
  }

  async function playRadioStation(stationId, ctx, index) {
    try {
      if (ctx) state.listContext = ctx;
      const res = await api(`/api/radio/play/${encodeURIComponent(stationId)}`, { method: 'POST' });
      const st = state.stations.find((s) => s.id === stationId) || null;
      if (st) {
        state.track = {
          title: st.name,
          artist: st.category || 'Internet Radio',
          source: 'radio',
          cover: st.logo || null,
          format: 'LIVESTREAM',
        };
        state.activeSource = 'radio';
        state.playStartAt = Date.now();
        renderTrackUI();
      }
      openPlayer(state.screen === 'player' ? state.playerReturn : 'radio');
      toast('Radio: ' + (st ? st.name : 'läuft'), 'ok');
    } catch (e) {
      toast(e.message || 'Radio konnte nicht starten', 'err');
    }
  }

  // ════════ UI: TRACK / NOW-PLAYING ════════
  function renderTrackUI() {
    updateNPB();
    if (state.screen === 'player') renderPlayer();
  }

  function updateNPB() {
    const bar = $('#now-playing-bar');
    if (!state.track) { bar.classList.add('hidden'); return; }

    if (state.screen === 'home') bar.classList.remove('hidden');
    else bar.classList.add('hidden');

    bar.classList.toggle('paused', !state.isPlaying);
    bar.querySelector('.npb-title').textContent = state.track.title || 'Unbekannter Track';
    bar.querySelector('.npb-sub').textContent =
      (SOURCE_LABELS[state.track.source || state.activeSource] || '') + (state.track.artist ? ' · ' + state.track.artist : '');
    $('#npb-toggle-play').innerHTML = LB.get(state.isPlaying ? 'pause' : 'play');
  }

  function renderPlayer() {
    const t = state.track || {};
    $('#player-track-title').textContent = t.title || '–';
    $('#player-track-artist').textContent = t.artist || '';
    $('#player-source-badge').textContent = SOURCE_LABELS[t.source || state.activeSource] || 'QUELLE';

    // Info-Zeile: Status · Format/Kategorie · (Laufzeit tickt separat)
    const fmt = t.format || t.type || t.category || null;
    $('#pe-format').textContent = fmt ? String(fmt).toUpperCase() : '–';
    const stateEl = $('#pe-state');
    stateEl.classList.toggle('live', !!state.isPlaying);
    $('#pe-state-text').textContent = state.isPlaying ? 'läuft' : 'bereitschaft';
    $('#pe-elapsed').textContent = formatElapsed();

    // Cover (falls vorhanden, sonst Gradient + ♪)
    const img = $('#player-cover-img');
    const fallback = $('#player-cover').querySelector('.cover-fallback');
    if (t.cover) {
      img.src = t.cover; img.classList.remove('hidden'); fallback.classList.add('hidden');
    } else {
      img.classList.add('hidden'); fallback.classList.remove('hidden');
    }

    $('#btn-play-pause').innerHTML = LB.get(state.isPlaying ? 'pause' : 'play');
    $('#btn-prev').disabled = !(state.listContext.type && state.listContext.index > 0);
    $('#btn-next').disabled = !(state.listContext.type && state.listContext.index >= 0
      && state.listContext.index < state.listContext.items.length - 1);

    syncVolumeUI();
  }

  /** Laufzeit seit Wiedergabestart, mm:ss */
  function formatElapsed() {
    if (!state.isPlaying || !state.playStartAt) return '00:00';
    const sec = Math.max(0, Math.floor((Date.now() - state.playStartAt) / 1000));
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  // Laufzeit-Ticker (nur aktiv, wenn Player sichtbar & läuft)
  setInterval(() => {
    if (state.screen === 'player' && state.isPlaying) {
      const el = $('#pe-elapsed');
      if (el) el.textContent = formatElapsed();
    }
  }, 1000);

  // ════════ LOKALE DATEIEN ════════
  async function loadLocalDir(dir) {
    const list = $('#local-list');
    list.innerHTML = '<div class="list-hint">Lade Verzeichnis…</div>';

    try {
      // Kein Pfad vorgegeben: Standard-Musikordner vom Server erfragen
      if (!dir && !state.localDir) {
        try {
          const info = await api('/api/local');
          dir = (info.paths && info.paths[0]) || '';
        } catch (e) { dir = ''; }
      }

      const data = await api('/api/local/dir/' + (dir ? encodeURIComponent(dir) : ''));
      const res = data.result || { tracks: [], folders: [] };
      state.localDir = res.path || dir || '';
      state.localItems = res.tracks || [];

      // Breadcrumb
      const bc = $('#local-breadcrumb');
      bc.textContent = state.localDir || '/';
      bc.title = state.localDir;

      // Übergeordneter Ordner?
      const hasParent = state.localDir && state.localDir !== '/';
      let html = '';
      if (hasParent) {
        html += `<button class="list-item" data-dir-up="1"><span class="li-icon">window.LB_ICONS.get('up')</span>
                 <span class="li-main"><span class="li-title">Übergeordneter Ordner</span></span></button>`;
      }
      (res.folders || []).forEach((f) => {
        html += `<button class="list-item" data-dir="${esc(f.path)}"
                  title="${esc(f.path)}"><span class="li-icon">window.LB_ICONS.get('folder')</span>
                  <span class="li-main"><span class="li-title">${esc(f.name)}</span>
                  <span class="li-sub">Ordner</span></span></button>`;
      });
      (res.tracks || []).forEach((t) => {
        html += `<button class="list-item" data-track="${esc(t.path)}"
                  title="${esc(t.path)}"><span class="li-icon">window.LB_ICONS.get('music')</span>
                  <span class="li-main"><span class="li-title">${esc(t.title)}</span>
                  <span class="li-sub">${esc((t.type || 'audio').toUpperCase())}${t.artist ? ' · ' + esc(t.artist) : ''}</span></span>
                  <span class="li-badge">Datei</span></button>`;
      });

      list.innerHTML = html || '<div class="list-hint">Leerer Ordner – keine Audiodateien gefunden.</div>';
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ════════ RADIO ════════
  async function loadStations(fetchFirst) {
    const list = $('#radio-list');
    list.innerHTML = '<div class="list-hint">Lade Stationen…</div>';
    try {
      if (fetchFirst) {
        toast('Lade Stationen von TuneIn/Shoutcast…');
        await api('/api/radio/fetch', { method: 'POST' }, 15000);
      }
      const data = await api('/api/radio/stations');
      const stations = data.stations || [];
      state.stations = stations;

      $('#radio-count').textContent = `${stations.length} Stationen`;

      if (!stations.length) {
        list.innerHTML = `<div class="list-hint">Noch keine Stationen.<br>
          <button class="chip" style="margin-top:10px" onclick="document.getElementById('radio-refresh').click()">window.LB_ICONS.get('refresh') Beispiel-Stationen laden</button></div>`;
        return;
      }

      list.innerHTML = stations.map((s) => `
        <button class="list-item" data-station="${esc(s.id)}">
          <span class="li-icon">window.LB_ICONS.get('radio')</span>
          <span class="li-main">
            <span class="li-title">${esc(s.name)}</span>
            <span class="li-sub">${esc(s.category || 'Livestream')}</span>
          </span>
          <span class="li-badge">${esc(s.category ? s.category.slice(0, 8) : 'Live')}</span>
        </button>`).join('');
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  // ════════ SPOTIFY ════════
  async function loadSpotifyStatus() {
    const el = $('#spotify-status-text');
    try {
      const data = await api('/api/streaming');
      if (data.connected) {
        el.textContent = `Verbunden mit ${data.name || 'Spotify'} – Suche & Wiedergabe verfügbar.`;
      } else if (data.oauthPending) {
        el.textContent = 'Wartet auf Spotify-Anmeldung (OAuth 2.0) – kommt mit dem nächsten Feature-Update.';
      } else {
        el.textContent = 'Nicht verbunden.';
      }
    } catch (e) {
      el.textContent = 'Status nicht abrufbar: ' + e.message;
    }
  }

  // ════════ EINSTELLUNGEN ════════
  async function loadSettings() {
    // Audio-Ausgabe
    api('/api/config/audio').then((data) => {
      const a = data.audio || {};
      kv('audio-info', [
        ['Engine', a.engine || '—'],
        ['Gerät', a.outputDevice || '—'],
        ['Sample-Rate', (a.sampleRate || 44100) + ' Hz'],
        ['Bit-Tiefe', (a.bitDepth || 16) + ' bit'],
        ['Puffer', (a.bufferSize || 256) + ' Samples'],
        ['Initialisiert', a.initialized ? 'Ja ✓' : 'Nein'],
      ]);
    }).catch(() => kv('audio-info', [['Status', 'nicht verfügbar']]));

    // Home Assistant
    api('/api/ha/status').then((data) => {
      kv('ha-info', [
        ['Verbindung', data.connected ? 'verbunden ✓' : 'nicht verbunden'],
        ['MQTT-Broker', (data.connected ? '' : '—')],
        ['Entity', data.entityId || '—'],
      ]);
    }).catch(() => kv('ha-info', [['Verbindung', 'nicht verfügbar']]));

    // Über
    api('/api/config').then((data) => {
      kv('app-info', [
        ['Anwendung', (data.app && data.app.name || 'LibreBeatbox')],
        ['Version', (data.app && data.app.version) || '—'],
        ['Plattform', (data.app && data.app.platform) || '—'],
        ['Node', (data.server && data.server.nodeVersion) || '—'],
      ]);
    }).catch(() => kv('app-info', [['Version', '—']]));
  }

  function kv(containerId, pairs) {
    const el = $('#' + containerId);
    if (!el) return;
    el.innerHTML = pairs.map(([k, v]) => {
      let cls = 'v';
      if (/verbunden ✓|Ja ✓/.test(v)) cls += ' ok';
      if (/nicht|Nein|—/.test(v)) cls += ' bad';
      return `<div class="kv"><span class="k">${esc(k)}</span><span class="${cls}">${esc(v)}</span></div>`;
    }).join('');
  }

  // ════════ LAUTSTÄRKE ════════
  function syncVolumeUI() {
    const pct = Math.round(state.volume);
    ['volume-slider', 'player-volume'].forEach((id) => { const el = $('#' + id); if (el) el.value = pct; });
    $('#volume-readout').textContent = pct + ' %';
    $('#player-volume-readout').textContent = pct + ' %';
  }

  function setVolumeUI(value, fromPlayer) {
    const pct = Math.max(0, Math.min(100, parseInt(value, 10) || 0));
    state.volume = pct;
    state.muted = pct === 0;
    syncVolumeUI();
    // Auch wenn Slider von Settings kam: Player-Slider spiegeln (und umgekehrt)
    const other = fromPlayer ? 'volume-slider' : 'player-volume';
    const el = $('#' + other);
    if (el) el.value = pct;
    sendSocket('volume/set', { level: pct, muted: state.muted });
  }

  // ════════ EVENT-VERKABELUNG ════════
  function bind() {
    // Navigation: Menükarten
    $$('.menu-card').forEach((card) => {
      const nav = () => showScreen(card.dataset.nav);
      card.addEventListener('click', nav);
      card.addEventListener('touchstart', (e) => { e.preventDefault(); nav(); }, { passive: false });
    });

    // ⌂ Home
    const home = () => goHome();
    $('#btn-home').addEventListener('click', home);
    $('#btn-home').addEventListener('touchstart', (e) => { e.preventDefault(); home(); }, { passive: false });

    // "◀ Zurück" im Player → zur Herkunfts-Liste
    const back = () => showScreen(state.playerReturn || 'home');
    $('#btn-back').addEventListener('click', back);
    $('#btn-back').addEventListener('touchstart', (e) => { e.preventDefault(); back(); }, { passive: false });

    // Now-Playing-Bar: antippen öffnet Player
    $('#now-playing-bar').addEventListener('click', () => openPlayer('home'));
    $('#npb-toggle-play').addEventListener('click', (e) => { e.stopPropagation(); togglePlayPause(); });

    // Lokale Dateien
    $('#local-refresh').addEventListener('click', () => loadLocalDir(state.localDir || ''));
    $('#local-list').addEventListener('click', (e) => {
      const up = e.target.closest('[data-dir-up]');
      if (up) {
        const cur = (state.localDir || '').replace(/\/+$/, '');
        const parent = cur.substring(0, cur.lastIndexOf('/')) || '/';
        loadLocalDir(parent);
        return;
      }
      const folder = e.target.closest('[data-dir]');
      if (folder) { loadLocalDir(folder.dataset.dir); return; }

      const track = e.target.closest('[data-track]');
      if (track) {
        const items = state.localItems;
        const index = items.findIndex((t) => t.path === track.dataset.track);
        playLocalFile(track.dataset.track, { type: 'local', items, index }, index);
      }
    });

    // Radio
    $('#radio-refresh').addEventListener('click', () => {
      if (!state.stations.length) loadStations(true);
      else api('/api/radio/samples', { method: 'POST' }).then(() => loadStations(false)).catch(() => loadStations(false));
    });
    $('#radio-list').addEventListener('click', (e) => {
      const st = e.target.closest('[data-station]');
      if (!st) return;
      const index = state.stations.findIndex((s) => s.id === st.dataset.station);
      playRadioStation(st.dataset.station, { type: 'radio', items: state.stations, index }, index);
    });

    // Player-Steuerung
    $('#btn-play-pause').addEventListener('click', togglePlayPause);
    $('#btn-play-pause').addEventListener('touchstart', (e) => { e.preventDefault(); togglePlayPause(); }, { passive: false });
    $('#btn-stop').addEventListener('click', stopPlayback);
    $('#btn-next').addEventListener('click', () => skip(1));
    $('#btn-prev').addEventListener('click', () => skip(-1));

    // Lautstärke (Settings + Player)
    $('#volume-slider').addEventListener('input', (e) => setVolumeUI(e.target.value, false));
    $('#player-volume').addEventListener('input', (e) => setVolumeUI(e.target.value, true));
    $('#btn-mute').addEventListener('click', () => setVolumeUI(state.muted ? 75 : 0, false));

    // Sonstiges
    $('#btn-reload-ui').addEventListener('click', () => window.location.reload());

    // Display-Rotation (0/90/180/270)
    $$('#rot-seg .chip').forEach((btn) => {
      btn.addEventListener('click', () => setRotation(parseInt(btn.dataset.rot, 10)));
      btn.addEventListener('touchstart', (e) => { e.preventDefault(); setRotation(parseInt(btn.dataset.rot, 10)); }, { passive: false });
    });
  }

  /** Display-Rotation setzen (Oberfläche im Einbau gedreht) */
  function setRotation(deg) {
    [0, 90, 180, 270].forEach((d) => {
      document.documentElement.classList.toggle('rot-' + d, d === deg);
    });
    try { localStorage.setItem('lb.rotate', String(deg)); } catch (e) {}
    $$('#rot-seg .chip').forEach((b) => b.classList.toggle('active', parseInt(b.dataset.rot, 10) === deg));
    toast(deg === 0 ? 'Display: Normal' : 'Display: ' + deg + '° gedreht');
    window._meter && window._meter.setActive(state.isPlaying);
  }

  function initRotation() {
    let deg = 0;
    try { deg = parseInt(localStorage.getItem('lb.rotate') || '0', 10) || 0; } catch (e) {}
    document.documentElement.classList.toggle('rot-' + deg, deg !== 0);
    $$('#rot-seg .chip').forEach((b) => b.classList.toggle('active', parseInt(b.dataset.rot, 10) === deg));
  }

  // ════════ INIT ════════
  document.addEventListener('DOMContentLoaded', () => {
    console.log('LibreBeatbox UI wird gestartet…');

    // Pegel-Anzeige anlegen (4 Versionen, antippen wechselt)
    if (window.MeterCarousel) {
      window._meter = new window.MeterCarousel(document.querySelector("#vu-meter"), {
        onModeChange: (label) => toast("Anzeige: " + label),
      });
    }

    hydrateIcons();
    bind();
    initRotation();
    showScreen('home');
    connect();

    setTimeout(() => { if (!state.connected) toast('Server nicht erreichbar?', 'err'); }, 6000);
  });
})();
