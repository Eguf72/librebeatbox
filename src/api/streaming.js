/**
 * Streaming API Routes (Spotify)
 * OAuth 2.0 authentication pending (Phase 3)
 */

const express = require('express');
const router = express.Router();

// Singleton SourcesManager instance
const SourcesManager = require('../sources/sources');
let sourcesInstance = null;

function getSources() {
  if (!sourcesInstance) {
    sourcesInstance = SourcesManager.getInstance();
  }
  return sourcesInstance;
}

// Await async initialization (race-condition safe)
function getSourcesReady() {
  return getSources().whenReady();
}

// GET /api/streaming - Streaming source info
router.get('/', (req, res) => {
  const sources = getSources();
  const spotify = sources.sources.spotify;
  res.json({
    status: 'success',
    source: 'spotify',
    name: spotify ? spotify.name : 'Spotify',
    connected: spotify ? spotify.isConnected : false,
    oauthPending: true  // Phase 3: OAuth 2.0 flow not yet implemented
  });
});

// POST /api/streaming/play/:trackUri - Play track on Spotify
router.post('/play/:trackUri', async (req, res) => {
  try {
    const success = await getSources().playFromSpotify(req.params.trackUri);
    res.json({ status: 'success', playing: !!success });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/streaming/liked - Get liked tracks
router.get('/liked', async (req, res) => {
  try {
    const tracks = await getSources().sources.spotify.getLikedTracks();
    res.json({ status: 'success', tracks });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/streaming/search - Search Spotify
// Body: { query: "...", type: "track" }
router.post('/search', async (req, res) => {
  try {
    if (!req.body.query) {
      return res.status(400).json({ status: 'error', message: 'Missing "query" in request body' });
    }
    const tracks = await getSources().sources.spotify.getAvailableTracks(req.body.query);
    res.json({ status: 'success', tracks });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/streaming/top-tracks - Get personal top tracks
router.get('/top-tracks', async (req, res) => {
  try {
    const tracks = await getSources().sources.spotify.getMyTopTracks();
    res.json({ status: 'success', tracks });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/streaming/current - Current streaming track
router.get('/current', async (req, res) => {
  try {
    const track = await getSources().sources.spotify.getCurrentTrack();
    res.json({ status: 'success', track });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

module.exports = router;
