/**
 * Config API Routes
 * Application configuration and metadata
 */

const express = require('express');
const router = express.Router();
const os = require('os');
const fs = require('fs');
const path = require('path');
const SourcesManager = require('../sources/sources');

// Audio output info (lazy loaded, fails gracefully)
function getAudioInfo() {
  try {
    return require('../audio/output').getInfo();
  } catch (e) {
    return { initialized: false, error: e.message };
  }
}

// GET /api/config - Application configuration
// ════════ UI-Einstellungen (Sprache · Theme · OSK · Standby · Display) ════════
const UIP = path.join(__dirname, '..', '..', 'data', 'settings.json');
const UI_DEFAULTS = { theme: 'std', lang: 'de', osk: 'auto', displayOffMin: 0, standbyMin: 0, playerUi: 'cover' };
const readUi = () => {
  try { return Object.assign({}, UI_DEFAULTS, (JSON.parse(fs.readFileSync(UIP, 'utf8')) || {}).ui || {}); }
  catch (e) { return Object.assign({}, UI_DEFAULTS); }
};
const saveUi = (u) => {
  // ⚠️ Nur den 'ui'-Block ersetzen — der REST DER DATEI (z. B. der 'spotify'-Block mit
  // Client-ID/Secret!) bleibt stehen. Vorher hat saveUi die GANZE Datei als {ui:…}
  // überschrieben → jede UI-Einstellungs-Änderung löschte die Spotify-Anmeldedaten.
  try {
    let file = {};
    try {
      file = JSON.parse(fs.readFileSync(UIP, 'utf8')) || {};
      if (typeof file !== 'object' || file === null || Array.isArray(file)) file = {};
    } catch (e) { file = {}; }
    file.ui = u;
    fs.mkdirSync(path.dirname(UIP), { recursive: true });
    fs.writeFileSync(UIP, JSON.stringify(file, null, 2));
  } catch (e) { console.warn('⚠️ UI-Einstellungen nicht speicherbar:', e.message); }
};

// CPU-Auslastung (aus /proc/stat-Zwischenwerten — gecacht für ~2.5 s)
let cpuCache = null;
const readCpuTick = () => {
  const line = (fs.readFileSync('/proc/stat', 'utf8').split('\n')[0] || '').split(/\s+/).slice(1).filter((x) => x !== '').map(Number);
  const idle = line[3] + line[4];
  return { idle, total: line.reduce((a, b) => a + b, 0) };
};
async function cpuUsagePct() {
  try {
    if (process.platform === 'darwin') return null;
    const now = Date.now();
    if (cpuCache && now - cpuCache.t < 2500) return cpuCache.pct;
    const a = readCpuTick();
    await new Promise((r) => setTimeout(r, 300));
    const b = readCpuTick();
    const dt = b.total - a.total;
    const pct = dt > 0 ? +(((b.total - b.idle) - (a.total - a.idle)) / dt * 100).toFixed(1) : null;
    cpuCache = { t: now, pct };
    return pct;
  } catch (e) { return null; }
}

// Aktivität & Standby: Ping der Clients setzt die Uhr zurück; Ablauf → Display dunkel (xset dpms)
let lastActivity = Date.now();
let darkApplied = false;
const ioRef = () => { try { return module.exports.ioRef || null; } catch (e) { return null; } };
const broadcastDark = (on) => { const io = ioRef(); if (io) io.emit(on ? 'display:dark' : 'display:lit'); };
const xset = (args, cb) => require('child_process').exec('DISPLAY=:0 xset ' + args, { timeout: 5000 }, (e) => { if (e) console.warn('🌙 xset:', String(e.message || e).slice(0, 80)); if (cb) cb(e); });

// Bei Start: automatische DPMS-Zeiten der Grafik aus (der Server kontrolliert per Timer)
setTimeout(() => xset('s off && dpms 0 0 0'), 15000);

const idleWatch = setInterval(() => {
  try {
    // NUR ohne laufende Musik — während der Wiedergabe bleibt das Display an
    let playing = false;
    try { playing = !!require('../sources/sources').getInstance().isPlaying; } catch (e) {}
    if (playing) return;
    const ui = readUi();
    const idleMin = (Date.now() - lastActivity) / 60000;
    const standbyHit = (ui.standbyMin > 0 && idleMin >= ui.standbyMin);
    const displayHit = (ui.displayOffMin > 0 && idleMin >= ui.displayOffMin);
    if ((standbyHit || displayHit) && !darkApplied) {
      darkApplied = true;
      if (standbyHit) {
        try { require('../sources/sources').getInstance().pause(); } catch (e) { /* Audio nicht laufend */ }
        console.log('🌙 Standby: Display dunkel (Idle ' + ui.standbyMin + ' min) — keine Musik läuft');
      } else {
        console.log('🌙 Display dunkel (Idle ' + ui.displayOffMin + ' min) — Berühren weckt');
      }
      xset('dpms force off');
      broadcastDark(true);
    }
  } catch (e) { /* robust */ }
}, 20000);
if (idleWatch.unref) idleWatch.unref();

router.get('/ui', (req, res) => res.json({ status: 'success', ui: readUi() }));
router.post('/ui', (req, res) => {
  const u = readUi();
  for (const k of ['theme', 'lang', 'osk', 'playerUi']) if (req.body[k] != null) u[k] = String(req.body[k]).slice(0, 12);
  for (const k of ['displayOffMin', 'standbyMin']) if (req.body[k] != null) u[k] = Math.max(0, parseInt(req.body[k], 10) || 0);
  saveUi(u);
  res.json({ status: 'success', ui: u });
});
// ── go-librespot (Spotify-Speaker, KOPPLUNG per spotify.com/pair-Code) ──
const GOLR_STATE = () => path.join(__dirname, '..', '..', 'data', 'go-librespot', 'state.json');

