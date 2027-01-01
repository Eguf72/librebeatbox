/**
 * Streaming/Spotify API Routes
 * OAuth2 (PKCE) Login, Bibliothek, Suche & Playback-Steuerung
 */

const express = require('express');
const router = express.Router();

// Singleton SourcesManager → Spotify-Quelle
const SourcesManager = require('../sources/sources');
let sourcesInstance = null;

function getSpotify() {
  if (!sourcesInstance) sourcesInstance = SourcesManager.getInstance();
  const sp = sourcesInstance.sources.spotify;
  if (!sp) throw new Error('Spotify-Quelle nicht verfügbar');
  return sp;
}

function sendErr(res, error, code = 500) {
  res.status(code).json({ status: 'error', message: error.message || String(error) });
}

/* GET /api/streaming – Status (verbunden? Premium? Client-ID gesetzt?) */
router.get('/', async (req, res) => {
  try {
    const sp = getSpotify();
    res.json({ status: 'success', ...(await sp.status()) });
  } catch (error) {
    sendErr(res, error);
  }
});

// GET /api/streaming/devices — Gerätekonto des Kontos (mit Box-Badge)
router.get('/devices', async (req, res) => {
  try {
    const sp = getSpotify();
    const devices = await sp.devices();
    const box = devices.find((d) => (d.name || '').toLowerCase().includes('librebeatbox'));
    res.json({
      status: 'success',
      devices: devices.map((d) => ({ ...d, isBox: (d.name || '').toLowerCase().includes('librebeatbox') })),
      boxBound: !!box,
      hint: box ? '' : 'LibreBeatbox Speaker nicht gebunden — Spotify-App öffnen (Handy/PC) → Geräte → «LibreBeatbox Speaker» antippen und kurz laufen lassen. Danach ist die Box dauerhaft als Gerät angemeldet.',
    });
  } catch (error) { sendErr(res, error); }
});

/* GET /api/streaming/spotify/login – OAuth-Flow starten (Redirect) */
router.get('/spotify/login', (req, res) => {
  try {
    const sp = getSpotify();
    // Redirect = die VOLLSTÄNDIGE Box-Adresse des anfragenden Geräts (PC → Box-IP:3000, Display → Loopback):
    // der Callback landet dann überall automatisch auf der Box — kein URL-Kopieren mehr
    // Die Host-Abgeleitung hat VORRANG (SPOTIFY_REDIRECT_URI dient nur als Rückfall in redirectForHost)
    const url = sp.getLoginUrl();
    if (!url) {
      return res.status(503).send(
        '<meta charset="utf-8"><body style="font-family:sans-serif;background:#12121f;color:#eef0f7;display:flex;align-items:center;justify-content:center;height:100vh"><div style="text-align:center"><h2>⚠️ Spotify-Client-ID fehlt</h2><p>Bitte <code>SPOTIFY_CLIENT_ID</code> (und optional <code>SPOTIFY_REDIRECT_URI</code>) in <code>/opt/librebeatbox/.env</code> setzen.</p><p><a style="color:#7a47ef" href="/">← zurück</a></p></div></body>'
      );
    }
    res.redirect(url);
  } catch (error) {
    sendErr(res, error);
  }
});

/* GET /api/streaming/spotify/callback – Spotify ruft uns zurück */
router.get('/spotify/callback', async (req, res) => {
  try {
    const sp = getSpotify();
    if (req.query.error) {
      return res.status(400).send(`<meta charset="utf-8"><script>fetch("/api/config/osk",{method:"POST",headers:{"Content-Type":"application/json"},body:'{"on":false}'})</script><body style="font-family:sans-serif;background:#12121f;color:#ff8fa6;display:flex;align-items:center;justify-content:center;height:100vh"><div>Spotify-Login abgelehnt: ${req.query.error}<br><a style="color:#7a47ef" href="/">← zurück</a></div></body>`);
    }
    await sp.completeLogin(req.query.code, req.query.state);
    // Zurück zur App (+ Flag für Toast)
    res.redirect('/?spotify=connected');
  } catch (error) {
    res.status(500).send(
      `<meta charset="utf-8"><script>fetch("/api/config/osk",{method:"POST",headers:{"Content-Type":"application/json"},body:'{"on":false}'})</script><body style="font-family:sans-serif;background:#12121f;color:#ffbfc9;display:flex;align-items:center;justify-content:center;height:100vh"><div>Login fehlgeschlagen: ${error.message}<br><a style="color:#7a47ef" href="/">← erneut versuchen</a></div></body>`
    );
  }
});

/* GET /api/streaming/spotify/manual – Login-Redirect manuell vollenden:
 * Falls der Spotify-Redirect auf 127.0.0.1 beim PC landet (Seite nicht erreichbar),
 * die FULL-URL kopieren und den QUERY-Teil (code=…&state=…) hier anfügen.
 * Beispiel: curl "http://<PI>:3000/api/streaming/spotify/manual?code=ABC&state=DEF"
 */
