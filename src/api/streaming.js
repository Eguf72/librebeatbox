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
    // redirect_uri immer Loopback — am Display automatisch zurück, am PC via „Manuelle Vollendung"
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
  try { res.json({ status: 'success', playlists: await getSpotify().myPlaylists() }); }
  catch (error) { sendErr(res, error); }
});

router.get('/playlists/:id/tracks', async (req, res) => {
  try { res.json({ status: 'success', tracks: await getSpotify().playlistTracks(req.params.id) }); }
  catch (error) { sendErr(res, error); }
});

router.get('/liked', async (req, res) => {
  try { res.json({ status: 'success', tracks: await getSpotify().myLiked() }); }
  catch (error) { sendErr(res, error); }
});

/* ── Erweiterte Kategorien ── */
router.get('/recently-played', async (req, res) => {
  try { res.json({ status: 'success', tracks: await getSpotify().recentlyPlayed() }); }
  catch (error) { sendErr(res, error); }
});

router.get('/top-tracks', async (req, res) => {
  try { res.json({ status: 'success', tracks: await getSpotify().myTopTracks() }); }
  catch (error) { sendErr(res, error); }
});

router.get('/albums', async (req, res) => {
  try { res.json({ status: 'success', albums: await getSpotify().mySavedAlbums() }); }
  catch (error) { sendErr(res, error); }
});

router.get('/albums/:id/tracks', async (req, res) => {
  try { res.json({ status: 'success', tracks: await getSpotify().albumTracks(req.params.id) }); }
  catch (error) { sendErr(res, error); }
});

router.get('/audiobooks', async (req, res) => {
  try { res.json({ status: 'success', audiobooks: await getSpotify().myAudiobooks() }); }
  catch (error) { sendErr(res, error); }
});

router.get('/audiobooks/:id/chapters', async (req, res) => {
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

router.post('/volume', async (req, res) => {
  try { await getSpotify().volume(parseInt(req.body.v, 10) || 0); res.json({ status: 'success' }); }
  catch (error) { sendErr(res, error); }
});

module.exports = router;