router.get('/connect-status', async (req, res) => {
  let service = false;
  try { service = require('child_process').execSync('systemctl is-active librebeatbox-connect', { timeout: 3000, encoding: 'utf8' }).trim() === 'active'; } catch (e) {}
  const binaryInstalled = fs.existsSync('/usr/local/bin/go-librespot');
  const unitInstalled = fs.existsSync('/etc/systemd/system/librebeatbox-connect.service');
  let bound = false, user = '', stateDiag = null;
  try {
    const st = JSON.parse(fs.readFileSync(GOLR_STATE(), 'utf8'));
    const cr = st.credentials || null;
    const crString = typeof cr === 'string' && String(cr).trim().length > 0;
    const crUsername = !!(cr && typeof cr === 'object' && cr.username && String(cr.username).trim());
    stateDiag = {
      stateKeys: Object.keys(st),
      usernameSet: !!String(st.username || '').trim(),
      userIdSet: !!(st.userId && String(st.userId).trim()),
      credType: (cr && cr.type) || (crString ? 'string' : (cr ? 'object' : null)),
      credUsernameSet: crUsername,
    };
    // ANONYME Geräte-Zertifikate (der golr-Dienst speichert sie bereits für den Code-Login) zählen NICHT als gebunden:
    bound = !!(String(st.username || '').trim() || (st.userId && String(st.userId).trim()) || crString || crUsername);
    user = String(st.username || '').trim() || (st.user && st.user.username) || (st.userId ? 'Spotify-Konto' : '');
  } catch (e) { /* noch nicht gekoppelt */ }
  // Speaker-API erreichbar? (GET / → playback_ready) — der entscheidende Blick
  let apiReachable = false;
  if (service) {
    try {
      const r = await fetch('http://localhost:3680/', { signal: AbortSignal.timeout(3000) });
      const j = await r.json().catch(() => ({}));
      apiReachable = r.status === 200;
      apiRoot = j;
    } catch (e) { apiReachable = false; }
  }
  var apiRoot = apiRoot || null;
  let code = null, approvalUrl = null;
  if (service && !bound) {
    try {
      const out = await fetch('http://127.0.0.1:3680/auth/code', { signal: AbortSignal.timeout(4000) });
      if (out.status === 200) {
        const t = String(await out.text()).trim();
        try {
          const j = JSON.parse(t);
          code = j.code || null;
          approvalUrl = j.url || ('https://www.spotify.com/pair/?code=' + (j.code || ''));
        } catch (e2) {
          code = (t.match(/\b[A-Z0-9-]{4,20}\b/) || [])[0] || t.slice(0, 20);
          approvalUrl = 'https://www.spotify.com/pair/?code=' + code;
        }
      } // 204 = kein wartender Flow (Code abgelaufen / noch nicht angefragt) → Neuen Code nötig
    } catch (e) { /* Daemon nicht erreichbar */ }
  }
  // Wenn der Dienst stirbt: die letzten Journal-Zeilen mitliefern (best effort)
  let connectLog = null;
  if (!service) {
    try {
      const raw = String(require('child_process').execSync('journalctl -u librebeatbox-connect -n 12 --no-pager -o cat', { timeout: 3000, encoding: 'utf8' }));
      // Zeitstempel-Präfixe (time="…") abshneiden — nur die Aussagen zeigen
      connectLog = raw.split('\n').map((l) => l.replace('time="[^"]*" ', '').replace(/time=\"[^\"]*\" /g, '').trim()).filter(Boolean).slice(-8).join('\n').slice(0, 900) || null;
    } catch (e) { connectLog = null; }
  }
  const needsInstaller = !binaryInstalled || !unitInstalled;
  const serviceDead = binaryInstalled && unitInstalled && !service;
  const needsNewCode = service && !bound && !code;
  res.json({
    status: 'success',
    service,
    binaryInstalled,
    unitInstalled,
    bound,
    user,
    code,
    approvalUrl: (bound || needsNewCode || needsInstaller) ? null : approvalUrl,
    needsInstaller,
    serviceDead,
    needsNewCode,
    apiReachable,
    stateDiag,
    playbackReady: !!(apiRoot && apiRoot.playback_ready),
    connectLog,
    pairingUrl: 'https://www.spotify.com/pair/',
    hint: bound ? 'Box-Gerät gebunden ✓ — Wiedergabe über den HiFiBerry, ganz ohne offene Apps.'
      : (needsInstaller ? 'Der Spotify-Speaker-Dienst ist NOCH NICHT INSTALLIERT — einmal ausführen, dann Auto-Reboot:'
        : (serviceDead ? 'Dienst startet nicht — Startgrund unten (Journal):'
          : (needsNewCode ? 'Der Kopplungscode ist abgelaufen oder wurde noch nicht angefragt — tappe Neuen-Code-erzeugen.'
            : 'Code auf spotify.com/pair (Handy/PC) eingeben — EINMALIG, danach dauerhaft angemeldet.'))),
  });
});

// POST /api/config/connect-install — fehlender Speaker-Dienst wird AUTOMATISCH nachgeholt
// (über denselben sudoers-Helper librebeatbox-update: Code-Zug + Komponenten-Nachholgarantie)
router.post('/connect-install', (req, res) => {
  // SOFORT antworten — der Helfer läuft im Hintergrund (git fetch + Download + Unit + Neustart)
  require('child_process').exec('sudo -n /usr/local/bin/librebeatbox-update', { timeout: 300000 }, (e, so) => {
    console.log('🔊 Spotify-Speaker Selbstinstall:', String(so || '').trim().slice(0, 300));
  });
  res.json({ status: 'success', message: 'Selbstinstallation läuft — Status folgt automatisch (bis zu 2 Min).' });
});

// ── go-librespot: Geräte-Namen + Bitrate einstellen ──
const GOLR_CONF = () => path.join(__dirname, '..', '..', 'data', 'go-librespot', 'config.yml');

router.get('/connect-settings', (req, res) => {
  let name = 'LibreBeatbox Speaker', bitrate = 'auto';
  try {
    const c = fs.readFileSync(GOLR_CONF(), 'utf8');
    const n = c.match(/^device_name:\s*"?([^"\n]*)"?.*$/m); if (n) name = n[1].trim();
    const b = c.match(/^bitrate:\s*(\d+)/m); if (b) bitrate = b[1];
  } catch (e) { /* noch nicht installiert */ }
  res.json({ status: 'success', name, bitrate });
});

router.post('/connect-settings', (req, res) => {
  const name = String(req.body.name || '').replace(/[\r\n"\\]/g, '').trim().slice(0, 48);
  const bitrate = String(req.body.bitrate || 'auto').trim();
  if (!name) return res.status(400).json({ status: 'error', message: 'Name fehlt' });
  try {
    let c = '';
    try { c = fs.readFileSync(GOLR_CONF(), 'utf8'); } catch (e) { c = ''; }
    // ── REGENERATION: fremde Zeilen (z. B. „sonst") killen den Dienst („invalid config override …": Beweis 31.12.) —
    // Basis frisch schreiben, Anmelde-Bausteil (credentials-Block) bleibt erhalten ──
    let credBlock = '  type: device_auth\n  devices: []\n';
    try {
      const cm = c.match(/credentials:\s*\n((?:\s+.+\n?)+)/m);
      if (cm && cm[1].trim()) credBlock = cm[1];
    } catch (e0) {}
    c = 'log_level: info\nserver:\n  enabled: true\n  port: 3680\naudio_backend: alsa\naudio_device: default\ncredentials:\n' + credBlock;
    c = c.split('\n').filter((l) => !/^\s*device_name:/.test(l) && !/^\s*bitrate:/.test(l)).join('\n');
    // server.port GARANTIEREN (fehlt er, bindet der Daemon auf einem ZUFALLSPORT → /auth/code + Wiedergabe unerreichbar!)
    if (!/^\s*port:\s*3680\s*$/m.test(c) && /^\s*enabled:\s*true/m.test(c)) {
      c = c.replace(/^(\s*enabled:\s*true.*)$/m, '$1\n  port: 3680');
    }
    c = 'device_name: "' + name + '"\n' + c;
    if (bitrate !== 'auto' && ['96', '160', '320'].includes(bitrate)) c = c.replace(/^(\s*audio_device:.*)$/m, '$1\nbitrate: ' + bitrate);
    fs.writeFileSync(GOLR_CONF(), c.endsWith('\n') ? c : c + '\n');
  } catch (e) { return res.status(500).json({ status: 'error', message: 'Konfig nicht schreibbar: ' + e.message }); }
  require('child_process').exec('sudo -n /usr/local/bin/librebeatbox-power connect-restart', { timeout: 20000 }, (e, so) => {
    const active = String(so || '').trim() === 'active';
    res.json({ status: active ? 'success' : 'error', message: active ? 'Name/Bitrate übernommen ✓ (Dienst neu gestartet)' : 'Dienst neustart fehlgeschlagen — Zeilenspeicher: journalctl -u librebeatbox-connect' });
  });
});

// GET /api/streaming/speaker-queue — Wiedergabeliste des Box-Speakers (go-librespot)
router.get('/speaker-queue', async (req, res) => {
  try {
    const out = await fetch('http://localhost:3680/player/queue', { signal: AbortSignal.timeout(5000) });
    if (!out.ok) return res.json({ status: 'success', empty: true, queue: [] });
    const j = await out.json();
    res.json({ status: 'success', queue: j });
  } catch (e) { res.json({ status: 'success', empty: true, queue: [] }); }
});

router.post('/connect-restart', (req, res) => {
  require('child_process').exec('sudo -n /usr/local/bin/librebeatbox-power connect-restart', { timeout: 20000 }, (e, so) => {
    const active = String(so || '').trim() === 'active';
    res.json({ status: active ? 'success' : 'error', message: active ? 'Connect-Dienst neu gestartet ✓' : 'Neustart fehlgeschlagen — journalctl -u librebeatbox-connect -n 20 schicken' });
  });
});

// ── golr FERNDIAGNOSE + SELBSTHEILUNG (Metadaten/Suche der Box · 2.4.10) ──
const golrProbe = async () => {
  const one = async (label, url) => {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(9000) });
      const t = await r.text();
      return label + ' → ' + r.status + ' ' + t.slice(0, 90);
    } catch (e) { return label + ' → ERR ' + e.message; }
  };
  return [
    await one('root', 'http://127.0.0.1:3680/'),
    await one('kontext', 'http://127.0.0.1:3680/context/tracks?uri=spotify:album:3oNyOEaR1LXCsNSVVnYBgD'),
    await one('suche', 'http://127.0.0.1:3680/search/tracks?q=Test&limit=3'),
  ].join(' | ');
};
const golrJournal = () => {
  try {
    const out = require('child_process').execSync('journalctl -u librebeatbox-connect -n 150 --no-pager -o cat 2>/dev/null | grep -viE "nothing picked up|request status" | tail -20', { timeout: 6000, encoding: 'utf8', shell: '/bin/bash' });
    return String(out).trim().slice(0, 1500) || '(leer)';
  } catch (e) { return '(journal unlesbar: ' + e.message.slice(0, 60) + ')'; }
};

