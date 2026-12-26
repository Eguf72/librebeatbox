/**
 * Local Media API Routes
 * Scan and play local media files (USB, NAS, local directories)
 */

const express = require('express');
const path = require('path');
const router = express.Router();

// ═══ LAUTHEIT-ZIEL (LUFS) — gleichgezogen mit der Spotify-Normaleung ═══
const LOUD_TARGET = -14;
const LoudInProgress = new Set();   // laufende Pegel-Messungen (je Datei 1×)

/** Misst die integrierte Lautstärke einer Datei (ffmpeg ebur128) → gainDb zum Erreichen des Ziels */
function measureLoudness(file) {
  return new Promise((res) => {
    require('child_process').execFile('ffmpeg',
      ['-nostats', '-hide_banner', '-i', file, '-af', 'ebur128', '-f', 'null', '-'],
      { timeout: 90000, maxBuffer: 1024 * 1024 },
      (e, so, se) => {
        try {
          const m = String(se || '').match(/I:\s*(-?\d+(?:\.\d+)?)\s*LUFS/);
          if (!m || !isFinite(parseFloat(m[1])) || parseFloat(m[1]) <= -70) return res(null);   // kein Messwert
          res(Math.round((LOUD_TARGET - parseFloat(m[1])) * 100) / 100);
        } catch (err) { res(null); }
      });
  });
}

// Singleton SourcesManager instance
const SourcesManager = require('../sources/sources');
const { musicLibrary } = require('../library');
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

// GET /api/local - Local source info
router.get('/', (req, res) => {
  const sources = getSources();
  const local = sources.sources.local;
  res.json({
    status: 'success',
    source: 'local',
    name: local ? local.name : 'Local Media',
    paths: local ? local.paths : []
  });
});

