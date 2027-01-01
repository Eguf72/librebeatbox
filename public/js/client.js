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
    localItems: [],            // lokale Titel-Liste (später durch Öffnen gefüllt — NIE undefined)
    isPlaying: false,
    volume: 75,
    muted: false,
    activeSource: null,

    // Wiedergabe-Kontext für Next/Prev
    listContext: { type: null, items: [], index: -1 },

    localDir: '',
    stations: [],
    radioTag: '',        // aktueller Genre-Filter ('' = Top)
    radioCat: 'menu',    // Radio-Kachelmenü: 'menu' | '' | 'fav' | 'search' | 'de' | <tag>
    radioView: 'liste',  // Ansicht: liste | duo | gross
    radioCountry: { code: 'DE', name: 'Deutschland' },  // Landes-Erkennung (IP)
    localCat: 'menu',    // Lokal-Kachelmenü: 'menu' | all | playlists | genres | folders | search
    setCat: 'menu',      // Einstellungs-Kachelmenü: 'menu' | allgemein | system | netzwerk | spotify | ha | info
    radioQuery: '',      // aktueller Suchtext
    favs: (() => { try { return JSON.parse(localStorage.getItem('lb.radioFavs') || '[]'); } catch (e) { return []; } })(),   // Cache — Wahrheit ist die Box (API)
    sp: { tab: 'menu', viewKey: null, views: {}, playing: false, cur: null },  // Spotify-Mini-State (viewKey = aktueller Ansichtsspeicher)
  };

  // ════════ KURZ-HELFER ════════
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const SCREEN_TITLES = {
    home: 'LibreBeatbox',
    local: 'Lokale Musik',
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
    el.textContent = String(msg || '');
    el.className = kind;                 // '' | 'err' | 'ok'
    clearTimeout(toastTimer);
    // Fehlertoasts BLEIBEN 20 s (lesbar) + letzter Fehler wird gespeichert (Einstellungen → Info)
    const ms = (kind === 'err') ? 20000 : 3200;
    toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
    if (kind === 'err' && msg) {
      try { localStorage.setItem('lb.lastErr', String(msg).slice(0, 200) + ' · ' + new Date().toLocaleTimeString()); } catch (e) {}
    }
  }

  // ═══ Globaler Fehler-Fang: Uncaught-Fehler als LESBAREN Sticky-Toast + Speicher ═══
  window.addEventListener('error', (ev) => {
    const m = (ev && ev.error && (ev.error.stack || ev.error.message)) || (ev && ev.message) || 'unbekannter Fehler';
    toast('JS-Fehler: ' + String(m).split('\n')[0].slice(0, 150), 'err');
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev && ev.reason;
    toast('Fehler: ' + String((r && r.message) || r).slice(0, 150), 'err');
  });

  async function api(path, opts = {}, timeoutMs = 8000) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(path, { ...opts, signal: ctrl.signal });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || `HTTP ${res.status}`);
      return json;
    } catch (err) {
      if (ctrl.signal.aborted) {
        throw new Error('Timeout nach ' + (timeoutMs / 1000).toFixed(0) + ' s — Server antwortet nicht: ' + path);
      }
      throw err;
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
    oskClose();

    const el = $('#screen-' + name);
    if (!el) return;   // unbekannter Screen (z. B. Kachel ohne data-nav) → nichts verstecken!

    // Kategorien-Zurück-Button (Topbar): Spotify · Radio · Einstellungen
    // Frischer Einstieg in einen Screen → immer erst das Kachelmenü
    if (name === 'radio' && state.radioCat !== 'menu') radioBackToMenu();
    if (name === 'spotify' && state.sp.tab !== 'menu') spBackToMenu();
    if (name === 'settings' && state.setCat !== 'menu') backToSettingsMenu();
    if (name === 'local' && state.localCat !== 'menu') backToLocalMenu();
    const spbb = $('#btn-sp-back');
    if (spbb) {
      const inCatView = (name === 'spotify' && state.sp.tab !== 'menu')
        || (name === 'radio' && state.radioCat !== 'menu')
        || (name === 'settings' && state.setCat !== 'menu')
        || (name === 'local' && state.localCat !== 'menu');
      spbb.classList.toggle('hidden', !inCatView);
    }

    $$('.screen').forEach((s) => s.classList.add('hidden'));
    el.classList.remove('hidden');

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
    if (name === 'local') localOpen();
    if (name === 'radio') radioOpen();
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
    try {
      if (new URLSearchParams(location.search).get('spotify') === 'connected') {
        api('/api/config/osk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: false }) }).catch(() => {});   // matchbox verstecken — Login zu Ende
      }
    } catch (e) {}
    if (typeof io === 'undefined') { setConn('error'); return; }

    state.socket = io({ transports: ['websocket', 'polling'], reconnection: true, reconnectionDelay: 2000, timeout: 8000 });

    state.socket.on('connect', () => {
      setConn('connected'); state.socket.emit('client/build', buildKnown); refreshCurrentTrack();
      // BOOT-SPLASH weg sobald die Box verbunden ist:
      const bs = $('#boot-splash');
      if (bs) { bs.classList.add('gone'); setTimeout(() => bs.remove(), 700); }
    });
    // Wenn die Box nach 30 s NICHT verbindet: Hinweis auf dem Splash (nicht ewig warten):
    setTimeout(() => {
      const bs = $('#boot-splash');
      if (bs) { const sub = bs.querySelector('.boot-sub'); if (sub) sub.textContent = '⛔ Box verbindet nicht — LibreBeatbox-Dienst prüfen'; }
    }, 30000);
    if (state.connectInstalling) {
      state.connectInstalling = false;
      setTimeout(() => { loadConnectStatus(); toast('Spotify-Connect eingerichtet ✓'); }, 2500);
    }
    if (state.updateRunning) {
      // Der Neustart der Box nach dem Update ist durch → Status schließen + Version frisch
      state.updateRunning = false;
      const ust = $('#update-status');
      if (ust) ust.textContent = 'abgeschlossen ✓';
      setTimeout(() => { loadSettings(); toast('Update abgeschlossen ✓'); }, 1500);
    }
    state.socket.on('disconnect', () => setConn('connecting'));
    state.socket.on('connect_error', () => setConn('error'));
    // Build-ID melden (Journal zeigt, welche Version dieses Display laeuft)
    const buildKnown = (window.LB_BUILD) ? window.LB_BUILD : (((document.querySelector('script[src*="client.js"]') || {}).src || '').split('v=')[1] || 'unbekannt');
    state.socket.on('connect', () => { state.socket.emit('client/build', buildKnown); });
    // Bildschirm-Status vom Server: dunkel → Weck-Fang über die UI (Tipp verschluckt), wach → Fang weg
    state.socket.on('display:dark', () => { if (isTouchDisplay()) showWakeGuard(); });
    state.socket.on('display:lit', () => hideWakeGuard());
    // UI-Updates: neue Frontend-Version → Seite laedt sich selbst neu
    state.socket.on('ui:version', (v) => {
      if (!state.uiVersion) { state.uiVersion = v; return; }
      if (state.uiVersion !== v && !state.uiReloading) {
        state.uiReloading = true;
        toast('Neue Box-Frontend-Version — Ansicht aktualisiert sich …');
        setTimeout(() => location.reload(), 1200);
      }
    });

    state.socket.on('playerStatus', (msg) => {
      if (typeof msg.volume === 'number') { state.volume = msg.volume; state.muted = !!msg.muted; syncVolumeUI(); }
      if (typeof msg.isPlaying === 'boolean') setPlaying(msg.isPlaying);
      if (msg.track) { state.track = msg.track; state.activeSource = msg.activeSource || null; renderTrackUI(); }
      if (msg.activeSource) { state.activeSource = msg.activeSource; }
    });

    state.socket.on('trackPlaying', (msg) => {
      state.isPlaying = true;
      state.playStartAt = Date.now();
      // Merge statt Overwrite: {url}-Events vom Server killen nicht die
      // Titel-Info, die die Liste schon gesetzt hat
      if (msg && msg.track) {
        state.track = Object.assign({}, state.track || {}, msg.track);
        if (typeof msg.track.position === 'number' && state.isPlaying) state.playStartAt = Date.now() - msg.track.position;
      }
      if (msg && msg.source) state.activeSource = msg.source;
      renderTrackUI();
      if (state.screen === 'player') { renderPlayer(); window._meter && window._meter.setActive(true); }
      updateNPB();
    });

    state.socket.on('spPosition', (p) => {
      // Box-Speaker-Position: den Laufzeitsollwert auf die echte Position ziehen (Seek-sicher)
      if (state.track && state.track.source === 'spotify' && state.isPlaying && p) {
        state.playStartAt = Date.now() - (p.position || 0);
      }
    });
    state.socket.on('trackPaused', (msg) => {
      // MULTI-SOURCE-SCHUTZ: ein STOP einer FREMDEN Quelle (z. B. Spotify-Connect-Gerät
      // über die go-librespot-Bridge) darf die LAUFENDE Wiedergabe der aktiven Quelle
      // nicht löschen — nur gleichquellige Stopps räumen die Anzeige.
      const foreign = !!(msg && msg.source && state.track && state.track.source
        && msg.source !== state.track.source);
      if (foreign) return;
      state.isPlaying = false;
      state.playStartAt = null;
      if (msg && (msg.stopped || msg.finished)) {
        state.track = null;   // STOP → Now-Playing-Zeile AUS
        // Schnell-Tod des Players: der Grund WIRD im Display KLARTEXT (20 s) gezeigt
        if (msg.info && msg.info.reason) {
          toast('Wiedergabe endete sofort: ' + String(msg.info.reason).slice(0, 140), 'err');
        }
      }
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

    // Spotify-Live-State: LEICHTGEWICHTIG — kein Neuaufbau der Listen pro Poll
    state.socket.on('spotifyState', (st) => {
      if (!st) return;
      if (st.user) {
        const u = $('#sp-user');
        if (u) u.textContent = (st.user.name || 'Spotify');
        // Tarif-Chip entfällt — Premium-Anforderung steht in den Einstellungen → Spotify
      }
      updateSpNow(st.current);
    });

    // Bibliothek: Scan-Fortschritt (Socket)
    state.socket.on('libraryScan', (st) => {
      if (!st) return;
      if (st.phase === 'error') { toast('Scan-Fehler: ' + st.message, 'err'); return; }
      if (st.phase === 'done') {
        toast('Bibliothek: ' + st.tracks + ' Titel · ' + st.playlists + ' Playlisten · ' + st.genres + ' Genres ✓', 'ok');
      }
      refreshLibStatusKV();
    });

    // GPIO-Taste gedrückt (vom Python-Dienst gemeldet)
    state.socket.on('gpioPressed', (e) => {
      if (e && e.detail) toast('GPIO: ' + e.detail);
    });
  }

  function setConn(mode) {
    state.connected = mode === 'connected';
    // conn-dot (grüner Punkt) ist entfernt — nur der State bleibt relevant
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
    if (state.activeSource === 'spotify') {
      api('/api/streaming/' + (state.isPlaying ? 'pause' : 'resume'), { method: 'POST' })
        .catch((e) => toast(e.message || e, 'err'));
      return;
    }
    if (state.isPlaying) sendSocket('player/pause');
    else sendSocket('player/play');
  }

  function stopPlayback() {
    if (state.activeSource === 'spotify') {
      api('/api/streaming/pause', { method: 'POST' }).catch((e) => toast(e.message || e, 'err'));
      state.isPlaying = false;
      state.playStartAt = null;
      renderTrackUI();
      if (state.screen === 'player' && window._meter) window._meter.setActive(false);
      updateNPB();
      return;
    }
    sendSocket('player/stop');
    sendSocket('volume/set', { level: state.volume, muted: state.muted });
    state.isPlaying = false;
    state.playStartAt = null;
    renderTrackUI();
    if (state.screen === "player" && window._meter) window._meter.setActive(false);
    updateNPB();
  }

  /** Im Listen-Kontext blättern (Next/Prev) — zuerst die SERVER-Warteschlange (übergreifend) */
  async function skip(dir) {
    try {
      const r = await api('/api/sources/queue/' + (dir > 0 ? 'next' : 'previous'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, 8000);
      if (r && r.done) throw new Error('queue-leer');
      return;
    } catch (e) { /* Fallback */ }
    if (state.activeSource === 'spotify') {
      api('/api/streaming/' + (dir > 0 ? 'next' : 'previous'), { method: 'POST' })
        .catch((e) => toast(e.message || e, 'err'));
      return;
    }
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
      // Metadaten direkt mitschicken (Titel/Interpret/Album/Cover) — sonst leitet die Box nur den Dateinamen
      // Bibliothek-Feldnamen: name=Titel · durationSec=Länge (Felder robust mappen)
      const item = state.localItems && state.localItems.find((t) => t.path === path) || null;
      const it = item || {};
      const durMs = it.durationMs || Math.round((it.durationSec || 0) * 1000) || 0;
      // SERVER-WARTESCHLANGESCHUTZ mitliefern (ganze Liste + Position) — sichtbar auf PC & Display
      const queue = ((ctx && ctx.items) || state.localItems || []).filter((t) => t && t.path).map((t) => ({
        path: t.path,
        title: t.title || t.name || '',
        artist: t.artist || '',
        album: t.album || '',
        cover: t.cover || null,
        durationMs: t.durationMs || Math.round((t.durationSec || 0) * 1000) || 0,
        format: t.format || t.type || '',
      }));
      const qIndex = queue.findIndex((t) => t.path === path);
      const meta = item ? {
        title: it.title || it.name || '',
        artist: it.artist || '',
        album: it.album || '',
        cover: it.cover || null,
        durationMs: durMs,
        format: it.format || it.type || '',
        queue, queueIndex: qIndex >= 0 ? qIndex : index,
      } : { queue, queueIndex: qIndex >= 0 ? qIndex : index };
      const res = await api('/api/local/play-file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ path }, meta)),
      });
      if (item) {
        state.track = {
          title: it.title || it.name || '',
          artist: it.artist || '',
          album: it.album || '',
          durationMs: durMs,
          source: 'local',
          cover: it.cover || null,
          format: it.format || it.type || null,
        };
        state.activeSource = 'local';
        state.playStartAt = Date.now();
        renderTrackUI();
      }
      openPlayer(state.screen === 'player' ? state.playerReturn : 'local');
      toast('Wird abgespielt: ' + (item ? (it.title || it.name || '') : 'Track'), 'ok');
    } catch (e) {
      toast(e.message || 'Wiedergabe fehlgeschlagen', 'err');
    }
  }

  async function playRadioStation(stationId, ctx, index) {
    try {
      if (ctx) state.listContext = ctx;
      const fav = state.favs && state.favs.find((f) => f.id === stationId);
      const body = fav ? JSON.stringify({ url: fav.url, name: fav.name, favicon: fav.favicon || '', category: fav.category || '' }) : '{}';
      const res = await api(`/api/radio/play/${encodeURIComponent(stationId)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      const st = state.stations.find((s) => s.id === stationId)
        || (state.radioItems || []).find((s) => s.id === stationId)
        || null;
      const src = st || fav;      // Station ODER Favorit — beide tragen die Infos
      if (src) {
        state.track = {
          title: (st && st.name) || (fav && fav.name) || 'Radio',
          artist: (st && st.category) || (fav && fav.category) || 'Internet Radio',
          source: 'radio',
          cover: (st ? (st.logo || st.favicon || null) : null)
              || (fav ? (fav.logo || fav.favicon || null) : null),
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

  const spCoverAsked = new Set();   // Cover-Nachschlage: einmal je Titel

  function renderPlayer() {
    // ANSICHT: cover | meter — deck umschalten + cover/meter in den aktiven Deck verschieben
    const pui = state.playerUi || 'cover';
    document.body.dataset.playerUi = pui;
    const deckC = $('#screen-player .deck-cover'), deckM = $('#screen-player .deck-meter');
    if (deckC && deckM) {
      deckC.classList.toggle('hidden', pui !== 'cover');
      deckM.classList.toggle('hidden', pui !== 'meter');
    }
    const t = state.track || {};
    $$('.player-track-title').forEach((el) => {
      const txt = t.title || '–';
      // GUARD: nur bei Titelwechsel umbauen — ein laufendes LAUFBAND läuft ungestört weiter
      if (el.dataset.lbt === txt) return;
      el.dataset.lbt = txt;
      el.classList.remove('mq');
      // ERST den Einzeltext einsetzen und MESSEN (sonst scrollt alles):
      el.innerHTML = '<span class="lb-marquee">' + esc(txt) + '</span>';
      requestAnimationFrame(() => {
        try {
          const span = el.firstChild;
          if (!span) return;
          const SEP = ' \u00A0\u00A0\u00A0\u00A0\u00A0\u00A0·\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0 ';
          const longTitle = (txt.length > 26) || (span.scrollWidth > el.clientWidth + 6);
          if (longTitle) {
            // 2× (Text+Trenner) → translateX(-50%) wickelt NAHTLOS (kein Sprung)
            span.textContent = (txt + SEP) + (txt + SEP);
            el.classList.add('mq');
            span.style.animationDuration = Math.max(12, Math.round(txt.length * 0.42)) + 's';
          } else {
            el.innerHTML = '<span class="lb-marquee">' + esc(txt) + '</span>';
          }
        } catch (e) { /* Titel bleibt stehen */ }
      });
    });
    $$('.player-artist').forEach((el) => { el.textContent = t.artist || ' '; });
    $$('.player-src-badge').forEach((el) => { el.textContent = SOURCE_LABELS[t.source || state.activeSource] || 'QUELLE'; });
    $$('.pi-album').forEach((el) => { el.textContent = t.album || '–'; });
    $$('.pi-dur').forEach((el) => { el.textContent = t.durationMs ? formatMs(t.durationMs) : (t.source === 'radio' ? 'Live' : '–'); });
    $$('.pi-artist2').forEach((el) => { el.textContent = t.artist || '–'; });
    const f = t.format || t.type || t.category || null;
    $$('.pi-format').forEach((el) => { el.textContent = f ? String(f).toUpperCase() : '–'; });   // (Legacy)
    $$('.pi-codec').forEach((el) => { el.textContent = f ? String(f).toUpperCase() : ((t.source === 'radio') ? 'STREAM' : '–'); });

    // Info-Zeile: Status · Format/Kategorie · (Laufzeit tickt separat)
    const fmt = t.format || t.type || t.category || null;
    const stateEl = $$('.pe-state')[0];
    if (stateEl) stateEl.classList.toggle('live', !!state.isPlaying);
    $$('.pe-state-text').forEach((el) => { el.textContent = state.isPlaying ? 'läuft' : 'bereitschaft'; });
    $$('.pe-elapsed').forEach((el) => { el.textContent = formatElapsed(); });

    // Cover (falls vorhanden, sonst Gradient + ♪) — beide Decks (Knoten sind pro Deck statisch)
    const img = $('#player-cover-img'), img2 = $$('.player-cover-img2')[0];
    const fb = $$('.cover-fallback')[0], fb2 = $$('.cover-fallback2')[0];
    if (img) {
      if (t.cover) { img.src = t.cover; img.classList.remove('hidden'); fb && fb.classList.add('hidden'); }
      else { img.classList.add('hidden'); fb && fb.classList.remove('hidden'); }
    }
    if (img2) {
      if (t.cover) { img2.src = t.cover; img2.classList.remove('hidden'); fb2 && fb2.classList.add('hidden'); }
      else { img2.classList.add('hidden'); fb2 && fb2.classList.remove('hidden'); }
    }
    // COVER-NACHSCHLAGE (Feb-2026: golr-Metadaten liefern teils kein Albumcover):
    if (t.source === 'spotify' && t.title && !t.cover && !spCoverAsked.has((t.title + '|' + (t.artist || '')).toLowerCase())) {
      const kk = (t.title + '|' + (t.artist || '')).toLowerCase();
      spCoverAsked.add(kk);
      api('/api/streaming/charts/cover-lookup?name=' + encodeURIComponent(t.title) + '&artist=' + encodeURIComponent(t.artist || ''), {}, 12000).then((r) => {
        if (r && r.cover && state.track && state.track.source === 'spotify') {
          state.track.cover = r.cover;
          const im1 = $('#player-cover-img'), im21 = $$('.player-cover-img2')[0];
          if (im1) { im1.src = r.cover; im1.classList.remove('hidden'); fb && fb.classList.add('hidden'); }
          if (im21) { im21.src = r.cover; im21.classList.remove('hidden'); fb2 && fb2.classList.add('hidden'); }
        }
      }).catch(() => {});
    }

    $('#btn-play-pause').innerHTML = LB.get(state.isPlaying ? 'pause' : 'play');
    const spotifyActive = (state.activeSource === 'spotify');
    // Bei Spotify-Connect-Playback kann IMMER gesprungen werden (go-librespot steuert selbst) —
    // die Disabled-Impfung gilt nur für lokale Listen (listContext)
    $('#btn-next').disabled = !spotifyActive && !(state.listContext.type && state.listContext.index >= 0
      && state.listContext.index < state.listContext.items.length - 1);
    $('#btn-prev').disabled = !spotifyActive && !(state.listContext.type && state.listContext.index > 0);

    syncVolumeUI();
  }

  /** Laufzeit seit Wiedergabestart, mm:ss */
  function formatMs(ms) {
    const sec = Math.max(0, Math.floor((ms || 0) / 1000));
    const h = Math.floor(sec / 3600);
    const m = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    return (h ? h + ':' : '') + m + ':' + ss;
  }

  function formatElapsed() {
    if (!state.isPlaying || !state.playStartAt) return '00:00';
    const sec = Math.max(0, Math.floor((Date.now() - state.playStartAt) / 1000));
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  // Laufzeit-Ticker: Sekunden + Fortschritts-Balken am Bildrand
  setInterval(() => {
    if (state.screen !== 'player') return;
    if (state.isPlaying) { $$('.pe-elapsed').forEach((el) => { el.textContent = formatElapsed(); }); }
    const posMs = state.playStartAt ? (Date.now() - state.playStartAt) : 0;
    const durMs = (state.track && state.track.durationMs) || 0;
    const pbE = $('#pb-elapsed'), pbR = $('#pb-remain');
    if (pbE) pbE.textContent = formatElapsed();
    if (pbR) pbR.textContent = durMs > 0 ? '-' + formatMs(Math.max(0, durMs - posMs)) : (state.track && state.track.source === 'radio' ? '∞' : '--:--');
    const fill = $('#player-progress-fill');
    if (fill) {
      const pct = (durMs > 0 && state.isPlaying) ? Math.min(100, Math.max(0, posMs / durMs * 100)) : 0;
      fill.style.width = pct.toFixed(1) + '%';
    }
  }, 500);

  // ════════ LOKALE DATEIEN ════════
  // ═ LOKALE MUSIK — Kachelmenü (Bibliothek · Playlists · Genres · Ordner · Suche) ═
  const LOCAL_CATS = {
    all:       { title: 'Alle Titel' },
    playlists: { title: 'Playlisten' },
    artists:   { title: 'Interpreten' },
    albums:    { title: 'Alben' },
    genres:    { title: 'Genres' },
    decades:   { title: 'Jahre' },
    folders:   { title: 'Ordner' },
    search:    { title: 'Suche' },
  };
  let localSubName = null;

  function setLocalView(title) {
    const v = document.querySelector('#local-view');
    const m = document.querySelector('#local-menu');
    if (m) m.classList.add('hidden');
    if (v) v.classList.remove('hidden');
    const t = document.querySelector('#local-view-title');
    if (t) t.textContent = title || 'Lokale Musik';
    const srow = document.querySelector('#local-search-row');
    if (srow) srow.classList.toggle('hidden', state.localCat !== 'search');
    const lmode = document.querySelector('#local-mode');
    if (lmode) lmode.classList.toggle('hidden', state.localCat === 'search' || state.localCat === 'folders');
    const subBack = document.querySelector('#local-sub-back');
    if (subBack && state.localCat !== 'sub') subBack.classList.add('hidden');   // in Subs bleibt der Chip sichtbar (Rück-Stufe)
    const subLbl = document.querySelector('#local-sub-back-label');
    if (subLbl) subLbl.textContent = 'Zurück';
    const bb = document.querySelector('#btn-sp-back');
    if (bb) bb.classList.remove('hidden');
  }

  function backToLocalMenu() {
    state.localCat = 'menu';
    localSubName = null;
    const v = document.querySelector('#local-view');
    const m = document.querySelector('#local-menu');
    if (v) v.classList.add('hidden');
    if (m) m.classList.remove('hidden');
    const bb = document.querySelector('#btn-sp-back');
    if (bb) bb.classList.add('hidden');
    const subBack = document.querySelector('#local-sub-back');
    if (subBack) subBack.classList.add('hidden');
    const subLbl = document.querySelector('#local-sub-back-label');
    if (subLbl) subLbl.textContent = 'Zurück';
  }

  function localOpen() {
    if (state.localCat === 'menu') {
      const v = document.querySelector('#local-view');
      const m = document.querySelector('#local-menu');
      if (v) v.classList.add('hidden');
      if (m) m.classList.remove('hidden');
      const bb = document.querySelector('#btn-sp-back');
      if (bb) bb.classList.add('hidden');
      return;
    }
    loadLocalCat(state.localCat);
  }

  async function loadLocalCat(cat) {
    state.localCat = cat;
    setLocalView((LOCAL_CATS[cat] || {}).title || 'Lokale Musik');
    const list = document.querySelector('#local-list');
    const hint = (msg) => { if (list) list.innerHTML = '<div class="list-hint">' + msg + '</div>'; };
    hint('Lade ' + ((LOCAL_CATS[cat] || {}).title || 'Ansicht') + '…');   // Alt-Inhalt weg — nie wieder Verwechslung mit der Vorherigen
    try {
      const st = await api('/api/library/status');
      const libOk = st.tracks > 0 || st.playlists > 0;
      if (cat === 'folders') { await loadLocalDir(state.localDir || ''); return; }
      if (cat === 'search') { hint('Tippe in die Suchbox…'); return; }
      if (!libOk) { hint('Noch keine Bibliothek — erst einen Musik-Ordner wählen und scannen (Einstellungen → Speicher).'); return; }
      if (cat === 'all') {
        const d = await api('/api/library/tracks?limit=500');
        libListItems(d.tracks || [], 'Bibliothek · ' + (d.total || 0) + ' Titel');
        return;
      }
      if (cat === 'playlists') {
        const d = await api('/api/library/playlists');
        const pls = d.playlists || [];
        if (list) list.innerHTML = pls.length
          ? libMetaRows(pls, { icon: 'queue', selAttr: 'data-local-playlist', selField: 'file', title: (pl) => pl.name, subField: 'count', subUnit: 'Titel', badge: 'Playlist' })
          : '<div class="list-hint">Keine Playlisten gefunden (.m3u/.pls/.xspf im Musik-Ordner).</div>';
        return;
      }
      if (cat === 'genres') {
        const d = await api('/api/library/genres');
        const gs = d.genres || [];
        if (list) list.innerHTML = gs.length
          ? libMetaRows(gs, { icon: 'fire', selAttr: 'data-local-genre-tag', selField: 'name', title: (ge) => ge.name, subField: 'count', subUnit: 'Titel', badge: 'Genre' })
          : '<div class="list-hint">Keine Genres in den Tags dieser Titel — Spotify-Anreicherung füllt sie automatisch (läuft nach jedem Scan).</div>';
        return;
      }
      if (cat === 'decades') {
        const d = await api('/api/library/decades');
        const ds = d.decades || [];
        if (list) list.innerHTML = ds.length
          ? libMetaRows(ds, { icon: 'clock', selAttr: 'data-local-decade', selValue: (x) => parseInt(x.name, 10), title: (x) => x.name, subField: 'count', subUnit: 'Titel', badge: 'Jahre' })
          : '<div class="list-hint">Keine Erscheinungsjahre in den Tags dieser Titel.</div>';
        return;
      }
      if (cat === 'artists') {
        const d = await api('/api/library/artists');
        const as_ = (d.artists || []).slice(0, 200);
        if (list) list.innerHTML = as_.length
          ? libMetaRows(as_, { icon: 'user', selAttr: 'data-local-artist', selField: 'name', title: (a) => a.name, subField: 'count', subUnit: 'Titel', badge: 'Interpret' })
          : '<div class="list-hint">Keine Interpreten — einmal „Bibliothek scannen“ (inkrementell füllt die Interpreten-Datenbank).</div>';
        return;
      }
      if (cat === 'albums') {
        const d = await api('/api/library/albums');
        const as_ = (d.albums || []).slice(0, 200);
        if (list) list.innerHTML = as_.length
          ? libMetaRows(as_, { icon: 'album', coverField: 'cover', selAttr: 'data-local-album', selField: 'name', title: (a) => a.album, sub: (a) => (a.artist || '') + (a.year ? ' \u00b7 ' + a.year : ''), badge: 'Album' })
          : '<div class="list-hint">Keine Alben — einmal „Bibliothek scannen“ (inkrementell füllt die Album-Datenbank).</div>';
        return;
      }
    } catch (e) {
      if (list) list.innerHTML = `<div class="list-hint">❌ ${esc(e.message || e)}</div>`;
    }
  }

  /** Chip „▶ Alles abspielen“ an den Listenanfang hängen (Album/Playlist/Genre/Jahre/Interpret) */
  function addPlayAllChip(list, label) {
    try {
      if (!list) return;
      if (!state.localItems || !state.localItems.length) return;
      list.insertAdjacentHTML('afterbegin',
        '<button class="chip wide" data-play-all="1" style="margin:6px 8px">▶ ' + esc(label || 'Alles abspielen') + '</button>');
    } catch (e) { /* dekorativ — nie fatal */ }
  }

  function openLocalSub(kind, ref, title) {
    state.localCat = 'sub';
    localSubName = title;
    const prevKind = state.localSubKind, prevRef = state.localSubRef;
    state.localSubKind = kind;
    state.localSubRef = ref;
    const BACKCAT = { playlist: 'playlists', artist: 'artists', album: 'albums', genre: 'genres', decade: 'decades' };
    const back = document.querySelector('#local-sub-back');
    if (back) {
      back.classList.remove('hidden');
      // Album aus einer Interpret-Alben-Ansicht → zurück auf DIESE Alben (Stufe 2)
      back.dataset.target = (kind === 'album' && prevKind === 'artist' && prevRef) ? ('artist-albums|' + prevRef) : (BACKCAT[kind] || 'albums');
      const lbl = document.querySelector('#local-sub-back-label');
      if (lbl) lbl.textContent = (kind === 'playlist') ? 'Playlisten' : (kind === 'artist' ? 'Interpreten' : (kind === 'album' ? 'Alben' : (kind === 'genre' ? 'Genres' : (kind === 'decade' ? 'Jahre' : 'Liste'))));
    }
    (async () => {
      const list = document.querySelector('#local-list');
      try {
        setLocalView(title);
        if (kind === 'playlist') {
          const d = await api('/api/library/playlist?file=' + encodeURIComponent(ref), {}, 20000);
          libListItems(d.tracks || [], title);
          addPlayAllChip(document.querySelector('#local-list'), 'Playlist abspielen');
        } else if (kind === 'artist') {
          // Einstieg: seine ALBEN (Interpreten → Alben → Titel); ohne Alben-Tags Fallback auf Titelplatte
          state.localItems = null; state.localSubMetaOpts = null;
          const d = await api('/api/library/albums?artist=' + encodeURIComponent(ref), {}, 20000);
          const als = d.albums || [];
          if (als.length) {
            state.localArtist = String(ref || '');   // Interpret merken — der Album-Knopf braucht ihn (Kiosk-Fix)
            const opts = { icon: 'album', coverField: 'cover', selAttr: 'data-local-album', selField: 'name', title: (a) => a.album, sub: (a) => (a.artist || '') + (a.year ? ' · ' + a.year : ''), badge: 'Album' };
            state.localItems = als; state.localSubMetaOpts = opts;
            setLocalView(title + ' · Alben');
            if (list) list.innerHTML = libMetaRows(als, opts);
            return;
          }
          const t2 = await api('/api/library/tracks?artist=' + encodeURIComponent(ref) + '&limit=500', {}, 20000);
          state.localItems = t2.tracks || [];
          libListItems(state.localItems, 'Interpret: ' + title);
          addPlayAllChip(document.querySelector('#local-list'), 'Alles abspielen');
        } else if (kind === 'album') {
          // Der Ref ist entweder 'Interpret — Album' ODER nur der Albumname (Interpreten-Drill
          // übergibt name: t.album) — vorher wurde der Albumname als INTERPRET benutzt → 0 Treffer
          const parts = String(ref || '').split(' — ');
          let artist0 = parts.length > 1 ? parts[0] : (state.localArtist || '');
          let album0 = parts.length > 1 ? parts[1] : String(ref || '');
          const d = await api('/api/library/tracks?artist=' + encodeURIComponent(artist0) + '&album=' + encodeURIComponent(album0), {}, 20000);
          let tracks = d.tracks || [];
          if (!tracks.length && album0) {
            // Rückfall: nur nach Album suchen (Interpret-Zeilenform mit Trenner, Sonderfälle)
            const d2 = await api('/api/library/tracks?album=' + encodeURIComponent(album0) + '&limit=200', {}, 20000);
            tracks = d2.tracks || [];
          }
          libListItems(tracks, title);
          addPlayAllChip(document.querySelector('#local-list'), 'Album abspielen');
        } else if (kind === 'decade') {
          const d = await api('/api/library/tracks?decade=' + encodeURIComponent(ref) + '&limit=500', {}, 20000);
          libListItems(d.tracks || [], 'Jahre: ' + title);
          addPlayAllChip(document.querySelector('#local-list'), 'Jahre abspielen');
        } else {
          const d = await api('/api/library/tracks?genre=' + encodeURIComponent(ref) + '&limit=500', {}, 20000);
          libListItems(d.tracks || [], 'Genre: ' + title);
          addPlayAllChip(document.querySelector('#local-list'), 'Genre abspielen');
        }
      } catch (e) {
        const m = String(e.message || e);
        toast('Lokale Musik: ' + m, 'err');
        if (list) list.innerHTML = `<div class="list-hint">❌ ${esc(m)}</div>`;
      }
    })();
  }

  async function loadLocalDir(dir) {
    // Bibliothek-Chips + Suchzeile aktualisieren (nicht blockierend)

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

      // Pfad-Kontext (Titelzeile der Kategorie-Ansicht)
      const tEl = document.querySelector('#local-view-title');
      if (tEl) tEl.textContent = state.localDir || '/';

      // Übergeordneter Ordner?
      const hasParent = state.localDir && state.localDir !== '/';
      let html = '';
      if (hasParent) {
        html += `<button class="list-item" data-dir-up="1"><span class="li-icon">${LB.get('up')}</span>
                 <span class="li-main"><span class="li-title">Übergeordneter Ordner</span></span></button>`;
      }
      (res.folders || []).forEach((f) => {
        html += `<button class="list-item" data-dir="${esc(f.path)}"
                  title="${esc(f.path)}"><span class="li-icon">${LB.get('folder')}</span>
                  <span class="li-main"><span class="li-title">${esc(f.name)}</span>
                  <span class="li-sub">Ordner</span></span></button>`;
      });
      (res.tracks || []).forEach((t) => {
        html += `<button class="list-item" data-track="${esc(t.path)}"
                  title="${esc(t.path)}"><span class="li-icon">${LB.get('music')}</span>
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

  // ════════ MUSIK-BIBLIOTHEK (Genre · Playlisten · Suche über alle Attribute) ════════
  let libSearchTimer = null;

  function libListItems(tracks, ctx) {
    const list = $('#local-list');
    state.localItems = tracks;   // Player next/prev nutzt dieselben Items
    const mode = localStorage.getItem('lb.localview.' + (state.localCat || 'all')) || 'liste';
    list.classList.toggle('sp-grid3', mode === 'gross');
    libModePaint(mode);
    if (ctx) {
      const tEl = document.querySelector('#local-view-title');
      if (tEl) tEl.textContent = ctx;
    }
    list.innerHTML = !(tracks || []).length
      ? '<div class="list-hint">Keine Treffer.</div>'
      : tracks.map((t) => localTrackRow(t, mode)).join('');
  }

  /** Zeile/Kachel in der gewählten Ansicht (Liste/Duo/Gross) */
  function localTrackRow(t, mode) {
    const dur = t.durationSec ? Math.floor(t.durationSec / 60) + ':' + String(t.durationSec % 60).padStart(2, '0') : '–';
    const attr = `data-track="${esc(t.path)}" data-name="${esc(t.name)}" title="${esc(t.path)}"`;
    if (mode === 'gross') {
      return `<button class="sp-tile" ${attr}>
        ${coverHTML(t.cover, true)}
        <span class="sp-tile-title">${esc(t.name)}</span>
        <span class="sp-tile-sub">${esc(t.artist || '')}</span>
      </button>`;
    }
    if (mode === 'duo') {
      return `<button class="list-item sp-duo" ${attr}>
        ${coverHTML(t.cover)}
        <span class="li-main">
          <span class="li-title">${esc(t.name)}</span>
          <span class="li-sub">${esc(t.artist || '')}</span>
        </span>
        <span class="li-badge">${dur}</span>
      </button>`;
    }
    return `<button class="list-item" ${attr}>
      <span class="li-icon">${LB.get('music')}</span>
      <span class="li-main">
        <span class="li-title">${esc(t.name)}</span>
        <span class="li-sub">${esc((t.artist || '') + (t.album ? ' · ' + t.album : ''))}${(t.genres || [])[0] ? ' · ' + esc(t.genres[0]) : ''}</span>
      </span>
      <span class="li-badge">${dur}</span>
    </button>`;
  }

  /** Aktive Ansicht an den Umschalter markieren (wie paintSpMode) */
  function libModePaint(view) {
    $$('#local-mode .ctl').forEach((b) => b.classList.toggle('ctl-on', b.dataset.mode === view));
  }

  /** Meta-Listen (Playlisten/Interpreten/Alben/Genres/Jahre) in der gewählten Ansicht */
  function libMetaRows(items, opts) {
    const mode = localStorage.getItem('lb.localview.' + (state.localCat || 'all')) || 'liste';
    const list = $('#local-list');
    if (list) list.classList.toggle('sp-grid3', mode === 'gross');
    libModePaint(mode);
    return items.map((it) => {
      const sel = opts.selAttr + '="' + esc(opts.selValue ? opts.selValue(it) : it[opts.selField]) + '"';
      const sub = opts.sub ? opts.sub(it) : ((it[opts.subField] != null) ? (it[opts.subField] + ' ' + opts.subUnit) : '');
      if (mode === 'gross') {
        const cov = opts.coverField ? it[opts.coverField] : null;
        const covHTML = cov ? coverHTML(cov, true) : `<span class="sp-cover sp-cover-big sp-cover-ph">${LB.get(opts.icon)}</span>`;
        return `<button class="sp-tile" ${sel}>
          ${covHTML}
          <span class="sp-tile-title">${esc(opts.title(it))}</span>
          <span class="sp-tile-sub">${esc(sub)}</span>
        </button>`;
      }
      const cov = opts.coverField ? it[opts.coverField] : null;
      return `<button class="list-item${mode === 'duo' ? ' sp-duo' : ''}" ${sel}>
        ${cov ? coverHTML(cov) : `<span class="li-icon">${LB.get(opts.icon)}</span>`}
        <span class="li-main">
          <span class="li-title">${esc(opts.title(it))}</span>
          <span class="li-sub">${esc(sub)}</span>
        </span>
        <span class="li-badge">${esc(opts.badge)}</span>
      </button>`;
    }).join('');
  }

  async function refreshLibStatusKV() {
    try {
      const st = await api('/api/library/status');
      const p = st.progress || {};
      const prog = (p.phase === 'walk') ? ' (Ordner ' + (p.dirs || 0) + ' · Dateien ' + (p.files || 0) + ')' : ((st.progress && st.progress.total) ? ' ' + st.progress.done + '/' + st.progress.total : '');
      kv('library-info', [
        ['Titel', st.tracks],
        ['Playlisten', st.playlists],
        ['Genres', st.genres],
        ['Letzter Scan', st.scannedAt ? new Date(st.scannedAt).toLocaleString('de-DE') : 'noch nie'],
        ['Status', st.scanning ? ('läuft…' + prog) : 'bereit'],
      ]);
    } catch (e) { kv('library-info', [['Status', 'nicht verfügbar: ' + String(e.message || e).slice(0, 50)]]); }
  }

  // ════════ INTERNET RADIO ════════

  function loadFavs() { return state.favs || []; }                       // Cache — Wahrheit ist die Box (API)
  function cacheFavsLocal() {
    try { localStorage.setItem('lb.radioFavs', JSON.stringify(state.favs)); } catch (e) {}
  }
  function isFav(id) { return state.favs.some((f) => f.id === id); }

  async function radioFavsSync() {
    try {
      let migrated = false;
      try { migrated = localStorage.getItem('lb.radioFavsMigrated') === '1'; } catch (e) {}
      if (!migrated) {
        // Einmal-Migration: Favoriten aus dem Browserspeicher auf die Box bringen
        const localFavs = (() => { try { return JSON.parse(localStorage.getItem('lb.radioFavs') || '[]'); } catch (e) { return []; } })();
        if (localFavs.length) {
          const d = await api('/api/radio/favs/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ stations: localFavs }) }, 15000);
          if (d.imported) toast(d.imported + ' Favoriten auf die Box übernommen ✓');
        }
        try { localStorage.setItem('lb.radioFavsMigrated', '1'); } catch (e) {}
      }
      const d = await api('/api/radio/favs', {}, 12000);
      state.favs = d.favs || [];
      cacheFavsLocal();
      if (state.radioCat === 'fav') renderFavs();
    } catch (e) { /* Box nicht erreichbar — Cache bleibt */ }
  }

  function toggleFav(item) {
    const idx = state.favs.findIndex((f) => f.id === item.id);
    const payload = idx >= 0 ? { id: item.id } : {
      id: item.id, name: item.name, url: item.url,
      tags: item.tags || item.tag || item.category || '',
      category: item.category || (item.tags || '').split(',')[0] || '',
      country: item.country, bitrate: item.bitrate, favicon: item.favicon,
    };
    api('/api/radio/favs' + (idx >= 0 ? '/remove' : '/add'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then((d) => {
        state.favs = d.favs || [];
        cacheFavsLocal();
        toast(idx >= 0 ? 'Favorit entfernt' : '★ ' + item.name, 'ok');
        renderRadio(state.radioItems || state.stations);
        renderFavs();
      })
      .catch((e) => toast(String(e.message || e).slice(0, 80), 'err'));
  }

  async function radioOpen() {
    // Kachelmenü ist Start — Inhalte laden erst beim Kachel-Klick
    radioFavsSync();
    if (state.radioCat !== 'menu') {
      if (state.radioCat === 'fav') { radioFavsSync().then(() => renderFavs()); }
      else if (state.radioCat === 'de') radioCountrySearch();
      else radioSearchTag(state.radioCat);
      return;
    }
    radioCountryInit();              // Landes-Label der ersten Kachel
    if (!state.stations.length) {
      // Stationen vorwärmen (Cache oder frisch) — Liste erscheint bei Klick
      try { const data = await api('/api/radio/fetch', { method: 'POST' }, 20000); state.stations = data.stations || []; } catch (e) { /* offline — Tiles bleiben */ }
    }
  }

  const RADIO_CATS = {
    '':        { title: 'Top-Sender' },
    fav:       { title: 'Favoriten' },
    search:    { title: 'Suche' },
    '90s':     { title: '90er' },
    '2000s':   { title: '2000er' },
    jazz:      { title: 'Jazz' },
    classical: { title: 'Klassik' },
    pop:       { title: 'Pop' },
    rock:      { title: 'Rock' },
    chillout:  { title: 'Chillout' },
    '80s':     { title: '80er' },
    oldies:    { title: 'Oldies' },
    news:      { title: 'News' },
    electro:   { title: 'Electro' },
  };

  /** Radio: Ansicht PRO KATEGORIE (eigener Speicher je Kachel, wie im Dateimanager) */
  function radioViewOf(cat) {
    const map = state.radioViews || (state.radioViews = {});
    return map[cat] || 'liste';
  }

  function paintRadioMode() {
    $$('#radio-mode .ctl').forEach((b) => b.classList.toggle('ctl-on', b.dataset.mode === radioViewOf(state.radioCat)));
  }

  /** Deutsch-adjazente Ländernamen für die Kachel (Fallback: englischer Name) */
  function countryTileLabel(c) {
    const map = {
      DE: 'Deutsche', AT: 'Österreichische', CH: 'Schweizer', FR: 'Französische',
      NL: 'Niederländische', BE: 'Belgische', LU: 'Luxemburgische', GB: 'Britische',
      IE: 'Irische', IT: 'Italienische', ES: 'Spanische', PT: 'Portugiesische',
      PL: 'Polnische', CZ: 'Tschechische', DK: 'Dänische', SE: 'Schwedische',
      NO: 'Norwegische', FI: 'Finnische', US: 'Amerikanische', CA: 'Kanadische',
    };
    const base = map[c.code] || `${(c.name || 'Land')}–`;
    return `${base} Sender`.replace('– Sender', '-Sender');
  }

  /** Landes-Erkennung holen und die Landes-Kachel umbenennen */
  async function radioCountryInit() {
    try {
      const data = await api('/api/radio/country', {}, 10000);
      state.radioCountry = { code: data.code || 'DE', name: data.name || 'Deutschland' };
    } catch (e) {
      state.radioCountry = state.radioCountry || { code: 'DE', name: 'Deutschland' };
    }
    const lbl = $('#radio-cat-country-label');
    if (lbl) {
      lbl.textContent = countryTileLabel(state.radioCountry);
      fitCountryLabel(lbl);
    }
  }

  /** Lange Ländernamen → Schriftgröße der Kachel automatisch verkleinern (kein Abschneiden) */
  function fitCountryLabel(lbl) {
    const n = lbl.textContent.length;
    const pct = n > 24 ? 0.6 : n > 19 ? 0.72 : n > 15 ? 0.85 : 1;
    lbl.style.fontSize = pct < 1 ? `calc(14px * ${pct})` : '';
  }

  /** Landes-Sender über den erkannten Ländercode laden */
  async function radioCountrySearch() {
    const list = $('#radio-list');
    const cc = state.radioCountry.code || 'DE';
    list.innerHTML = '<div class="list-hint">📡 Lade ' + esc(countryTileLabel(state.radioCountry)) + '…</div>';
    try {
      const data = await api('/api/radio/search?country=' + encodeURIComponent(cc) + '&limit=80', {}, 15000);
      const st = data.stations || [];
      state.radioItems = st;
      state.radioQuery = '';
      renderRadio(st);
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  function radioSetCat(cat) {
    state.radioCat = cat;
    const isSearch = cat === 'search';
    const titleOverride = cat === 'de' ? countryTileLabel(state.radioCountry) : null;
    try {
      $('#radio-menu').classList.add('hidden');
      $('#radio-view').classList.remove('hidden');
      $('#radio-view-title').textContent = titleOverride || (RADIO_CATS[cat] || {}).title || 'Radio';
      $('#radio-search-row').classList.toggle('hidden', !isSearch);
      $('#radio-search').value = '';
      $('#radio-clear').classList.add('hidden');
      // Suche: Ergebnisse IMMER als Liste → Ansicht-Umschalter ausblenden
      $('#radio-mode').classList.toggle('hidden', isSearch);
      const bb = $('#btn-sp-back');
      if (bb) bb.classList.remove('hidden');
    } catch (e) {
      toast('Radio-Kategorie fehlgeschlagen: ' + (e.message || e), 'err');
    }
    paintRadioMode();
    if (isSearch) {
      $('#radio-list').innerHTML = '<div class="list-hint">Tippe in die Suchbox…</div>';
    } else if (cat === 'fav') {
      radioFavsSync().then(() => renderFavs());
    } else if (cat === 'de') {
      radioCountrySearch();
    } else {
      radioSearchTag(cat);
    }
  }

  function radioBackToMenu() {
    state.radioCat = 'menu';
    $('#radio-view').classList.add('hidden');
    $('#radio-menu').classList.remove('hidden');
    const bb = $('#btn-sp-back');
    if (bb) bb.classList.add('hidden');
  }

  function setRadioView(mode) {
    const map = state.radioViews || (state.radioViews = {});
    map[state.radioCat] = mode;
    try { localStorage.setItem('lb.radio.views', JSON.stringify(map)); } catch (e) { /* egal */ }
    paintRadioMode();
    if (state.radioCat === 'fav') renderFavs();
    else if (state.radioItems) renderRadio(state.radioItems);
  }

  async function radioSearchTag(tag) {
    state.radioTag = tag;
    state.radioQuery = '';
    $('#radio-search').value = '';
    $('#radio-clear').classList.add('hidden');
    const list = $('#radio-list');
    list.innerHTML = '<div class="list-hint">📡 Suche ' + (tag ? '"' + esc(tag) + '"…' : 'Top-Stationen…') + '</div>';
    try {
      const data = tag
        ? await api('/api/radio/search?tag=' + encodeURIComponent(tag) + '&limit=80', {}, 15000)
        : await (async () => {
            await api('/api/radio/fetch', { method: 'POST' }, 20000);
            return await api('/api/radio/stations');
          })();
      state.stations = data.stations || [];
      if (tag) state.radioItems = state.stations; else state.radioItems = null;
      renderRadio(state.stations);
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  let searchTimer = null;
  async function radioSearch(q) {
    state.radioQuery = q;
    $('#radio-clear').classList.toggle('hidden', !q);
    if (!q) {
      renderRadio(state.radioItems || state.stations, 'liste');   // Suche-Ergebnisse IMMER als Liste
      return;
    }
    if (q.length < 2) return;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const list = $('#radio-list');
      list.innerHTML = '<div class="list-hint">Suche „' + esc(q) + '"…</div>';
      try {
        const data = await api('/api/radio/search?q=' + encodeURIComponent(q) + '&limit=60', {}, 15000);
        const found = data.stations || [];
        state.radioItems = found;
        renderRadio(found, 'liste');                               // IMMER Liste, nie Kacheln
        if (!found.length) list.innerHTML = '<div class="list-hint">Keine Station zu „' + esc(q) + '" gefunden.</div>';
      } catch (e) {
        list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
      }
    }, 550);
  }

  function stationRow(s, ctxKey, mode) {
    const fav = isFav(s.id);
    const sub = [s.category, s.country, s.bitrate ? s.bitrate + ' kbps' : ''].filter(Boolean).join(' · ');
    const attr = `data-station="${esc(s.id)}" data-url="${esc(s.url || '')}" data-name="${esc(s.name)}" data-ctx="${ctxKey}" data-favicon="${esc(s.favicon || '')}"`;
    const star = ctxKey === 'fav'
      ? `<span class="star-btn filled" data-unfav="${esc(s.id)}" title="Favorit entfernen">${LB.get('starFill')}</span>`
      : `<span class="star-btn" data-fav="${esc(s.id)}" title="Favorit">${LB.get(fav ? 'starFill' : 'star')}</span>`;
    if (mode === 'gross') {
      return `<button class="sp-tile" ${attr}>
        ${coverHTML(s.favicon, true)}
        ${star}
        <span class="sp-tile-title">${esc(s.name)}</span>
        <span class="sp-tile-sub">${esc(s.category || 'Livestream')}</span>
      </button>`;
    }
    if (mode === 'duo') {
      return `<button class="list-item sp-duo" ${attr}>
        ${coverHTML(s.favicon)}
        <span class="li-main">
          <span class="li-title">${esc(s.name)}</span>
          <span class="li-sub">${esc(sub || 'Livestream')}</span>
        </span>
        ${star}
        <span class="li-badge">${esc((s.category || 'Live').slice(0, 9))}</span>
      </button>`;
    }
    return `
      <button class="list-item" ${attr}>
        <span class="li-icon">${LB.get('radio')}</span>
        <span class="li-main">
          <span class="li-title">${esc(s.name)}</span>
          <span class="li-sub">${esc(sub || 'Livestream')}</span>
        </span>
        ${star}
        <span class="li-badge">${esc((s.category || 'Live').slice(0, 9))}</span>
      </button>`;
  }

  function renderRadio(arr, forceMode) {
    state.radioItems = arr;
    const mode = forceMode || radioViewOf(state.radioCat);
    const count = $('#radio-count');
    if (count) count.textContent = `${arr.length} Stationen`;
    const list = $('#radio-list');
    list.classList.toggle('sp-grid3', mode === 'gross');
    list.innerHTML = arr.length
      ? arr.map((s) => stationRow(s, 'main', mode)).join('')
      : '<div class="list-hint">Keine Stationen in dieser Kategorie.</div>';
  }

  function renderFavs() {
    // Favoriten sind eine eigene Radio-Kachel — nur dort rendern
    if (state.radioCat !== 'fav') return;
    const list = $('#radio-list');
    const mode = radioViewOf('fav');
    list.classList.toggle('sp-grid3', mode === 'gross');
    list.innerHTML = state.favs.length
      ? state.favs.map((s) => stationRow(s, 'fav', mode)).join('')
      : '<div class="list-hint">Noch keine Favoriten — tippe bei einer Station auf den ★.</div>';
  }

  async function radioPlay(item) {
    try {
      await api('/api/radio/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: item.url, name: item.name, category: item.category || '' }),
      });
      state.track = {
        title: item.name, artist: item.category || 'Livestream',
        source: 'radio', cover: item.favicon || item.logo || item.cover || null, format: 'LIVESTREAM',
      };
      state.activeSource = 'radio';
      state.isPlaying = true;
      state.playStartAt = Date.now();
      renderTrackUI();
      openPlayer('radio');
      toast('Radio: ' + item.name, 'ok');
    } catch (e) {
      toast(e.message || 'Stream startet nicht', 'err');
    }
  }

  // ════════ SPOTIFY ════════

  async function loadConnectStatus() {
    try {
      const d = await api('/api/config/connect-status', {}, 12000);
      const kv = (k, v) => { const el = $('#spd-info'); };
      const info = $('#spd-info');
      if (info) info.innerHTML = [
        ['Dienst', d.service ? 'läuft ✓' : 'NICHT INSTALLIERT'],
        ['Kopplung', d.bound ? ('gebunden ✓ ' + (d.user || '')) : (d.needsNewCode ? 'Code abgelaufen — Neuen Code erzeugen' : 'warte auf Code-Eingabe')],
        ['Speaker-API', d.apiReachable ? ('erreichbar ✓' + (d.playbackReady ? ' · spiele-bereit' : ' · gekoppelt, wartet')) : 'NICHT erreichbar — Grund im Journal'],
      ].map(([k, v]) => '<div class="kv"><span class="k">' + esc(k) + '</span><span>' + esc(v) + '</span></div>').join('');
      const codeEl = $('#connect-code');
      if (codeEl) codeEl.textContent = d.code || (d.bound ? 'gekoppelt' : '—');
      const openBtn = $('#btn-connect-open');
      if (openBtn) {
        openBtn.classList.toggle('hidden', !!d.bound || !!d.needsInstaller || !!d.needsNewCode);
        openBtn.onclick = () => window.open(d.approvalUrl || 'https://www.spotify.com/pair/', '_blank');   // approvalUrl enthält den Code meist gleich mit
      }
      const hint = $('#connect-hint');
      if (hint) {
        hint.textContent = d.hint || '';
        if (d.needsInstaller) {
          hint.innerHTML = '<div style="margin-bottom:10px"><button class="chip chip-primary" id="btn-connect-install">⚙ Spotify-Speaker automatisch einrichten</button></div><span class="rot-hint">Die Box startet kurz neu — danach steht hier der Kopplungscode.</span>';
          const ib = $('#btn-connect-install');
          if (ib) ib.addEventListener('click', () => {
            ib.disabled = true;
            ib.textContent = 'installiere — bis zu 2 Min …';
            api('/api/config/connect-install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch((e) => toast(String(e.message || e).slice(0, 90), 'err'));
            let n = 0;
            const poll = setInterval(() => {
              n++;
              api('/api/config/connect-status', {}, 10000).then((d) => {
                if (d.service) {
                  clearInterval(poll);
                  loadConnectStatus();
                  toast('Spotify-Connect installiert ✓');
                } else if (n > 30) {
                  clearInterval(poll);
                  ib.disabled = false; ib.textContent = '⚙ Spotify-Speaker automatisch einrichten';
                  loadConnectStatus();
                }
              }).catch(() => {});
            }, 5000);
          });
        } else if (d.serviceDead) {
          hint.innerHTML = '<b style="color:#ff8fa6">Dienst startet nicht</b> — Startgrund (Journal):<br><code style="display:block; margin-top:6px; font-size:11.5px; white-space:pre-wrap">' + esc(String(d.connectLog || '')) + '</code>';
        }
      }
      const rr = $('#btn-connect-restart');
      if (rr) rr.classList.toggle('hidden', !!d.bound || !!d.needsInstaller);
      api('/api/config/connect-settings', {}, 8000).then((cs) => {
        const cn = $('#connect-name'); if (cn && !cn.value) cn.value = cs.name || '';
        const cb = $('#connect-bitrate'); if (cb) cb.value = cs.bitrate || 'auto';
      }).catch(() => {});
      const csBtn = $('#btn-connect-settings');
      if (csBtn && !csBtn.dataset.wired) {
        csBtn.dataset.wired = '1';
        csBtn.addEventListener('click', () => {
          const nm = ($('#connect-name') || {}).value || '';
          const br = ($('#connect-bitrate') || {}).value || 'auto';
          if (!nm.trim()) { toast('Geräte-Name eintragen', 'err'); return; }
          api('/api/config/connect-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: nm.trim(), bitrate: br }) }, 20000)
            .then(() => toast('Name/Bitrate übernommen ✓ (Dienst neu gestartet)'))
            .catch((e) => toast(String(e.message || e).slice(0, 80), 'err'));
        });
      }
    } catch (e) { /* Status-Runde fehlerhaft → nächstes Öffnen */ }
  }

  async function loadSpotifyDevices() {
    try {
      const d = await api('/api/streaming/devices', {}, 15000);
      const el = $('#spotify-devices');
      if (el) el.innerHTML = (d.devices || []).length
        ? d.devices.map((x) => '<div class="kv"><span class="k">' + esc(x.name) + '</span><span>' + (x.isBox ? '🔊 Box-Gerät' : x.type) + (x.active ? ' · aktiv' : '') + '</span></div>').join('')
        : '<div class="kv"><span class="k">Geräte</span><span>keine sichtbar</span></div>';
      const h = $('#spotify-bind-hint');
      if (h) h.textContent = d.hint || '✓ Box-Gerät gebunden — Titel laufen über die Box, auch ohne andere Apps.';
    } catch (e) {
      const h = $('#spotify-bind-hint');
      if (h) h.textContent = '';
    }
  }

  async function loadSpotifyCreds() {
    try {
      const d = await api('/api/config/spotify-creds');
      kv('sp-cred-info', [
        ['Client-ID', d.masked || 'FEHLT'],
        ['Quelle', d.source || 'none'],
        ['Client-Secret', d.secretSet ? 'gesetzt ✓' : 'FEHLT'],
      ]);
    } catch (e) {
      kv('sp-cred-info', [['Status', 'nicht verfügbar']]);
    }
  }

  function saveSpotifyCreds() {
    const cid = ($('#sp-cred-id') || {}).value || '';
    const cs = ($('#sp-cred-secret') || {}).value || '';
    if (!cid.trim() || !cs.trim()) { toast('Bitte Client-ID und Client-Secret eintragen', 'err'); return; }
    const st = $('#sp-cred-status');
    if (st) st.textContent = 'speichere …';
    api('/api/config/spotify-creds', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: cid, clientSecret: cs }) })
      .then(() => {
        toast('Gespeichert ✓ — Spotify-Menü: „Mit Spotify verbinden"');
        if (st) st.textContent = 'gespeichert ✓';
        const i = $('#sp-cred-id'), se = $('#sp-cred-secret');
        if (i) i.value = '';
        if (se) se.value = '';
        loadSpotifyCreds();
        loadSpotifyStatus().catch(() => {});
      })
      .catch((e) => {
        toast(String(e.message || e).slice(0, 90), 'err');
        if (st) st.textContent = '';
      });
  }

  async function loadSpotifyStatus() {
    try {
      const st = await api('/api/streaming');

      const hint = $('#sp-redirect-hint');
      if (hint) hint.textContent = st.redirectUri || '';

      // ═══ SPEAKER-ERST-FASSUNG: gekoppelt (d.code vorhanden oder internal-Suche aktiv)= gruen,
      // GANZ OHNE OAuth-Zugangsdaten ═══
      let code0 = null;
      try { code0 = (await api('/api/streaming/golr/auth/code', {}, 9000)) || {}; } catch (e0) {}
      const spkPaired0 = st.speakerPaired && st.connected;
      if (spkPaired0) {
        $('#sp-login').classList.add('hidden');
        $('#sp-authed').classList.remove('hidden');
        $('#sp-user').textContent = 'LibreBeatbox Speaker (gekoppelt ✓)';
        hydrateIcons && hydrateIcons();
        return;
      }
      // Wenn ein Kopplungs-Code wartet, zeige ihn AUF DEM DISPLAY an (statt des OAuth-Staeps):
      if (code0 && code0.code) {
        const cEl = document.getElementById('sp-pair-code');
        const lEl = document.getElementById('sp-pair-link');
        if (cEl) cEl.textContent = code0.code + '  ·  unten: spotify.com/pair (am PC/Handy eintragen)';
        if (lEl) lEl.classList.remove('hidden');
        $('#sp-login').classList.remove('hidden');
        $('#sp-authed').classList.add('hidden');
        $('#sp-user').textContent = '–';
        return;
      }

      if (st.connected) {
        $('#sp-login').classList.add('hidden');
        $('#sp-authed').classList.remove('hidden');
        $('#sp-user').textContent = (st.user && st.user.name) || 'Spotify';
        hydrateIcons();
        await spLoadTab(state.sp.tab);
        try {
          const pb = await api('/api/streaming/playback');
          updateSpNow(pb.current);
        } catch (e) { /* kein Gerät aktiv */ }
      } else {
        $('#sp-login').classList.remove('hidden');
        $('#sp-authed').classList.add('hidden');
        $('#sp-user').textContent = (st.user && st.user.name) || '–';
        const btn = $('#sp-login-btn');
        btn.disabled = false;
        btn.textContent = 'Mit Spotify verbinden →';
      }
    } catch (e) {
      // Server nicht erreichbar – Panelse bleiben in Initiallage
    }
  }

  const SP_CATS = {
    playlists:  { title: 'Playlists' },
    charts:     { title: 'Charts & Automatik' },
    liked:      { title: 'Gelikte Songs' },
    recent:     { title: 'Zuletzt gespielt' },
    top:        { title: 'Top-Titel' },
    albums:     { title: 'Alben' },
    artists:    { title: 'Interpreten' },
    audiobooks: { title: 'Hörbücher' },
    queue:      { title: 'Warteschlange' },
    search:     { title: 'Suche' },
  };

  let spReload = null;   // Lädt die AKTUELLE Ansicht (Kategorie oder Unteransicht) neu

  /** Unteransichts-Steuerung: Zurück-Ziel + „Alles abspielen" (Optionen für /play) */
  /** Sub-Info (Cover/Name/Anzahl) links neben PLAY füllen */
  function spSetSubInfo(info) {
    const box = $('#sp-sub-info');
    if (!box) return;
    box.classList.remove('hidden');
    const img = $('#sp-sub-cover');
    if (info.cover) { img.src = info.cover; img.style.display = ''; }
    else { img.removeAttribute('src'); img.style.display = 'none'; }
    $('#sp-sub-name').textContent = info.name || '';
    $('#sp-sub-count').textContent = info.count || '';
  }

  function spShowSubControls(parentCat, playOpts) {
    const head = document.querySelector('#sp-view .sp-view-head');
    if (head) head.classList.add('sub');
    const back = $('#sp-sub-back');
    if (back) {
      back.classList.remove('hidden');
      back.dataset.target = parentCat;
      const lbl = $('#sp-sub-back-label');
      if (lbl) lbl.textContent = (SP_CATS[parentCat] || {}).title || 'Zurück';
    }
    const pa = $('#sp-play-all');
    if (pa) {
      if (playOpts) {
        pa.dataset.play = JSON.stringify(playOpts);
        pa.classList.remove('hidden');
      } else {
        pa.classList.add('hidden');
      }
    }
  }

  function spHideSubControls() {
    const head = document.querySelector('#sp-view .sp-view-head');
    if (head) head.classList.remove('sub');
    const box = $('#sp-sub-info');
    if (box) box.classList.add('hidden');
    const back = $('#sp-sub-back');
    if (back) back.classList.add('hidden');
    const pa = $('#sp-play-all');
    if (pa) pa.classList.add('hidden');
  }

  function spSetCat(cat) {
    state.sp.tab = cat;
    state.sp.viewKey = cat;          // Kategorien-Liste = eigener Speicher
    spReload = cat === 'search'
      ? () => spSearch(($('#sp-search').value || '').trim())   // Suche behält die getippte Eingabe
      : () => spLoadTab(cat);
    spHideSubControls();             // Kategorien-Ansicht hat kein Zurück/Alles
    try {
      $('#sp-menu').classList.add('hidden');
      $('#sp-view').classList.remove('hidden');
      $('#sp-view-title').textContent = (SP_CATS[cat] || {}).title || 'Spotify';
      $('#sp-search-row').classList.toggle('hidden', cat !== 'search');
      $('#sp-search').value = '';
      const bb = $('#btn-sp-back');
      if (bb) bb.classList.remove('hidden');
    } catch (e) {
      toast('Kategorie-Switch fehlgeschlagen: ' + (e.message || e), 'err');
    }
    spLoadTab(cat);
  }

  function spBackToMenu() {
    state.sp.tab = 'menu';
    $('#sp-view').classList.add('hidden');
    $('#sp-menu').classList.remove('hidden');
    const bb = $('#btn-sp-back');
    if (bb) bb.classList.add('hidden');
  }

  /* ── Listenansicht: liste | duo (2-zeilig + Cover) | gross (3-spaltige Cover) ── */
  /* ── Listenansicht PRO KATEGORIE + PRO UNTERANSICHT (Dateimanager-Prinzip) ──
     viewKey = 'albums' (Kategorien-Liste) bzw. 'albums:track:<id>' (einzelnes Album) … */

  /** Spotify: Ansicht des aktuellen Kontexts */
  function spViewOf(key) {
    const map = state.sp.views || (state.sp.views = {});
    return map[key || state.sp.viewKey || state.sp.tab] || 'liste';
  }

  function paintSpMode() {
    $$('#sp-mode .ctl').forEach((b) => {
      b.classList.toggle('ctl-on', b.dataset.mode === spViewOf(state.sp.viewKey));
    });
  }

  function setSpView(mode) {
    const key = state.sp.viewKey || state.sp.tab;
    const map = state.sp.views || (state.sp.views = {});
    map[key] = mode;
    try { localStorage.setItem('lb.sp.views', JSON.stringify(map)); } catch (e) { /* egal */ }
    paintSpMode();
    if (spReload) spReload();   // ANSICHT DES AKTUELLEN KONTEXTS neu rendern (nicht die Kategorie!)
  }

  function coverHTML(cover, big) {
    if (cover) return `<img class="sp-cover${big ? ' sp-cover-big' : ''}" src="${esc(cover)}" alt="" loading="lazy">`;
    return `<span class="sp-cover sp-cover-ph${big ? ' sp-cover-big' : ''}">${LB.get('music')}</span>`;
  }

  /** CHARTS & AUTOMATIK: Menü + Untenansichten (Punkt 1) */
  const SP_CHART_ITEMS = [
    { key: 'songs-week-de', label: 'Wochen-Singles DE (Top 20, Apple)', sub: 'auf Spotify gemappt · anspielbar' },
    { key: 'songs-week-global', label: 'Wochen-Singles Global (Top 20, Apple)', sub: 'auf Spotify gemappt · anspielbar' },
    { key: 'songs50-de', label: 'Chart-Singles DE (Top 50, Apple)', sub: 'auf Spotify gemappt · anspielbar' },
    { key: 'songs50-global', label: 'Chart-Singles Global (Top 50, Apple)', sub: 'auf Spotify gemappt · anspielbar' },
    { key: 'play:top50-de', label: '► Top 50 – Deutschland (Chartliste)', sub: 'Feb-2026: nur Abspielen — Connect übernimmt' },
    { key: 'play:viral50-global', label: '► Viral 50 – Global (Chartliste)', sub: 'Feb-2026: nur Abspielen — Connect übernimmt' },
  ];
  const SP_GENRES = ['pop', 'rock', 'schlager', 'hip-hop', 'techno', 'oldies', 'jazz', 'metal', 'dance', 'country'];

  function spChartsMenu() {
    const list = $('#spotify-list');
    const rows = [];
    SP_CHART_ITEMS.forEach((ci) => rows.push(
      `<button class="list-item" data-chart="${ci.key}"><div><b>${esc(ci.label)}</b><div class="muted">${esc(ci.sub)}</div></div><span class="badge">Liste</span></button>`));
    rows.push('<div class="list-hint">Album-Charts (Woche)</div>');
    rows.push('<button class="list-item" data-albweek="de"><div><b>Dienste-Alben-Chart DE (Top 10)</b><div class="muted">Apple „Meistgespielt“</div></div><span class="badge">Liste</span></button>');
    rows.push('<button class="list-item" data-albweek="global"><div><b>Globaler Alben-Chart (Top 10)</b><div class="muted">Apple „Meistgespielt“</div></div><span class="badge">Liste</span></button>');

    rows.push('<div class="list-hint">Historische Charts</div>');
    rows.push('<button class="list-item" data-sp-hist="1"><div><b>Jahres-Charts (Singles)</b><div class="muted">Deutschland · 1955–2026 · Jahr für Jahr</div></div><span class="badge">Liste</span></button>');

    list.innerHTML = rows.join('');
    list.querySelectorAll('[data-chart]').forEach((el) => el.addEventListener('click', () => spOpenChart(el.dataset.chart)));
    list.querySelectorAll('[data-albweek]').forEach((el) => el.addEventListener('click', () => spOpenAlbumWeek(el.dataset.albweek)));
    const hist = list.querySelector('[data-sp-hist]');
    if (hist) hist.addEventListener('click', () => spChartsYears());
  }

  /** Historische Charts: Jahres-Auswahl */
  function spChartsYears() {
    const list = $('#spotify-list');
    const years = [];
    for (let y = 2026; y >= 1955; y--) years.push(y);
    list.innerHTML = years.map((y) => `<button class="list-item" data-sphist-year="${y}"><div><b>Jahres-Charts ${y}</b><div class="muted">Deutsche Single-Charts · Top 100</div></div><span class="badge">${String(y).slice(0, 3)}0er</span></button>`).join('');
    const sEl = $('#sp-view-title');
    if (sEl) sEl.textContent = 'Historische Charts';
    spShowSubControls('charts');
    list.querySelectorAll('[data-sphist-year]').forEach((el) => el.addEventListener('click', () => spChartsYear(parseInt(el.dataset.sphistYear, 10))));
  }

  async function spChartsYear(year) {
    const list = $('#spotify-list');
    list.innerHTML = '<div class="list-hint">Lade Jahres-Charts ' + year + ' …</div>';
    try {
      const d = await api('/api/streaming/charts/history/' + year, {}, 30000);
      renderSpTracks(d.tracks || []);
      const items = (d.tracks || []).filter((t) => t && t.uri);
      if (items.length) {
        list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchart="1" style="margin:6px 8px">▶ ' + esc(d.title || 'Liste') + ' abspielen (' + items.length + ' Titel)</button>');
        list.querySelector('[data-playchart]').addEventListener('click', () => spChartPlayAll(items));
      }
      const loc0 = (d.tracks || []).filter((t) => t && !t.uri && t.path);
      if (loc0.length) {
        list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchartlocal="1" style="margin:6px 8px">▶ ' + esc(d.title || 'Liste') + ' abspielen (' + loc0.length + ' lokal)</button>');
        list.querySelector('[data-playchartlocal]').addEventListener('click', () => spChartLocalAll(loc0));
      }
      const sEl = $('#sp-view-title');
      if (sEl) sEl.textContent = d.title || ('Jahres-Charts ' + year);
    } catch (e) { list.innerHTML = '<div class="list-hint">❌ ' + esc(e.message || e) + '</div>'; }
  }

  async function spOpenChart(key) {
    const list = $('#spotify-list');
    if (key.startsWith('play:')) {
      // Feb-2026: Spotify-Chartliste DIREKT über Connect spielen (Playlist-URI braucht kein Lesen)
      const uri = 'spotify:playlist:' + key.slice(5);
      await api('/api/streaming/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri }) }).catch((e2) => toast(e2.message || e2, 'err'));
      list.innerHTML = '<div class="list-hint">🎵 Die Chartliste läuft über Connect — die laufenden Titel stehen in der <b>Warteschlange</b></div>';
      return;
    }
    if (key.startsWith('songs50')) {
      const country2 = key.endsWith('global') ? 'global' : 'de';
      list.innerHTML = '<div class="list-hint">Lade Chart (50 Titel) …</div>';
      try {
        const d = await api('/api/streaming/charts-songs-week?country=' + country2 + '&limit=50', {}, 60000);
        renderSpTracks(d.tracks || []);
        const items = (d.tracks || []).filter((t) => t && t.uri);
        if (items.length) {
          list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchart="1" style="margin:6px 8px">▶ ' + esc(d.title || 'Liste') + ' abspielen (' + items.length + ' Titel)</button>');
          list.querySelector('[data-playchart]').addEventListener('click', () => spChartPlayAll(items));
        } else {
          const loc0 = (d.tracks || []).filter((t) => t && !t.uri && t.path);
          if (loc0.length) {
            list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchartlocal="1" style="margin:6px 8px">▶ ' + esc(d.title || 'Liste') + ' abspielen (' + loc0.length + ' · lokal)</button>');
            list.querySelector('[data-playchartlocal]').addEventListener('click', () => spChartLocalAll(loc0));
          }
        }
        const sEl2 = $('#sp-view-title');
        if (sEl2) sEl2.textContent = (d.title || 'Chart') + (d.stand ? ' · Stand ' + String(d.stand).slice(0, 16).replace('T', ' ') : '');
      } catch (e) { list.innerHTML = '<div class="list-hint">❌ ' + esc(e.message || e) + '</div>'; }
      return;
    }
    if (key.startsWith('songs-week')) {
      const country = key.endsWith('global') ? 'global' : 'de';
      list.innerHTML = '<div class="list-hint">Lade Charts …</div>';
      try {
        const d = await api('/api/streaming/charts-songs-week?country=' + country, {}, 30000);
        renderSpTracks(d.tracks || []);
        const items = (d.tracks || []).filter((t) => t && t.uri);
        if (items.length) {
          list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchart="1" style="margin:6px 8px">▶ ' + esc(d.title || 'Liste') + ' abspielen (' + items.length + ' Titel)</button>');
          list.querySelector('[data-playchart]').addEventListener('click', () => spChartPlayAll(items));
        } else {
          const loc0 = (d.tracks || []).filter((t) => t && !t.uri && t.path);
          if (loc0.length) {
            list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchartlocal="1" style="margin:6px 8px">▶ ' + esc(d.title || 'Liste') + ' abspielen (' + loc0.length + ' · lokal)</button>');
            list.querySelector('[data-playchartlocal]').addEventListener('click', () => spChartLocalAll(loc0));
          }
        }
        const sEl = $('#sp-view-title');
        if (sEl) sEl.textContent = (d.title || 'Charter')
        spShowSubControls('charts');   // Zurück zu Charts & Automatik + (d.stand ? ' · Stand ' + String(d.stand).slice(0, 16).replace('T', ' ') : '');
      } catch (e) { list.innerHTML = '<div class="list-hint">❌ ' + esc(e.message || e) + '</div>'; }
      return;
    }
    list.innerHTML = '<div class="list-hint">Lade Chart …</div>';
    try {
      const d = await api('/api/streaming/charts/' + encodeURIComponent(key), {}, 20000);
      spShowSubControls('charts', { uri: 'spotify:playlist:' + (d.playlistId || ''), name: d.title });
      renderSpTracks(d.tracks || []);
      const sEl = $('#sp-view-title');
      if (sEl) sEl.textContent = (d.title || 'Chart') + (d.stand ? ' · Stand ' + d.stand.slice(0, 16).replace('T', ' ') : '');
    } catch (e) {
      // Feb-2026: die Titelliste fremder Chartlisten kann nicht gelesen werden —
      // aber «Liste abspielen» spielt sie über Connect (Playlist-URI braucht kein Lesen)
      const PLAY_URI = { 'top50-de': 'spotify:playlist:37i9dQZF1DX0XUsuxWHRQd', 'viral50-global': 'spotify:playlist:37i9dQZF1DX10zKzsJ2jva' };
      spShowSubControls('charts', PLAY_URI[key] ? { uri: PLAY_URI[key], name: key } : { name: 'Chartliste' });
      list.innerHTML = '<div class="list-hint">Die Titelliste fremder Chartlisten kann Feb-2026 nicht gelesen werden — <b>»Liste abspielen« oben spielt die Chartliste über Connect ✓</b></div>';
    }
  }

  /** ▶ LISTE ABSPIELEN für gemappte Chartlisten: 1. Titel an Connect, Rest in die Warteschlange */
  async function spChartPlayAll(items) {
    try {
      const first = items[0];
      const queueBody = items.map((x) => ({ uri: x.uri, title: x.name, artist: x.artist || '', album: x.album || '', durationMs: (x.duration || 0) * 1000 }));
      state.track = { title: first.name, artist: first.artist || '', source: 'spotify', cover: first.cover || null, format: 'OGG' };
      state.activeSource = 'spotify';
      state.isPlaying = true;
      state.playStartAt = Date.now();
      renderTrackUI();
      // Erster Titel + die SERVER-Warteschlange mitgeben → ⏭/⏮ springt in der Liste überall
      await api('/api/streaming/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: first.uri, name: first.name, queue: queueBody, queueIndex: 0 }) });
      toast('▶ ' + (first.name || 'Liste') + ' — ' + (items.length - 1) + ' weitere in der Warteschlange', 'ok');
      openPlayer(state.screen === 'player' ? state.playerReturn : 'spotify');
    } catch (e) {
      toast(e.message || 'Liste startet nicht', 'err');
    }
  }

  /** ▶ LISTE ABSPIELEN (lokal): nur NAS-Treffer — kein Spotify-Budget nötig */
  async function spChartLocalAll(items) {
    try {
      const first = items[0];
      state.track = { title: first.name, artist: first.artist || '', album: first.album || '', source: 'local', cover: first.cover || null };
      state.activeSource = 'local';
      state.isPlaying = true;
      state.playStartAt = Date.now();
      renderTrackUI();
      await api('/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: first.path, title: first.name, artist: first.artist || '', album: first.album || '', cover: first.cover || null, durationMs: (first.duration || 0) * 1000, queue: items.map((x) => ({ path: x.path, title: x.name, artist: x.artist || '', album: x.album || '', durationMs: (x.duration || 0) * 1000 })), queueIndex: 0 }) }, 20000);
      toast('▶ ' + (first.name || 'Liste') + ' — ' + (items.length - 1) + ' weitere (lokal)', 'ok');
    } catch (e) {
      toast(e.message || 'Liste startet nicht', 'err');
    }
  }

  const spGenreChartPlayAll = async () => {
    const items = (state._spLastTracks || []).filter((t) => t && t.uri);
    if (items.length) await spChartPlayAll(items);
  };

  async function spOpenAlbumWeek(country) {
    const list = $('#spotify-list');
    list.innerHTML = '<div class="list-hint">Lade Album-Chart …</div>';
    try {
      const d = await api('/api/streaming/charts-albums-week?country=' + encodeURIComponent(country), {}, 20000);
      const sEl = $('#sp-view-title');
      if (sEl) sEl.textContent = (d.title || 'Album-Chart') + (d.stand ? ' · Stand ' + String(d.stand).slice(0, 16) : '');
      spShowSubControls('charts');   // Zurück
      list.innerHTML = (d.albums || []).length
        ? (d.albums || []).map((a) => `<button class="list-item" data-albmatch="${esc(a.name)}" data-artist="${esc(a.artist)}"><div><b>${a.pos}. ${esc(a.name)}</b><div class="muted">${esc(a.artist)}</div></div><span class="badge">album ▸ Spotify</span></button>`).join('')
        : '<div class="list-hint">Keine Alben.</div>';
      list.querySelectorAll('[data-albmatch]').forEach((el) => el.addEventListener('click', () => spOpenAlbumTracks(el.dataset.albmatch, el.dataset.artist)));
    } catch (e) {
      list.innerHTML = '<div class="list-hint">❌ ' + esc(e.message || e) + '</div>';
    }
  }

  async function spOpenAlbumTracks(name, artist) {
    const list = $('#spotify-list');
    list.innerHTML = '<div class="list-hint">Suche „' + esc(name) + '“ auf Spotify …</div>';
    try {
      const d = await api('/api/streaming/charts/album-tracks?name=' + encodeURIComponent(name) + '&artist=' + encodeURIComponent(artist), {}, 25000);
      renderSpTracks(d.tracks || []);
      const items = (d.tracks || []).filter((t) => t && t.uri);
      if (items.length) {
        list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchart="1" style="margin:6px 8px">▶ Album abspielen (' + items.length + ' Titel)</button>');
        list.querySelector('[data-playchart]').addEventListener('click', () => spChartPlayAll(items));
      }
    } catch (e) {
      list.innerHTML = '<div class="list-hint">❌ ' + esc(e.message || e) + '</div>';
    }
  }

  async function spOpenRecommend(path, title) {
    const list = $('#spotify-list');
    list.innerHTML = '<div class="list-hint">Stelle Liste zusammen …</div>';
    try {
      const d = await api(path, {}, 25000);
      const items = (d.tracks || []);
      const lokale = items.filter((t) => t && t.local && t.path);
      const spotifyItems = items.filter((t) => t && !t.local && t.uri);
      if (lokale.length) {
        // LOKALER Fallback (Genre-Mix ohne Spotify-Empfehlungen): die Zeilen wie Bibliothekstitel spielen
        state.localItems = lokale.map((t) => ({ path: t.path, name: t.name, title: t.name, artist: t.artist, album: t.album, cover: t.cover, durationSec: t.duration || 0 }));
        list.innerHTML = lokale.map((t) => `<button class="list-item" data-track="${esc(t.path)}"><div><b>${esc(t.name)}</b><div class="muted">${esc(t.artist)}${t.album ? ' · ' + esc(t.album) : ''}</div></div><span class="badge">lokal</span></button>`).join('');
        list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchart="1" style="margin:6px 8px">▶ ' + esc(d.title || title || 'Liste') + ' abspielen (' + lokale.length + ' Titel)</button>');
        const chipEl = list.querySelector('[data-playchart]');
        if (chipEl) chipEl.addEventListener('click', () => {
          const ctx = { type: 'local', items: state.localItems.slice(), index: 0 };
          playLocalFile(lokale[0].path, ctx, 0);
        });
        const sEl0 = $('#sp-view-title');
        if (sEl0) sEl0.textContent = (d.title || title);
        return;
      }
      renderSpTracks(spotifyItems);
      const spotifyPlayItems = spotifyItems.filter((t) => t && t.uri);
      if (spotifyPlayItems.length) {
        list.insertAdjacentHTML('afterbegin', '<button class="chip wide" data-playchart="1" style="margin:6px 8px">▶ ' + esc(d.title || title || 'Liste') + ' abspielen (' + spotifyPlayItems.length + ' Titel)</button>');
        list.querySelector('[data-playchart]').addEventListener('click', () => spChartPlayAll(spotifyPlayItems));
      }
      const sEl = $('#sp-view-title');
      if (sEl) sEl.textContent = (d.title || title);
      spShowSubControls('charts');   // Zurück
    } catch (e) {
      list.innerHTML = '<div class="list-hint">❌ ' + esc(e.message || e) + '</div>';
    }
  }

  async function spLoadTab(tab) {
    if (tab === 'menu') return;
    const list = $('#spotify-list');
    const mode = spViewOf(tab);
    list.classList.toggle('sp-grid3', mode === 'gross');
    paintSpMode();
    list.innerHTML = '<div class="list-hint">Lade…</div>';
    try {
      if (tab === 'playlists') {
        const data = await api('/api/streaming/playlists');
        const pls = data.playlists || [];
        list.innerHTML = pls.length
          ? pls.map((p) => spCatRow('playlist', 'music', {
              id: p.id, title: p.name, sub1: p.tracks + ' Titel', cover: p.image, badge: 'Playlist',
            }, mode)).join('')
          : '<div class="list-hint">Keine Playlists gefunden.</div>';
      } else if (tab === 'charts') {
        spChartsMenu();
      } else if (tab === 'liked') {
        const data = await api('/api/streaming/liked');
        renderSpTracks(data.tracks || []);
      } else if (tab === 'recent') {
        const data = await api('/api/streaming/recently-played');
        renderSpTracks(data.tracks || []);
      } else if (tab === 'top') {
        const data = await api('/api/streaming/top-tracks');
        renderSpTracks(data.tracks || []);
      } else if (tab === 'albums') {
        const data = await api('/api/streaming/albums');
        const als = data.albums || [];
        list.innerHTML = als.length
          ? als.map((a) => spCatRow('album', 'album', {
              id: a.id, title: a.name, sub1: a.artist + (a.year ? ' · ' + a.year : ''), cover: a.cover, badge: 'Album',
            }, mode)).join('')
          : '<div class="list-hint">Keine Alben gespeichert.</div>';
      } else if (tab === 'artists') {
        const data = await api('/api/streaming/artists');
        const ars = data.artists || [];
        list.innerHTML = ars.length
          ? ars.map((a) => spCatRow('artist', 'music', {
              id: a.id, title: a.name, sub1: a.artist || 'Interpret', cover: a.image, badge: 'Interpret',
            }, mode)).join('')
          : '<div class="list-hint">Keine Interpreten gespeichert.</div>';
      } else if (tab === 'audiobooks') {
        const data = await api('/api/streaming/audiobooks');
        const abs = data.audiobooks || [];
        list.innerHTML = abs.length
          ? abs.map((a) => spCatRow('audiobook', 'book', {
              id: a.id, title: a.name, sub1: a.artist + (a.album ? ' · ' + a.album : ''), cover: a.cover, badge: a.favorite ? '⭐ Favorit' : 'Hörbuch',
            }, mode)).join('')
          : '<div class="list-hint">Keine Hörbücher gespeichert.</div>';
      } else if (tab === 'queue') {
        const data = await api('/api/streaming/queue');
        const all = [];
        if (data.current) all.push(data.current);
        (data.queue || []).forEach((t) => all.push(t));
        list.innerHTML = all.length
          ? all.map((t, i) => spTrackRow(t, mode, i === 0 ? 'läuft' : 'Q ' + i)).join('')
          : '<div class="list-hint">Warteschlange leer — tipp einen Titel an, er landet darin.</div>';
      } else {
        list.innerHTML = '<div class="list-hint">Tippe in die Suchbox…</div>';
      }
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  /** Kategorie-Eintrag (Playlist/Album/Hörbuch) in der gewählten Ansicht */
  function spCatRow(key, icon, item, mode) {
    const d = esc(item.id);
    if (mode === 'gross') {
      return `<button class="sp-tile" data-sp-${key}="${d}">
        ${coverHTML(item.cover, true)}
        <span class="sp-tile-title">${esc(item.title)}</span>
        <span class="sp-tile-sub">${esc(item.sub1 || '')}</span>
      </button>`;
    }
    if (mode === 'duo') {
      return `<button class="list-item sp-duo" data-sp-${key}="${d}">
        ${coverHTML(item.cover)}
        <span class="li-main">
          <span class="li-title">${esc(item.title)}</span>
          <span class="li-sub">${esc(item.sub1 || '')}</span>
        </span>
        <span class="li-badge">${esc(item.badge || '')}</span>
      </button>`;
    }
    return `<button class="list-item" data-sp-${key}="${d}">
      <span class="li-icon">${LB.get(icon)}</span>
      <span class="li-main">
        <span class="li-title">${esc(item.title)}</span>
        <span class="li-sub">${esc(item.sub1 || '')}</span>
      </span>
      <span class="li-badge">${esc(item.badge || '')}</span>
    </button>`;
  }

  /** Unteransichten: eigener Ansichtsspeicher je Album/Hörbuch/Playlist (Dateimanager-Prinzip) */
  async function renderSpAlbumTracks(id, name, cover) {
    state.sp.viewKey = 'albums:track:' + id;
    spReload = () => renderSpAlbumTracks(id, name, cover);
    spShowSubControls('albums', { albumId: id, name });
    const list = $('#spotify-list');
    list.innerHTML = '<div class="list-hint">Lade Album…</div>';
    try {
      const data = await api('/api/streaming/albums/' + encodeURIComponent(id) + '/tracks');
      const tracks = data.tracks || [];
      spSetSubInfo({ cover, name, count: tracks.length + (tracks.length === 1 ? ' Titel' : ' Titel') });
      renderSpTracks(tracks);
      if (tracks.length) spShowSubControls('albums', { uri: tracks[0].uri, contextUri: 'spotify:album:' + id, name });
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  async function renderSpArtistTracks(id, name, cover) {
    state.sp.viewKey = 'artists:track:' + id;
    spReload = () => renderSpArtistTracks(id, name, cover);
    spShowSubControls('artists', null);
    const list = $('#spotify-list');
    list.innerHTML = '<div class="list-hint">Lade Interpreten…</div>';
    try {
      const data = await api('/api/streaming/artists/' + encodeURIComponent(id) + '/tracks', {}, 35000);
      const tracks = data.tracks || [];
      spSetSubInfo({ cover, name, count: tracks.length + ' Titel' });
      renderSpTracks(tracks);
      if (tracks.length) spShowSubControls('artists', { uri: tracks[0].uri, contextUri: 'spotify:artist:' + id, name });
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  async function renderSpAudiobookChapters(id, name, cover) {
    state.sp.viewKey = 'audiobooks:chapters:' + id;
    spReload = () => renderSpAudiobookChapters(id, name, cover);
    spShowSubControls('audiobooks', null);
    const list = $('#spotify-list');
    list.innerHTML = '<div class="list-hint">Lade Kapitel…</div>';
    try {
      const data = await api('/api/streaming/audiobooks/' + encodeURIComponent(id) + '/chapters');
      const tracks = data.tracks || [];
      spSetSubInfo({ cover, name, count: tracks.length + ' Kapitel' });
      renderSpTracks(tracks);
      if (tracks.length) spShowSubControls('audiobooks', { uri: tracks[0].uri, contextUri: 'spotify:show:' + id, name });
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  async function renderSpPlaylistTracks(id, name, cover) {
    state.sp.viewKey = 'playlists:track:' + id;
    spReload = () => renderSpPlaylistTracks(id, name, cover);
    spShowSubControls('playlists', { playlistId: id, name });
    const list = $('#spotify-list');
    list.innerHTML = '<div class="list-hint">Lade Playlist…</div>';
    try {
      const data = await api('/api/streaming/playlists/' + encodeURIComponent(id) + '/tracks');
      const tracks = data.tracks || [];
      spSetSubInfo({ cover, name, count: tracks.length + ' Titel' });
      renderSpTracks(tracks);
      if (tracks.length) spShowSubControls('playlists', { uri: tracks[0].uri, contextUri: 'spotify:playlist:' + id, name });
    } catch (e) {
      list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
    }
  }

  function renderSpTracks(tracks /* , evtl. contextName — entfällt: Info steht im Ansichtskopf */) {
    state.sp.tracks = tracks;
    const list = $('#spotify-list');
    const mode = spViewOf(state.sp.viewKey);
    list.classList.toggle('sp-grid3', mode === 'gross');
    list.innerHTML = (tracks.length
      ? tracks.map((t) => spTrackRow(t, mode)).join('')
      : '<div class="list-hint">Keine Titel.</div>');
  }

  /** Track-Zeile in der gewählten Ansicht (badge überschreibt die Dauer) */
  function spTrackRow(t, mode, badge) {
    const attr = `data-sp-uri="${esc(t.uri)}" data-sp-path="${esc(t.path || '')}" data-name="${esc(t.name)}" data-artist="${esc(t.artist)}"`
      + ` data-cover="${esc(t.cover || '')}" data-dur="${esc(t.duration || '')}" data-album="${esc(t.album || '')}"`;
    const b = badge || (t.pos ? String(t.pos) : (t.local ? 'lokal' : (t.duration ? Math.floor(t.duration / 60) + ':' + String(t.duration % 60).padStart(2, '0') : '')));
    if (mode === 'gross') {
      return `<button class="sp-tile" ${attr}>
        ${coverHTML(t.cover, true)}
        <span class="sp-tile-title">${esc(t.name)}</span>
        <span class="sp-tile-sub">${esc(t.artist || '')}</span>
      </button>`;
    }
    if (mode === 'duo') {
      return `<button class="list-item sp-duo" ${attr}>
        ${coverHTML(t.cover)}
        <span class="li-main">
          <span class="li-title">${esc(t.name)}</span>
          <span class="li-sub">${esc(t.artist || '')}</span>
        </span>
        <span class="li-badge">${b}</span>
      </button>`;
    }
    return `<button class="list-item" ${attr}>
      <span class="li-icon">${LB.get('music')}</span>
      <span class="li-main">
        <span class="li-title">${esc(t.name)}</span>
        <span class="li-sub">${esc((t.artist || '') + (t.album ? ' · ' + t.album : ''))}</span>
      </span>
      <span class="li-badge">${b}</span>
    </button>`;
  }

  let spSearchTimer = null;
  function spSearch(q) {
    clearTimeout(spSearchTimer);
    spSearchTimer = setTimeout(async () => {
      q = q.trim();
      if (q.length < 2) return;
      const list = $('#spotify-list');
      list.innerHTML = '<div class="list-hint">Suche…</div>';
      try {
        const data = await api('/api/streaming/search?q=' + encodeURIComponent(q) + '&limit=30');
        renderSpTracks(data.tracks || []);
      } catch (e) {
        list.innerHTML = `<div class="list-hint">❌ ${esc(e.message)}</div>`;
      }
    }, 550);
  }

  async function playSpUri(uri, name, artist, cover, durSec, album) {
    try {
      await api('/api/streaming/play', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uri }),
      });
      state.track = {
        title: name,
        artist: artist || '',
        album: album || '',
        durationMs: (parseFloat(durSec) || 0) * 1000,
        source: 'spotify',
        cover: cover || null,
        format: 'OGG',
      };
      state.activeSource = 'spotify';
      state.isPlaying = true;
      state.playStartAt = Date.now();
      renderTrackUI();
      openPlayer(state.screen === 'player' ? state.playerReturn : 'spotify');
      toast('Spotify: ' + name, 'ok');
    } catch (e) {
      toast(e.message || 'Spotify-Playback fehlgeschlagen', 'err');
    }
  }

  function paintSpShuffle() {
    const btn = $('#sp-shuffle');
    if (!btn) return;
    btn.classList.toggle('ctl-on', !!(state.sp.cur && state.sp.cur.shuffle));
  }

  function updateSpNow(cur) {
    // EINGEBETTETER Spotify-Player ENTFERNT (Wunsch: keine Player-Zelle in der Kategorie-Liste) —
    // Titel/Cover/Länge laufen in der PLAYER-ANSICHT (Deck) ✓
    const now = $('#sp-now');
    if (now) now.classList.add('hidden');
    if (!cur || !cur.track) {
      return;
    }
    state.sp.playing = cur.isPlaying;
    state.sp.cur = cur;
    paintSpShuffle();

    // Spotify-Metadaten in die LAUFENDE Anzeige mergen (Album/Cover/Länge aus der Bridge)
    if (state.activeSource === 'spotify') {
      state.track = Object.assign({}, state.track || {}, {
        title: cur.track.name || (state.track && state.track.title) || '–',
        artist: cur.track.artist || (state.track && state.track.artist) || '',
        album: (state.track && state.track.album) || '',
        durationMs: (state.track && state.track.durationMs) || cur.track.durationMs || 0,
        cover: (state.track && state.track.cover) || cur.track.cover || null,
        source: 'spotify',
      });
      state.isPlaying = !!cur.isPlaying;
      state.playStartAt = Date.now() - (cur.progressMs || 0);
      renderTrackUI();
    }
  }

  // ════════ EINSTELLUNGEN ════════
  const SET_CATS = {
    allgemein: { title: 'Allgemein' },
    system:    { title: 'System' },
    netzwerk:  { title: 'Netzwerk' },
    spotify:   { title: 'Spotify' },
    ha:        { title: 'Home Assistant' },
    gpio:      { title: 'GPIO' },
    info:      { title: 'Info' },
  };

  // ═══ I18N (Deutsch = Quelltext, English = Wörterbuch der Menüleisten) ═══
  const I18N_EN = {
    'nav.local': 'Local Music', 'nav.radio': 'Internet Radio', 'nav.spotify': 'Spotify', 'nav.settings': 'Settings',
    'nav.categories': 'Categories', 'nav.back': 'Back',
    'set.look': 'Appearance', 'set.theme': 'Theme', 'set.theme.std': 'Standard', 'set.theme.dark': 'Dark', 'set.theme.hell': 'Light',
    'set.lang': 'Language', 'set.lang.hint': 'Coverage is growing: menu, settings and controls are bilingual.',
    'set.osk': 'On-screen keyboard', 'set.osk.auto': 'On (touch)', 'set.osk.immer': 'Always', 'set.osk.off': 'Off',
    'set.osk.now': 'Show/hide keyboard now', 'set.osk.hint': 'Off: search fields do not open the keyboard. Touch shows it only on touch devices, Always always.',
    'set.standby': 'Standby & display', 'set.standby.dim': 'Dim display after', 'set.standby.after': 'Standby (display off + audio pause) after',
    'set.standby.rule': 'Both happen ONLY while no music is playing — during playback the display stays on.',
    'set.standby.hint': 'Applies after idle time — touching wakes the display again.',
    'set.power': 'Restart / shut down', 'set.reboot': 'Restart', 'set.shutdown': 'Shut down',
    'set.net': 'Network', 'set.wlan': 'Change Wi-Fi', 'set.wlan.scan': 'Scan Wi-Fi', 'set.wlan.connect': 'Connect',
    'set.wlan.hint': 'The access is stored; switching takes a few seconds (helper from the installer).',
    'set.version': 'Version & update', 'set.version.update': 'Update now', 'set.version.hint': 'Update = latest from GitHub + service restart; the display reloads on its own.',
    'set.about': 'About',
  };
  const CAT_EN = { Allgemein: 'General', System: 'System', Netzwerk: 'Network', Spotify: 'Spotify', 'Home Assistant': 'Home Assistant', GPIO: 'GPIO', Info: 'Info', Speicher: 'Storage' };

  function applyI18n() {
    const en = state.lang === 'en';
    $$('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n;
      if (!el.dataset.orig) el.dataset.orig = el.textContent;
      el.textContent = en ? (I18N_EN[key] || el.dataset.orig) : el.dataset.orig;
    });
    const t = $('#set-view-title');
    if (t && state.setCat && state.setCat !== 'menu') {
      const cur = (SET_CATS[state.setCat] || {}).title || '';
      t.textContent = en ? (CAT_EN[cur] || cur) : (cur || 'Einstellungen');
    }
  }

  function paintSetSegs() {
    const st = $('#sel-theme'); if (st) st.value = (state.theme || 'std');
    const lg = $('#sel-lang'); if (lg) lg.value = (state.lang || 'de');
    const os = $('#sel-osk'); if (os) os.value = (state.oskMode || 'auto');
  }

  /** Einstellung sofort anwenden + an den Server-Store melden (gilt für alle Displays) */
  function applySettingsLocal(part) {
    if (part.theme) {
      state.theme = part.theme;
      document.body.dataset.theme = part.theme;
      try { localStorage.setItem('lb.theme', part.theme); } catch (e) {}
    }
    if (part.lang) {
      state.lang = part.lang;
      try { localStorage.setItem('lb.lang', part.lang); } catch (e) {}
      applyI18n();
    }
    if (part.playerUi) {
      state.playerUi = part.playerUi;
      try { localStorage.setItem('lb.playerUi', part.playerUi); } catch (e) {}
      applyPlayerUi();
    }
    if (part.osk) {
      state.oskMode = part.osk;
      const legacy = (part.osk === 'immer') ? '1' : (part.osk === 'off' ? 'off' : 'auto');
      try { localStorage.setItem('lb.osk', legacy); } catch (e) {}
    }
    if (part.displayOffMin != null || part.standbyMin != null) {
      // Timer liegen beim Server (Idle-Engine); Speichern genügt
    }
    paintSetSegs();
    api('/api/config/ui', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(part) }).catch(() => {});
  }

  /** Player-Ansicht: Cover- und Meter-Knoten in den aktiven Deck verschieben (die Knoten bleiben dieselben) */
  function applyPlayerUi() {
    try {
      const pui = state.playerUi || 'cover';
      document.body.dataset.playerUi = pui;
      const deckC = $('#screen-player .deck-cover'), deckM = $('#screen-player .deck-meter');
      if (!deckC || !deckM) return;
      // NUR Deck-Sichtbarkeit — KEIN Node-Verschieben (beide Decks haben eigene Cover-Slots,
      // renderPlayer füllt beide img-Knoten; ein appendChild zwischen Slots kracht sonst
      // HierarchyRequestError beim Boot und tötet die ganze Init)
      deckC.classList.toggle('hidden', pui !== 'cover');
      deckM.classList.toggle('hidden', pui !== 'meter');
      // Nadel-UV-Meter ist der Standard der Meter-Ansicht: beim WECHSELN in die Meter-Ansicht
      // (Boot oder Einstellungs-Wechsel) den Zeigermodus setzen — Antippen am Meter bleibt möglich
      if (pui === 'meter') {
        requestAnimationFrame(() => {
          try {
            const m = window._meter;
            if (m) {
              m._resize && m._resize();
              if (m.mode && m.mode.key !== 'needle' && m.setMode) m.setMode(0, false);   // 0 = Nadel/VU-METER
            }
          } catch (e2) {}
        });
      }
    } catch (e) { console.warn('⚠️ Player-Ansicht:', e.message); }
  }

  // ═══ Weck-Fang: dunkles Display — erster Tipp weckt NUR (keine Fehl-Eingaben) ═══
  function isTouchDisplay() {
    return ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
  }

  function showWakeGuard() {
    if (state.screenDark || document.getElementById('wake-guard')) return;
    state.screenDark = true;
    const g = document.createElement('div');
    g.id = 'wake-guard';
    g.setAttribute('title', 'Display wecken');
    const wake = (e) => {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      // NICHT gedrosselt: weckt sofort (Server → xset dpms force on)
      api('/api/config/ping', { method: 'POST' }).catch(() => {});
      hideWakeGuard();
    };
    g.addEventListener('touchstart', wake, { passive: false });
    g.addEventListener('click', wake);
    document.body.appendChild(g);
  }

  function hideWakeGuard() {
    state.screenDark = false;
    const g = document.getElementById('wake-guard');
    if (g) g.remove();
  }

  // ═══ WLAN-Wechsel (Netzwerk) ═══
  async function wifiScan() {
    const status = $('#wifi-status'), listEl = $('#wifi-list');
    if (status) status.textContent = 'scanne …';
    try {
      const d = await api('/api/config/wifi', {}, 30000);
      const nets = d.networks || [];
      if (listEl) listEl.innerHTML = nets.length
        ? nets.map((n) => `
            <button class="list-item" data-wifi="${esc(n.ssid)}" data-open="${n.open ? 1 : 0}">
              <span class="li-icon">${LB.get('wifi')}</span>
              <span class="li-main">
                <span class="li-title">${esc(n.ssid)}</span>
                <span class="li-sub">${n.open ? 'offen' : 'verschlüsselt'} · ${n.signal} dBm</span>
              </span>
              <span class="li-badge">${n.open ? '🔓' : '🔒'}</span>
            </button>`).join('')
        : '<div class="list-hint">Keine Netze gefunden.</div>';
      if (status) status.textContent = nets.length + ' Netze';
    } catch (e) {
      if (listEl) listEl.innerHTML = `<div class="list-hint">❌ ${esc(String(e.message || e).slice(0, 90))}</div>`;
      if (status) status.textContent = '';
    }
  }

  async function wifiConnect() {
    if (!state.wifiPick) return;
    const psk = ($('#wifi-psk') || {}).value || '';
    const st = $('#wifi-status');
    if (st) st.textContent = 'verbinde …';
    try {
      await api('/api/config/wifi', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ssid: state.wifiPick, psk }) });
      toast('WLAN übernommen — Verbindung wechselt (wenige Sekunden)');
      const rowEl = $('#wifi-conn-row');
      if (rowEl) rowEl.classList.add('hidden');
      if (st) st.textContent = 'angewählt: ' + state.wifiPick;
      loadSettings();
    } catch (e) {
      toast(String(e.message || e).slice(0, 80), 'err');
      if (st) st.textContent = '';
    }
  }

  const GPIO_ACTIONS = [
    ['standby', 'Gerät in/aus Standby'],
    ['play', 'Play'],
    ['previous', 'Vorheriger Titel'],
    ['next', 'Nächster Titel'],
    ['stop', 'Stop'],
    ['pause', 'Pause'],
  ];
  const GPIO_PINS = [2, 3, 4, 5, 6, 7, 17, 18, 22, 23, 24, 25, 27];
  // BCM ↔ physischer Header-Pin (40-Pin-Leiste)
  const GPIO_PHYS = { 2: 3, 3: 5, 4: 7, 5: 29, 6: 31, 7: 26, 17: 11, 18: 12, 22: 15, 23: 16, 24: 18, 25: 22, 27: 13 };

  async function loadGpioConfig() {
    const el = $('#gpio-rows');
    try {
      const d = await api('/api/gpio/config');
      renderGpioRows(d.buttons || []);
    } catch (e) {
      if (el) el.innerHTML = `<div class="list-hint">❌ ${esc(e.message || e)}</div>`;
    }
  }

  function renderGpioRows(buttons) {
    const el = $('#gpio-rows');
    if (!el) return;
    const pins = buttons;
    el.innerHTML = pins.map((b, i) => `
      <div class="gpio-row">
        <span class="g-label">Taster ${i + 1}</span>
        <div class="g-pinline">
          <select class="g-pin" data-i="${i}">
            ${GPIO_PINS.map((p) => `<option value="${p}" ${b.pin === p ? 'selected' : ''}>GPIO${p}</option>`).join('')}
          </select>
          <span class="g-phys">GPIO${b.pin} · Phys-Pin ${GPIO_PHYS[b.pin] || '?'}</span>
        </div>
        <span class="g-arrow">→</span>
        <select class="g-action" data-i="${i}">
          ${GPIO_ACTIONS.map(([k, v]) => `<option value="${k}" ${b.action === k ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
      </div>`).join('');
  }

  async function saveGpioConfig(buttons) {
    const rows = (buttons || []).length ? buttons : [...document.querySelectorAll('#gpio-rows .gpio-row')].map((row) => {
      const pin = parseInt(row.querySelector('.g-pin').value, 10);
      const action = row.querySelector('.g-action').value;
      return { pin, action };
    });
    try {
      const r = await api('/api/gpio/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ buttons: rows }),
      });
      toast(r.message || 'GPIO-Belegung gespeichert', 'ok');
      if (r.buttons) renderGpioRows(r.buttons);
    } catch (e) {
      toast(e.message || 'Speichern fehlgeschlagen', 'err');
    }
  }

  // ── Speicher: Netzwerk-Suche (SMB/NFS-Server finden + Freigaben holen) ──
  async function storageDiscover() {
    const box = $('#storage-discoveries');
    const rowBox = $('#row-storage-results');
    if (box) box.innerHTML = '<div class="list-hint">🔍 Suche im Netzwerk…</div>';
    if (rowBox) rowBox.classList.remove('hidden');
    try {
      const d = await api('/api/config/storage/discover', {}, 18000);
      const f = d.found || [];
      const dl = $('#storage-server-list');
      if (dl) dl.innerHTML = f.map((x) => `<option value="${esc(x.address)}">${esc(x.type)} · ${esc(x.name || '')}</option>`).join('');
      if (box) {
        box.innerHTML = f.length
          ? f.map((x) => `
              <button class="chip disc-row" data-disc='${esc(JSON.stringify({ host: x.address, type: x.type, name: x.name }))}'>
                <b>${esc(x.type)}</b> ${esc(x.name || '')} · <span class="g-dim">${esc(x.address)}</span>
              </button>`).join('')
          : '<div class="list-hint">Keine SMB/NFS-Server gefunden — Server-IP direkt eingeben.</div>';
      }
      toast(f.length ? f.length + ' Gerät(e) im Netzwerk gefunden' : 'Keine SMB/NFS-Server gefunden', f.length ? 'ok' : '');
    } catch (e) {
      if (box) box.innerHTML = `<div class="list-hint">❌ ${esc(e.message || e)}</div>`;
    }
  }

  function storageUseDiscovery(d) {
    const typeSel = $('#storage-type');
    if (typeSel && d.type === 'NFS' && typeSel.value !== 'nfs') { typeSel.value = 'nfs'; typeSel.dispatchEvent(new Event('change', { bubbles: true })); }
    if (typeSel && d.type === 'SMB' && typeSel.value !== 'smb') { typeSel.value = 'smb'; typeSel.dispatchEvent(new Event('change', { bubbles: true })); }
    const sv = $('#storage-server');
    if (sv) sv.value = d.host;
    const sh = $('#storage-share');
    if (sh && d.type === 'SMB' && d.name && d.name !== d.host) sh.value = d.name;
    if (d.type === 'SMB') {
      api('/api/config/storage/shares?host=' + encodeURIComponent(d.host) + '&type=smb').then((r) => {
        const dl = $('#storage-share-list');
        if (dl) dl.innerHTML = (r.shares || []).map((s) => `<option value="${esc(s)}">`).join('');
        if (r.shares && r.shares.length) toast(r.shares.length + ' Freigabe(n) gefunden — Freigabe-Feld antippen', 'ok');
        else if (r.hint) toast(r.hint, 'err');
      }).catch((e) => {
        toast(String(e.message || e).slice(0, 100), 'err');
      });
    }
    toast('Server übernommen: ' + (d.name || d.host), 'ok');
  }

  // ── Speicher: Musik-Ordner + Netzwerk-Mounts ──
  let storageBusy = false;
  let storageBrowsePath = '/media/pi';

  async function storageBrowseGo(p) {
    try {
      const d = await api('/api/config/storage/browse?path=' + encodeURIComponent(p), {}, 8000);
      storageBrowsePath = d.path;
      const head = $('#storage-browse-path');
      if (head) head.textContent = d.path;
      const list = $('#storage-browse-list');
      if (list) {
        list.innerHTML = (d.dirs.length
          ? d.dirs.map((n) => `
              <button class="chip browse-row" data-dir="${esc((d.path === '/' ? '' : d.path) + '/' + n)}">📁 ${esc(n)}</button>`).join('')
          : '<div class="list-hint">Keine Unterordner.</div>');
      }
      const box = $('#storage-browse');
      if (box) box.classList.remove('hidden');
    } catch (e) {
      const msg = String(e.message || e);
      if (/nicht gefunden|no such file|ENOENT/i.test(msg) && p !== '/') {
        storageBrowseGo('/').catch(() => {});   // Startpfad existiert nicht → Root
      } else {
        toast(msg || 'Browsing fehlgeschlagen', 'err');
      }
    }
  }

  async function loadStorage() {
    refreshLibStatusKV();
    try {
      const d = await api('/api/config/storage');
      const dirInput = $('#storage-music-dir');
      if (dirInput) dirInput.value = d.musicDir || (d.scanPaths && d.scanPaths[0]) || '';
      const paths = $('#storage-scanpaths');
      if (paths) kv('storage-scanpaths', [['Durchsuchte Ordner', (d.scanPaths || []).join(' · ') || 'keine']]);
      const mounts = $('#storage-mounts');
      if (mounts) {
        mounts.innerHTML = (d.mounts && d.mounts.length)
          ? d.mounts.map((m) => `
              <div class="kv"><span class="k">${esc(m.source)}<br><small>${esc(m.type)} · ${esc(m.mountPoint)}</small></span>
                <button class="chip" data-storage-unmount="${esc(m.mountPoint)}">Trennen</button></div>`).join('')
          : '<div class="list-hint">Noch keine Netzwerk-Ordner verbunden.</div>';
      }
    } catch (e) {
      const mounts = $('#storage-mounts');
      if (mounts) mounts.innerHTML = `<div class="list-hint">❌ ${esc(e.message || e)}</div>`;
    }
  }

  async function storageMount(action) {
    if (storageBusy) return;
    storageBusy = true;
    const bm = $('#btn-storage-mount');
    const bu = $('#btn-storage-unmount');
    if (bm) bm.disabled = true;
    if (bu) bu.disabled = true;
    const type = $('#storage-type').value;
    const server = $('#storage-server').value.trim();
    const mp = $('#storage-mountpoint').value.trim() || '/media/pi/musik';
    try {
      if (action === 'mount') {
        toast('Verbinde mit NAS … (kann bis zu 1 Minute dauern)');
        // Eingaben prüfen, BEVOR der Mount läuft (klare Fehler statt Kernel-Meldungen)
        if (!server) { toast('Bitte die Server-IP des NAS eingeben (oder „Im Netzwerk suchen" antippen)', 'err'); return; }
        if (type === 'smb' && !($('#storage-share') || {}).value.trim()) {
          toast('Bitte die Freigabe angeben — „Im Netzwerk suchen" antippen und den NAS-Treffer wählen', 'err');
          return;
        }
        const body = {
          type,
          server,
          persistent: !!($('#storage-persistent') || {}).checked,
          mountPoint: mp,
          username: ($('#storage-user') || {}).value || '',
          password: ($('#storage-pass') || {}).value || '',
          domain: ($('#storage-domain') || {}).value || '',
        };
        if (type === 'smb') body.share = ($('#storage-share') || {}).value.trim();
        const r = await api('/api/config/storage/mount', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }, 65000);   // mount.cifs kann bis zu 60 s dauern
        toast(r.message || 'Verbunden ✓', 'ok');
        // Musik-Ordner-Wahl: Ordner-Browser öffnet sich SOFORT auf dem Mount —
        // der Nutzer wählt dort den richtigen Musik-Unterordner; der Scan startet
        // erst mit der Ordner-Wahl (storage/music-dir).
        try {
          $('#storage-music-dir').value = mp;
          storageBrowseGo(mp).catch(() => {});
          const box = $('#storage-browse');
          if (box) box.classList.remove('hidden');
          toast('Jetzt den Musik-Unterordner wählen → „Diesen Ordner wählen“', 'ok');
        } catch (e2) { /* egal */ }
        // KEIN /api/local/scan hier: der alte sync-Baum-Walk blockiert ueber NAS-Mounts
        // das gesamte Node-Event-Loop (Browse/Status -> 'Fetch is aborted'). Das Laden
        // passiert ueber rescanLocal (schon geschehen) und die Musik-Bibliothek.
        loadStorage();
      } else {
        const r = await api('/api/config/storage/unmount', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mountPoint: mp, removePersistent: true }),   // Trennen = ganz raus (auch fstab)
        }, 30000);
        toast(r.message || 'Getrennt', 'ok');
        loadStorage();
      }
    } catch (e) {
      toast(e.message || 'Fehlgeschlagen', 'err');
    } finally {
      storageBusy = false;
      if (bm) bm.disabled = false;
      if (bu) bu.disabled = false;
    }
  }

  function setSetCat(cat) {
    state.setCat = cat;
    const menu = $('#settings-menu');
    const view = $('#settings-view');
    if (menu) menu.classList.add('hidden');
    if (view) view.classList.remove('hidden');
    const t = $('#set-view-title');
    if (t) {
      const cur = (SET_CATS[cat] || {}).title || 'Einstellungen';
      t.textContent = (state.lang === 'en') ? (CAT_EN[cur] || cur) : cur;
    }
    $$('#settings-panes .set-pane').forEach((g) => g.classList.toggle('hidden', g.dataset.setcat !== cat));
    if (cat === 'gpio') loadGpioConfig();
    if (cat === 'speicher') loadStorage();
    const bb = $('#btn-sp-back');
    if (bb) bb.classList.remove('hidden');
  }

  function backToSettingsMenu() {
    state.setCat = 'menu';
    const view = $('#settings-view');
    const menu = $('#settings-menu');
    if (view) view.classList.add('hidden');
    if (menu) menu.classList.remove('hidden');
    const bb = $('#btn-sp-back');
    if (bb) bb.classList.add('hidden');
  }

  async function loadSettings() {
    refreshSystemRotation();
    refreshOskMode();
    loadGpioConfig();   // GPIO-Belegung laden (Pane erscheint bei Bedarf)
    loadStorage();      // Speicher-Zustand (Musik-Ordner + Mounts)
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

    // Rechner (Hardware)
    api('/api/config/system').then((data) => {
      const s = data.system || {};
      const rows = [
        ['Modell', s.model || '—'],
        ['Betriebssystem', s.osName || '—'],
        ['Kernel', s.kernel || '—'],
        ['CPU', (s.cpu || '—') + (s.cpuCores ? ' · ' + s.cpuCores + ' Kerne' : '')],
        ['Ram', (s.memTotalGB ? s.memTotalGB + ' GB gesamt' : ' —') + (s.memFreeGB ? ' · ' + s.memFreeGB + ' GB frei' : '')],
        ['CPU-Auslastung', s.cpuUsage != null ? (s.cpuUsage + ' %') + (s.loadAvg != null ? ' · Load ' + s.loadAvg : '') : '—'],
      ];
      if (s.cpuTemp != null) rows.push(['CPU-Temperatur', s.cpuTemp + ' °C']);
      if (s.diskTotalGB != null) rows.push(['Speicher', (s.diskTotalGB - s.diskFreeGB) + ' / ' + s.diskTotalGB + ' GB belegt']);
      rows.push(['Laufzeit', s.uptime || '—']);
      kv('system-info', rows);
    }).catch(() => kv('system-info', [['Status', 'nicht verfügbar']]));

    // Netzwerk (Live-Zustand vom Pi)
    api('/api/config/network').then((data) => {
      const n = data.network || {};
      const rows = [['Hostname', n.hostname || '—']];
      // Nur echte Netzwerk-Interfaces (ohne Loopback/utun-Restzeilen ohne IP)
      const ifaces = (n.interfaces || []).filter((i) =>
        i.name !== 'lo' && i.name !== 'lo0' && i.type !== 'Loopback'
        && (i.addresses.length > 0 || i.type === 'WLAN'));
      const main = (n.interfaces || []).find((i) => i.name === n.defaultIface)
        || ifaces.find((i) => i.addresses.length)
        || null;
      if (main && main.addresses.length) rows.push(['IP-Adresse', main.addresses.join(' · ')]);
      rows.push(['Anbindung', main ? main.type + (main.addresses.length ? ' · verbunden' : ' · keine IP') : '—']);
      ifaces.forEach((i) => {
        if (i !== main) rows.push([i.type + ' (' + i.name + ')', i.addresses.join(', ') || 'keine IP']);
      });
      if (n.wifi && n.wifi.ssid) {
        rows.push(['WLAN-Netz', n.wifi.ssid + (n.wifi.signalDbm != null ? ' · ' + n.wifi.signalDbm + ' dBm' : '')]);
      }
      rows.push(['App-Verbindung', state.connected ? 'verbunden ✓' : 'getrennt']);
      rows.push(['Kiosk-URL', 'http://' + (window.location.hostname || 'pi') + ':3000']);
      kv('net-info', rows);
    }).catch(() => kv('net-info', [['Status', 'nicht verfügbar']]));

    // Versions-/Update-Check
    api('/api/config/version', {}, 15000).then((v) => {
      const rows = [['Version', v.versionFull ? v.versionFull + (v.build ? ' · ' + v.build : '') : (v.version || '—')], ['Versionen (gezählt)', String(v.commits != null ? v.commits : '—')], ['Stand (Build)', v.build || '—']];
      if (v.remote) rows.push(['Neuester Stand (GitHub)', v.remote]);
      rows.push(['Neue Version', v.updateAvailable ? 'verfügbar ✓' : 'keine']);
      kv('version-info', rows);
      const row = $('#update-row');
      if (row) row.classList.toggle('hidden', !v.updateAvailable);
    }).catch(() => kv('version-info', [['Status', 'nicht verfügbar']]));

    // UI-Einstellungen: Steuerelemente auf den Server-Store
    api('/api/config/ui', {}, 10000).then((d) => {
      const ui = d.ui || {};
      state.theme = ui.theme || 'std';
      state.lang = ui.lang || 'de';
      state.oskMode = ui.osk || 'auto';
      if (ui.playerUi) state.playerUi = ui.playerUi;
      document.body.dataset.theme = state.theme;
      applyPlayerUi();
      try { localStorage.setItem('lb.osk', ui.osk === 'immer' ? '1' : (ui.osk === 'off' ? 'off' : 'auto')); } catch (e) {}
      applyI18n(); paintSetSegs();
      const puiSel = $('#sel-playerui'); if (puiSel) puiSel.value = ui.playerUi || 'cover';
            const doff = $('#sel-display-off'); if (doff) doff.value = String(ui.displayOffMin || 0);
      const sb = $('#sel-standby'); if (sb) sb.value = String(ui.standbyMin || 0);
      const os = $('#sel-osk'); if (os) os.value = (state.oskMode || 'auto');
      paintSetSegs();
    }).catch(() => {});

    // Spotify-Konto (Anzeige aktualisieren, gleiche IDs wie im Spotify-Screen)
    loadSpotifyStatus().catch(() => {});
    loadSpotifyCreds();
    loadSpotifyDevices();
    loadConnectStatus();
    $('#btn-connect-open')?.addEventListener('click', () => window.open('https://www.spotify.com/pair/', '_blank'));
    $('#btn-connect-restart')?.addEventListener('click', async () => {
      try { await api('/api/config/connect-restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Neuer Code wird erzeugt …'); loadConnectStatus(); }
      catch (e) { toast(String(e.message || e).slice(0, 80), 'err'); }
    });

    // Über
    api('/api/config').then((data) => {
      kv('app-info', [
        ['Anwendung', (data.app && data.app.name || 'LibreBeatbox')],
        ['Version', (data.app && data.app.version) || '—'],
        ['Plattform', (data.app && data.app.platform) || '—'],
        ['Node', (data.server && data.server.nodeVersion) || '—'],
        ['Anzeige-Build', window.LB_BUILD || 'unbekannt (alt?)'],
      ]);
    }).catch(() => kv('app-info', [['Version', '—']]));

    // Letzter Fehler (nur lesbar + löschbar — für Rückfragen)
    const le = $('#last-err-line');
    let lastErr = null; try { lastErr = localStorage.getItem('lb.lastErr'); } catch (e) {}
    if (le) le.textContent = lastErr || 'kein Fehler gespeichert';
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
    const vro = $('#volume-readout'); if (vro) vro.textContent = pct + ' %';   // Lautstärke lebt nur noch am Player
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
    if (state.activeSource === 'spotify') {
      api('/api/streaming/volume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ v: pct }),
      }).catch((e) => toast(e.message || e, 'err'));
    } else {
      sendSocket('volume/set', { level: pct, muted: state.muted });
    }
  }

  // ════════ EVENT-VERKABELUNG ════════
  function bind() {
    // Navigation: Menükarten — NUR Karten mit data-nav (Spotify-Kacheln haben eigene Handler!)
    $$('.menu-card[data-nav]').forEach((card) => {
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

    // Lokale Musik: Kachelmenü + Sub-Zurück

    // Lokale Musik: Ansicht (Liste/Duo/Gross) pro Kategorie gemerkt
    const localMode = $('#local-mode');
    if (localMode) localMode.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]');
      if (!b) return;
      try { localStorage.setItem('lb.localview.' + (state.localCat || 'all'), b.dataset.mode); } catch (e2) {}
      libModeRefresh(b.dataset.mode);
    });
    window.libModeRefresh = (mode) => {
      try { localStorage.setItem('lb.localview.' + (state.localCat || 'all'), mode); } catch (e2) {}
      if (!state.localCat || state.localCat === 'menu') return;
      if (state.localCat === 'sub') {
        if (state.localSubKind === 'artist' && state.localSubMetaOpts && state.localItems && state.localItems.length) { const l = $('#local-list'); if (l) l.innerHTML = libMetaRows(state.localItems, state.localSubMetaOpts); return; }
        if (state.localItems && state.localItems.length) { libListItems(state.localItems); return; }
      }
      if (state.localCat === 'folders' || state.localCat === 'search') return;
      loadLocalCat(state.localCat);
    };
    const localMenu = $('#local-menu');
    if (localMenu) localMenu.addEventListener('click', (e) => {
      const t = e.target.closest('[data-local-cat]');
      if (t) loadLocalCat(t.dataset.localCat);
    });
    const localSubBack = $('#local-sub-back');
    if (localSubBack) localSubBack.addEventListener('click', () => {
      const tgt = (localSubBack.dataset.target || '').split('|');
      if (tgt[0] === 'artist-albums') { openLocalSub('artist', tgt[1], tgt[1]); return; }
      const CAT_OF = { playlist: 'playlists', artist: 'artists', album: 'albums', genre: 'genres', decade: 'decades' };
      const cat = CAT_OF[tgt[0]] || tgt[0];
      if (cat) loadLocalCat(cat);
    });

    const tileTitle = (el) => {
      const a = el.querySelector('.li-title'); if (a) return a.textContent;
      const b = el.querySelector('.sp-tile-title'); if (b) return b.textContent;
      return '';
    };

    // Bibliothek: Suche über alle Attribute
    const lsIn = $('#local-search');
    if (lsIn) {
      lsIn.addEventListener('input', () => {
        const v = lsIn.value.trim();
        const clear = $('#local-search-clear');
        if (clear) clear.classList.toggle('hidden', !v);
        clearTimeout(libSearchTimer);
        if (!v) { loadLocalCat('all'); return; }
        libSearchTimer = setTimeout(() => {
          setLocalView('Suche');
          (async () => {
            const list = document.querySelector('#local-list');
            try {
              const d = await api('/api/library/search?q=' + encodeURIComponent(v) + '&limit=300');
              libListItems(d.tracks || [], 'Suche: ' + v + ' · ' + (d.total || 0) + ' Treffer');
            } catch (e) {
              if (list) list.innerHTML = `<div class="list-hint">❌ ${esc(e.message || e)}</div>`;
            }
          })();
        }, 450);
      });
      lsIn.addEventListener('focusin', () => oskOpen(lsIn));
    }
    const lsClear = $('#local-search-clear');
    if (lsClear) lsClear.addEventListener('click', () => {
      lsIn.value = '';
      lsClear.classList.add('hidden');
      loadLocalCat('all');
    });

    // Bibliothek: Scan-Fortschritt via Socket — in bind() GELÖSCHT (state.socket existiert
    // dort noch nicht). Der Listener sitzt jetzt in connect() (wie gpioPressed) und
    // ergänzt wird durch einen Poll-Timer nach jedem Scan-Klick (siehe btn-library-scan).

    $('#local-list').addEventListener('click', (e) => {
      // ▶ ALLE ABPSPIELEN (Album/Playlist/Genre/Jahre — der Chip oben in geladenen Listen)
      const pa = e.target.closest('[data-play-all]');
      if (pa) {
        const items = (state.localItems || []).slice();
        if (items.length) {
          state.listContext = { type: 'local', items, index: 0 };
          playLocalFile(items[0].path, state.listContext, 0);
        }
        return;
      }
      const up = e.target.closest('[data-dir-up]');
      if (up) {
        const cur = (state.localDir || '').replace(/\/+$/, '');
        const parent = cur.substring(0, cur.lastIndexOf('/')) || '/';
        loadLocalDir(parent);
        return;
      }
      const folder = e.target.closest('[data-dir]');
      if (folder) { loadLocalDir(folder.dataset.dir); return; }

      const lp = e.target.closest('[data-local-playlist]');
      if (lp) {
        const name = tileTitle(lp);
        openLocalSub('playlist', lp.dataset.localPlaylist, name);
        return;
      }
      const la = e.target.closest('[data-local-artist]');
      if (la) {
        const name = tileTitle(la);
        openLocalSub('artist', la.dataset.localArtist, name);
        return;
      }
      const lb2 = e.target.closest('[data-local-album]');
      if (lb2) {
        const name = tileTitle(lb2);
        openLocalSub('album', lb2.dataset.localAlbum, name);
        return;
      }
      const lg = e.target.closest('[data-local-genre-tag]');
      if (lg) {
        openLocalSub('genre', lg.dataset.localGenreTag, lg.dataset.localGenreTag);
        return;
      }
      const ldec = e.target.closest('[data-local-decade]');
      if (ldec) {
        const dec = ldec.dataset.localDecade;
        openLocalSub('decade', dec, dec + 'er');
        return;
      }
      const track = e.target.closest('[data-track]');
      if (track) {
        const items = state.localItems || [];              // defensiv — nie undefined
        const index = items.findIndex((t) => t.path === track.dataset.track);
        playLocalFile(track.dataset.track, { type: 'local', items, index }, index);
      }
    });

    // Radio: Suche / Tags / Stars / Play
    $('#radio-search').addEventListener('input', (e) => radioSearch(e.target.value.trim()));
    $('#radio-search').addEventListener('search', (e) => radioSearch(e.target.value.trim()));
    $('#radio-clear').addEventListener('click', () => {
      $('#radio-search').value = '';
      radioSearch('');
    });

    // Radio-Kachelmenü + Zurück + Ansicht-Umschalter
    const radioMenu = $('#radio-menu');
    if (radioMenu) radioMenu.addEventListener('click', (e) => {
      const t = e.target.closest('[data-radio-cat]');
      if (t) radioSetCat(t.dataset.radioCat);
    });
    const radioMode = $('#radio-mode');
    if (radioMode) radioMode.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]');
      if (b) setRadioView(b.dataset.mode);
    });

    const radioRowClick = (e) => {
      const unfav = e.target.closest('[data-unfav]');
      if (unfav) {
        // Favorit über die GEMEINSAME Box-Liste entfernen (Display + PC teilen sie)
        api('/api/radio/favs/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: unfav.dataset.unfav }) })
          .then((d) => { state.favs = d.favs || []; cacheFavsLocal(); renderFavs(); })
          .catch((e) => toast(String(e.message || e).slice(0, 80), 'err'));
        return;
      }
      const star = e.target.closest('[data-fav]');
      if (star) {
        const arr = state.radioItems || state.stations;
        const item = arr.find((x) => String(x.id) === String(star.dataset.fav));
        if (item) toggleFav(item);
        return;
      }
      const row = e.target.closest('[data-station]');
      if (row && row.dataset.url) {
        const url = row.dataset.url;
        const items = row.dataset.ctx === 'fav' ? state.favs : (state.radioItems || state.stations);
        const index = items.findIndex((x) => x.id === row.dataset.station);
        radioPlay({ id: row.dataset.station, url, name: row.dataset.name,
                    favicon: row.dataset.favicon || '',
                    category: (state.favs.find((f) => f.id === row.dataset.station) || {}).category });
      }
    };
    $('#radio-list').addEventListener('click', radioRowClick);

    // Player-Popups: Lautstärke (vertikal) + Wiedergabeliste
    $('#btn-open-vol')?.addEventListener('click', () => {
      $('#vol-pop')?.classList.toggle('hidden');
      $('#queue-pop')?.classList.add('hidden');
    });
    $('#btn-open-queue')?.addEventListener('click', async () => {
      $('#queue-pop')?.classList.toggle('hidden');
      $('#vol-pop')?.classList.add('hidden');
      const list = $('#queue-list');
      try {
        const st = await api('/api/sources/status', {}, 8000);
        const serverQueue = ((st.queue || []).filter((t) => t && (t.path || t.uri)));
        if (serverQueue.length) {
          // SERVER-Warteschlange zuerst (Chartlisten/Alben/lokal)
          const qi = st.queueIndex != null ? st.queueIndex : -1;
          list.innerHTML = serverQueue.map((t, i) => `<div class="li" data-qpick="${i}" style="cursor:pointer"><div><b>${esc((t.title || t.name || '').slice(0, 60))}</b><div class="muted">${esc([t.artist, t.album].filter(Boolean).join(' · '))}${i === qi ? ' · läuft gerade' : ''}</div></div><span class="badge">${i === qi ? '▮' : 'Titel'}</span></div>`).join('');
          list.querySelectorAll('[data-qpick]').forEach((el2) => el2.addEventListener('click', () => {
            const pick = serverQueue[parseInt(el2.dataset.qpick, 10)];
            if (!pick) return;
            if (pick.uri) api('/api/streaming/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: pick.uri, queue: serverQueue, queueIndex: parseInt(el2.dataset.qpick, 10) }) }).catch((e2) => toast(e2.message || e2, 'err'));
            else api('/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: pick.path, title: pick.title || pick.name, queue: serverQueue, queueIndex: parseInt(el2.dataset.qpick, 10) }) }).catch((e2) => toast(e2.message || e2, 'err'));
          }));
          return;
        }
        if ((st.activeSource || '') === 'spotify') {
          // Spotify: die CONNECT-Warteschlange (go-librespot auf der Box)
          const d = await api('/api/streaming/queue', {}, 8000);
          const q = d.queue || {};
          const cur = q.track;
          const curRow = cur ? `<div class="li"><div><b>${esc(cur.name || cur.uri)}</b><div class="muted">${esc((cur.artist_names || []).join(', '))} · läuft gerade</div></div></div>` : '';
          list.innerHTML = curRow + ((q.next_tracks || []).length
            ? (q.next_tracks || []).map((it) => `<div class="li"><div><b>${esc((it.track && it.track.name) || it.uri)}</b><div class="muted">${esc(((it.track && it.track.artist_names) || []).join(', '))}</div></div><span class="badge">${esc(it.provider || '')}</span></div>`).join('')
            : (cur ? '<div class="muted">— Ende der Liste —</div>' : '<div class="muted">Leer.</div>'));
        } else {
          // Lokal/Radio: die SERVER-Warteschlange (Album/Playlist-Liste des laufenden Play)
          const sq = (st.queue || []).filter((t) => t && t.path);
          const qi = st.queueIndex != null ? st.queueIndex : -1;
          list.innerHTML = (sq.length
            ? sq.map((t, i) => `<div class="li"><div><b>${esc(t.title || t.path)}</b><div class="muted">${esc([t.artist, t.album].filter(Boolean).join(' · '))}${i === qi ? ' · läuft gerade' : ''}</div></div>${i === qi ? '<span class="badge">▮</span>' : ''}</div>`).join('')
            : '<div class="muted">Leer.</div>');
        }
      } catch (e) {
        if (list) list.innerHTML = '<div class="muted">Wiedergabeliste: ' + esc(String(e.message || e).slice(0, 60)) + '</div>';
      }
    });
    // Player-Steuerung
    $('#btn-play-pause').addEventListener('click', togglePlayPause);
    $('#btn-play-pause').addEventListener('touchstart', (e) => { e.preventDefault(); togglePlayPause(); }, { passive: false });
    $('#btn-stop').addEventListener('click', stopPlayback);
    $('#btn-next').addEventListener('click', () => skip(1));
    $('#btn-prev').addEventListener('click', () => skip(-1));

    // Lautstärke (nur noch am Player)
    const pvol = $('#player-volume');
    if (pvol) pvol.addEventListener('input', (e) => setVolumeUI(e.target.value, true));

    // ═══ UPDATE-BADGE oben rechts: Poll (2 min) → sichtbar bei updateAvailable; Tippen → Einstellungen → Info ═══
    function pollUpdateBadge() {
      api('/api/config/version', {}, 15000).then((v) => {
        const b = $('#update-badge');
        if (b) b.classList.toggle('hidden', !v.updateAvailable);
      }).catch(() => {});
    }
    $('#update-badge')?.addEventListener('click', () => {
      showScreen('settings');
      setSetCat('info');
      loadSettings();
    });
    setTimeout(pollUpdateBadge, 6000);
    setInterval(pollUpdateBadge, 120000);

    // Sonstiges
    $('#btn-reload-ui').addEventListener('click', () => window.location.reload());
    $('#btn-clear-err')?.addEventListener('click', () => { try { localStorage.removeItem('lb.lastErr'); } catch (e) {} const le = $('#last-err-line'); if (le) le.textContent = 'kein Fehler gespeichert'; });

    // ═══ Allgemeine Einstellungen (Pulldowns: Darstellung/Sprache/OSK) ═══
    const tSel = $('#sel-theme');
    if (tSel) tSel.addEventListener('change', () => applySettingsLocal({ theme: tSel.value }));
    const lSel = $('#sel-lang');
    if (lSel) lSel.addEventListener('change', () => applySettingsLocal({ lang: lSel.value }));
    const oSel = $('#sel-osk');
    if (oSel) oSel.addEventListener('change', () => applySettingsLocal({ osk: oSel.value }));
    const puiSel = $('#sel-playerui');
    if (puiSel) puiSel.addEventListener('change', () => applySettingsLocal({ playerUi: puiSel.value }));

    // Aktivitätsping (Standby/Display-Timer) — gedrosselt
    const ping = () => {
      try {
        if (Date.now() - (state.lastPing || 0) < 25000) return;
        state.lastPing = Date.now();
        api('/api/config/ping', { method: 'POST' }).catch(() => {});
      } catch (e) {}
    };
    document.addEventListener('click', ping, true);
    document.addEventListener('touchstart', ping, { passive: true, capture: true });

    // WLAN-Wechsel
    const wscan = $('#btn-wifi-scan');
    if (wscan) wscan.addEventListener('click', wifiScan);
    const wconn = $('#btn-wifi-connect');
    if (wconn) wconn.addEventListener('click', wifiConnect);
    const wlist = $('#wifi-list');
    if (wlist) wlist.addEventListener('click', (e) => {
      const row = e.target.closest('[data-wifi]');
      if (!row) return;
      const ssid = row.dataset.wifi;
      state.wifiPick = ssid;
      const isOpen = row.dataset.open === '1';
      const rowEl = $('#wifi-conn-row'), psk = $('#wifi-psk'), cs = $('#wifi-conn-ssid');
      if (cs) cs.textContent = ssid + (isOpen ? ' (offen)' : '');
      if (psk) { psk.value = ''; psk.placeholder = isOpen ? 'offenes Netz — Passwort leer lassen' : 'Passwort'; }
      if (rowEl) rowEl.classList.remove('hidden');
      if (psk) oskOpen(psk);   // OSK-Modus entscheidet selbst (an/aus)
    });

    // Standby/Display-Timer
    const doffSel = $('#sel-display-off'), sbSel = $('#sel-standby');
    if (doffSel) doffSel.addEventListener('change', () => applySettingsLocal({ displayOffMin: parseInt(doffSel.value, 10) || 0 }));
    if (sbSel) sbSel.addEventListener('change', () => applySettingsLocal({ standbyMin: parseInt(sbSel.value, 10) || 0 }));

    // Update-Button
    const btnU = $('#btn-update');
    if (btnU) btnU.addEventListener('click', () => {
      const st = $('#update-status');
      if (st) st.textContent = 'läuft — die Box zieht den Code und startet neu …';
      state.updateRunning = true;
      api('/api/config/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        .then(() => { if (st) st.textContent = 'Code gezogen — Dienst startet neu …'; setTimeout(() => showScreen('settings') && 0, 0); })
        .catch((e) => { state.updateRunning = false; toast(String(e.message || e).slice(0, 80), 'err'); if (st) st.textContent = 'fehlgeschlagen'; });
    });

    // PC-Anzeige (/pc): Maus/Monitor-Layout-Fahne
    if (window.LB_PC) document.body.classList.add('pc');

    // Theme/Sprache/OSK/PLAYER-ANSICHT beim Boot (lokal + Server-Store beim Öffnen der Einstellungen)
    (function themeBoot() {
      let t = 'std', l = 'de', o = 'auto', uu = 'cover';
      try { t = localStorage.getItem('lb.theme') || 'std'; l = localStorage.getItem('lb.lang') || 'de'; o = localStorage.getItem('lb.osk') || 'auto'; uu = localStorage.getItem('lb.playerUi') || 'cover'; } catch (e) {}
      state.theme = t; state.lang = l; state.oskMode = (o === '1' ? 'immer' : (o === 'off' ? 'off' : 'auto')); state.playerUi = uu;
      document.body.dataset.theme = t;
      applyI18n(); applyPlayerUi(); paintSetSegs();
    })();

    // Bildausgabe (Systemrotation)
    $$('#out-rot-seg .chip').forEach((btn) => {
      btn.addEventListener('click', () => setSystemRotation(parseInt(btn.dataset.ang, 10)));
      btn.addEventListener('touchstart', (e) => { e.preventDefault(); setSystemRotation(parseInt(btn.dataset.ang, 10)); }, { passive: false });
    });

    // System-Tastatur (matchbox) über den ⌨-Button im Topbar — entfällt;
    // Aufruf bleibt manual möglich: curl -X POST localhost:3000/api/osk-toggle

    // Einstellungen: Kachelmenü + Kategorien
    const setMenu = $('#settings-menu');
    if (setMenu) setMenu.addEventListener('click', (e) => {
      const t = e.target.closest('[data-set-cat]');
      if (t) setSetCat(t.dataset.setCat);
    });
    // (in-Head-Zurück-Chip entfernt — der Topbar-„‹ Kategorien"-Button ist der Rückweg)

    // GPIO: Pin-Wechsel → Phys-Pin-Hinweis sofort aktualisieren
    const gRows = $('#gpio-rows');
    if (gRows) gRows.addEventListener('change', (e) => {
      if (e.target.classList.contains('g-pin')) {
        const row = e.target.closest('.gpio-row');
        const phys = GPIO_PHYS[parseInt(e.target.value, 10)];
        const hint = row && row.querySelector('.g-phys');
        if (hint) hint.textContent = 'GPIO' + e.target.value + ' · Phys-Pin ' + (phys || '?');
      }
    });

    // GPIO: Speichern / Voreinstellung
    const gSave = $('#btn-gpio-save');
    if (gSave) gSave.addEventListener('click', () => saveGpioConfig(null));
    const gDef = $('#btn-gpio-defaults');
    if (gDef) gDef.addEventListener('click', async () => {
      try {
        const d = await api('/api/gpio/actions');
        await saveGpioConfig(d.defaults || []);
      } catch (e) {
        toast(e.message || 'Voreinstellung fehlgeschlagen', 'err');
      }
    });

    // Musik-Ordner: Ordner-Browser
    const sBrowse = $('#btn-storage-browse');
    if (sBrowse) sBrowse.addEventListener('click', () => {
      const cur = ($('#storage-music-dir') || {}).value || storageBrowsePath || '/media/pi';
      storageBrowseGo(cur);
    });
    const sBrowseUp = $('#btn-storage-browse-up');
    if (sBrowseUp) sBrowseUp.addEventListener('click', () => {
      const cur = storageBrowsePath;
      storageBrowseGo(cur === '/' ? '/' : (cur.split('/').slice(0, -1).join('/') || '/'));
    });
    const sBrowseList = $('#storage-browse-list');
    if (sBrowseList) sBrowseList.addEventListener('click', (e) => {
      const b = e.target.closest('[data-dir]');
      if (b) storageBrowseGo(b.dataset.dir);
    });
    const sPick = $('#btn-storage-browse-pick');
    if (sPick) sPick.addEventListener('click', async () => {
      const p = storageBrowsePath;
      try {
        const r = await api('/api/config/storage/music-dir', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: p }),
        });
        const ip = $('#storage-music-dir');
        if (ip) ip.value = p;
        if (r.scanPaths) kv('storage-scanpaths', [['Durchsuchte Ordner', r.scanPaths.join(' · ')]]);
        toast('Musik-Ordner: ' + p, 'ok');
        const box = $('#storage-browse');
        if (box) box.classList.add('hidden');
      } catch (e) {
        toast(e.message || 'Fehlgeschlagen', 'err');
      }
    });

    // Speicher: Suche + Treffer-Auswahl
    const sDisc = $('#btn-storage-discover');
    if (sDisc) sDisc.addEventListener('click', storageDiscover);
    const sDiscoveries = $('#storage-discoveries');
    if (sDiscoveries) sDiscoveries.addEventListener('click', (e) => {
      const b = e.target.closest('[data-disc]');
      if (b) {
        try { storageUseDiscovery(JSON.parse(b.dataset.disc)); } catch (e2) { /* ignorieren */ }
      }
    });

    // Speicher: Musik-Ordner + Mount/Trennen + Typ-Sichtbarkeit
    const libScanBtn = $('#btn-library-scan');
    if (libScanBtn) libScanBtn.addEventListener('click', async () => {
      try {
        const r = await api('/api/library/scan', { method: 'POST' }, 10000);
        toast(r.message || 'Scan gestartet', 'ok');
        refreshLibStatusKV();
        // Sicherheitsnetz: Status pollen (auch wenn Socket-Ereignisse verloren gehen)
        if (window.__libPoll) clearInterval(window.__libPoll);
        window.__libPoll = setInterval(async () => {
          try {
            const st = await api('/api/library/status', {}, 5000);
            refreshLibStatusKV();
            if (!st.scanning) {
              clearInterval(window.__libPoll);
              window.__libPoll = null;
              if (st.tracks > 0) toast('Bibliothek fertig: ' + st.tracks + ' Titel · ' + st.playlists + ' Playlisten · ' + st.genres + ' Genres ✓', 'ok');
            }
          } catch (e) { /* blockiert noch — wiederholen */ }
        }, 4000);
      } catch (e) {
        toast(e.message || 'Scan nicht gestartet', 'err');
      }
    });
    const mDir = $('#btn-storage-musicdir');
    if (mDir) mDir.addEventListener('click', async () => {
      const p = ($('#storage-music-dir') || {}).value || '';
      try {
        const r = await api('/api/config/storage/music-dir', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: p }),
        });
        if (r.scanPaths) kv('storage-scanpaths', [['Durchsuchte Ordner', r.scanPaths.join(' · ')]]);
        toast(r.message || 'Musik-Ordner übernommen', 'ok');
      } catch (e) {
        toast(e.message || 'Fehlgeschlagen', 'err');
      }
    });
    const smount = $('#btn-storage-mount');
    if (smount) smount.addEventListener('click', () => storageMount('mount'));
    const sumount = $('#btn-storage-unmount');
    if (sumount) sumount.addEventListener('click', () => storageMount('unmount'));
    const stype = $('#storage-type');
    if (stype) stype.addEventListener('change', () => {
      const nfs = stype.value === 'nfs';
      ['row-storage-share', 'row-storage-user', 'row-storage-pass', 'row-storage-domain'].forEach((id) => {
        const row = $('#' + id);
        if (row) row.classList.toggle('hidden', nfs);
      });
      const sv = $('#storage-server');
      if (sv && !sv.value) sv.placeholder = nfs ? '192.168.2.10:/pfad/zum/ordner' : '192.168.2.10 oder nas.local';
    });
    // Unmount-Knöpfe in den aktiven Mount-Zeilen (Delegation)
    const sMounts = $('#storage-mounts');
    if (sMounts) sMounts.addEventListener('click', (e) => {
      const b = e.target.closest('[data-storage-unmount]');
      if (b) {
        const mpEl = $('#storage-mountpoint');
        if (mpEl) mpEl.value = b.dataset.storageUnmount;
        storageMount('unmount');
      }
    });

    // System: Neustart / Herunterfahren (mit Bestätigung)
    const systemPower = (action) => async () => {
      const q = action === 'reboot' ? 'Das System neu starten?' : 'Den Player herunterfahren?';
      if (!window.confirm(q)) return;
      try {
        const r = await api('/api/config/system-power', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        toast(r.message || 'Befehl gesendet', 'ok');
      } catch (e) {
        toast(e.message || 'Fehlgeschlagen', 'err');
      }
    };
    const srb = $('#btn-system-reboot');
    if (srb) srb.addEventListener('click', systemPower('reboot'));
    const sd = $('#btn-system-shutdown');
    if (sd) sd.addEventListener('click', systemPower('shutdown'));

    // OSK-Modus Schalter
    $('#btn-osk-toggle').addEventListener('click', () => {
      let cur = 'auto';
      try { cur = localStorage.getItem('lb.osk') || 'auto'; } catch (e) {}
      const next = (cur === '1') ? 'auto' : '1';
      try { localStorage.setItem('lb.osk', next); } catch (e) {}
      refreshOskMode();
    });

    // On-Screen-Keyboard
    $('#osk-keys').addEventListener('click', (e) => {
      const key = e.target.closest('[data-k]');
      if (key) oskKey(key.dataset.k);
    });
    $('#osk-keys').addEventListener('touchstart', (e) => {
      const key = e.target.closest('[data-k]');
      if (key) { e.preventDefault(); oskKey(key.dataset.k); }
    }, { passive: false });
    $('#osk-close').addEventListener('click', oskClose);
    // Auto-Open beim Antippen von Suchfeldern (Touch-Geräte)
    $('#radio-search').addEventListener('focusin', () => oskOpen($('#radio-search')));
    $('#sp-search').addEventListener('focusin', () => oskOpen($('#sp-search')));

    // OSK für alle Speicher-Eingabefelder (Server/Freigabe/Benutzer/Passwort/…)
    ['#storage-server', '#storage-share', '#storage-user', '#storage-pass',
     '#storage-domain', '#storage-mountpoint', '#storage-music-dir'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('focusin', () => oskOpen(el));
    });

    // OSK für die NEUEN Eingabefelder (Spotify-Speaker-Name · WLAN-Passwort)
    ['#connect-name', '#wifi-psk'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('focusin', () => oskOpen(el));
    });

    // ── Spotify ──
    $('#sp-login-btn').addEventListener('click', async () => {
      try {
        const st = await api('/api/streaming');
        if (!st.clientIdSet) { toast('Zugangsdaten fehlen — Einstellungen → Spotify', 'err'); return; }
        const touchy = ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
        if (touchy) {
          // Fremdseite (accounts.spotify.com): unsere In-App-Tastatur existiert dort nicht → matchbox ansetzen
          try {
            const r = await api('/api/config/osk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }) });
            if (r && r.hint) toast(r.hint, 'err');
          } catch (e) {}
        } else {
          toast('Hinweis: Der Spotify-Rückweg (Callback 127.0.0.1:3000) gehört am Netzwerk-Player — dieser PC kann die Seite danach nicht erreichen.', 'err');
          await new Promise((r) => setTimeout(r, 2600));
        }
        window.location.href = '/api/streaming/spotify/login';
      } catch (e) { toast(e.message || 'Fehler', 'err'); }
    });
    $('#sp-play').addEventListener('click', () => {
      const playing = state.sp.cur && state.sp.cur.isPlaying;
      api('/api/streaming/' + (playing ? 'pause' : 'resume'), { method: 'POST' })
        .catch((e) => toast(e.message || e, 'err'));
    });
    $('#sp-prev').addEventListener('click', () =>
      api('/api/streaming/previous', { method: 'POST' }).catch((e) => toast(e.message || e, 'err')));
    $('#sp-logout').addEventListener('click', async () => {
      try {
        await api('/api/streaming/spotify/logout');
        toast('Spotify abgemeldet – beim Verbinden mit dem PREMIUM-Konto einloggen');
        loadSpotifyStatus();
      } catch (e) { toast(e.message || e, 'err'); }
    });
    $('#sp-next').addEventListener('click', () =>
      api('/api/streaming/next', { method: 'POST' }).catch((e) => toast(e.message || e, 'err')));
    const spMenu = $('#sp-menu');
    if (spMenu) spMenu.addEventListener('click', (e) => {
      const t = e.target.closest('[data-sp-cat]');
      if (t) spSetCat(t.dataset.spCat);
    });
    const spBack = $('#btn-sp-back');
    if (spBack) spBack.addEventListener('click', () => {
      // Verteiler: zurück in das Kachelmenü des aktiven Screens
      if (state.screen === 'radio') radioBackToMenu();
      else if (state.screen === 'settings') backToSettingsMenu();
      else if (state.screen === 'local') backToLocalMenu();
      else spBackToMenu();
    });
    const spSubBack = $('#sp-sub-back');
    if (spSubBack) spSubBack.addEventListener('click', () => {
      // Zurück zur übergeordneten Liste (Alben/Playlists/Hörbücher)
      spSetCat(spSubBack.dataset.target || state.sp.tab);
    });
    const spPlayAll = $('#sp-play-all');
    if (spPlayAll) spPlayAll.addEventListener('click', async () => {
      let opts = {};
      try { opts = JSON.parse(spPlayAll.dataset.play || '{}'); } catch (e) { opts = {}; }
      try {
        await api('/api/streaming/play', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(opts),
        });
        state.track = { title: opts.name || 'Spotify', artist: 'Kontext-Playback', source: 'spotify', cover: null, format: 'SPOTIFY' };
        state.activeSource = 'spotify';
        state.isPlaying = true;
        state.playStartAt = Date.now();
        renderTrackUI();
        openPlayer(state.screen === 'player' ? state.playerReturn : 'spotify');
        toast((opts.name || 'Kontext') + ' – läuft auf dem Speaker', 'ok');
      } catch (e) {
        toast(e.message || 'Playback fehlgeschlagen', 'err');
      }
    });
    const spMode = $('#sp-mode');
    if (spMode) spMode.addEventListener('click', (e) => {
      const b = e.target.closest('[data-mode]');
      if (b) setSpView(b.dataset.mode);
    });
    $('#sp-search').addEventListener('input', (e) => spSearch(e.target.value));
    $('#spotify-list').addEventListener('click', (e) => {
      const rowTitle = (el) => (el.querySelector('.li-title') || el.querySelector('.sp-tile-title') || {}).textContent || '';
      const rowCover = (el) => { const im = el.querySelector('img.sp-cover'); return (im && im.src) || null; };
      const art = e.target.closest('[data-sp-artist]');
      if (art) {
        renderSpArtistTracks(art.dataset.spArtist, rowTitle(art), rowCover(art));
        return;
      }
      const pl = e.target.closest('[data-sp-playlist]');
      if (pl) {
        renderSpPlaylistTracks(pl.dataset.spPlaylist, rowTitle(pl), rowCover(pl));
        return;
      }
      const al = e.target.closest('[data-sp-album]');
      if (al) {
        renderSpAlbumTracks(al.dataset.spAlbum, rowTitle(al), rowCover(al));
        return;
      }
      const ab = e.target.closest('[data-sp-audiobook]');
      if (ab) {
        renderSpAudiobookChapters(ab.dataset.spAudiobook, rowTitle(ab), rowCover(ab));
        return;
      }
      const tr = e.target.closest('[data-sp-uri]');
      if (tr) {
        if (tr.dataset.spUri) playSpUri(tr.dataset.spUri, tr.dataset.name, tr.dataset.artist, tr.dataset.cover, tr.dataset.dur, tr.dataset.album);
        else if (tr.dataset.spPath) {
          state.track = { title: tr.dataset.name, artist: tr.dataset.artist || '', album: tr.dataset.album || '', durationMs: (parseFloat(tr.dataset.dur) || 0) * 1000, source: 'local', cover: tr.dataset.cover || null };
          state.activeSource = 'local';
          state.isPlaying = true;
          state.playStartAt = Date.now();
          renderTrackUI();
          api('/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: tr.dataset.spPath, title: tr.dataset.name, artist: tr.dataset.artist || '', album: tr.dataset.album || '', cover: tr.dataset.cover || null, durationMs: (parseFloat(tr.dataset.dur) || 0) * 1000 }) }, 20000).then(() => { openPlayer(state.screen === 'player' ? state.playerReturn : 'spotify'); toast('Musik: ' + tr.dataset.name, 'ok'); }).catch((e2) => toast(e2.message || 'startet nicht', 'err'));
        } else {
          const nm1 = tr.dataset.name, ar1 = tr.dataset.artist || '';
          toast('Suche „' + nm1 + '“ …');
          api('/api/streaming/play-by-name?name=' + encodeURIComponent(nm1) + '&artist=' + encodeURIComponent(ar1), {}, 30000).then((r) => {
            if (r.provider === 'spotify') {
              state.track = { title: r.name || nm1, artist: r.artist || ar1, source: 'spotify', cover: null, format: 'OGG' };
              state.activeSource = 'spotify';
              state.isPlaying = true;
              state.playStartAt = Date.now();
              renderTrackUI();
              openPlayer(state.screen === 'player' ? state.playerReturn : 'spotify');
            }
            toast((r.provider === 'local' ? '▶ lokal: ' : '▶ Spotify: ') + (r.name || nm1), 'ok');
          }).catch((e1) => toast(e1.message || 'nicht gefunden', 'err'));
        }
      }
    });
    const spShuffle = $('#sp-shuffle');
    if (spShuffle) spShuffle.addEventListener('click', async () => {
      const on = !(state.sp.cur && state.sp.cur.shuffle);
      try {
        await api('/api/streaming/shuffle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on }),
        });
        if (state.sp.cur) state.sp.cur.shuffle = on;
        paintSpShuffle();
        toast('Zufallswiedergabe: ' + (on ? 'AN' : 'AUS'), 'ok');
      } catch (e) {
        toast(e.message || 'Shuffle fehlgeschlagen', 'err');
      }
    });
  }

  function refreshOskMode() {
    let cur = 'auto';
    try { cur = localStorage.getItem('lb.osk') || 'auto'; } catch (e) {}
    const btn = $('#btn-osk-toggle');
    if (btn) btn.textContent = cur === '1' ? 'Modus: Immer' : 'Modus: Auto';
    const ro = $('#osk-mode-readout');
    if (ro) ro.textContent = cur === '1' ? 'immer einblenden (Touch erzwungen)' : 'auto (Touch)';
  }

  async function setSystemRotation(angle) {
    const hint = $('#out-rot-hint');
    hint.innerHTML = 'Wende ' + angle + '° an …';
    try {
      const r = await api('/api/config/rotate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ angle }),
      }, 20000);
      toast(r.message, 'ok');
      refreshSystemRotation();
    } catch (e) {
      hint.innerHTML = '❌ ' + esc(e.message || e || 'Fehler') + '<br>' + esc((e && e.hint) || '');
    }
  }

  async function refreshSystemRotation() {
    try {
      const r = await api('/api/config/rotate');
      const saved = parseInt(r.SAVED_ROT || '0', 10);
      const active = parseInt(r.ACTIVE_ROT || '0', 10);
      // Highlight = gespeicherter Winkel (überlebt Reboot)
      $$('#out-rot-seg .chip').forEach((b) =>
        b.classList.toggle('active', parseInt(b.dataset.ang, 10) === saved));
      const hint = $('#out-rot-hint');
      if (hint) {
        if (saved !== active) {
          hint.innerHTML = '💾 Gespeichert: <b>' + saved + '°</b> · Kernel-aktiv: ' + active +
            '° → <b>Neustart nötig</b> (sudo reboot)';
        } else {
          hint.innerHTML = '✅ Aktiv: <b>' + active + '°</b> · Konnektor: ' + esc(r.CONN || '–') +
            ' · Treiber: ' + esc(r.DRIVER || '–');
        }
      }
    } catch (e) {
      $$('#out-rot-seg .chip').forEach((b) => b.classList.add('hidden'));
      const hint = $('#out-rot-hint');
      if (hint) hint.innerHTML = 'System-Rotations-Tool nicht installiert – Installer einmalig mit sudo neu ausführen. App-Anzeige ohne Rotation aktiv.';
    }
  }

  // ════════ ON-SCREEN-KEYBOARD (Touch-Kiosk) ════════

  const OSK_LETTERS = [
    ['q', 'w', 'e', 'r', 't', 'z', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ä', 'ö'],
    ['CAPS', 'y', 'x', 'c', 'v', 'b', 'n', 'm', 'ß', 'BACK'],
    ['NUM', 'SPACE', 'ENTER'],
  ];
  const OSK_NUMS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['.', ',', '?', '!', "'", '"', '-', '_', ':', '/'],
    ['CAPS2', '+', '=', '&', '%', '@', '#', '*', '(', ')'],
    ['NUM', 'SPACE', 'ENTER'],
  ];

  const osk = { target: null, shift: false, caps: false, num: false };

  function oskShouldShow() {
    try {
      const m = localStorage.getItem('lb.osk');
      if (m === '1') return true;         // Immer
      if (m === 'off') return false;      // Aus (neu)
    } catch (e) {}
    // Auto: nur auf Touch-Geräten
    return ('ontouchstart' in window) || (navigator.maxTouchPoints || 0) > 0;
  }

  function oskOpen(inputEl) {
    if (!inputEl || !oskShouldShow()) return;
    osk.target = inputEl;
    osk.shift = false;
    try { inputEl.focus(); } catch (e) {}
    oskRender();
    const head = $('#osk-target');
    if (head) head.textContent = (inputEl.placeholder || 'Eingabe') + ': ' + (inputEl.value || '');
    $('#osk').classList.remove('hidden');
  }

  function oskClose() {
    $('#osk').classList.add('hidden');
    try { if (osk.target) osk.target.blur(); } catch (e) {}
    osk.target = null;
  }

  function oskRender() {
    const rows = osk.num ? OSK_NUMS : OSK_LETTERS;
    const el = $('#osk-keys');
    if (!el) return;
    el.innerHTML = rows.map((row) => {
      const keys = row.map((k) => {
        let cls = 'osk-key';
        let label = k;
        if (k === 'CAPS' || k === 'CAPS2') {
          cls += ' osk-special';
          const isNum = k === 'CAPS2';
          label = isNum ? (osk.num ? '#123' : 'ABC') : '⇧';
          if (!isNum && (osk.shift || osk.caps)) cls += ' osk-active';
        } else if (k === 'BACK') {
          cls += ' osk-special';
          label = '⌫';
        } else if (k === 'NUM') {
          cls += ' osk-special';
          label = osk.num ? 'ABC' : '#123';
        } else if (k === 'SPACE') {
          cls += ' osk-space';
          label = 'Leertaste';
        } else if (k === 'ENTER') {
          cls += ' osk-enter';
          label = 'Suche ↵';
        } else if (osk.shift || osk.caps) {
          label = k.toUpperCase();
        }
        return `<button class="${cls}" data-k="${k}">${label}</button>`;
      }).join('');
      return `<div class="osk-row">${keys}</div>`;
    }).join('');
  }

  function oskKey(k) {
    const inp = osk.target;
    if (!inp) return;

    if (k === 'CAPS') { osk.caps = !osk.caps; osk.shift = osk.caps; oskRender(); return; }
    if (k === 'CAPS2') { /* Zahlen-Symbol-Seite bleibt; nichts */ return; }
    if (k === 'BACK') { inp.value = inp.value.slice(0, -1); }
    else if (k === 'SPACE') { inp.value += ' '; }
    else if (k === 'NUM') { osk.num = !osk.num; oskRender(); return; }
    else if (k === 'ENTER') {
      const v = inp.value.trim();
      if (inp.id === 'radio-search') radioSearch(v);
      else if (inp.id === 'sp-search') spSearch(v);
      oskClose();
      return;
    } else {
      const ch = (osk.shift) ? k.toUpperCase() : k;
      inp.value += ch;
      if (osk.shift && !osk.caps) { osk.shift = false; oskRender(); }
    }

    // Suchlogik der Felder auslösen
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    const head = $('#osk-target');
    if (head) head.textContent = (inp.placeholder || 'Eingabe') + ': ' + inp.value;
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
    // UI-Rotation (CSS) entfernt: gespeicherte Werte + Klassen aufräumen
    try { localStorage.removeItem('lb.rotate'); } catch (e) {}
    document.documentElement.className = document.documentElement.className
      .replace(/[ ]?rot-[0-9]+/g, '').trim();
    // Gespeicherte Ansichten PRO KATEGORIE wiederherstellen (Spotify + Radio)
    try { state.sp.views = JSON.parse(localStorage.getItem('lb.sp.views') || '{}'); } catch (e) { state.sp.views = {}; }
    try { state.radioViews = JSON.parse(localStorage.getItem('lb.radio.views') || '{}'); } catch (e) { state.radioViews = {}; }
    showScreen('home');
    connect();

    // Nach OAuth-Callback: Toast + URL aufräumen
    const spParam = new URLSearchParams(window.location.search).get('spotify');
    if (spParam === 'connected') {
      try { window.history.replaceState(null, '', '/'); } catch (e) {}
      toast('Spotify verbunden ✓', 'ok');
    }

    setTimeout(() => { if (!state.connected) toast('Server nicht erreichbar?', 'err'); }, 6000);
  });
})();