router.get('/diag-golr', async (req, res) => {
  let configRaw = null;
  try { configRaw = fs.readFileSync(GOLR_CONF(), 'utf8').slice(0, 1600); } catch (e) { configRaw = 'LESEFEHLER: ' + e.message; }
  res.json({ status: 'success', configRaw, journal: golrJournal(), probe: await golrProbe() });
});

router.post('/golr-fix', async (req, res) => {
  let deviceName = null;
  try {
    const raw = fs.readFileSync(GOLR_CONF(), 'utf8');
    const m = raw.match(/^device_name:\s*"?([^"#\n]+)"?\s*$/m);
    if (m) deviceName = m[1].trim();
    try { fs.copyFileSync(GOLR_CONF(), GOLR_CONF() + '.bak'); } catch (e2) {}
  } catch (e) { /* Datei fehlt — Standardname */ }
  if (!deviceName) deviceName = 'LibreBeatbox Speaker';
  const CANON = [
    'log_level: info',
    'device_name: "' + deviceName + '"',
    'device_type: speaker',
    'zeroconf_enabled: true',
    'credentials:',
    '  type: device_auth',
    'server:',
    '  enabled: true',
    '  port: 3680',
    '  address: localhost',
    'metadata:',
    '  enabled: true',
    '  context_sweep: true',
    '  max_tracks: 800',
    'search:',
    '  enabled: true',
    'audio_backend: alsa',
    'audio_device: default',
    'bitrate: 160',
    'volume_steps: 100',
    '',
  ].join('\n');
  try { fs.writeFileSync(GOLR_CONF(), CANON); }
  catch (e) { return res.status(500).json({ status: 'error', message: 'Config nicht schreibbar: ' + e.message }); }
  try { require('child_process').execSync('chown "$(stat -c %U /opt/librebeatbox 2>/dev/null || echo oliver):$(stat -c %G /opt/librebeatbox 2>/dev/null || echo oliver)" "' + GOLR_CONF() + '" 2>/dev/null', { timeout: 4000, shell: '/bin/bash' }); } catch (e) {}
  let restarted = null;
  try { restarted = String(require('child_process').execSync('sudo -n /usr/local/bin/librebeatbox-power connect-restart', { timeout: 25000, encoding: 'utf8' })).trim(); }
  catch (e) { restarted = 'FEHLER ' + e.message; }
  await new Promise((r) => setTimeout(r, 6000));
  res.json({ status: 'success', deviceName, restarted: String(restarted || '').slice(0, 60), probe: await golrProbe(), journal: golrJournal() });
});

// ── spotifyd (alt — bleibt als Fallback-Routen) ────────────────────
const SPD_CONF = () => path.join(process.env.HOME || '/home/pi', '.config', 'spotifyd', 'spotifyd.conf');

router.get('/spotifyd-status', (req, res) => {
  const installed = fs.existsSync('/usr/local/bin/spotifyd') || !!_runSync('which', ['spotifyd'], 2000).trim();
  let active = false;
  try { active = require('child_process').execSync('systemctl is-active spotifyd', { timeout: 3000, encoding: 'utf8' }).trim() === 'active'; } catch (e) { active = false; }
  let creds = false;
  try { creds = /username\s*=/.test(fs.readFileSync(SPD_CONF(), 'utf8')); } catch (e) { creds = false; }
  res.json({ status: 'success', installed, active, creds, hint: installed ? '' : 'Install: sudo bash /tmp/lbb-install.sh --spotifyd (oder der Installer-Aufruf mit dem Flag)' });
});

// POST /api/config/spotifyd-creds {username,password} — Zugangsdaten in spotifyd.conf + Neustart (sudo-helfer)
router.post('/spotifyd-creds', (req, res) => {
  const user = String(req.body.username || '').trim().replace(/[\r\n"\\]/g, '');
  const pass = String(req.body.password || '').replace(/[\r\n]/g, '');
  if (!user || !pass) return res.status(400).json({ status: 'error', message: 'Spotify-Benutze und Passwort nötig' });
  const confPath = SPD_CONF();
  let conf = '';
  try { conf = fs.readFileSync(confPath, 'utf8'); } catch (e) {
    conf = '[global]\nbackend = "alsa"\ndevice = "default"\ndevice_name = "LibreBeatbox Speaker"\nbitrate = 160\nvolume_controller = "softvol"\nuse_mpris = false\n';
  }
  conf = conf.split('\n').filter((l) => !/^\s*(username|password)\s*=/.test(l)).join('\n');
  conf = conf.replace(/^\[global\]\s*$/m, '[global]\nusername = "' + user + '"\npassword = "' + pass + '"');
  try {
    fs.mkdirSync(path.dirname(confPath), { recursive: true });
    fs.writeFileSync(confPath, conf.endsWith('\n') ? conf : conf + '\n');
  } catch (e) { return res.status(500).json({ status: 'error', message: 'spotifyd.conf nicht schreibbar: ' + e.message }); }
  require('child_process').exec('sudo -n /usr/local/bin/librebeatbox-power spotifyd-restart', { timeout: 20000 }, (e, so) => {
    const active = String(so || '').trim() === 'active';
    console.log('🔊 spotifyd: Zugangsdaten übernommen — Neustart ' + (active ? 'OK (aktiv)' : 'fehlgeschlagen — journalctl -u spotifyd'));
    res.json({
      status: active ? 'success' : 'error',
      message: active ? 'Spotify-Speaker «LibreBeatbox Speaker» verbunden ✓' : 'Neustart fehlgeschlagen — journalctl -u spotifyd -n 20 schicken',
    });
  });
});

// GET /api/config/spotify-creds —maskierter Status der Zugangsdaten
router.get('/spotify-creds', (req, res) => {
  let sp = {};
  try { sp = ((JSON.parse(fs.readFileSync(UIP, 'utf8')) || {}).spotify) || {}; } catch (e) {}
  const envId = process.env.SPOTIFY_CLIENT_ID || '';
  const id = sp.clientId || envId;
  res.json({
    status: 'success',
    set: !!id,
    source: sp.clientId ? 'einstellungen' : (envId ? 'env' : 'none'),
    masked: id ? (id.slice(0, 4) + '…' + id.slice(-4)) : '',
    secretSet: !!(sp.clientSecret || process.env.SPOTIFY_CLIENT_SECRET),
  });
});

// POST /api/config/spotify-creds {clientId, clientSecret} — in data/settings.json speichern + live übernehmen
router.post('/spotify-creds', (req, res) => {
  const cid = String(req.body.clientId || '').trim();
  const cs = String(req.body.clientSecret || '').trim();
  if (!cid || !cs) return res.status(400).json({ status: 'error', message: 'Client-ID und Client-Secret sind beide nötig (developer.spotify.com → Dashboard → deine App)' });
  try {
    let cur = {};
    try { cur = JSON.parse(fs.readFileSync(UIP, 'utf8')) || {}; } catch (e) {}
    cur.spotify = { clientId: cid, clientSecret: cs };
    fs.writeFileSync(UIP, JSON.stringify(cur, null, 2));
  } catch (e) {
    return res.status(500).json({ status: 'error', message: 'Nicht speicherbar: ' + e.message });
  }
  try {
    const sp = require('../sources/sources').getInstance().sources.spotify;
    if (sp && sp.applyCreds) sp.applyCreds(cid, cs);
  } catch (e) { /* Quelle noch nicht initialisiert — Konstruktor liest beim Boot */ }
  res.json({ status: 'success', message: 'Gespeichert ✓ — im Spotify-Menü „Verbinden" antippen' });
});

router.post('/ping', (req, res) => {
  const wasDark = darkApplied;
  lastActivity = Date.now();
  darkApplied = false;
  if (wasDark) {
    xset('dpms force on');
    broadcastDark(false);
  }
  res.json({ status: 'success' });
});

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

// GET /api/config/system – Rechner-/Hardware-Infos (Pi: /proc + thermal; überall graceful)
function readFirstLine(file, stripNul) {
  try {
    let s = fs.readFileSync(file, 'utf8');
    if (stripNul) s = s.replace(/\0+$/g, '');
    return (s.split('\n')[0] || '').trim() || null;
  } catch (e) { return null; }
}

router.get('/system', async (req, res) => {
  try {
    const info = { hostname: os.hostname(), platform: process.platform };
    info.model = readFirstLine('/proc/device-tree/model', true) || os.arch() + ' (Test-Gerät)';
    const osr = (() => { try { const s = fs.readFileSync('/etc/os-release', 'utf8'); const m = s.match(/^PRETTY_NAME="?([^"\n]+)/m); return m && m[1]; } catch (e) { return null; } })();
    info.osName = osr || os.type();
    info.kernel = os.release() + ' / ' + os.arch();
    const cpus = os.cpus();
    info.cpu = (cpus && cpus[0]) ? cpus[0].model.replace(/\s+/g, ' ').trim() : '—';
    info.cpuCores = cpus ? cpus.length : 0;
    info.loadAvg = os.loadavg()[0].toFixed(2);
    info.cpuUsage = await cpuUsagePct();
    info.memTotalGB = +(os.totalmem() / 1024 ** 3).toFixed(1);
    info.memFreeGB = +(os.freemem() / 1024 ** 3).toFixed(1);
    const up = Math.round(os.uptime());
    info.uptime = ((up >= 86400) ? Math.floor(up / 86400) + 'd ' : '') +
      ((up % 86400 >= 3600) ? Math.floor((up % 86400) / 3600) + 'h ' : '') +
      Math.floor((up % 3600) / 60) + 'min';
    const t = readFirstLine('/sys/class/thermal/thermal_zone0/temp');
    info.cpuTemp = t ? +(parseFloat(t) / 1000).toFixed(1) : null;
    try {
      if (fs.statfsSync) {
        const st = fs.statfsSync('/');
        info.diskTotalGB = +(st.blocks * st.bsize / 1024 ** 3).toFixed(0);
        info.diskFreeGB = +(st.bfree * st.bsize / 1024 ** 3).toFixed(0);
      }
    } catch (e) { /* n/a */ }
    res.json({ status: 'success', system: info });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// GET /api/config/network — Netzwerk-Zustand des Pi (Anbindung, IPs, WLAN)
router.get('/network', (req, res) => {
  try {
    const info = { hostname: os.hostname() };
    // Standard-Route-Interface (Linux)
    let defIface = null;
    try {
      const lines = fs.readFileSync('/proc/net/route', 'utf8').trim().split('\n').slice(1);
      for (const l of lines) {
        const p = l.trim().split(/\s+/);
        if (p[1] === '00000000') { defIface = p[0]; break; }
      }
    } catch (e) { /* Nicht-Linux */ }
    info.defaultIface = defIface;

    // Interfaces: IPs/MAC/Typ (ohne loopback-Detail)
    const list = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
      const ipv4 = (addrs || []).filter((a) => a.family === 'IPv4' && a.address).map((a) => a.address);
      const ipv6 = (addrs || []).filter((a) => a.family === 'IPv6').map((a) => a.address.split('%')[0]);
      list.push({
        name,
        type: name.startsWith('wl') ? 'WLAN' : (name.startsWith('eth') || name.startsWith('en') ? 'LAN' : (name === 'lo' ? 'Loopback' : 'Sonstige')),
        addresses: ipv4,
        ipv6: ipv6.slice(0, 1),
        mac: (addrs && addrs[0] && addrs[0].mac) || '',
        up: ipv4.length > 0,
      });
    }
    info.interfaces = list;

    // WLAN-Details (SSID/Signal) — nur wenn WLAN aktiv, graceful ohne Root
    const wl = list.find((i) => i.type === 'WLAN');
    if (wl) {
      try {
        const out = require('child_process')
          .spawnSync('iw', ['dev', wl.name, 'link'], { timeout: 2500 }).stdout;
        const txt = out ? out.toString() : '';
        const sig = txt.match(/signal:\s*(-?\d+)/);
        const ssid = txt.match(/SSID:\s*(.+)/);
        info.wifi = { ssid: ssid ? ssid[1].trim() : null, signalDbm: sig ? +sig[1] : null };
      } catch (e) { /* iw fehlt/keine Rechte */ }
    }

    res.json({ status: 'success', network: info });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
});

// ── Speicher: Musik-Ordner + Netzwerk-Mounts (SMB/NFS via NOPASSWD-Helper) ──
function listNetMounts() {
  try {
    const seen = new Set();
    const out = [];
    fs.readFileSync('/proc/mounts', 'utf8').split('\n')
      .filter((l) => l.includes(' cifs ') || l.includes(' nfs'))
      .forEach((l) => {
        const p = l.split(' ');
        // Gestapelte Mounts (automount + manuell) auf denselben Punkt → 1 Zeile
        if (seen.has(p[1])) return;
        seen.add(p[1]);
        out.push({ source: p[0], mountPoint: p[1], type: p[2] });
      });
    return out;
  } catch (e) { return []; }
}

function updateEnvMusicDir(p) {
  try {
    const envPath = path.join(__dirname, '..', '..', '.env');
    let txt = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    const re = /(^|\n)MUSIC_DIR=.*?(\n|$)/;
    txt = re.test(txt) ? txt.replace(re, `$1MUSIC_DIR=${p}\n`) : (txt + (txt.endsWith('\n') ? '' : '\n') + `MUSIC_DIR=${p}\n`);
    fs.writeFileSync(envPath, txt, 'utf8');
    console.log('💾 MUSIC_DIR in .env geschrieben:', p);
  } catch (e) { console.warn('⚠️ .env MUSIC_DIR nicht geschrieben:', e.message); }
}

function storageHelper(cmd, timeout = 40000) {
  const { execSync } = require('child_process');
  try {
    execSync(cmd, { timeout, stdio: 'pipe' });
    return true;
  } catch (e) {
    const out = String((e.stdout || '') + (e.stderr || '') + ' ' + (e.message || ''));
    const HELP_CMD = 'sudo install -m 0755 /opt/librebeatbox/scripts/storage.sh /usr/local/bin/librebeatbox-storage && echo "oliver ALL=(root) NOPASSWD: /usr/local/bin/librebeatbox-storage" | sudo tee /etc/sudoers.d/2-librebeatbox-storage && sudo chmod 0440 /etc/sudoers.d/2-librebeatbox-storage';
    // 1) Helper-Binary fehlt
    if (e.status === 127 || /command not found/i.test(out)) {
      throw new Error('Storage-Helper fehlt — auf dem Pi einmal: ' + HELP_CMD);
    }
    // 2) Sudo selbst weigert sich (Regel fehlt) — NUR dann!
    if (/a password is required|no tty present|not allowed to execute|not in the sudoers file/i.test(out)) {
      throw new Error('Sudo-Freigabe für den Storage-Helper fehlt — auf dem Pi einmal: ' + HELP_CMD);
    }
    // 3) Echter Fehler vom Mount (Share falsch, Passwort, Netzwerk …) — unverändert weiterreichen!
    const lines = out.split('\n').filter((l) => l.trim());
    throw new Error(lines[lines.length - 1] || 'Mount fehlgeschlagen');
  }
}

function musicDirConfig() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'music-dir.json'), 'utf8')); }
  catch (e) { return null; }
}
function setMusicDirConfig(p) {
  try {
    fs.mkdirSync(path.join(__dirname, '..', '..', 'data'), { recursive: true });
    fs.writeFileSync(path.join(__dirname, '..', '..', 'data', 'music-dir.json'), JSON.stringify({ path: p, updatedAt: Date.now() }), 'utf8');
    return true;
  } catch (e) { return false; }
}

