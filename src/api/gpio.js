/**
 * GPIO API — Physische Taster (vor-konfigurierte Aktionen)
 *
 * Der Python-Helfer (scripts/gpio-buttons.py, systemd: librebeatbox-gpio.service)
 * überwacht die Taster (BCM-Pin ↔ GND, interne Pull-ups) und postet jeden
 * Tastendruck hierher: POST /api/gpio/press {pin, action}.
 *
 * Konfiguration: data/gpio-buttons.json — [{ "pin": 2, "action": "standby" }, …]
 * Änderungen übernimmt der Helfer automatisch (Poll ≤ 2 s).
 */

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const SourcesManager = require('../sources/sources');

const CONFIG_PATH = path.join(__dirname, '..', '..', 'data', 'gpio-buttons.json');
const ACTIONS = ['standby', 'play', 'pause', 'stop', 'next', 'previous'];

// Vor-Konfiguration (BCM-Pin · Aktion) — Taster werden gegen GND verdrahtet
const DEFAULTS = [
  { pin: 2, action: 'standby' },
  { pin: 3, action: 'play' },
  { pin: 4, action: 'previous' },
  { pin: 5, action: 'next' },
  { pin: 6, action: 'stop' },
  { pin: 17, action: 'pause' },
];

let socketIo = null;
function setSocketIo(io) { socketIo = io; }

function getConfig() {
  try {
    const j = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    if (Array.isArray(j.buttons)) return j.buttons;
  } catch (e) { /* Default schreiben */ }
  saveConfig(DEFAULTS);
  return DEFAULTS;
}

function saveConfig(buttons) {
  try {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    // Doppelte Pins / ungültige Aktionen filtern
    const seen = new Set();
    const clean = (Array.isArray(buttons) ? buttons : [])
      .filter((b) => b && Number.isInteger(b.pin) && ACTIONS.includes(b.action))
      .filter((b) => (seen.has(b.pin) ? false : (seen.add(b.pin), true)))
      .map((b) => ({ pin: b.pin, action: b.action }));
    fs.writeFileSync(CONFIG_PATH, JSON.stringify({ buttons: clean, updatedAt: Date.now() }, null, 2), 'utf8');
    return clean;
  } catch (e) {
    throw new Error('GPIO-Konfiguration nicht speicherbar: ' + e.message);
  }
}

function getSources() {
  return SourcesManager.getInstance().sources;
}

/** Aktion über alle Quellen sinnvoll ausführen */
async function perform(action) {
  const src = getSources();
  const sp = src.spotify;
  const radio = src.radio;
  const run = (p) => p && Promise.resolve(p).catch(() => {});

  const spPlaying = !!(sp && sp.currentStatus && sp.currentStatus.isPlaying);
  const radioPlaying = !!(radio && radio.isPlaying);
  const anythingPlaying = spPlaying || radioPlaying;

  switch (action) {
    case 'standby': {
      if (anythingPlaying) {
        await run(radio && radio.pause && radio.pause());
        await run(sp && sp.pause && sp.pause());
        return 'Standby: Wiedergabe pausiert';
      }
      await run(radio && radio.currentStation && radio.play && radio.play(radio.currentStation));
      await run(sp && sp.resume && sp.resume());
      return 'Standby beendet: Wiedergabe läuft';
    }
    case 'play':
      await run(radio && !radioPlaying && radio.currentStation && radio.play && radio.play(radio.currentStation));
      await run(sp && sp.resume && sp.resume());
      return 'Play';
    case 'pause':
      await run(radio && radio.pause && radio.pause());
      await run(sp && sp.pause && sp.pause());
      return 'Pause';
    case 'stop':
      await run(radio && radio.stop && radio.stop());
      await run(sp && sp.pause && sp.pause());
      return 'Stop';
    case 'next':
      await run(sp && sp.next && sp.next());
      return 'Nächster Titel';
    case 'previous':
      await run(sp && sp.previous && sp.previous());
      return 'Vorheriger Titel';
    default:
      throw new Error('Unbekannte Aktion: ' + action);
  }
}

// GET /api/gpio/config — aktuelle Taster-Belegung (mit Vor-Konfiguration)
router.get('/config', (req, res) => {
  try { res.json({ status: 'success', buttons: getConfig(), actions: ACTIONS }); }
  catch (error) { res.status(500).json({ status: 'error', message: error.message }); }
});

// POST /api/gpio/config — Belegung speichern (Helfer übernimmt ≤ 2 s später)
router.post('/config', (req, res) => {
  try {
    const buttons = saveConfig(req.body && req.body.buttons);
    res.json({ status: 'success', buttons, message: 'Belegung gespeichert — GPIO-Dienst übernimmt sie automatisch' });
  } catch (error) { res.status(500).json({ status: 'error', message: error.message }); }
});

// POST /api/gpio/press — Taster-Ereignis des Python-Helfers
router.post('/press', async (req, res) => {
  try {
    const action = (req.body && req.body.action) || '';
    const pin = (req.body && req.body.pin) || '?';
    const detail = await perform(ACTIONS.includes(action) ? action : '');
    if (socketIo) socketIo.emit('gpioPressed', { pin, action, detail });
    res.json({ status: 'success', detail });
  } catch (error) {
    res.status(400).json({ status: 'error', message: error.message });
  }
});

// GET /api/gpio/actions — Aktionen (für die UI) + Vor-Konfiguration
router.get('/actions', (req, res) => {
  res.json({ status: 'success', actions: ACTIONS, defaults: DEFAULTS });
});

module.exports = router;
module.exports.setSocketIo = setSocketIo;