// POST /api/local/scan - Scan local paths for media files
// Body: { path: "/media/usb" } (optional)
router.post('/scan', async (req, res) => {
  try {
    const local = getSources().sources.local;
    if (!local) {
      return res.status(404).json({ status: 'error', message: 'Local source not available' });
    }
    const result = await local.scan(req.body.path || local.paths[0]);
    res.json({ status: 'success', result });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/local/dir/:path - Get directory contents
router.get('/dir/*', async (req, res) => {
  try {
    const local = getSources().sources.local;
    if (!local) {
      return res.status(404).json({ status: 'error', message: 'Local source not available' });
    }
    const dirPath = req.params[0] || '/';
    const result = await local.getDirContents(dirPath);
    res.json({ status: 'success', result });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// POST /api/local/play-file - Play a local file
// Body: { path: "/music/song.mp3" }
router.post('/play-file', async (req, res) => {
  try {
    if (!req.body.path) {
      return res.status(400).json({ status: 'error', message: 'Missing "path" in request body' });
    }
    // Metadaten AUS DER BIBLIOTHEK selbst anreichern ( egal was der Client sendet — Tags sind die Wahrheit)
    try {
      const lib = musicLibrary.db.tracks.find((t) => t.path === req.body.path);
      if (lib) {
        req.body.title = req.body.title || lib.name || req.body.title;
        req.body.artist = req.body.artist || lib.artist || (lib.artists || [])[0] || '';
        req.body.album = req.body.album || lib.album || '';
        req.body.cover = req.body.cover || lib.cover || null;
        // Länge aus der Bibliothek nachliefern, wenn der Client sie nicht kennt (ältere Scans ohne Durationswert)
        req.body.durationMs = req.body.durationMs || (lib.durationSec ? Math.round(lib.durationSec * 1000) : (lib.durationMs || 0));
      } else {
        req.body.title = req.body.title || path.basename(req.body.path).replace(/\.[^/.]+$/, '');
      }
    } catch (e) { /* Bibliothek nicht geladen — Dateiname als Titel */ }
    // ═══ LAUTHEIT-ANGLEICH (LUFS-Ziel −14 wie die Spotify-Normaleung) — Track-Pegel einmal messen, gecached, faul ═══
    let gainDb = (typeof req.body.gainDb === 'number' && isFinite(req.body.gainDb)) ? req.body.gainDb : null;
    try {
      const lib = musicLibrary.db.tracks.find((t) => t.path === req.body.path);
      if (lib && typeof lib.gainDb === 'number' && isFinite(lib.gainDb)) gainDb = lib.gainDb;   // gecachte Messung
      else if (lib && !LoudInProgress.has(req.body.path)) {
        LoudInProgress.add(req.body.path);
        // Messung HINTERGRUND (blockiert keinen Start) — beim NÄCHSTEN Play dieses Titels wirkt der Pegel
        setTimeout(() => {
          measureLoudness(req.body.path).then((db) => {
            LoudInProgress.delete(req.body.path);
            if (db != null) {
              lib.gainDb = db;
              try { musicLibrary.save(); } catch (se) {}
              console.log('🎚️ Pegel gemessen: ' + (db > 0 ? '+' : '') + db.toFixed(2) + ' dB → ' + (lib.name || path.basename(req.body.path)).slice(0, 50));
            }
          }).catch(() => LoudInProgress.delete(req.body.path));
        }, 2500);
      }
    } catch (e) { /* ohne Bibliothek — kein Wiederratschlag */ }
    if (gainDb != null) req.body.gainDb = gainDb;
    // LÄNGE + CODEC SELBSTHEILEND: wenn der Bibliotheks-Eintrag sie nicht hat
    // (ältere Scans mit duration:false → durationSec 0), einmal aus der Datei lesen
    // und DURCH SCHREIBEN — die Bibliothek füllt sich bei jedem gespielten Titel von selbst.
    if (!req.body.durationMs || !req.body.format) {
      try {
        const mm = require('music-metadata');
        const md = await Promise.race([
          mm.parseFile(req.body.path, { duration: true }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout')), 9000)),
        ]);
        if (!req.body.durationMs && md.format && md.format.duration && isFinite(md.format.duration)) {
          req.body.durationMs = Math.round(md.format.duration * 1000);
          try {
            const lib = musicLibrary.db.tracks && musicLibrary.db.tracks.find((t) => t.path === req.body.path);
            if (lib) { lib.durationSec = Math.round(md.format.duration); musicLibrary.save(); }
          } catch (se) { /* Persistieren optional */ }
        }
        if (!req.body.format && md.format) {
          const raw = String(md.format.codec || md.format.container || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, ' ').split(' ').filter(Boolean)[0] || '';
          req.body.format = raw || path.extname(req.body.path).replace('.', '');
        }
      } catch (e) { /* kein Tag-Zugriff → Endungs-Fallback unten */ }
    }
    console.log('▶ play-file: ' + (req.body.title || req.body.path).slice(0, 60) +
      (req.body.artist ? ' · ' + String(req.body.artist).slice(0, 40) : '') +
      (req.body.cover ? ' · Cover ✓' : ' · ohne Cover'));
    const success = await getSources().setSource('local');
    // EIN-PLAYER-REGEL: Spotify-Connect-Lautsprecher Pausieren, bevor lokal gespielt wird
    try { await getSources().sources.spotify._goApi('/player/pause', null, 5000); } catch (e) { /* kein Speaker */ }
    // SERVER-WARTESCHLANGESCHUTZ: Listen (Album/Playlist) mitliefern → jede UI sieht sie
    // (ohne queue → bestehende Liste BEHALTEN; queueIndex allein → nur die Zeigerposition setzen)
    const sm = getSources();
    if (Array.isArray(req.body.queue)) {
      sm.setPlayQueue(req.body.queue, parseInt(req.body.queueIndex, 10) || 0);
    } else if (req.body.queueIndex != null) {
      sm.playQueueIndex = parseInt(req.body.queueIndex, 10) || 0;
    }
    // VORENREICHERT spielen: Metadaten mitgeben → playbackStarted/trackPlaying
    // trägt echte Tags, nicht den Dateinamen (der Client überschreibt sonst die Titel-Anzeige)
    const result = await getSources().play({
      path: req.body.path,
      filename: req.body.path,
      title: req.body.title,
      artist: req.body.artist,
      album: req.body.album,
      cover: req.body.cover,
      durationMs: parseInt(req.body.durationMs, 10) || 0,
      format: req.body.format || path.extname(req.body.path).replace('.', ''),
    });
    // Metadaten-Anmerkung (Titel/Interpret/Album) für die Wiedergabe-Anzeige
    const loc = getSources().sources.local;
    if (loc && loc.currentTrack && req.body.title) {
      loc.currentTrack.title = String(req.body.title).slice(0, 120);
      if (req.body.artist) loc.currentTrack.artist = String(req.body.artist).slice(0, 120);
      if (req.body.album) loc.currentTrack.album = String(req.body.album).slice(0, 120);
      if (req.body.cover) loc.currentTrack.cover = String(req.body.cover).slice(0, 200);
      loc.currentTrack.durationMs = parseInt(req.body.durationMs, 10) || 0;
      // den ZENTRALEN Anzeige-Zustand (SourcesManager.currentTrack) mitführen — sonst zeigt die PC-Seite '—'
      const sm = getSources();
      sm.currentTrack = Object.assign({}, sm.currentTrack || {}, {
        title: loc.currentTrack.title,
        artist: loc.currentTrack.artist || '',
        album: loc.currentTrack.album || '',
        cover: loc.currentTrack.cover || null,
        durationMs: loc.currentTrack.durationMs || 0,
        source: 'local',
      });
    }
    res.json({ status: 'success', playing: !!result });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/local/audio-diag — Audio-Zustand für Fern-Diagnose:
// letzte Player-Schnell-Tode · Geräte-Halter · Karten · asound.conf
const { lastDeaths, killOrphanedPlayers } = require('../audio-janitor');
router.get('/audio-diag', (req, res) => {
  killOrphanedPlayers();                                     // Waisen bei der Diagnose ebenfalls weg
  const exec = require('child_process').exec;
  const out = { deaths: lastDeaths(), when: new Date().toISOString() };
  exec('fuser -v /dev/snd/pcm* 2>&1; echo ──KARTEN; cat /proc/asound/cards 2>/dev/null; echo ──CONF; cat /etc/asound.conf 2>/dev/null', { timeout: 4000 }, (e, so, se) => {
    out.raw = String((so || '') + (se || '')).trim();
    res.json({ status: 'success', diag: out });
  });
});

module.exports = router;