function localSource() {
  try { return SourcesManager.getInstance().sources.local || null; } catch (e) { return null; }
}

function rescanLocal() {
  const l = localSource();
  if (l && l.scanDefaultPaths) l.scanDefaultPaths();
}

router.get('/storage', (req, res) => {
  const l = localSource();
  res.json({
    status: 'success',
    musicDir: (musicDirConfig() || {}).path || process.env.MUSIC_DIR || '',
    scanPaths: (l && l.paths) || [],
    mounts: listNetMounts(),
  });
});

router.post('/storage/music-dir', (req, res) => {
  try {
    const p = String((req.body && req.body.path) || '').trim();
    if (!p || !p.startsWith('/')) throw new Error('Pfad muss mit / beginnen');
    if (!fs.existsSync(p)) throw new Error('Ordner nicht gefunden: ' + p);
    process.env.MUSIC_DIR = p;               // Env (legacy, Anzeige)
    setMusicDirConfig(p);                    // BOOTFEST: Bibliothek + Lokal-Scan lesen diese Datei zuerst
    updateEnvMusicDir(p);
    rescanLocal();
    // Bibliothek automatisch scannen — NUR der gewählte Musik-Ordner (kein Default-Brei)
    try { require('../library').musicLibrary.startScan([p]); }
    catch (e) { console.warn('Auto-Bibliotheksscan nicht gestartet:', e.message); }
    const l = localSource();
    res.json({ status: 'success', musicDir: p, scanPaths: (l && l.paths) || [], message: 'Musik-Ordner übernommen und Quellen neu gescannt' });
  } catch (error) { res.status(400).json({ status: 'error', message: error.message }); }
});

