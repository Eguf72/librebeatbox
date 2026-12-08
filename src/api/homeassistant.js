/**
 * Home Assistant API Routes
 * MQTT bridge endpoints for LibreBeatbox <-> Home Assistant sync
 */

const express = require('express');
const router = express.Router();

// Singleton SourcesManager instance
const SourcesManager = require('../sources/sources');
let sourcesInstance = null;
let haInstance = null;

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

function getHA() {
  if (!haInstance) {
    const HomeAssistantIntegration = require('../homeassistant/index');
    if (typeof HomeAssistantIntegration === 'function') {
      haInstance = new HomeAssistantIntegration({
        hostname: process.env.MQTT_HOST || 'homeassistant.local',
        port: parseInt(process.env.MQTT_PORT || '1883', 10)
      });
    }
  }
  return haInstance;
}

// GET /api/ha - HA integration status
router.get('/', (req, res) => {
  const ha = getHA();
  if (ha && typeof ha.getConnectionStatus === 'function') {
    res.json({ status: 'success', ...ha.getConnectionStatus() });
  } else {
    res.json({
      status: 'success',
      connected: false,
      note: 'Home Assistant MQTT bridge initialised on first connection attempt'
    });
  }
});

// GET /api/ha/status - HA connection status
router.get('/status', (req, res) => {
  const ha = getHA();
  res.json({
    status: 'success',
    connected: ha ? !!ha.isConnected : false,
    entityId: ha ? ha.HA_ENTITY_ID : 'media_player.librebeatbox'
  });
});

// POST /api/ha/update-state - Push music state to Home Assistant
// Body: { playing: true, volume: 75, track: {...} }
router.post('/update-state', async (req, res) => {
  try {
    const ha = getHA();
    if (!ha) {
      return res.status(503).json({ status: 'error', message: 'Home Assistant bridge not available' });
    }
    const success = ha.updateMusicState(req.body);
    res.json({ status: 'success', published: !!success });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/ha/service-call - Trigger service call
// Body: { domain: "media_player", service: "media_play", data: {...} }
router.post('/service-call', async (req, res) => {
  try {
    const ha = getHA();
    if (!ha) {
      return res.status(503).json({ status: 'error', message: 'Home Assistant bridge not available' });
    }
    await ha.handleServiceCall(req.body.service, req.body.domain, req.body.data || {});
    res.json({ status: 'success' });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/ha/discovery - Re-publish MQTT discovery payload
router.post('/discovery', (req, res) => {
  try {
    const ha = getHA();
    if (!ha || !ha.mqttClient) {
      return res.status(503).json({
        status: 'error',
        message: 'MQTT not connected - cannot publish discovery payload'
      });
    }
    ha.publishDiscoveryPayload();
    res.json({ status: 'success', entityId: ha.HA_ENTITY_ID });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

module.exports = router;
