/**
 * Config API Routes
 * Application configuration and metadata
 */

const express = require('express');
const router = express.Router();

// Audio output info (lazy loaded, fails gracefully)
function getAudioInfo() {
  try {
    return require('../audio/output').getInfo();
  } catch (e) {
    return { initialized: false, error: e.message };
  }
}

// GET /api/config - Application configuration
router.get('/', (req, res) => {
  res.json({
    status: 'success',
    app: {
      name: 'LibreBeatbox',
      version: '1.0.0',
      platform: 'Raspberry Pi 3/4',
      audioEngine: 'JACK + ASLib (HiFiBerry DAC+ Plus), ALSA fallback'
    },
    server: {
      hostname: process.env.HOSTNAME || 'localhost',
      port: process.env.PORT || 3000,
      nodeVersion: process.version
    },
    sources: [
      { id: 'local', name: 'Local Media', status: 'ready' },
      { id: 'spotify', name: 'Spotify', status: 'oauth-pending' },
      { id: 'radio', name: 'Internet Radio', status: 'ready' }
    ],
    homeAssistant: {
      broker: process.env.MQTT_BROKER || 'mqtt://homeassistant.local:1883',
      entityId: 'media_player.librebeatbox',
      discovery: 'automatic'
    }
  });
});

// GET /api/config/active-source - Active source info
router.get('/active-source', (req, res) => {
  try {
    const SourcesManager = require('../sources/sources');
    // SourcesManager exports the class; use static-less singleton
    const sourceId = SourcesManager.getActiveSourceId ? SourcesManager.getActiveSourceId() : null;
    res.json({ status: 'success', activeSource: sourceId });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/config/audio - Audio output layer info
router.get('/audio', (req, res) => {
  res.json({ status: 'success', audio: getAudioInfo() });
});

module.exports = router;