router.post('/storage/mount', (req, res) => {
  try {
    const b = req.body || {};
    const type = b.type === 'nfs' ? 'nfs' : 'smb';
    const server = String(b.server || '').trim();
    const share = String(b.share || '').replace(/^\/+|\/+$/g, '');
    const mp = String(b.mountPoint || '').trim() || '/media/pi/musik';
    const q = (v) => String(v).replace(/'/g, "'\\''");
    if (!server) throw new Error('Server fehlt');
    if (!mp.startsWith('/')) throw new Error('Einhängepunkt muss mit / beginnen');

    let credArg = "''";
    let credPath = null;
    if (type === 'smb' && (b.username || b.password)) {
      credPath = path.join(__dirname, '..', '..', 'data', '.smb-pw');
      let cred = `username=${b.username || 'guest'}\n`;
      if (b.password) cred += `password=${b.password}\n`;
      if (b.domain) cred += `domain=${b.domain}\n`;
      fs.writeFileSync(credPath, cred, 'utf8');
      fs.chmodSync(credPath, 0o600);
      credArg = q(credPath);
    }

    if (type === 'smb') {
      if (!share) throw new Error('Freigabe-Name fehlt');
      const src = `//${server}/${share}`;                     // Erst berechnen — keine verschachtelte Template-Interpolation!
      const mountCmd = `sudo -n /usr/local/bin/librebeatbox-storage mount-smb '${q(src)}' '${q(mp)}' ${credArg}`;
      if (!b.persistent) storageHelper(mountCmd, 60000);
      else {
        const fstabCmd = `sudo -n /usr/local/bin/librebeatbox-storage fstab '${q(src)}' '${q(mp)}' smb ${credArg}`;
        storageHelper(fstabCmd, 20000);
        storageHelper(mountCmd, 60000);
      }
    } else {
      const mountCmd = `sudo -n /usr/local/bin/librebeatbox-storage mount-nfs '${q(server)}' '${q(mp)}'`;
      if (!b.persistent) storageHelper(mountCmd, 60000);
      else {
        const fstabCmd = `sudo -n /usr/local/bin/librebeatbox-storage fstab '${q(server)}' '${q(mp)}' nfs`;
        storageHelper(fstabCmd, 20000);
        storageHelper(mountCmd, 60000);
      }
    }

    rescanLocal();
    // ACHTUNG: KEIN automatischer Bibliothek-Scan hier — zuerst darf der Nutzer
    // im gemounteten Ordner den richtigen Musik-Unterordner wählen (Ordner-Browser
    // öffnet sich auf dem Mount). Der Scan startet bei der ORDNERWAHL (storage/music-dir).

    res.json({
      status: 'success',
      mounts: listNetMounts(),
      message: `${type.toUpperCase()}-Ordner verbunden — Quellen neu gescannt`,
    });
  } catch (error) { res.status(400).json({ status: 'error', message: error.message }); }
});

router.post('/storage/unmount', (req, res) => {
  try {
    const mp = String((req.body && req.body.mountPoint) || '').trim();
    if (!mp.startsWith('/')) throw new Error('Einhängepunkt muss mit / beginnen');
    storageHelper(`sudo -n /usr/local/bin/librebeatbox-storage umount '${q2(mp)}'`);
    if (req.body && req.body.removePersistent) storageHelper(`sudo -n /usr/local/bin/librebeatbox-storage fstab-remove '${q2(mp)}'`);
    rescanLocal();
    res.json({ status: 'success', mounts: listNetMounts(), message: 'Netzwerk-Ordner getrennt' });
  } catch (error) { res.status(400).json({ status: 'error', message: error.message }); }
});
function q2(v) { return String(v).replace(/'/g, "'\\''"); }

// ── Netzwerk-Suche: SMB/NFS-Server im lokalen Netz finden ──
const net = require('net');
function _netProbe(ip, port, timeout = 1200) {
  return new Promise((resolve) => {
    try {
      const s = net.createConnection({ host: ip, port });
      let done = false;
      const fin = (ok) => { if (!done) { done = true; try { s.destroy(); } catch (e) {} resolve(ok); } };
      s.setTimeout(timeout, () => fin(false));
      s.once('connect', () => fin(true));
      s.once('error', () => fin(false));
    } catch (e) { resolve(false); }
  });
}

function _runSync(cmd, args, timeout = 3500) {
  try {
    const { spawnSync } = require('child_process');
    const r = spawnSync(cmd, args, { timeout, encoding: 'utf8' });
    return (r.stdout || '') + (r.stderr || '');
  } catch (e) { return ''; }
}

router.get('/storage/discover', async (req, res) => {
  try {
    const found = [];
    const seen = new Map(); // ip → {name, types:Set}
    const add = (ip, name, type, via) => {
      if (!ip || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return;
      if (!seen.has(ip)) seen.set(ip, { name: name || '', types: new Set(), via });
      const e = seen.get(ip);
      if (name && (!e.name || e.name === ip)) e.name = name;
      e.types.add(type);
    };

    // 0) Eigenes Subnetz → VOLL-SCAN (SMB 445 / NFS 2049, parallel, ~2 s)
    //    Findet auch stumme NAS ohne mDNS/NetBIOS — verlässlichste Methode.
    let subnetBase = null;
    for (const [iname, addrs] of Object.entries(os.networkInterfaces())) {
      if (iname.startsWith('lo')) continue;
      for (const a of addrs || []) {
        if (a.family === 'IPv4' && !a.internal) { subnetBase = a.address.split('.').slice(0, 3).join('.'); break; }
      }
      if (subnetBase) break;
    }
    if (subnetBase) {
      const targets = [];
      for (let i = 1; i <= 254; i++) targets.push(subnetBase + '.' + i);
      let idx = 0;
      const CONC = 96;
      const worker = async () => {
        while (idx < targets.length) {
          const ip = targets[idx++];
          const [smb, nfs] = await Promise.all([_netProbe(ip, 445, 500), _netProbe(ip, 2049, 500)]);
          if (smb) add(ip, null, 'SMB', 'Scan');
          else if (nfs) add(ip, null, 'NFS', 'Scan');
        }
      };
      await Promise.all(Array.from({ length: CONC }, worker));
    }

    // 1) mDNS (avahi): SMB + NFS
    const av = _runSync('avahi-browse', ['-rt', '_smb._tcp'], 4000) + _runSync('avahi-browse', ['-rt', '_nfs._tcp'], 4000);
    av.split('\n').forEach((l) => {
      if (!l.startsWith('=')) return;
      const f = l.split(';');
      if (f.length > 7 && f[0] === '=') add(f[6] && /^\d+\./.test(f[6]) ? f[6] : null, f[4] || f[3], f[4] && f[4].includes('_nfs') ? 'NFS' : 'SMB', 'mDNS');
    });

    // 2) NetBIOS (nmblookup — ältere Windows/NAS)
    const nb = _runSync('nmblookup', ['-S', '__SAMBA__'], 4000);
    [...nb.matchAll(/(\d+\.\d+\.\d+\.\d+)\s+(\S*)<00>/g)].forEach((m) => add(m[1], m[2], 'SMB', 'NetBIOS'));

    // 3) Bekannte Hosts aus der ARP-Tabelle
    try {
      fs.readFileSync('/proc/net/arp', 'utf8').split('\n').slice(1).forEach((l) => {
        const p = l.trim().split(/\s+/);
        if (p[0] && /^\d+\./.test(p[0]) && p[3] && p[3] !== '00:00:00:00:00:00') add(p[0], null, 'Host', ' ARP');
      });
    } catch (e) { /* Nicht-Linux */ }

    // 4) Port-Probe: wer spricht SMB (445) / NFS (2049)?
    const ips = [...seen.keys()];
    await Promise.all(ips.map(async (ip) => {
      const [smb, nfs] = await Promise.all([_netProbe(ip, 445), _netProbe(ip, 2049)]);
      const e = seen.get(ip);
      if (smb) e.types.add('SMB');
      if (nfs) e.types.add('NFS');
    }));

    ips.forEach((ip) => {
      const e = seen.get(ip);
      e.types.delete('Host');
      const type = e.types.has('SMB') ? 'SMB' : (e.types.has('NFS') ? 'NFS' : 'Host');
      if (type === 'Host') return; // Router/Handys ohne SMB/NFS interessieren hier nicht
      found.push({ address: ip, name: e.name || ip, type, via: e.via.trim() });
    });

    res.json({ status: 'success', found });
  } catch (error) { res.status(500).json({ status: 'error', message: error.message }); }
});

// GET /api/config/storage/shares?host=&type= — Freigabe-Liste des Servers
router.get('/storage/shares', (req, res) => {
  try {
    const host = String(req.query.host || '').trim().replace(/[^\w.-]/g, '');
    const type = String(req.query.type || 'smb');
    const bin = type === 'nfs' ? 'showmount' : 'smbclient';
    const have = _runSync('which', [bin], 2000).trim();
    if (!have) {
      return res.status(501).json({ status: 'error', message: bin + ' fehlt auf dem Pi — Installer einmal erneut laufen lassen (sudo) — er installiert ' + bin + '.' });
    }
    let shares = [];
    if (type === 'nfs') {
      const out = _runSync('showmount', ['-e', host], 5000);
      out.split('\n').slice(1).forEach((l) => {
        const p = l.trim().split(/\s+/)[0];
        if (p && p.startsWith('/')) shares.push(p);
      });
    } else {
      const out = _runSync('smbclient', ['-L', '//' + host, '-N', '-g'], 6000);
      [...out.matchAll(/Disk\|([^|]+)\|/g)].forEach((m) => {
        const name = m[1].trim();
        if (name && !/^(IPC\$|print\$)$/i.test(name)) shares.push(name);
      });
    }
    res.json({
      status: 'success',
      shares,
      hint: shares.length ? '' : 'Keine Freigaben lesbar — Freigabe einfach MANUELL eintragen (z. B. medien).',
    });
  } catch (error) { res.status(500).json({ status: 'error', message: error.message }); }
});

// GET /api/config/storage/browse?path=/… — Ordner-Browser für die Musikauswahl
const BROWSE_SKIP = ['/proc', '/sys', '/dev', '/boot', '/run'];
router.get('/storage/browse', (req, res) => {
  let p = String(req.query.path || '/').trim();
  try {
    if (!p.startsWith('/')) p = '/' + p;
    p = p.replace(/\/+$/, '') || '/';
    if (BROWSE_SKIP.some((s) => p === s || p.startsWith(s + '/'))) {
      throw new Error('Systemordner werden nicht durchsucht');
    }
    if (!fs.existsSync(p)) throw new Error('Ordner nicht gefunden: ' + p);
    const st = fs.statSync(p);
    if (!st.isDirectory()) throw new Error('Kein Ordner: ' + p);
    const dirs = fs.readdirSync(p, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, 'de'));
    const parent = p === '/' ? null : (p.split('/').slice(0, -1).join('/') || '/');
    res.json({ status: 'success', path: p, parent, dirs });
  } catch (error) {
    const msg = (error && error.code === 'ENOENT') ? ('Ordner nicht gefunden: ' + p) : (error.message || 'Browsing fehlgeschlagen');
    res.status(400).json({ status: 'error', message: msg });
  }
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

/* GET /api/config/rotate – Status der Systemrotation (cmdline.txt) */
router.get('/rotate', (req, res) => {
  try {
    const { execSync } = require('child_process');
    const out = execSync('sudo -n /usr/local/bin/librebeatbox-rotate info', {
      encoding: 'utf8', timeout: 6000,
    }).trim();
    const info = {};
    out.split('\n').forEach((l) => {
      const [k, v] = l.split('=');
      if (k) info[k] = v;
    });
    res.json({ status: 'success', ...info });
  } catch (error) {
    res.status(501).json({
      status: 'error',
      message: 'Rotier-Tool nicht installiert – Installer einmalig erneut laufen lassen (sudo)',
    });
  }
});

/* POST /api/config/rotate {angle} – Bildausgabe (Framebuffer) drehen */
router.post('/rotate', (req, res) => {
  const angle = parseInt(req.body.angle, 10);
  if (![0, 90, 180, 270].includes(angle)) {
    return res.status(400).json({ status: 'error', message: 'Winkel muss 0, 90, 180 oder 270 sein' });
  }
  const { exec } = require('child_process');
  const MATS = {
    0: '1,0,0,0,1,0,0,0,1',
    90: '0,-1,479,1,0,0,0,0,1',
    180: '-1,0,799,0,-1,479,0,0,1',
    270: '0,1,0,-1,0,799,0,0,1',
  };
  const matrix = MATS[angle];
  const conn = process.env.LIBREBEATBOX_CONNECTOR || 'DSI-1';
  // SOFORT: transformiert als Dienst-Benutzer (bewiesener Weg: DISPLAY=:0)
  exec(`DISPLAY=:0 xrandr --output ${conn} --transform "${matrix}"`, { timeout: 8000 }, (terr) => {
    const immediate = !terr;
    const TOUCH_MATS = {
      0: '1 0 0 0 1 0 0 0 1',
      90: '0 -1 1 1 0 0 0 0 1',
      180: '-1 0 1 0 -1 1 0 0 1',
      270: '0 1 0 -1 0 1 0 0 1',
    };
    exec(`DISPLAY=:0 bash -c 'xinput list 2>/dev/null | grep -iE "touch|ft5x|ft5406|raspberrypi-ts" | grep -oE "id=[0-9]+" | grep -oE "[0-9]+" | while read d; do xinput set-prop "$d" --type=float "libinput Calibration Matrix" ${TOUCH_MATS[angle]}; done'`, { timeout: 8000 }, (terr2) => {
    const touchApplied = !terr2;
    exec(`sudo -n /usr/local/bin/librebeatbox-rotate ${angle}`, { timeout: 15000 }, (err, stdout) => {
    if (err) {
      return res.status(500).json({
        status: 'error',
        message: 'Systemrotation fehlgeschlagen',
        hint: 'Root-Tool nicht per sudo ausführbar – sudoers-Regel prüfen (Installer v1.6+)',
      });
    }
    const info = {};
    String(stdout).trim().split('\n').forEach((l) => {
      const [k, ...rest] = l.split('=');
      if (k && rest.length) info[k] = rest.join('=');
    });
    res.json({
      status: 'success',
      angle,
      connector: info.CONN || '?',
      immediate,
      xtransformError: terr ? String(terr.message || terr).slice(0, 120) : null,
      message: (info.MSG || 'gesetzt') + (immediate ? ' + SOFORT angezeigt' : ' + X-Transform sofort attempted'),
    });
    });
  });
});

// GET /api/config/rotate – Status der Systemrotation (cmdline.txt)
router.get('/rotate', (req, res) => {
  try {
    const { execSync } = require('child_process');
    const out = execSync('/usr/local/bin/librebeatbox-rotate info', {
      encoding: 'utf8', timeout: 6000,
    }).trim();
    const info = {};
    out.split('\n').forEach((l) => {
      const [k, v] = l.split('=');
      if (k && v !== undefined) info[k] = v;
    });
    res.json({ status: 'success', ...info });
  } catch (error) {
    res.status(501).json({
      status: 'error',
      message: 'Rotier-Tool nicht installiert – Installer einmalig erneut laufen lassen (sudo)',
    });
  }
});

// POST /api/config/rotate {angle} – Bildausgabe (Framebuffer) drehen
router.post('/rotate', (req, res) => {
  const angle = parseInt(req.body.angle, 10);
  if (![0, 90, 180, 270].includes(angle)) {
    return res.status(400).json({ status: 'error', message: 'Winkel muss 0, 90, 180 oder 270 sein' });
  }
  const { exec } = require('child_process');
  exec(`/usr/local/bin/librebeatbox-rotate ${angle}`, { timeout: 15000 }, (err, stdout) => {
    if (err) {
      return res.status(500).json({
        status: 'error',
        message: 'Systemrotation fehlgeschlagen',
        hint: 'Tool wird vom Installer eingerichtet (einmalig mit sudo laufen lassen)',
      });
    }
    const info = {};
    String(stdout).trim().split('\n').forEach((l) => {
      const [k, ...rest] = l.split('=');
      if (k && rest.length) info[k] = rest.join('=');
    });
    res.json({
      status: 'success',
      angle,
      connector: info.CONN || '?',
      immediate,
      touchApplied,
    });
    });
  });
});

// POST /api/config/system-power — Neu starten / Herunterfahren (via NOPASSWD-Helper)
router.post('/system-power', (req, res) => {
  const action = (req.body && req.body.action === 'shutdown') ? 'shutdown' : 'reboot';
  const { exec } = require('child_process');
  exec(`sudo -n /usr/local/bin/librebeatbox-power ${action}`, { timeout: 6000 }, (err) => {
    if (err) {
      return res.status(501).json({
        status: 'error',
        message: 'Power-Helper fehlt. Auf dem Pi einmal: sudo install -m 0755 /opt/librebeatbox/scripts/power.sh /usr/local/bin/librebeatbox-power && echo "oliver ALL=(root) NOPASSWD: /usr/local/bin/librebeatbox-power" | sudo tee /etc/sudoers.d/1-librebeatbox-power && sudo chmod 0440 /etc/sudoers.d/1-librebeatbox-power'
      });
    }
    res.json({
      status: 'success',
      message: action === 'reboot'
        ? 'System startet neu — die Kiosk-Oberfläche kommt von selbst zurück'
        : 'Player fährt herunter — der Player ist danach aus'
    });
  });
});

// POST /api/osk-toggle – System-Tastatur (matchbox) ein/aus (X-Ebene):
// liegt üBER allen Fenstern — auch auf externen Seiten wie dem Spotify-Login.
// POST /api/config/osk {on:true|false} — matchbox-Tastatur FÜR FREMDE SEITEN (Spotify-Login)
// Startet, VERIFIZIERT (läuft sie wirklich?) und hebt sie über das Fullscreen-Chromium (wmctrl, on-top).
router.post('/osk', (req, res) => {
  const on = !!req.body.on;
  const exec = require('child_process').exec;
  const bash = (cmd, t = 6000) => new Promise((ok) => exec('bash -c ' + JSON.stringify(cmd), { timeout: t, encoding: 'utf8' }, (e, so) => ok({ err: e, out: String(so || '') })));
  (async () => {
    if (!on) {
      await bash('pkill -f matchbox-keyboard >/dev/null 2>&1; echo done');
      // Vollbild des Kiosk-Chromium wiederherstellen
      const list2 = await bash('DISPLAY=:0 wmctrl -lx 2>/dev/null | head -8');
      const winId2 = (list2.out.match(/^\s*(0x[0-9a-fA-F]+)\s+\S*chromium/i) || [])[1];
      if (winId2) await bash('DISPLAY=:0 wmctrl -i -r ' + winId2 + ' -b add,fullscreen');
      console.log('⌨️ matchbox-Tastatur: AUS' + (winId2 ? ' · Kiosk-Vollbild wieder her' : ''));
      return res.json({ status: 'success', on: false, running: false });
    }
    await bash('pgrep -f matchbox-keyboard >/dev/null || (DISPLAY=:0 setsid matchbox-keyboard >/dev/null 2>&1 &); sleep 0.7');
    const chk = await bash('DISPLAY=:0 pgrep -f matchbox-keyboard >/dev/null && echo LAEUFT || echo FEHLT');
    const running = /LAEUFT/.test(chk.out);
    let winId = null;
    if (running) {
      // Fullscreen-Chromium temporaer aus dem Weg: matchbox muss SICHTBAR sein
      const list = await bash('DISPLAY=:0 wmctrl -lx 2>/dev/null | head -8');
      console.log('⌨️ wmctrl -lx: ' + String(list.out || '').trim().split('\n').slice(0, 4).join(' | '));
      winId = (list.out.match(/^\s*(0x[0-9a-fA-F]+)\s+\S*chromium/i) || [])[1] || null;
      if (winId) {
        await bash('DISPLAY=:0 wmctrl -i -r ' + winId + ' -b remove,fullscreen');   // Fensternmodus waehrend Login
        console.log('⌨️ Chromium ' + winId + ' aus dem Vollbild (Fensternmodus waehrend Login)');
      }
      await bash('command -v wmctrl >/dev/null 2>&1 && DISPLAY=:0 wmctrl -x -r matchbox -b add,above 2>/dev/null; true');
    }
    const hint = running
      ? (winId ? '' : 'Kiosk-Chromium-Fenster nicht gefunden — Journal-Zeile ⌨️ wmctrl -lx schicken')
      : 'matchbox-keyboard fehlt — Terminal: sudo apt-get install -y matchbox-keyboard wmctrl';
    console.log('⌨️ matchbox-Tastatur: ' + (running ? ('AN (Fremdseite' + (winId ? ', Chromium im Fensternmodus' : '') + ')') : 'FEHLT — ' + hint));
    res.json(running ? { status: 'success', on: true, running: true, winId: !!winId } : { status: 'error', on: true, running: false, hint });
  })();
});

router.post('/osk-toggle', (req, res) => {
  const { exec } = require('child_process');
  exec('bash -c \'if pgrep -f matchbox-keyboard >/dev/null; then pkill -f matchbox-keyboard; echo AUS; else DISPLAY=:0 setsid matchbox-keyboard >/dev/null 2>&1 & echo AN; fi\'', { timeout: 5000 }, (err, stdout) => {
    if (err) return res.status(500).json({ status: 'error', message: 'matchbox-keyboard fehlt: sudo apt-get install -y matchbox-keyboard' });
    res.json({ status: 'success', output: String(stdout || '').trim() });
  });
});

// GET /api/config/version — lokale Version + Build + Fernstand (Update verfügbar?)
router.get('/version', async (req, res) => {
  const { exec } = require('child_process');
  const cwd = path.join(__dirname, '..', '..');
  let version = '1.0.0';
  try { version = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')).version || '1.0.0'; } catch (e) {}
  let build = null, remote = null;
  const run = (cmd, to) => new Promise((ok) => exec(cmd, { cwd, timeout: to, encoding: 'utf8' }, (e, so) => ok(e ? null : String(so || '').trim())));
  build = await run('git rev-parse --short HEAD', 5000);
  // SEMVER: version = MAJOR.MINOR.PATCH aus package.json (manuell gepflegt) —
  // Commit-Zähler und Bau-Hash sind reine INFORMATION, kein Teil der Versionsnummer
  const commits = parseInt(await run('git rev-list --count HEAD', 5000), 10) || 0;
  remote = (await run('git ls-remote origin -h refs/heads/main', 12000) || '').slice(0, 7) || null;
  res.json({
    status: 'success',
    version,                // SemVer, z. B. 2.0.0
    versionFull: version,   // Kompatibilitätsfeld (früher 1.0.0.N) — jetzt reines SemVer
    commits,                // nur Info (UI zeigt es getrennt)
    build,
    remote,
    updateAvailable: !!(build && remote && build !== remote),
  });
});

// POST /api/config/update — Update anstoßen (sudo-Helfer librebeatbox-update: pull + Neustart)
router.post('/update', (req, res) => {
  const { exec } = require('child_process');
  exec('sudo -n /usr/local/bin/librebeatbox-update', { timeout: 180000 }, (e, so, se) => {
    const out = String((so || '') + (se || '')).trim().slice(0, 300);
    if (e) { console.warn('🔄 Update-Helper:', out || e.message); }
    else { console.log('🔄 Update abgeschlossen: ' + out); }
  });
  res.json({ status: 'success', message: 'Update läuft — nach dem Zug startet der Dienst neu und das Display lädt von selbst.' });
});

// GET /api/config/wifi — WLAN-Netze scannen (sudo-Helfer librebeatbox-wifi)
router.get('/wifi', (req, res) => {
  const { execFile } = require('child_process');
  execFile('sudo', ['-n', '/usr/local/bin/librebeatbox-wifi', 'list'], { timeout: 25000 }, (e, so, se) => {
    if (e) {
      return res.status(501).json({ status: 'error', message: 'WLAN-Helfer nicht installiert — Installer erneut laufen lassen (sudo). Er sagt: ' + String((se || e.message) || '').slice(0, 120) });
    }
    const nets = [];
    for (const line of String(so || '').split('\n').filter(Boolean)) {
      const parts = line.split('|');
      const sig = parseInt(parts[0], 10) || 0;
      const flags = String(parts[1] || '');
      const ssid = String(parts[2] || '').trim();
      if (!ssid || ssid === '--') continue;
      const open = !(/WPA|WEP/i.test(flags));
      const prev = nets.find((n) => n.ssid === ssid);
      if (prev) {
        if (sig > prev.signal) prev.signal = sig;
        if (open && !prev.open) prev.open = true;   // freie Variante zählt (Netze teilen SSID)
      } else {
        nets.push({ ssid, signal: sig, open });
      }
    }
    res.json({ status: 'success', networks: nets.sort((x, y) => y.signal - x.signal).slice(0, 25) });
  });
});

// POST /api/config/wifi {ssid, psk} — WLAN-Zugang übernehmen (offen: psk leer)
router.post('/wifi', (req, res) => {
  const ssid = String(req.body.ssid || '').slice(0, 64);
  const psk = String(req.body.psk || '').slice(0, 96);
  if (!ssid) return res.status(400).json({ status: 'error', message: 'Kein Netzwerk gewählt' });
  const { execFile } = require('child_process');
  execFile('sudo', ['-n', '/usr/local/bin/librebeatbox-wifi', 'connect', ssid, psk], { timeout: 45000 }, (e, so, se) => {
    const out = String((so || '') + (se || '')).trim().slice(0, 200);
    console.log('📡 WLAN-Wechsel zu «' + ssid + '»: ' + (out || (e ? 'Fehler' : 'OK')));
    if (e) return res.json({ status: 'error', message: 'Verbindung nicht übernommen', detail: out });
    res.json({ status: 'success', message: 'WLAN übernommen — die Verbindung wechselt (kann wenige Sekunden dauern)' });
  });
});

module.exports = router;
// WebSocket-Brücke (Display dunkel/wach → Clients legen den Weck-Fang über die Oberfläche)
module.exports.ioRef = null;
module.exports.setSocketIo = (io) => {
  module.exports.ioRef = io;
  io.on('connection', (socket) => {
    if (darkApplied) socket.emit('display:dark');   // Client, der während Dunkelheit verbindet
  });
};
