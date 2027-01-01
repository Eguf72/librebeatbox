/**
 * LibreBeatbox - Express Server & API Routes
 * Centralized API endpoints for the LibreBeatbox music player
 */

const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

// Create Express app
const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// UI-Version (Hash des Frontend-Builds) — Client lädt sich NACH Updates selbst neu
const PUBLIC = path.join(__dirname, '..', 'public');
const hashUI = () => {
  try {
    const parts = ['index.html', 'js/client.js', 'css/app.css'].map((f) => fs.readFileSync(path.join(PUBLIC, f)));
    return crypto.createHash('md5').update(Buffer.concat(parts)).digest('hex').slice(0, 10);
  } catch (e) { return 'v' + Date.now(); }
};
let uiVersion = hashUI();
let indexHTML = '';
const rebuildIndex = () => {
  try {
    const raw = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
    indexHTML = raw
      .replace(/\?v=[^"'&\s]+/g, '?v=' + uiVersion)                       // ?v= auf den echten Build setzen → frische Assets garantiert
      .replace('</head>', '<script>window.LB_BUILD="' + uiVersion + '";</script></head>');
  } catch (e) { indexHTML = ''; }
};
rebuildIndex();
setTimeout(function uiWatch() {                                      // Wache: geänderte UI-Dateien → neue Version + Broadcast (io ist später definiert)
  const v = hashUI();
  if (v !== uiVersion) { uiVersion = v; rebuildIndex(); if (typeof io !== 'undefined') io.emit('ui:version', uiVersion); }
  setTimeout(uiWatch, 15000);
}, 15000);

// Index ausliefern: LIVE-Build (LB_BUILD injiziert, ?v aktualisiert, no-store)
const serveIndex = (req, res) => {
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  if (indexHTML) return res.send(indexHTML);
  return res.sendFile(path.join(PUBLIC, 'index.html'));
};
app.get('/', serveIndex);
app.get('/index.html', serveIndex);
// PC-Anzeige: dieselbe App, Monitor-/Maus-Layout (Breite + 4 Spalten Kacheln)
app.get('/pc', (req, res) => {
  res.set('Content-Type', 'text/html; charset=utf-8');
  res.set('Cache-Control', 'no-store');
  if (!indexHTML) return res.sendFile(path.join(PUBLIC, 'index.html'));
  return res.send(indexHTML
    .replace('</head>', '<script>window.LB_PC=1;</script></head>')
    .replace(/<body([^>]*)>/, '<body$1 class="pc"'));
});

// Static files (Pi Display frontend)
// UI-Dateien NIEMALS cachen (Kiosk-Chromium liest sonst alte client.js +
// kombiniert mit neuem index.html → Initializer-Crash = schwarze Seite)
app.use(express.static(path.join(__dirname, '../public'), {
  etag: true,
  lastModified: true,
  setHeaders: (res, p) => {
    if (/\.(html|js|css)$/.test(p)) res.setHeader('Cache-Control', 'no-store');
  },
}));

// API Routes
app.use('/api/sources', require('./api/sources'));
app.use('/api/local', require('./api/local'));
app.use('/api/streaming', require('./api/streaming'));
app.use('/api/radio', require('./api/radio'));
app.use('/api/ha', require('./api/homeassistant'));
app.use('/api/config', require('./api/config'));
app.use('/api/gpio', require('./api/gpio'));
app.use('/api/library', require('./api/library'));

// Alben-Cover (aus ID3-Tags extrahiert, pro Album dedupliziert)
try { fs.mkdirSync(path.join(__dirname, '..', 'data', 'covers'), { recursive: true }); } catch (e) {}
app.use('/covers', express.static(path.join(__dirname, '..', 'data', 'covers'), { maxAge: '14d' }));

// Health/status endpoint
app.get('/api/status', (req, res) => {
  res.json({
    status: 'ok',
    app: 'LibreBeatbox',
    version: '1.0.0',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  });
});

// Serve index.html for all other routes (SPA routing)
app.get('*', serveIndex);

// Error handler
app.use((err, req, res, next) => {
  console.error('❌ Server error:', err.message);
  res.status(500).json({ status: 'error', message: err.message });
});

// ── PC-Weboberfläche: SEPARATER Port, eigenständige Standard-Website (Maus/Monitor) ──
const PC_PORT = parseInt(process.env.PC_PORT || '3007', 10);
const pcApp = express();
pcApp.use(cors());
pcApp.use(express.json());
pcApp.use(express.urlencoded({ extended: true }));
pcApp.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });  // PC-UI NIEMALS cachen (sonst alter app.js + neue HTML = Mischstände)
pcApp.use(express.static(path.join(PUBLIC, 'pc')));
pcApp.use('/covers', express.static(path.join(__dirname, '..', 'data', 'covers'), { maxAge: '14d' }));
pcApp.get('/oscilloscope.js', (req, res) => res.sendFile(path.join(PUBLIC, 'js', 'oscilloscope.js')));
pcApp.get('/covers-proxy', (req, res) => res.json({ ok: true }));
// dieselben API-Router — ALLE Fähigkeiten der Box, von der PC-Seite aus
pcApp.use('/api/sources', require('./api/sources'));
pcApp.use('/api/local', require('./api/local'));
pcApp.use('/api/streaming', require('./api/streaming'));
pcApp.use('/api/ha', require('./api/homeassistant'));
pcApp.use('/api/config', require('./api/config'));
pcApp.use('/api/gpio', require('./api/gpio'));
pcApp.use('/api/library', require('./api/library'));
pcApp.use('/api/radio', require('./api/radio'));
pcApp.get('/api/health', (req, res) => res.json({ status: 'ok', pc: true, time: Date.now() }));
pcApp.listen(PC_PORT, '0.0.0.0', () => {
  console.log('🖥️  PC-Weboberfläche bereit: http://<pi-ip>:' + PC_PORT + '  (eigenständige Website, Maus/Monitor)');
});

