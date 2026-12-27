/**
 * Radio API Routes
 * Internet radio stations (TuneIn, Shoutcast, Icecast)
 */

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');

// ── Gemeinsame Radio-Favoriten (data/radio-favs.json — Display + PC teilen eine Liste) ──
const FAVS_PATH = () => path.join(__dirname, '..', '..', 'data', 'radio-favs.json');
function readFavs() {
  try { const j = JSON.parse(fs.readFileSync(FAVS_PATH(), 'utf8')); return Array.isArray(j) ? j : []; } catch (e) { return []; }
}
function writeFavs(list) {
  fs.mkdirSync(path.dirname(FAVS_PATH()), { recursive: true });
  fs.writeFileSync(FAVS_PATH(), JSON.stringify(list, null, 2));
}

// Singleton SourcesManager instance
const SourcesManager = require('../sources/sources');
let sourcesInstance = null;

function getSources() {
  if (!sourcesInstance) {
    sourcesInstance = SourcesManager.getInstance();
  }
  return sourcesInstance;
}

// GET /api/radio - Radio source info
router.get('/', (req, res) => {
  const radio = getSources().sources.radio;
  res.json({
    status: 'success',
    source: 'radio',
    name: radio ? radio.name : 'Internet Radio',
    stationCount: radio && radio.stations ? radio.stations.length : 0
  });
});

