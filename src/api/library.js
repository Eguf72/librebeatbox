/**
 * Bibliothek-API — Scan, Genre-Index, Suche über alle Attribute, Playlisten
 */
const express = require('express');
const router = express.Router();
const { musicLibrary, libSortKey } = require('../library');
const SourcesManager = require('../sources/sources');

function scanDirs() {
  try { return (SourcesManager.getInstance().sources.local || {}).paths || []; }
  catch (e) { return []; }
}

// POST /api/library/scan — Bibliothek scannen (Hintergrund)
router.post('/scan', (req, res) => {
  const dirs = scanDirs();
  const started = musicLibrary.startScan(dirs);
  res.json({
    status: started ? 'success' : 'busy',
    message: started ? ('Bibliothek-Scan gestartet (' + dirs.join(', ') + ') — Fortschritt erscheint hier') : 'Der Scan läuft bereits',
    dirs,
  });
});

// POST /api/library/enrich — Genre-Anreicherung MANUELL anstoßen (Diagnose/Trial)
router.post('/enrich', (req, res) => {
  setImmediate(() => musicLibrary.enrichArtistGenres().catch((e) => console.warn('Genre-Anreicherung:', e.message)));
  res.json({ status: 'success', message: 'Genre-Anreicherung gestartet — Journal (journalctl -u librebeatbox) zeigt je Interpret Treffer/Grund' });
});

// GET /api/library/genre-test?artist=Yello — Spotify-Genre-PROBE mit den echten Token der Box
router.get('/genre-test', async (req, res) => {
  const name = String(req.query.artist || 'Yello');
  try {
    const sp = SourcesManager.getInstance().sources.spotify;
    if (!sp) return res.json({ status: 'error', reason: 'keine Spotify-Quelle initialisiert' });
    const d = await sp._api('/search?q=' + encodeURIComponent(name) + '&type=artist&limit=1');
    const items = (d.artists && d.artists.items) || [];
    res.json({
      status: 'success',
      artist: name,
      spotifyAntwort: items.map((a) => ({ name: a.name, genres: a.genres || [] })),
      treffer: items.length,
    });
  } catch (e) {
    res.json({ status: 'error', reason: String(e.message || e).slice(0, 160) });
  }
});

// GET /api/library/status
router.get('/status', (req, res) => {
  res.json({
    status: 'success',
    scanning: musicLibrary.scanning,
    progress: musicLibrary.progress || null,
    scannedAt: musicLibrary.db.scannedAt || 0,
    tracks: musicLibrary.db.tracks.length,
    playlists: musicLibrary.db.playlists.length,
    genres: musicLibrary.genres.length,
    dirs: musicLibrary.db.dirs,
  });
});

// GET /api/library/genres — [{name, count}]
router.get('/genres', (req, res) => {
  res.json({ status: 'success', genres: musicLibrary.genres });
});

// GET /api/library/search?q=… — Suche über ALLE Attribute
router.get('/search', (req, res) => {
  try {
    const r = musicLibrary.queryTracks({
      q: req.query.q || '',
      genre: req.query.genre || '',
      year: req.query.year || '',
      decade: req.query.decade || '',
      limit: Math.min(500, parseInt(req.query.limit, 10) || 200),
      offset: parseInt(req.query.offset, 10) || 0,
    });
    res.json({ status: 'success', total: r.total, tracks: r.tracks });
  } catch (error) { res.status(400).json({ status: 'error', message: error.message }); }
});

// GET /api/library/tracks?genre=… — Titel nach Genre
router.get('/tracks', (req, res) => {
  const r = musicLibrary.queryTracks({
    genre: req.query.genre || '',
    artist: req.query.artist || '',
    album: req.query.album || '',
    year: req.query.year || '',
    decade: req.query.decade || '',
    q: req.query.q || '',
    limit: Math.min(500, parseInt(req.query.limit, 10) || 200),
    offset: parseInt(req.query.offset, 10) || 0,
  });
  res.json({ status: 'success', total: r.total, tracks: r.tracks });
});

// GET /api/library/decades — Jahrzehnte in 10er-Blöcken
router.get('/decades', (req, res) => {
  res.json({ status: 'success', decades: musicLibrary.decades });
});

// GET /api/library/artists — Interpreten-Index (Tags, Fallback Ordnerstruktur)
router.get('/artists', (req, res) => {
  const ag = musicLibrary.db.artistGenres || {};
  res.json({
    status: 'success',
    artists: musicLibrary.artists
      .map((a) => ({ ...a, genres: ag[a.name] || [] }))
      .sort((a, b) => libSortKey(a.name).localeCompare(libSortKey(b.name), 'de')),
  });
});

// GET /api/library/albums — Alben-Index (Interpret — Album)
router.get('/albums', (req, res) => {
  if (req.query.artist) return res.json({ status: 'success', albums: musicLibrary.artistAlbums(String(req.query.artist)) });
  res.json({ status: 'success', albums: [...musicLibrary.albums].sort((a, b) => libSortKey(a.name).localeCompare(libSortKey(b.name), 'de')) });
});

// GET /api/library/tracks?artist=… — Titel eines Interpreten
// (queryTracks unterstützt bereits artist=)

// GET /api/library/playlists — Datei-Playlisten (.m3u/.pls/.xspf)
router.get('/playlists', (req, res) => {
  res.json({
    status: 'success',
    playlists: musicLibrary.db.playlists
      .map((p) => ({ name: p.name, file: p.file, count: p.tracks.length }))
      .sort((a, b) => libSortKey(a.name).localeCompare(libSortKey(b.name), 'de')),
  });
});

// GET /api/library/playlist?file=… — Tracks einer Playlist
router.get('/playlist', (req, res) => {
  const p = musicLibrary.playlistByFile(String(req.query.file || ''));
  if (!p) return res.status(404).json({ status: 'error', message: 'Playlist nicht gefunden' });
  res.json({ status: 'success', name: p.name, file: p.file, tracks: musicLibrary.db.tracks ? p.tracks.map((fp) => musicLibrary.db.tracks.find((t) => t.path === fp) || { path: fp, name: fp.split('/').pop(), artist: '', album: '', genres: [], durationSec: 0 }) : [] });
});

module.exports = router;