module.exports = app;

// Start server when run directly
if (require.main === module) {
  const PORT = process.env.PORT || 3000;

  // Create HTTP server and attach Socket.IO
  const server = http.createServer(app);

  let io;
  try {
    const { Server } = require('socket.io');
    io = new Server(server, {
      cors: { origin: '*', methods: ['GET', 'POST'] }
    });
    console.log('✅ Socket.IO WebSocket aktiviert');
    // GPIO-Routen mit dem Socket verbinden (Pressevents → UI-Toast)
    require('./api/gpio').setSocketIo(io);
    require('./api/config').setSocketIo(io);   // Standby/Display-Status → Clients (Weck-Fang)
    // Bibliothek-Scan-Fortschritt → UI (Einstellungen → Speicher)
    const library = require('./library').musicLibrary;
    library.on('progress', (st) => io.emit('libraryScan', st));
    // Genre-Provider: Spotify-Interpreten-Genres (Suche best match)
    library.setGenreProvider(async (name) => {
      const sp = require('./sources/sources').getInstance().sources.spotify;
      if (!sp) throw new Error('Spotify-Quelle fehlt');
      return sp.artistGenres(name);
    });
    // Genre-Anreicherung nach jedem Scan-Done (EIN Listener — keine Nachregistrierung)
    library.on('progress', (st) => {
      if (st && st.phase === 'done') setTimeout(() => library.enrichArtistGenres().catch((e) => console.warn('Genre-Anreicherung:', e.message)), 500);
    });
    // Boot-Anreicherung: Interpreten ohne Genre per Spotify nachschlagen (40 s nach Start)
    setTimeout(() => library.enrichArtistGenres().catch((e) => console.warn('Genre-Anreicherung (Boot):', e.message)), 40000);

    // ─── Socket.IO ↔ SourcesManager/AudioOutput Event-Bridge ───
    // ── go-librespot (Spotify-Speaker) Ereignisse → Socket.IO (Echtzeit, Phase 2) ──
    // Der Box-Speaker streamt seine Ereignisse als WebSocket auf :3680 — wir spiegeln
    // sie in die bestehende Display-Sprache (trackPlaying/trackPaused/volumeChanged).
    const spBridge = {
      ws: null,
      closed: false,
      start() {
        if (this.ws) return;
        try {
          this.ws = new WebSocket('ws://localhost:3680/events');
          this.ws.onmessage = (m) => {
            let ev; try { ev = JSON.parse(m.data); } catch (e) { return; }
            const d = ev.data || {};
            const track = d.name ? {
              title: d.name,
              artist: (d.artist_names || []).join(', '),
              album: d.album_name || '',
              cover: d.album_cover_url || null,
              uri: d.uri,
              durationMs: d.duration || 0,
              format: d.format || '',
              position: d.position || 0,
              source: 'spotify',
            } : null;
            try {
              if (ev.type === 'metadata') console.log('🎧 golr-Metadaten: ' + (d.name || '—') + ' · Cover: ' + (d.album_cover_url || 'KEINS') + (d.artist_names ? ' · ' + d.artist_names.join(', ') : ''));
            } catch (eL) {}
            switch (ev.type) {
              case 'metadata':
                // EIN-PLAYER: Spotify-Start stoppt lokale/radio-Quellen
                try {
                  const sm0 = require('./sources/sources').getInstance();
                  if (sm0.sources.local && sm0.sources.local.isPlaying) sm0.sources.local.stop();
                  if (sm0.sources.radio && sm0.sources.radio.isPlaying) sm0.sources.radio.stop();
                } catch (e9) {}
                // BRIDGE → QUELLEN-ZUSTAND: Cover/Album/Länge am PC-Poll + Hauptmenü synchron
                try {
                  const sm2 = require('./sources/sources').getInstance();
                  if (sm2 && track) { sm2.currentTrack = track; sm2.activeSourceId = 'spotify'; sm2.isPlaying = true; sm2.updateHomeAssistant ? sm2.updateHomeAssistant() : null; }
                } catch (e2) {}
                if (track) io.emit('trackPlaying', { track, source: 'spotify' }); break;
              case 'playing':
                try {
                  const sm3 = require('./sources/sources').getInstance();
                  if (sm3.sources.local && sm3.sources.local.isPlaying) sm3.sources.local.stop();
                  if (sm3.sources.radio && sm3.sources.radio.isPlaying) sm3.sources.radio.stop();
                  sm3.isPlaying = true;
                } catch (e3) {}
                io.emit('trackPlaying', { source: 'spotify' }); break;
              case 'paused':
                try { const sm4 = require('./sources/sources').getInstance(); sm4.isPlaying = false; } catch (e4) {}
                io.emit('trackPaused', { source: 'spotify' }); break;
              case 'stopped':
                try { const sm5 = require('./sources/sources').getInstance(); sm5.isPlaying = false; sm5.currentTrack = null; } catch (e5) {}
                io.emit('trackPaused', { source: 'spotify', stopped: true }); break;
              case 'volume': if ((d.max || 0) > 0) io.emit('volumeChanged', { volume: Math.round(d.value / d.max * 100) }); break;
              case 'seek': io.emit('spPosition', { position: d.position || 0, duration: d.duration || 0 }); break;
            }
          };
          this.ws.onclose = () => { this.ws = null; setTimeout(() => this.start(), 15000); };   // Daemon-Neustart → neu verbinden
          this.ws.onerror = () => { try { this.ws.close(); } catch (e) {} };
          console.log('📡 go-librespot Ereignisbrücke verbunden (Spotify-Speaker: Echtzeit-Anzeige)');
        } catch (e) { setTimeout(() => this.start(), 15000); }   // Speaker-Dienst noch nicht da → später
      },
    };
    spBridge.start();

    // ── GOLR-/STATUS-UMFRAGE (Feb-2026-Fallback: die Events liefen nicht zuverlässig) ──
    // 2 s: /status (Position/Play) + /queue (Titel + COVER) — Quellen-Zustand + Events
    let golrLastSig = ''; let golrHadTrack = false;
    let spSessMiss = 0;
    let spReconnectUntil = 0;
    const spQueueWatch = { lastUri: null, holdUntil: 0 };
    const golrPoll = setInterval(() => {
      try {
        const grab = (u2, cb2) => require('http').get(u2, (r2) => {
          let buf2 = '';
          r2.on('data', (d2) => (buf2 += d2));
          r2.on('end', () => { try { cb2(JSON.parse(buf2)); } catch (e2) { cb2(null); } });
        }).on('error', () => cb2(null));
        grab('http://localhost:3680/status', (jSt) => {
        grab('http://localhost:3680/queue', (jQ) => {
          try {
            const j = jSt || {};
            const qcur = (jQ && jQ.current) || {};
            const pl = j.player || j.playback || {};
            const tr = j.track || pl.track || pl.item || {};
            const name = qcur.name || tr.name || tr.track_name || '';
            const artist = qcur.artist || (tr.artist_names || []).join(', ') || tr.artist || (Array.isArray(tr.artists) ? tr.artists.map((a) => a.name).join(', ') : '') || '';
            const album = qcur.album || tr.album || (tr.album && tr.album.name) || '';
            const cover = qcur.cover || tr.imageUri || tr.image_url || tr.cover || tr.image || null;
            const durMs = qcur.duration || tr.duration || tr.durationMs || 0;
            const posMs = tr.trackTime || pl.trackTime || 0;
            const pausedNow = !!(pl.paused || (j.playback && j.playback.paused));
            const sig = [name, artist, cover || '', pausedNow ? 'p' : 'l', posMs].join('|');
            if (sig === golrLastSig) return;
            golrLastSig = sig;
            try { console.log('🎧 golr: ' + name.slice(0, 40) + ' · Cover: ' + (cover || 'KEINS').slice(0, 40) + ' · pos ' + posMs); } catch (eL) {}
            let smx; try { smx = require('./sources/sources').getInstance(); } catch (e) { return; }
            // ── SITZUNGS-WAeCHTER: die golr-Anmeldung kann nach Box-Neustarts abfallen
            // (Status: username leer) → einmalig Connect-Neustart → die Daemon-Anmeldung
            // kommt aus den gespeicherten Anmelde-Daten automatisch zurueck ──
            try {
              const sessLost = (j.username === undefined || j.username === null || j.username === '');
              if (sessLost && golrHadTrack === false) {
                spSessMiss = spSessMiss + 1;
              } else {
                spSessMiss = 0;
              }
              if (sessLost && spSessMiss >= 4 && Date.now() > spReconnectUntil) {
                spReconnectUntil = Date.now() + 180000;
                console.log('🔌 golr-Sitzung weg (kein username) — Connect-Dienst neu starten, damit die gespeicherte Anmeldung anspringt');
                require('child_process').exec('sudo -n /usr/local/bin/librebeatbox-power connect-restart', { timeout: 20000 }, (e2, so2) => {
                  console.log('🔌 Connect-Neustart: ' + String(so2 || (e2 ? e2.message : '')).slice(0, 100));
                });
              }
            } catch (eW) { /* Watcher nie zum Abbruch bringen */ }
            if (!name) {
              if (golrHadTrack) {
                golrHadTrack = false;
                smx.isPlaying = false;
                smx.currentTrack = null;
                io.emit('trackPaused', { source: 'spotify', stopped: true });
              }
              return;
            }
            golrHadTrack = true;
            if (smx.sources.local && smx.sources.local.isPlaying) smx.sources.local.stop();
            if (smx.sources.radio && smx.sources.radio.isPlaying) smx.sources.radio.stop();
            smx.currentTrack = { title: name, artist, album, cover, durationMs: durMs, source: 'spotify', positionMs: posMs };
            smx.activeSourceId = 'spotify';
            smx.isPlaying = !pausedNow;
            io.emit('trackPlaying', { track: smx.currentTrack, source: 'spotify' });
            io.emit('spPosition', { position: posMs, duration: durMs });
            // ── AUTOPLAY-ÜBERNAHME: golr fällt nach einem URI-Einzeldruck in Spotify-Autoplay
            // („similar"). Wenn wir AUF einem Warteschlangentitelstanden waren und jetzt etwas
            // FREMDES läuft, übernimmt die Warteschlange: nächster Listen-Titel ──
            try {
              const nowUri = tr.uri || qcur.uri || null;
              if (nowUri && nowUri !== spQueueWatch.lastUri && Date.now() >= spQueueWatch.holdUntil) {
                const q0 = smx.playQueue || [];
                const qi0 = Number.isInteger(smx.playQueueIndex) ? smx.playQueueIndex : -1;
                const qUri = qi0 >= 0 && qi0 < q0.length ? (q0[qi0].uri || '') : '';
                if (qUri && spQueueWatch.lastUri === qUri && nowUri !== qUri && !q0.some((x) => x.uri === nowUri)) {
                  console.log('🎵 Autoplay-Abdrift: Warteschlange übernimmt → Titel ' + (qi0 + 2) + '/' + q0.length);
                  spQueueWatch.holdUntil = Date.now() + 7000;
                  smx.playFromQueue(1);
                }
              }
              if (nowUri) spQueueWatch.lastUri = nowUri;
            } catch (e) { /* still */ }
          } catch (e) { /* Formularformen ändern sich — still */ }
          });
        });
      } catch (e) {}
    }, 2000);
    if (golrPoll.unref) golrPoll.unref();


    // SourcesManager singleton eager-load
    const SourcesManager = require('./sources/sources');
    const sourcesManager = SourcesManager.getInstance();

    let audioOutput = null;
    try {
      audioOutput = require('./audio/output');
    } catch (e) {
      console.warn('⚠️ Audio Output Layer nicht geladen:', e.message);
    }

    io.on('connection', (socket) => {
      console.log(`🔗 Client verbunden: ${socket.id}`);
      socket.emit('ui:version', uiVersion);   // Clients merken sich die Version und reloaden bei Wechsel
      socket.on('client/build', (v) => console.log('📺 Anzeige-Client: Version ' + v));

      // Initial status to the new client
      sourcesManager.whenReady().then(() => {
        socket.emit('playerStatus', {
          status: 'connected',
          app: 'LibreBeatbox',
          activeSource: sourcesManager.activeSourceId,
          isPlaying: !!sourcesManager.isPlaying,
          track: sourcesManager.currentTrack,
          volume: audioOutput ? Math.round((audioOutput.volume || 0.75) * 100) : 75,
          muted: audioOutput ? !!audioOutput.muted : false
        });

        socket.emit('sourceChanged', {
          sourceId: sourcesManager.activeSourceId,
          sourceName: sourcesManager.activeSourceId
            ? (sourcesManager.sources[sourcesManager.activeSourceId] || {}).name
            : null
        });
      });

      // ── Command handling from Pi Display / web UI ──
      socket.on('player/connect', () => {
        socket.emit('playerStatus', { status: 'connected', app: 'LibreBeatbox' });
      });

      socket.on('player/play', async () => {
        try {
          await sourcesManager.resume();
        } catch (e) { console.warn('socket play:', e.message); }
      });

      socket.on('player/pause', async () => {
        try {
          await sourcesManager.pause();
        } catch (e) { console.warn('socket pause:', e.message); }
      });

      socket.on('player/stop', () => {
        sourcesManager.stop();
      });

      socket.on('volume/set', (data) => {
        const level = Math.max(0, Math.min(100, parseInt(data && (data.level ?? data.value) || 75, 10)));
        if (audioOutput) {
          audioOutput.setVolume(level / 100, !!data.muted);
        }
        io.emit('volumeChanged', { value: level, muted: !!(data && data.muted) });
      });

      socket.on('source/switch', async (data) => {
        try {
          const sourceId = data && data.sourceId;
          const ok = await sourcesManager.setSource(sourceId);
          if (ok) {
            io.emit('sourceChanged', {
              sourceId,
              sourceName: (sourcesManager.sources[sourceId] || {}).name || sourceId
            });
          }
        } catch (e) { console.warn('socket source switch:', e.message); }
      });

      socket.on('source/switchTo', async (data) => {
        socket.emit('sourceChanged', data);
      });

      socket.on('disconnect', () => {
        console.log(`🔌 Client getrennt: ${socket.id}`);
      });
    });

    // ── Push playback state changes to all connected clients ──
    sourcesManager.on('sourceChanged', (data) => {
      io.emit('sourceChanged', { sourceId: data.id, sourceName: data.name });
    });

    // Attach state listeners to the individual sources once ready
    sourcesManager.whenReady().then(() => {
      Object.entries(sourcesManager.sources).forEach(([id, source]) => {
        if (!source || typeof source.on !== 'function') return;

        if (typeof source.on === 'function') source.on('playbackStarted', (track) => {
          io.emit('trackPlaying', { track, source: id });
          // MANAGER-SPIEGEL: direkte Quellen-Wege (z. B. Radio vom Kiosk gestartet) füllen
          // sonst den Manager nicht — Poll-UIs (PC :3007) sehen dann nichts
          try {
            sourcesManager.isPlaying = true;
            if (track && typeof track === 'object') {
              sourcesManager.currentTrack = Object.assign({}, sourcesManager.currentTrack || {}, track);
            }
          } catch (e) { /* die Brücke bricht nie */ }
        });
        source.on('playbackPaused', () => io.emit('trackPaused', { source: id }));
        source.on('playbackResumed', (track) => io.emit('trackPlaying', { track, source: id, resumed: true }));
        source.on('playbackStopped', () => {
          io.emit('trackPaused', { source: id, stopped: true });
          try { sourcesManager.isPlaying = false; } catch (e) { /* egal */ }
        });
        source.on('playbackFinished', (info) => io.emit('trackPaused', { source: id, finished: true, info }));
      });

      // Spotify-Live-State (Poll → alle Clients)
      const sp = sourcesManager.sources.spotify;
      if (sp && typeof sp.on === 'function') {
        sp.on('spotifyState', (st) => io.emit('spotifyState', st));
      }

      console.log('✅ Playback-Events an WebSocket-Clients verbunden');
    });
  } catch (e) {
    console.warn('⚠️ Socket.IO nicht verfügbar:', e.message);
  }

  // Home Assistant integration (MQTT) - optional, fails gracefully
  let ha = null;
  try {
    console.log('BOOT: vor Home-Assistant');
    const HomeAssistantIntegration = require('./homeassistant/index');
    if (typeof HomeAssistantIntegration === 'function') {
      ha = new HomeAssistantIntegration({
        hostname: process.env.MQTT_HOST || 'homeassistant.local',
        port: parseInt(process.env.MQTT_PORT || '1883', 10)
      });
    }
  } catch (e) {
    console.warn('⚠️ Home Assistant Integration nicht geladen:', e.message);
  }

  // Eagerly initialize audio sources so the singleton is warm before requests arrive
  try {
    const SourcesManager = require('./sources/sources');
    const sourcesManager = SourcesManager.getInstance();
    sourcesManager.whenReady().then(() => {
      console.log('✅ Audio-Quellen initialisiert:', Object.keys(sourcesManager.sources).join(', '));
    });
  } catch (e) {
    console.warn('⚠️ Quellen-Initialisierung fehlgeschlagen:', e.message);
  }

  console.log('BOOT: vor server.listen');
  server.listen(PORT, () => {
    console.log('');
    console.log('🎵 LibreBeatbox v1.0.0');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`✅ Server läuft auf http://localhost:${PORT}`);
    console.log(`📡 API verfügbar unter http://localhost:${PORT}/api/status`);
    console.log('');
  });

  // Safety net: never let an async watcher/HB error kill the server
  process.on('uncaughtException', (err) => {
    console.error('⚠️ Uncaught Exception (Server läuft weiter):', err.message);
  });
  process.on('unhandledRejection', (err) => {
    console.error('⚠️ Unhandled Rejection (Server läuft weiter):', err && err.message ? err.message : err);
  });

  // Graceful shutdown
  process.on('SIGINT', () => {
    console.log('\n⏹️ LibreBeatbox wird beendet...');
    server.close(() => process.exit(0));
  });
}