// GET /api/radio/stations - Get all stations
router.get('/stations', (req, res) => {
  try {
    const stations = getSources().sources.radio.stations || [];
    res.json({ status: 'success', count: stations.length, stations });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/radio/fetch - Top-Stationen von RadioBrowser.info frisch holen
router.post('/fetch', async (req, res) => {
  try {
    const stations = await getSources().sources.radio.fetchStations(true);
    res.json({ status: 'success', count: stations.length, stations });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/radio/favs — die gemeinsame Favoritenliste
router.get('/favs', (req, res) => {
  res.json({ status: 'success', favs: readFavs() });
});

// POST /api/radio/favs/add {id,name,url,tag,category,country,bitrate,favicon}
router.post('/favs/add', (req, res) => {
  const st = req.body || {};
  if (!st.id || !st.url) return res.status(400).json({ status: 'error', message: 'Station ohne ID/URL' });
  const favs = readFavs();
  if (!favs.some((f) => String(f.id) === String(st.id))) {
    favs.unshift({
      id: st.id, name: st.name || 'Station', url: st.url,
      tag: st.tag, category: st.category, country: st.country, bitrate: st.bitrate, favicon: st.favicon,
    });
    writeFavs(favs);
  }
  res.json({ status: 'success', favs });
});

// POST /api/radio/favs/remove {id}
router.post('/favs/remove', (req, res) => {
  const id = String((req.body || {}).id || '');
  const favs = readFavs().filter((f) => String(f.id) !== id);
  writeFavs(favs);
  res.json({ status: 'success', favs });
});

// POST /api/radio/favs/import {stations:[…]} — Migration aus dem Kiosk-Browserspeicher (einmalig)
router.post('/favs/import', (req, res) => {
  const incoming = Array.isArray((req.body || {}).stations) ? req.body.stations : [];
  const favs = readFavs();
  let added = 0;
  for (const st of incoming) {
    if (st && st.id && st.url && !favs.some((f) => String(f.id) === String(st.id))) {
      favs.push({
        id: st.id, name: st.name || 'Station', url: st.url,
        tag: st.tag, category: st.category, country: st.country, bitrate: st.bitrate, favicon: st.favicon,
      });
      added++;
    }
  }
  if (added) writeFavs(favs);
  res.json({ status: 'success', imported: added, favs });
});

// GET /api/radio/search - Stationen suchen (q = Name, tag = Genre)
// Beispiel: /api/radio/search?tag=jazz&limit=60
router.get('/search', async (req, res) => {
  try {
    const { q = '', tag = '', country = '', limit = 80 } = req.query;
    const stations = await getSources().sources.radio.searchStations({
      q: String(q), tag: String(tag), country: String(country), limit: parseInt(limit, 10) || 80
    });
    res.json({ status: 'success', count: stations.length, stations });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/radio/country – Landes-Erkennung für die „Landes-Sender"-Kachel
router.get('/country', async (req, res) => {
  try {
    const c = await getSources().sources.radio.detectCountry();
    res.json({ status: 'success', code: c.code, name: c.name, source: c.source });
  } catch (error) {
    res.json({ status: 'success', code: 'DE', name: 'Deutschland', source: 'fallback' });
  }
});

// GET /api/radio/samples - Load sample stations
router.post('/samples', async (req, res) => {
  try {
    const radio = getSources().sources.radio;
    const samples = radio.generateSampleStations();
    for (const sample of samples) {
      if (!sample.url || !sample.name) continue;
      await radio.addStation(sample.name, sample.url);
    }
    res.json({ status: 'success', added: samples.length });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/radio/add - Add custom station
// Body: { name: "...", url: "http://...", category: "jazz" }
router.post('/add', async (req, res) => {
  try {
    if (!req.body.name || !req.body.url) {
      return res.status(400).json({ status: 'error', message: 'Missing "name" or "url" in request body' });
    }
    const station = await getSources().sources.radio.addStation(req.body.name, req.body.url, req.body.category || null);
    res.json({ status: 'success', station });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/radio/play/:stationId - Play radio station
router.post('/play/:stationId', async (req, res) => {
  try {
    // Switch to radio source first
    await getSources().setSource('radio');
    // EIN-PLAYER-REGEL: Spotify pausieren
    try { await getSources().sources.spotify._goApi('/player/pause', null, 5000); } catch (e) { /* kein Speaker */ }
    let success = false;
    try {
      success = await getSources().sources.radio.playStation(req.params.stationId);
      console.log('📻 Radio-Play per ID ' + req.params.stationId + ' → ' + (success ? 'OK' : 'nicht gefunden'));
    } catch (e) {
      console.log('📻 Radio-Play per ID fehlgeschlagen (' + String(e.message || e).slice(0, 80) + ') — URL-Fallback …');
    }
    if (!success && req.body && req.body.url) {
      // Favoriten-URL direkt (auch wenn die Station nicht mehr unter den Top-250 ist)
      success = await getSources().sources.radio.play({ url: req.body.url, name: req.body.name || 'Favorit', favicon: req.body.favicon || '', category: req.body.category || '' });
      console.log('📻 Radio-Play per URL-Fallback → ' + (success ? 'OK' : 'fehlgeschlagen'));
    }
    // ═══ MANAGER-SPIEGEL: der Status liest die Manager-Zeilen — der Radio-Weg muss sie befüllen,
    // sonst zeigt jede UI „läuft nicht", obwohl ffplay munter spielt (Beweis: Journal 27.12. 09:29) ═══
    if (success) {
      try {
        const mgr0 = getSources();
        const st01 = getSources().sources.radio.currentStation || {};
        mgr0.isPlaying = true;
        mgr0.currentTrack = {
          title: st01.name || (req.body && req.body.name) || 'Radio',
          artist: st01.category || (req.body && req.body.category) || 'Internet-Radio',
          album: '', cover: st01.favicon || (req.body && req.body.favicon) || null,
          format: 'STREAM', durationMs: 0,
        };
      } catch (e) { /* egal — Play steht */ }
    }
    res.status(success ? 200 : 400).json({
      status: success ? 'success' : 'error',
      playing: !!success,
      message: success ? '' : 'Station nicht spielbar — Journal zeigt den Grund',
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/radio/stream - Play stream URL directly
// Body: { url: "http://stream.example.com/live", name: "Radio Eins", category: "News" }
router.post('/stream', async (req, res) => {
  try {
    if (!req.body.url) {
      return res.status(400).json({ status: 'error', message: 'Missing "url" in request body' });
    }
    await getSources().setSource('radio');
    await getSources().sources.radio.playStream(req.body.url, {
      name: req.body.name || '',
      category: req.body.category || '',
    });
    res.json({ status: 'success' });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/radio/current - Current station info
router.get('/current', (req, res) => {
  try {
    const info = getSources().sources.radio.getStationInfo();
    res.json({ status: 'success', station: info });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

module.exports = router;