router.get('/spotify/manual', async (req, res) => {
  try {
    const sp = getSpotify();
    await sp.completeLogin(req.query.code, req.query.state);
    res.json({ status: 'success', user: sp.status().user, premium: sp.status().premium });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

/* GET /api/streaming/spotify/logout – Verbindung trennen */
router.get('/spotify/logout', async (req, res) => {
  try {
    await getSpotify().disconnect();
    res.json({ status: 'success' });
  } catch (error) {
    sendErr(res, error);
  }
});

/* ── Bibliothek ── */
router.get('/playlists', async (req, res) => {
  // GOLR-Interne Bibliothek ZUERST (Kopplung reicht — kein OAuth noetig)
  try {
    const g = await getSpotify().golrLibrary('playlists');
    const its = ((g && (g.items || g.playlists)) || []);
    if (its.length) {
      const pls = its.map((p) => ({
        id: String(p.uri || p.id || '').replace(/.*:/, '') || '',
        name: p.name || 'Playlist',
        tracks: p.track_count || p.tracks || p.length || 0,
        image: p.cover_url || p.image || p.favicon || null,
        uri: p.uri || '',
      }));
      const good = pls.filter((p) => (p.tracks || 0) > 0);
      return res.json({ status: 'success', playlists: good, source: 'golr' });
    }
  } catch (e) { /* Web-API-Rueckfall */ }
  try { res.json({ status: 'success', playlists: await getSpotify().myPlaylists() }); }
  catch (error) { sendErr(res, error); }
});

router.get('/playlists/:id/tracks', async (req, res) => {
  // GOLR: Playlist-Inhalt über Kontext (intern)
  try {
    const sp = getSpotify();
    const d = await sp.golrContextTracks('spotify:playlist:' + String(req.params.id).replace(/.*:/, ''), 8000);
    if (d && (d.tracks || []).some((e) => e.track)) {
      const tr = d.tracks.filter((e) => e.track).map((e) => {
        const tk = e.track;
        return { uri: tk.uri, name: tk.name, artist: (tk.artist_names || []).join(', '), album: tk.album_name || '', cover: tk.album_cover_url || null, duration: Math.round((tk.duration || 0) / 1000) };
      });
      return res.json({ status: 'success', tracks: tr, source: 'golr' });
    }
  } catch (e) { /* Webschnittstellen-Rückfall */ }
  try { res.json({ status: 'success', tracks: await getSpotify().playlistTracks(req.params.id) }); }
  catch (error) { sendErr(res, error); }
});

router.get('/liked', async (req, res) => {
  // GOLR: gelikte Songs = die Sammlung spotify:collection:tracks (intern) — 25 s Enumerationsfenster:
  try {
    const sp = getSpotify();
    const d = await sp.golrContextTracks('spotify:collection:tracks', 60000);   // erste Enumeration darf dauern
    if (d && (d.tracks || []).some((e) => e.track)) {
      const tr = d.tracks.filter((e) => e.track).map((e) => {
        const tk = e.track;
        return { uri: tk.uri, name: tk.name, artist: (tk.artist_names || []).join(', '), album: tk.album_name || '', cover: tk.album_cover_url || null, duration: Math.round((tk.duration || 0) / 1000) };
      });
      return res.json({ status: 'success', tracks: tr, source: 'golr' });
    }
  } catch (e) { /* Webschnittstellen-Rueckfall */ }
  try { res.json({ status: 'success', tracks: await getSpotify().myLiked() }); }
  catch (e) { res.json({ status: 'success', tracks: [], hint: '⏳ Gelikte werden aufgebaut — die Ansicht in ~30 s erneut öffnen (internes Verfahren ✓)' }); }
});

/* ── Erweiterte Kategorien ── */
router.get('/recently-played', async (req, res) => {
  res.json({ status: 'success', items: [], hint: 'Feb-2026: „Zuletzt gespielt" ist öffentlich nicht mehr lesbar — Charts · Playlists · Alben · Gelikte laufen über die interne Kopplung ✓' });
});

router.get('/top-tracks', async (req, res) => {
  res.json({ status: 'success', tracks: [], hint: 'Feb-2026: die persönlichen Top-Titel sind öffentlich nicht mehr lesbar — nutze Charts & Automatik ✓' });
});


router.get('/albums', async (req, res) => {
  // GOLR-Interne Bibliothek zuerst (Kopplung reicht)
  try {
    const g = await getSpotify().golrLibrary('albums');
    const its = ((g && (g.items || g.albums)) || []);
    const norm = its.map((a) => ({
      id: String(a.uri || a.id || '').replace(/.*:/, ''),
      name: a.name || 'Album',
      image: a.cover_url || a.image || a.favicon || null,
      artist: (a.artist_names || [])[0] || a.artist || '',
      tracks: a.track_count || a.tracks || 0,
    }));
    if (norm.length) return res.json({ status: 'success', albums: norm, source: 'golr' });
  } catch (e) { /* Web-API-Rueckfall */ }
  try { res.json({ status: 'success', albums: await getSpotify().mySavedAlbums() }); }
  catch (error) { sendErr(res, error); }
});

router.get('/albums/:id/tracks', async (req, res) => {
  // GOLR ERST: die Album-Titelliste enumeriert der Daemon selbst (context/tracks) — ohne Web-Anmeldung
  try {
    const sp = getSpotify();
    const albUri = 'spotify:album:' + String(req.params.id).replace(/.*:/, '');
    const d = await sp.golrContextTracks(albUri, 30000);
    if (d && (d.tracks || []).some((e) => e.track)) {
      const tr = d.tracks.filter((e) => e.track).map((e) => {
        const tk = e.track;
        return { uri: tk.uri, name: tk.name, artist: (tk.artist_names || []).join(', '), album: tk.album_name || '', cover: tk.album_cover_url || null, duration: Math.round((tk.duration || 0) / 1000) };
      });
      if (tr.length) return res.json({ status: 'success', tracks: tr, contextUri: albUri, source: 'golr' });
    }
  } catch (e) { /* Web-Rückfall */ }
  try { res.json({ status: 'success', tracks: await getSpotify().albumTracks(req.params.id) }); }
  catch (error) { sendErr(res, error); }
});


router.get('/audiobooks', async (req, res) => {
  const items = [];
  let favSource = null, needLogin = false;
  const dbg = { audiobooks: 0, shows: 0 };
  // ① FAVORITEN (gespeicherte Hörbücher ODER Show-Typen des Kontos):
  try {
    let favs = [];
    try {
      favs = await getSpotify().myAudiobooks(50);
      dbg.audiobooks = (favs || []).length;
      if (dbg.audiobooks) favSource = 'web-favoriten';
    } catch (e0) { dbg.audiobooks = 'ERR ' + String((e0 && e0.message) || e0).slice(0, 60); }
    if (!dbg.audiobooks) {
      try {
        const sh = await getSpotify().myShows(50);
        dbg.shows = (sh || []).length;
        if (dbg.shows) { favSource = 'web-favoriten-shows'; favs = sh; }
      } catch (e1) { dbg.shows = 'ERR ' + String((e1 && e1.message) || e1).slice(0, 60); }
    }
    for (const a of favs || []) {
      items.push({ name: a.name || '', publisher: a.album || '', artist: a.artist || '', image: a.cover || null, uri: a.uri || '', id: String(a.id || a.uri || '').replace(/.*:/, ''), favorite: true });
    }
  } catch (e) { needLogin = true; }
  // ② INTERNE SUCHE (golr — immer da, ohne Web-Anmeldung):
  try {
    const q0 = String(req.query.q || 'hoerbuch');
    const st = await fetch('http://localhost:3680/search/shows?q=' + encodeURIComponent(q0) + '&limit=40', { signal: AbortSignal.timeout(12000) });
    if (st.ok) {
      const j = await st.json();
      for (const b of (j && j.items) || []) {
        const bId = String(b.uri || '').replace(/.*:/, '');
        if (items.some((x) => String(x.id) === bId)) continue;
        items.push({ name: b.name || '', publisher: b.publisher || '', image: b.image_url || b.favicon || null, uri: b.uri || '', id: bId });
      }
    }
  } catch (e) { /* interne Suche daneben — Favoriten können allein stehen */ }
  let hint = null;
  if (!items.length) hint = 'Hörbücher: Suchbegriff in der Ansicht eingeben (interne Suche ✓)';
  if (needLogin) hint = (hint ? hint + ' · ' : '') + 'Deine Favoriten erscheinen oben, sobald die Web-Anmeldung einmal durchgelaufen ist (⚙ Spotify → „Mit Spotify verbinden")';
  res.json({ status: 'success', audiobooks: items, source: favSource ? favSource + '+golr' : 'golr-suche', dbg, hint });
});
router.get('/audiobooks/:id/chapters', async (req, res) => {
  // GOLR ERST: die Kapitel enumeriert die interne Fassung (context/tracks) — ohne Web-Anmeldung
  try {
    const sp = getSpotify();
    const d = await sp.golrContextTracks('spotify:show:' + String(req.params.id).replace(/.*:/, ''), 25000);
    if (d && (d.tracks || []).some((e) => e.track)) {
      const tr = d.tracks.filter((e) => e.track).map((e) => {
        const tk = e.track;
        return { uri: tk.uri, name: tk.name, artist: (tk.artist_names || []).join(', '), album: tk.album_name || '', cover: tk.album_cover_url || null, duration: Math.round((tk.duration || 0) / 1000) };
      });
      if (tr.length) return res.json({ status: 'success', tracks: tr, source: 'golr' });
    }
  } catch (e) { /* Web-Rückfall */ }
  try { res.json({ status: 'success', tracks: await getSpotify().audiobookChapters(req.params.id) }); }
  catch (error) { sendErr(res, error); }
});

router.get('/queue', async (req, res) => {
  try { res.json({ status: 'success', ...(await getSpotify().myQueue()) }); }
  catch (error) { sendErr(res, error); }
});

router.post('/shuffle', async (req, res) => {
  try { await getSpotify().shuffle(req.body && !!req.body.on); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

router.get('/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ status: 'success', tracks: [] });
    const type = String(req.query.type || 'track');
    const limit = Math.min(50, parseInt(req.query.limit, 10) || 30);
    res.json({ status: 'success', tracks: await getSpotify().search(q, { type, limit }) });
  } catch (error) { sendErr(res, error); }
});

router.get('/artists', async (req, res) => {
  // GOLR: die Interpreten der Bibliothek (intern, ohne Web-Anmeldung)
  try {
    const g = await getSpotify().golrLibrary('artists');
    const its = ((g && (g.items || g.artists)) || []);
    const mapped = its.map((x) => ({ id: String(x.uri || x.id || '').replace(/.*:/, ''), name: x.name || '', artist: (x.artist_names || [])[0] || '', image: x.image_url || x.image || null }));
    if (mapped.length) return res.json({ status: 'success', artists: mapped, source: 'golr' });
  } catch (e) { /* Rückfall */ }
  return res.json({ status: 'success', artists: [], hint: 'Interpreten: die interne Bibliothek listet sie — beim ersten Aufruf baut sie sich auf' });
});
router.get('/artists/:id/tracks', async (req, res) => {
  // GOLR: die Titel des Interpreten über den Artist-Kontext (intern)
  try {
    const sp = getSpotify();
    const artUri = 'spotify:artist:' + String(req.params.id).replace(/.*:/, '');
    const d = await sp.golrContextTracks(artUri, 30000);
    if (d && (d.tracks || []).some((e) => e.track)) {
      const tr = d.tracks.filter((e) => e.track).map((e) => {
        const tk = e.track;
        return { uri: tk.uri, name: tk.name, artist: (tk.artist_names || []).join(', '), album: tk.album_name || '', cover: tk.album_cover_url || null, duration: Math.round((tk.duration || 0) / 1000) };
      });
      if (tr.length) return res.json({ status: 'success', tracks: tr, contextUri: artUri, source: 'golr' });
    }
  } catch (e) { /* kein Web-Rückfall nötig */ }
  return res.json({ status: 'success', tracks: [], hint: 'Titel des Interpreten werden aufgebaut — erneut antippen' });
});

/* ── Playback-Steuerung ── */
router.get('/devices', async (req, res) => {
  try { res.json({ status: 'success', devices: await getSpotify().devices() }); }
  catch (error) { sendErr(res, error); }
});

router.get('/playback', async (req, res) => {
  try { res.json({ status: 'success', current: await getSpotify().current() }); }
  catch (error) { sendErr(res, error); }
});

router.post('/transfer', async (req, res) => {
  try { await getSpotify().transfer(req.body.deviceId); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

router.post('/play', async (req, res) => {
  try {
    // EIN-PLAYER-REGEL: lokale/radio-Quellen stoppen, bevor Spotify-Connect spielt
    try {
      const sourcesMgr = require('../sources/sources').getInstance();
      if (sourcesMgr.sources.local && sourcesMgr.sources.local.isPlaying) sourcesMgr.sources.local.stop();
      if (sourcesMgr.sources.radio && sourcesMgr.sources.radio.isPlaying) sourcesMgr.sources.radio.stop();
    } catch (e) { /* robust */ }
    // SERVER-WARTESCHLANGESCHUTZ mitgeben (Chartlisten/Playlists → Titelsprung funktioniert überall)
    try {
      const sourcesMgr0 = require('../sources/sources').getInstance();
      if (Array.isArray(req.body.queue)) sourcesMgr0.setPlayQueue(req.body.queue, parseInt(req.body.queueIndex, 10) || 0);
    } catch (e) { /* robust */ }
    await getSpotify().play({
      uri: req.body.uri,
      playlistId: req.body.playlistId,
      albumId: req.body.albumId,
      contextUri: req.body.contextUri,
      deviceId: req.body.deviceId,
      positionMs: parseInt(req.body.positionMs, 10) || 0,
    });
    res.json({ status: 'success' });
  } catch (error) { sendErr(res, error); }
});

router.post('/pause', async (req, res) => {
  try { await getSpotify().pause(); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

router.post('/resume', async (req, res) => {
  try { await getSpotify().resume(); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

router.post('/next', async (req, res) => {
  try { await getSpotify().next(); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

router.post('/previous', async (req, res) => {
  try { await getSpotify().previous(); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

router.post('/seek', async (req, res) => {
  try { await getSpotify().seek(parseInt(req.body.ms, 10) || 0); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

const COVER_CACHE = new Map();

router.post('/queue-set', async (req, res) => {
  try {
    const sourcesMgr = require('../sources/sources').getInstance();
    sourcesMgr.setPlayQueue(req.body.queue, Number.isInteger(req.body.queueIndex) ? req.body.queueIndex : parseInt(req.body.queueIndex, 10) || 0);
    res.json({ status: 'success', queue: sourcesMgr.playQueue, queueIndex: sourcesMgr.playQueueIndex });
  } catch (error) { sendErr(res, error); }
});

router.post('/queue-add', async (req, res) => {
  try {
    const uri = String(req.body.uri || '');
    if (!uri) return res.status(400).json({ status: 'error', message: 'uri nötig' });
    await getSpotify().queueAdd(uri);
    res.json({ status: 'success' });
  } catch (error) { sendErr(res, error); }
});

router.post('/volume', async (req, res) => {
  try { await getSpotify().volume(parseInt(req.body.v, 10) || 0); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

/* ══════════════ CHARTS & AUTOMATISCHES (Punkt 1) ══════════════ */
const CH_CACHE = new Map();        // key → { ts, payload }

// ── golr-DIRECT-PROXY (localhost-Ziel auf der Box) — Kontextlisten/Suche/Token ohne Web-API-Budget ──
router.use('/golr', async (req, res) => {
  try {
    const r0 = await fetch('http://localhost:3680' + req.url, {
      method: req.method,
      headers: { 'Content-Type': 'application/json' },
      body: (req.method === 'GET') ? undefined : JSON.stringify(req.body || {}),
    });
    if (r0.status === 204) return res.json({ status: 'success', empty: true });
    const t0 = await r0.text();
    res.status(r0.status).type('json').send(t0 || '{}');
  } catch (e) { sendErr(res, e); }
});

// POST /speaker-token — Web-Features über den GEPAAARTEN Speaker aktivieren (der einfache Weg)
router.post('/speaker-token', async (req, res) => {
  try {
    const st = await getSpotify()._maybeSpeakerToken();
    if (!st) return res.json({ status: 'error', message: 'Speaker nicht gekoppelt — erst den Code auf spotify.com/pair eintragen' });
    getSpotify()._speakerMode = true;
    const base = await getSpotify().status();
    res.json({ status: 'success', speaker: true, connected: !!(base && base.connected), message: 'Web-Features über den Speaker aktiv ✓ — kein Spotify-Login nötig' });
  } catch (error) { sendErr(res, error); }
});
const CH_TTL = 12 * 60 * 60 * 1000;  // 12 Stunden — die Suchbudget-Quelle schützen

/* ── Lokaler NAS-Treffer für Chart-Titel ohne Spotify-URI (Feb-2026-Suchbudget) —
   die Zeile bleibt damit IMMER abspielbar, wenn die Musik in der eigenen Bibliothek liegt ── */const LOCAL_MATCH0 = (name, artist) => {
  try {
    const ml0 = musicLibrary || ((ml0 = null), require('../library').musicLibrary);
    if (!ml0 || !ml0.queryTracks) return null;
    const n0 = String(name || '').toLowerCase().trim();
    if (!n0) return null;
    const pool0 = ((ml0.queryTracks({ q: String(name || '').slice(0, 30), limit: 80 }) || {}).tracks) || [];
    let best0 = null, sBest0 = 0;
    for (const t0 of pool0) {
      const tn0 = String(t0.name || '').toLowerCase().trim();
      const ta0 = String(t0.artist || '').toLowerCase().trim();
      if (!tn0) continue;
      let s0 = 0;
      if (tn0 === n0) s0 = 100;
      else if ((tn0.includes(n0.slice(0, 18)) || n0.includes(tn0.slice(0, 18)))) s0 = 60;
      if (!s0) continue;
      const a0 = String(artist || '').toLowerCase().trim();
      if (a0) {
        if (ta0 === a0) s0 += 40;
        else if (ta0 && a0 && (ta0.includes(a0.split(' ')[0]) || a0.includes(ta0.split(' ')[0]))) s0 += 25;
        else s0 -= 10;
      }
      if (s0 > sBest0) { sBest0 = s0; best0 = t0; }
    }
    if (!best0 || sBest0 < 60) return null;
    return { path: best0.path, name: best0.name || name, artist: best0.artist || artist, album: best0.album || '', cover: best0.cover || null, duration: best0.durationSec || 0 };
  } catch (e) { return null; }
};

/* ── Chart-Cache PERSISTENT: Mappings überleben Service-Neustarts (nie wieder verbrennen!) ── */
const CH_FS0 = require('fs'), CH_PATH0 = require('path');
const CH_FILE0 = CH_PATH0.join(__dirname, '..', '..', 'data', 'charts-cache.json');
try {
  const j0 = JSON.parse(CH_FS0.readFileSync(CH_FILE0, 'utf8'));
  for (const [k0, v0] of Object.entries(j0 || {})) { if (v0 && typeof v0 === 'object' && v0.ts) CH_CACHE.set(k0, v0); }
  console.log('📦 Chart-Cache geladen: ' + CH_CACHE.size + ' Einträge');
} catch (e) { /* erster Start — noch keine Datei */ }
const chSet0 = (k0, v0) => {
  CH_CACHE.set(k0, v0);
  try {
    clearTimeout(chSet0._t0);
    chSet0._t0 = setTimeout(() => { try { CH_FS0.writeFileSync(CH_FILE0, JSON.stringify(Object.fromEntries(CH_CACHE))); } catch (e) { /* egal */ } }, 2000);
  } catch (e) { /* egal */ }
};

const musicLibrary = (() => { try { return require('../library').musicLibrary; } catch (e) { return null; } })();
function topLibraryGenres(n = 3) {
  try {
    const counts = new Map();
    ((musicLibrary && musicLibrary.db && musicLibrary.db.tracks) || []).forEach((t) => {
      (t.genres || []).forEach((g) => { if (g) counts.set(g, (counts.get(g) || 0) + 1); });
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([g]) => g);
  } catch (e) { return []; }
}

// Spotify-Chartlisten (Namen sind Spotify-Katalogbezeichnungen — Auflösung per Suche+Owner-Check)
router.get('/charts/cover-lookup', async (req, res) => {
  const name = String(req.query.name || '').slice(0, 120);
  const artist = String(req.query.artist || '').slice(0, 120);
  const key = (name + '|' + artist).toLowerCase();
  if (!name) return res.status(400).json({ status: 'error', message: 'name nötig' });
  if (COVER_CACHE.has(key)) return res.json({ status: 'success', cover: COVER_CACHE.get(key) });
  try {
    const m = await getSpotify().search(`track:"${name}" artist:"${artist}"`, { type: 'track', limit: 1 });
    const cover = (m && m[0] && m[0].cover) || null;
    COVER_CACHE.set(key, cover);
    console.log('🖼️ Cover-Lookup: «' + name.slice(0, 40) + '» → ' + (cover ? 'Cover ✓' : 'KEINS'));
    res.json({ status: 'success', cover });
  } catch (error) {
    console.log('🖼️ Cover-Lookup FEHLER: ' + String(error.message).slice(0, 120));
    sendErr(res, error);
  }
});
const CHART_KEYS = {
  'top20-de':     { list: 'Top 50 - Deutschland', limit: 20, title: 'Weekly Singles Charts DE (Top 20)' },
  'top20-global': { list: 'Top 50 - Global', limit: 20, title: 'Weekly Singles Charts Global (Top 20)' },
  'top50-de':     { list: 'Top 50 - Deutschland', limit: 50, title: 'Top 50 – Deutschland' },
  'viral50-global': { list: 'Viral 50 - Global', limit: 50, title: 'Viral 50 – Global' },
  'viral50-de':     { list: 'Viral 50 - Deutschland', limit: 50, title: 'Viral 50 – Deutschland' },
};

// ENTDECKUNGEN: Empfehlungen mit Genren aus der lokal-Bibliothek (Top-3)
// Feb-2026-tolerant: /recommendations kann leer/entfernt sein → eigener Katalog als Fallback
router.get('/charts/discover', async (req, res) => {
  const errs = [];
  try {
    const seeds0 = topLibraryGenres(3).join(',') || 'pop';
    let tracks = null; let fellBack = false;
    try {
      tracks = await getSpotify().recommendations(seeds0.split(','), { limit: 25 });
      if (!tracks || !tracks.length) throw new Error('leer');
    } catch (e) { errs.push('rec: ' + String(e.message).slice(0, 120)); }
    if (!tracks || !tracks.length) {
      try {
        const g0 = seeds0.split(',')[0];
        const d = musicLibrary ? (musicLibrary.queryTracks ? musicLibrary.queryTracks({ genre: g0, limit: 25 }) : null) : null;
        tracks = ((d && d.tracks) || []).map((t) => ({
          local: true, path: t.path, name: t.name || t.title || '', artist: t.artist || '',
          album: t.album || '', cover: t.cover || null, duration: t.durationSec || 0,
        }));
        fellBack = tracks.length > 0;
      } catch (e2) { errs.push('lokal: ' + String(e2.message).slice(0, 120)); }
    }
    const title0 = 'Entdeckungen' + (fellBack ? ' · lokal' : '');
    const payload = { status: 'success', title: title0, tracks: tracks || [], stand: new Date().toISOString(), errs, fellBack: !!fellBack };
    chSet0('chart:discover', { ts: Date.now(), payload });
    res.json(payload);
  } catch (error) { sendErr(res, error); }
});

// ALBUM-TRACKS: Apple-RSS-Chart-Album → über TRACK-SUCHE (Feb-2026-frei) anspielbar
router.get('/charts/album-tracks', async (req, res) => {
  try {
    const name = String(req.query.name || ''), artist = String(req.query.artist || '');
    if (!name) return res.status(400).json({ status: 'error', message: 'album name nötig' });
    const ck0 = 'chart:albtracks:' + name;
    const c0 = CH_CACHE.get(ck0);
    if (c0 && Date.now() - c0.ts < 86400000 && Array.isArray(c0.payload) && c0.payload.length) {
      return res.json({ status: 'success', name, artist, tracks: (c0.payload && c0.payload.tracks) || c0.payload, contextUri: (c0.payload && c0.payload.contextUri) || null, cached: true });
    }
    const q = (artist ? (artist + ' ') : '') + ('"' + name + '"');
    // INTERNE SUCHE → ALBUM-URI → /context/tracks: die VOLLSTÄNDIGE Titelliste (kein Zehner-Deckel)
    try {
      const hits = await getSpotify().golrSearch({ q, limit: 5 });
      const hit0 = ((hits && hits.items) || []).find((x) => x.album_uri) || ((hits && hits.items) || [])[0] || null;
      if (hit0 && hit0.album_uri) {
        const ctx = await getSpotify().golrContextTracks(hit0.album_uri, 8000);
        if (ctx && (ctx.tracks || []).some((e) => e.track)) {
          const tRows = ctx.tracks.filter((e) => e.track).map((e, i) => {
            const tk = e.track;
            return { pos: i + 1, name: tk.name, artist: (tk.artist_names || []).join(', '), album: tk.album_name || '', cover: tk.album_cover_url || null, uri: tk.uri, path: null, duration: Math.round((tk.duration || 0) / 1000) };
          });
          const payload = { status: 'success', name, artist, tracks: tRows, contextUri: hit0.album_uri };
          chSet0(ck0, { ts: Date.now(), payload });
          return res.json(payload);
        }
      }
    } catch (gErr) { /* weiter mit dem Such-Weg */ }
    const m = await getSpotify().search(q, { type: 'track', limit: 10 });
    // Album-GLEICHHEIT vorzuziehen: „enthält WIR“ holt Verwandtes (Live/Remake) in die Liste
    const n0 = String(name || '').trim().toLowerCase();
    let tracks = m.filter((t) => t && t.uri && String((t.album || '').trim().toLowerCase()) === n0);
    if (!tracks.length) tracks = m.filter((t) => t && t.uri && ((t.album || '').toLowerCase().includes(n0.slice(0, 8))));
    if (tracks.length) chSet0(ck0, { ts: Date.now(), payload: tracks });
    res.json({ status: 'success', name, artist, tracks });
  } catch (error) { sendErr(res, error); }
});

// (Duplikat-CHART_KEYS entfernt)


router.get('/charts/:key', async (req, res) => {
  const key = req.params.key;
  const def = CHART_KEYS[key];
  if (!def) return res.status(404).json({ status: 'error', message: 'Unbekannte Chartliste: ' + key });
  const cacheKey = 'chart:' + key;
  const c = CH_CACHE.get(cacheKey);
  if (c && Date.now() - c.ts < CH_TTL) return res.json({ status: 'success', ...c.payload });
  try {
    const out = await getSpotify().chartTracks(def.list, def.limit);
    const payload = { title: def.title, playlistId: out.playlistId, listName: out.name, tracks: out.tracks, stand: new Date().toISOString(), diag: (getSpotify()._lastPlaylistDiag && getSpotify()._lastPlaylistDiag.id === out.playlistId) ? getSpotify()._lastPlaylistDiag : null };
    chSet0(cacheKey, { ts: Date.now(), payload });
    res.json({ status: 'success', ...payload });
  } catch (error) {
    if (c) return res.json({ status: 'success', ...c.payload, stale: true });   // Fallback: altes Material bei Ausfällen
    sendErr(res, error);
  }
});

// Wochen-Alben-Charts (Apple-RSS — ohne Account, mit Cover); land=de|global
router.get('/charts-albums-week', async (req, res) => {
  const country = (req.query.country === 'global') ? 'us' : (req.query.country || 'de');
  const limit = Math.min(50, parseInt(req.query.limit, 10) || 10);
  const cacheKey = 'albweek:' + country + ':' + limit;
  const c = CH_CACHE.get(cacheKey);
  if (c && Date.now() - c.ts < CH_TTL) return res.json({ status: 'success', ...c.payload });
  try {
    const { exec } = require('child_process');
    const url = 'https://rss.marketingtools.apple.com/api/v2/' +
      (country === 'us' ? 'us' : country.toLowerCase()) + '/music/most-played/' + limit + '/albums.json';
    const body = await new Promise((ok, fail) => {
      require('https').get(url, (r) => {
        if (r.statusCode !== 200) return fail(new Error('RSS HTTP ' + r.statusCode));
        let buf = '';
        r.on('data', (d) => (buf += d));
        r.on('end', () => ok(buf));
      }).on('error', fail);
    });
    const j = JSON.parse(body);
    const albums = (j.feed && j.feed.results || []).slice(0, limit).map((r, i) => ({
      pos: i + 1, name: r.name || '', artist: r.artistName || '', cover: ((r.artwork && r.artwork.url) || String(r.artworkUrl100 || '').replace('100x100', '500x500') || null),
      storeUrl: r.url || null,
    }));
    const payload = { title: 'Weekly Albums Charts (' + (country === 'us' ? 'Global' : 'DE') + ', Top ' + limit + ')', albums, stand: (j.feed && j.feed.updated || {}).label || new Date().toISOString() };
    chSet0(cacheKey, { ts: Date.now(), payload });
    res.json({ status: 'success', ...payload });
  } catch (error) {
    if (c) return res.json({ status: 'success', ...c.payload, stale: true });
    sendErr(res, error);
  }
});

// WOCHEN-SINGLES (Apple-RSS „Meistgespielt“) → auf Spotify TRACKS gemappt (Suche), anspielbar
router.get('/charts-songs-week', async (req, res) => {
  const country = (req.query.country === 'global') ? 'us' : (req.query.country || 'de');
  const limit = Math.min(50, parseInt(req.query.limit, 10) || 20);
  const cacheKey = 'songsweek:' + country + ':' + limit;
  const c = CH_CACHE.get(cacheKey);
  if (c) {
    const ttl0 = (c.payload && c.payload.partial) ? (30 * 60 * 1000) : CH_TTL;   // Teillisten (Suchbudget zu) früher neu versuchen
    if (Date.now() - c.ts < ttl0) return res.json({ status: 'success', ...c.payload });
  }
  try {
    const url = 'https://rss.marketingtools.apple.com/api/v2/' +
      (country === 'us' ? 'us' : country.toLowerCase()) + '/music/most-played/' + limit + '/songs.json';
    const body = await new Promise((ok, fail) => {
      require('https').get(url, (r) => {
        if (r.statusCode !== 200) return fail(new Error('RSS HTTP ' + r.statusCode));
        let buf = '';
        r.on('data', (d) => (buf += d));
        r.on('end', () => ok(buf));
      }).on('error', fail);
    });
    const j = JSON.parse(body);
    const sp = getSpotify();
    const songs = (j.feed && j.feed.results || []).slice(0, limit).map((r, i) => ({
      pos: i + 1, name: r.name || '', artist: r.artistName || '', album: r.albumName || '',
      cover: ((r.artwork && r.artwork.url) || String(r.artworkUrl100 || '').replace('100x100', '500x500') || null),
    }));
    // Jeder Apple-Song → Spotify-Track per Suche (Feb-2026: Suchen bleiben frei ✓)
    const tracks = [];
    let broke0 = false;
    for (const s of songs) {
      if ((sp._searchCooldownUntil || 0) > Date.now()) { broke0 = true; break; }   // Budget zu — nicht weiterabwerfen
      try {
        await new Promise((r0) => setTimeout(r0, 4000));               // 4 s Abstand
        const m = await sp.search(`track:"${s.name}" artist:"${s.artist}"`, { type: 'track', limit: 1 });
        const t = m[0] || null;
        tracks.push(t ? {
          uri: t.uri, name: t.name, artist: t.artist, album: t.album || s.album,
          cover: t.cover || s.cover, duration: t.duration,
          chartPos: s.pos, chartName: s.name,
        } : { ...s, uri: null, name: s.name });
      } catch (e) { tracks.push({ ...s, uri: null }); }
    }
    const partial0 = broke0;
    while (partial0 && tracks.length < songs.length) tracks.push({ ...songs[tracks.length], uri: null, name: songs[tracks.length].name });   // komplette Apple-Reihenfolge — NIE ein 1-Titel-Torso
    for (const t0 of tracks) {   // URIs-lose Zeilen nach NAS-Treffer durchsuchen → Zeile bleibt abspielbar (lokal)
      if (!t0.uri && t0.name && !t0.localTrack) {
        const hit0 = LOCAL_MATCH0(t0.name, t0.artist);
        if (hit0) { t0.localTrack = hit0; t0.path = hit0.path; t0.cover = t0.cover || hit0.cover; t0.local = true; }
      }
    }
    const mapped = tracks.filter((t) => t.uri).length;
    const payload = { title: 'Weekly Singles Charts (' + (country === 'us' ? 'Global' : 'DE') + ', Top ' + limit + ')', tracks, stand: new Date().toISOString(), mapped, partial: partial0 };
    chSet0(cacheKey, { ts: Date.now(), payload });
    res.json({ status: 'success', ...payload });
  } catch (error) {
    if (c) return res.json({ status: 'success', ...c.payload, stale: true });
    sendErr(res, error);
  }
});

router.get('/charts/genre-auto/:genre', async (req, res) => {
  const genre = String(req.params.genre || 'pop').slice(0, 40);
  let title0 = (genre[0].toUpperCase() + genre.slice(1)) + ' Mix';
  const errs = [];
  try {
    let tracks = null; let fellBack = false;
    try {
      tracks = await getSpotify().recommendations([genre], { limit: 25 });
      if (!tracks || !tracks.length) errs.push('recommendations leer (Feb-2026)');
    } catch (e) { errs.push(String(e.message).slice(0, 160)); }
    if (!tracks || !tracks.length) {
      // Fallback: EIGENER KATALOG (kein Spotify-Lesen nötig) — 3 Stufen: Genre-Tag → Breitensuche (Genre-Text)
      // → gemischte Liste aus dem ganzen Katalog — der Mix bleibt so IMMER anspielbar, NIE leer
      try {
        const musicLibrary0 = musicLibrary || ((musicLibrary0 = null), require('../library').musicLibrary);
        const toLocal0 = (t) => ({
          uri: null,   // lokal — wird über play-file gespielt
          local: true, path: t.path, name: t.name || t.title || '', artist: t.artist || '',
          album: t.album || '', cover: t.cover || null, duration: t.durationSec || 0,
        });
        const pick0 = (params) => musicLibrary0.queryTracks ? ((musicLibrary0.queryTracks(params) || {}).tracks || []) : [];
        let ts0 = pick0({ genre, limit: 60 });
        if (!ts0.length) ts0 = pick0({ q: genre, limit: 60 });
        if (!ts0.length) ts0 = pick0({ genre: 'pop', limit: 60 });
        if (!ts0.length) ts0 = pick0({ limit: 60 });
        for (let i0 = ts0.length - 1; i0 > 0; i0--) { const j0 = Math.floor(Math.random() * (i0 + 1)); [ts0[i0], ts0[j0]] = [ts0[j0], ts0[i0]]; }
        tracks = ts0.slice(0, 25).map(toLocal0);
        fellBack = 'lokale Genre-Titel';
      } catch (e2) { errs.push(String(e2.message).slice(0, 160)); }
      title0 += (fellBack ? ' · lokal' : '');
    } else {
      title0 += '';
    }
    res.json({ status: 'success', title: title0, genre, tracks: tracks || [], stand: new Date().toISOString(), errs, fellBack: !!fellBack });
  } catch (error) { sendErr(res, error); }
});

// HISTORISCHE CHARTS: deutsche Jahres-Single-Charts (chartsurfer.de-Archiv — kein Spotify-Budget nötig)
router.get('/charts/history/:year', async (req, res) => {
  const year = parseInt(req.params.year, 10);
  if (!year || year < 1950 || year > 2026) return res.status(400).json({ status: 'error', message: 'Jahr 1950–2026 angeben' });
  const ck0 = 'history-jahr:' + year;
  const c0 = CH_CACHE.get(ck0);
  if (c0 && Date.now() - c0.ts < 30 * 24 * 3600 * 1000) return res.json({ status: 'success', ...c0.payload });   // Jahres-Liste ändert sich nie
  try {
    const url0 = 'https://www.chartsurfer.de/musik/single-charts-deutschland/jahrescharts/hits-' + year + '/top-100';
    const body0 = await new Promise((ok, fail) => {
      require('https').get(url0, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'Accept': 'text/html' } }, (r0) => {
        if (r0.statusCode !== 200) return fail(new Error('Archiv HTTP ' + r0.statusCode));
        let b0 = ''; r0.on('data', (d0) => (b0 += d0)); r0.on('end', () => ok(b0));
      }).on('error', fail);
    });
    const clean0 = (s0) => s0.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ').trim();
    const re0 = /<div class="place">(\d+)<\/div>[\s\S]*?<a class="[^"]*style-1[^"]*" href="[^"]*">([\s\S]*?)<\/a>[\s\S]*?<a class="[^"]*style-2[^"]*" href="[^"]*">([\s\S]*?)<\/a>/g;
    const tracks = [];
    let m0;
    while ((m0 = re0.exec(body0)) && tracks.length < 100) {
      const name0 = clean0(m0[2]), artist0 = clean0(m0[3]);
      if (!name0 || !artist0) continue;
      const row0 = { pos: parseInt(m0[1], 10) || tracks.length + 1, name: name0, artist: artist0, album: '', cover: null, duration: 0, uri: null };
      const hit0 = LOCAL_MATCH0(name0, artist0);   // NAS-Treffer → Zeile abspielbar (kein Suchbudget!)
      if (hit0) { row0.path = hit0.path; row0.cover = hit0.cover; row0.album = hit0.album || ''; row0.duration = hit0.duration || 0; row0.local = true; }
      tracks.push(row0);
    }
    if (!tracks.length) throw new Error('Archiv-Auswertung leer für ' + year + ' (dieses Jahr hat keine Daten)');
    const payload = { title: 'Jahres-Charts ' + year + ' · Singles (DE, Top ' + tracks.length + ')', tracks, stand: new Date().toISOString() };
    chSet0(ck0, { ts: Date.now(), payload });
    res.json({ status: 'success', ...payload });
  } catch (error) {
    if (c0) return res.json({ status: 'success', ...c0.payload, stale: true });
    sendErr(res, error);
  }
});

// EINZEL-PLAY NACH NAME (Historische-Charts-Zeilen): ① NAS-Treffer · ② 1 kleine Spotify-Suche (budget-gesichert)
router.get('/play-by-name', async (req, res) => {
  try {
    const name0 = String(req.query.name || '').trim();
    const artist0 = String(req.query.artist || '').trim();
    if (!name0) return res.status(400).json({ status: 'error', message: 'name nötig' });
    // ① LOKAL: liegt der Titel in der eigenen Sammlung → direkt spielen (kein Suchbudget!)
    const hit0 = LOCAL_MATCH0(name0, artist0);
    if (hit0) {
      const sources0 = require('../sources/sources').getInstance();
      await sources0.setSource('local');                                            // Quelle WAHLEN (play-file-Muster)
      try { await sources0.sources.spotify._goApi('/player/pause', null, 5000); } catch (e) { /* kein Speaker */ }   // Ein-Player-Regel
      await sources0.play({ path: hit0.path, filename: hit0.path, title: hit0.name, artist: hit0.artist, album: hit0.album, cover: hit0.cover, durationMs: (hit0.duration || 0) * 1000, format: CH_PATH0.extname(hit0.path).replace('.', '') });
      return res.json({ status: 'success', provider: 'local', name: hit0.name, artist: hit0.artist, path: hit0.path });
    }
    // ② SPOTIFY: Track-Suche limit 1 (die Such-DROSSEL im search() schützt das Tageslimit)
    let t0 = null;
    try {
      const m0 = await getSpotify().search('track:"' + name0 + '"' + (artist0 ? ' artist:"' + artist0 + '"' : ''), { type: 'track', limit: 1 });
      t0 = (m0 || [])[0];
    } catch (eX) {
      if (!(eX && eX.__rate)) { /* weiter mit Name-only */ }
      else throw eX;
    }
    if (!t0 && artist0) {
      const m1 = await getSpotify().search('track:"' + name0 + '"', { type: 'track', limit: 1 });
      t0 = (m1 || [])[0];
    }
    if (!t0 || !t0.uri) throw new Error('Kein Titel gefunden für „' + name0 + '"' + (artist0 ? ' – ' + artist0 : ''));
    await getSpotify().play({ uri: t0.uri, name: t0.name });
    res.json({ status: 'success', provider: 'spotify', uri: t0.uri, name: t0.name, artist: t0.artist });
  } catch (error) { sendErr(res, error); }
});

// ── VORWÄRMEN: Charts beim Dienst-Start in den Cache (kein Warten am Display) ──
const PREWARM0 = async () => {
    try {
      const sp0 = getSpotify();
      if (!sp0.tokens) return;
      if ((sp0._searchCooldownUntil || 0) > Date.now()) {
        const waitZ = (sp0._searchCooldownUntil - Date.now()) + 120000;
        console.log('🔥 Vorwärmen: Suchbudget zu — neuer Anlauf in ~' + (Math.round(waitZ / 3600000 * 10) / 10) + ' h');
        setTimeout(PREWARM0, waitZ);
        return;
      }
      const appleSongs = async (country, limit) => {
        const r = await fetch('https://rss.marketingtools.apple.com/api/v2/' + country + '/music/most-played/' + limit + '/songs.json', { signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error('RSS HTTP ' + r.status);
        const j = JSON.parse(await r.text());
        return (j.feed.results || []);
      };
      for (const [ckey, country, limit] of [['songs-week-de', 'de', 20], ['songs-week-global', 'us', 20], ['songs50-de', 'de', 50]]) {
        try {
          const cfresh0 = CH_CACHE.get('songsweek:' + country + ':' + limit);
          const pFresh0 = cfresh0 && cfresh0.payload && cfresh0.payload.partial;
          if (cfresh0 && ((!pFresh0 && Date.now() - cfresh0.ts < 20 * 3600 * 1000) || (pFresh0 && Date.now() - cfresh0.ts < 30 * 60 * 1000))) { console.log('🔥 Vorwärmen: ' + ckey + ' · Cache frisch — übersprungen'); continue; }
          let broke0 = false;
          const mapped = [];
          const as0 = await appleSongs(country, limit);
          for (const s0w of as0) {
            try {
              if ((sp0._searchCooldownUntil || 0) > Date.now()) { broke0 = true; break; }  // Budget zu — nicht weiterabwerfen
              await new Promise((r0) => setTimeout(r0, 4000));            // 4 s Abstand zwischen Suchen
              const m0 = await sp0.search(`track:"${s0w.name}" artist:"${s0w.artistName}"`, { type: 'track', limit: 1 });
              const t0 = m0[0] || null;
              mapped.push(t0 || { uri: null, name: s0w.name, artist: s0w.artistName, album: s0w.albumName || '', cover: null, duration: 0 });
            } catch (e) { mapped.push({ uri: null, name: s0w.name, artist: s0w.artistName, duration: 0 }); }
          }
          for (const t2 of mapped) {   // URIs-lose Zeilen → NAS-Treffer anreichern
            if (!t2.uri && t2.name && !t2.localTrack) {
              const hit2 = LOCAL_MATCH0(t2.name, t2.artist);
              if (hit2) { t2.localTrack = hit2; t2.path = hit2.path; t2.cover = t2.cover || hit2.cover; t2.local = true; }
            }
          }
          let partial0 = broke0;
          while (partial0 && mapped.length < as0.length) {   // TEILLISTE mit der kompletten Apple-Reihenfolge auffüllen (UI zeigt alles, Cover vom Apple-Feed)
            const sz0 = as0[mapped.length];
            mapped.push({ uri: null, name: sz0.name, artist: sz0.artistName, album: sz0.albumName || '', cover: (sz0.artwork && sz0.artwork.url) || null, duration: 0 });
          }
          chSet0('songsweek:' + country + ':' + limit, { ts: Date.now(), payload: { title: 'Weekly Singles Charts (' + (country === 'us' ? 'Global' : 'DE') + ', Top ' + limit + ')', tracks: mapped, stand: new Date().toISOString(), mapped: mapped.filter((x) => x.uri).length, partial: partial0 } });
          console.log('🔥 Vorwärmen: ' + ckey + ' · ' + mapped.filter((x) => x.uri).length + '/' + as0.length + ' gemappt' + (broke0 ? ' · TEIL (Suchbudget)' : ''));
        } catch (e) { /* weiter zum nächsten */ }
      }
      try {
        const r2 = await fetch('https://rss.marketingtools.apple.com/api/v2/de/music/most-played/10/albums.json', { signal: AbortSignal.timeout(15000) });
        if (r2.ok) {
          const j2 = JSON.parse(await r2.text());
          const albums = (j2.feed.results || []).slice(0, 10).map((r, i) => ({ pos: i + 1, name: r.name || '', artist: r.artistName || '', cover: ((r.artwork && r.artwork.url) || String(r.artworkUrl100 || '').replace('100x100', '500x500') || null) }));
          chSet0('albweek:de:10', { ts: Date.now(), payload: { title: 'Weekly Albums Charts (DE, Top 10)', albums, stand: new Date().toISOString() } });
          console.log('🔥 Vorwärmen: albweek de · ' + albums.length);
        }
      } catch (e) { /* offline */ }
    } catch (e) { /* Token noch nicht da — beim nächsten Dienst-Start */ }
    // Wenn das Suchbudget gerade zu ist: das Vorwärmen setzt sich selbst neu an, sobald es freigibt
    try {
      const spX = getSpotify();
      if ((spX._searchCooldownUntil || 0) > Date.now() + 60000) {
        const waitX = (spX._searchCooldownUntil - Date.now()) + 120000;
        console.log('🔥 Vorwärmen: Suchbudget zu — neuer Anlauf in ~' + Math.round(waitX / 3600000 * 10) / 10 + ' h');
        setTimeout(PREWARM0, waitX);
      }
    } catch (e) { /* egal */ }
};
setTimeout(PREWARM0, 4000);

module.exports = router;
