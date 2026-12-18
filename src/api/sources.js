/**
 * Sources API Routes
 * Manage active audio source and playback control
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

// GET /api/sources - List all available sources
router.get('/', async (req, res) => {
  try {
    await getSourcesReady();
    const sources = await getSources().getAvailableSources();
    res.json({ status: 'success', sources });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/sources/set/:sourceId - Set active source
router.post('/set/:sourceId', async (req, res) => {
  try {
    const success = await getSources().setSource(req.params.sourceId);
    if (success) {
      res.json({ status: 'success', activeSource: req.params.sourceId });
    } else {
      res.status(404).json({ status: 'error', message: `Source '${req.params.sourceId}' not found` });
    }
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/sources/play - Play track on active source
router.post('/play', async (req, res) => {
  try {
    const success = await getSources().play(req.body);
    res.json({ status: 'success', playing: success });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/sources/pause
router.post('/pause', async (req, res) => {
  try {
    await getSources().pause();
    res.json({ status: 'success', playing: false });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/sources/resume
router.post('/resume', async (req, res) => {
  try {
    await getSources().resume();
    res.json({ status: 'success', playing: true });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/sources/stop
router.post('/stop', async (req, res) => {
  try {
    getSources().stop();
    res.json({ status: 'success', playing: false });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/sources/seek - Seek to position in seconds
router.post('/seek', async (req, res) => {
  try {
    await getSources().seek(parseFloat(req.body.seconds || 0));
    res.json({ status: 'success' });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/sources/status — der VOLLSTÄNDIGE Zustand (PC-Steuerungs-Anzeige)
router.get('/status', async (req, res) => {
  try {
    await getSourcesReady();
    const sm = getSources();
    res.json({
      status: 'success',
      activeSource: sm.activeSourceId || null,
      isPlaying: !!sm.isPlaying,
      currentTrack: sm.currentTrack || null,
      // SERVER-WARTESCHLANGESCHUTZ (Lokal) — alle UIs sehen dieselbe Liste:
      queue: sm.playQueue || [],
      queueIndex: Number.isInteger(sm.playQueueIndex) ? sm.playQueueIndex : -1,
      sources: Object.entries(sm.sources || {}).map(([id, src]) => ({ id, name: src.name, status: (typeof src.isConnected === 'function' ? src.isConnected() : src.isConnected) ? 'bereit ✓' : 'nicht verbunden' })),
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/sources/queue/next · /queue/previous — Weiter/Zurück in der Serverschlangewarte
router.post('/queue/:dir', async (req, res) => {
  try {
    const dir = req.params.dir === 'previous' ? -1 : 1;
    const r = await getSources().playFromQueue(dir);
    if (r.done) return res.json({ status: 'success', done: true });
    res.json({ status: 'success', index: r.index });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/sources/current-track
router.get('/current-track', (req, res) => {
  res.json({ status: 'success', track: getSources().getCurrentTrack() });
});

// GET /api/sources/is-playing
router.get('/is-playing', (req, res) => {
  const sources = getSources();
  res.json({ status: 'success', playing: !!sources.isPlaying });
});

module.exports = router;
