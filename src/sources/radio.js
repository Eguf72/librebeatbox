/**
 * Internet Radio Database & Player
 *
 * Stations-Datenbank: RadioBrowser.info (Offene Community-Datenbank,
 * kostenlos, keine API-Keys) – Top-Stationen nach Hörern, Suche nach
 * Name/Tag. Caching in data/radio-stations.json überlebt Neustarts.
 * Wiedergabe über den System-Player (ffplay) → ALSA → HiFiBerry.
 */

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

// RadioBrowser-API-Reihen (mit Fallback)
const RADIOBROWSER_HOSTS = [
  'https://all.api.radio-browser.info',
  'https://de1.api.radio-browser.info',
  'https://nl1.api.radio-browser.info',
];

class RadioSource extends EventEmitter {
  constructor(options) {
    super();
    this.id = 'radio';
    this.name = 'Internet Radio';
    this.stations = [];
    this.currentStation = null;
    this.isPlaying = false;
    this.playbackBuffer = null;
    this.cachedAt = 0;
    this.fetching = false;

    // Persistenter Cache (Stationen überleben Neustarts)
    this.cachePath = path.join(__dirname, '..', '..', 'data', 'radio-stations.json');
    this.ccPath = path.join(__dirname, '..', '..', 'data', 'radio-country.json');
    this._country = null;
    this._countryAt = 0;
    try {
      if (fs.existsSync(this.cachePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.cachePath, 'utf8'));
        if (Array.isArray(parsed.stations) && parsed.stations.length > 0) {
          this.stations = parsed.stations;
          this.cachedAt = parsed.fetchedAt || Date.now();
          console.log(`📻 ${this.stations.length} Stationen aus Cache geladen`);
        } else {
          console.log('📻 Radio-Cache leer oder ungültig. Initialisiere mit Samples.');
          this.stations = this.generateSampleStations();
        }
      }
    } catch (e) {
      console.warn('⚠️ Radio-Cache nicht lesbar:', e.message);
      this.stations = this.generateSampleStations(); // Fallback bei Lesefehler
    }

    // Default-Kategorien (Tag-Chips der UI)
    if (options && options.categories) {
      this.categories = options.categories;
    } else {
      this.categories = [
        'News', 'Sports', 'Music', 'Talk', 'Entertainment',
        'Jazz', 'Classical', 'Rock', 'Pop', 'Oldies'
      ];
    }
  }

  /** RadioBrowser-API mit Server-Fallback + Timeout */
  async _apiFetch(apiPath, timeoutMs = 9000) {
    let lastErr = null;
    for (const host of RADIOBROWSER_HOSTS) {
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        const res = await fetch(host + apiPath, {
          headers: { 'User-Agent': 'LibreBeatbox/1.0 (+https://github.com/Eguf72/librebeatbox)' },
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('RadioBrowser nicht erreichbar');
  }

  /** RadioBrowser-Eintrag → internes Stationsformat */
  _mapStation(rb) {
    const tags = String(rb.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
    return {
      id: rb.stationuuid || `rb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      name: String(rb.name || '').trim().slice(0, 80),
      url: rb.url_resolved || rb.url || '',
      category: tags[0] ? tags[0][0].toUpperCase() + tags[0].slice(1) : 'Musik',
      tags: tags.slice(0, 3).join(', '),
      country: rb.country || '',
      codec: rb.codec || '',
      bitrate: rb.bitrate || 0,
      clicks: rb.clickcount || 0,
      favicon: rb.favicon || '',
    };
  }

  /**
   * Top-Stationen laden (nach Klicks/Hörern), mit Cache.
   * @param {boolean} force Cache umgehen & frisch holen
   */
  async fetchStations(force = false) {
    this.fetching = true;
    try {
      if (!force && this.stations.length > 0) {
        return this.stations;
      }

      console.log('📡 Lade Top-Stationen von RadioBrowser.info …');
      const raw = await this._apiFetch(
        '/json/stations/search?limit=250&hidebroken=true&order=clickcount&reverse=true'
      );

      const seen = new Set();
      const mapped = (Array.isArray(raw) ? raw : [])
        .map((rb) => this._mapStation(rb))
        .filter((s) => s.url && /^https?:\/\//.test(s.url) && s.name && !seen.has(s.name.toLowerCase()))
        .slice(0, 250);
      seen.clear();
      mapped.forEach((s) => seen.add(s.name.toLowerCase()));

      this.stations = mapped;
      this.cachedAt = Date.now();
      this.persistCache();

      this.emit('stationsLoaded', { count: this.stations.length });
      console.log(`✅ ${this.stations.length} Stationen geladen`);
      return this.stations;

    } catch (error) {
      console.error('Radio stations fetch error:', error.message);
      return this.stations;
    } finally {
      this.fetching = false;
    }
  }

  /**
   * Suche: nach Name (q) und/oder Tag (tag) und/oder Land (country, z. B. 'DE')
   */
  async searchStations({ q = '', tag = '', country = '', limit = 80 } = {}) {
    const params = new URLSearchParams({
      limit: String(Math.min(150, Math.max(10, limit))),
      hidebroken: 'true',
      order: 'clickcount',
      reverse: 'true',
    });
    if (q) params.set('name', q);
    if (tag) params.set('tagList', tag);
    if (country) params.set('countrycode', String(country).toUpperCase());

    const raw = await this._apiFetch('/json/stations/search?' + params.toString());
    const seen = new Set();
    return (Array.isArray(raw) ? raw : [])
      .map((rb) => this._mapStation(rb))
      .filter((s) => s.url && /^https?:\/\//.test(s.url) && s.name && !seen.has(s.name.toLowerCase()))
      .slice(0, limit);
  }

  /** Cache-Datei schreiben (best effort) */
  persistCache() {
    try {
      const dir = path.dirname(this.cachePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        this.cachePath,
        JSON.stringify({ fetchedAt: this.cachedAt, stations: this.stations }),
        'utf8'
      );
    } catch (e) {
      console.warn('⚠️ Radio-Cache nicht gespeichert:', e.message);
    }
  }

  async addStation(name, url, category = null) {
    try {
      const station = {
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        name: name || 'Eigene Station',
        url: url || '',
        category: category || 'Eigen',
        tags: category || '',
        country: '',
        codec: '',
        bitrate: 0,
        clicks: 0,
      };

      this.stations.unshift(station);
      this.persistCache();
      this.emit('stationAdded', station);
      
      return station;
    } catch (error) {
      console.error('Failed to add radio station:', error.message);
      return false;
    }
  }

  /**
   * Initialize radio source (no-op placeholder for interface consistency)
   */
  async initialize() {
    console.log('📻 Internet Radio Source initialisiert');
    return true;
  }

  /**
   * Landes-Erkennung (Public-IP → Land) für die „Landes-Sender"-Kachel.
   * Zwei kostenlose HTTPS-Dienste + Datei-Cache (6 h) + Fallback DE.
   */
  async detectCountry() {
    if (this._country && Date.now() - (this._countryAt || 0) < 6 * 3600e3) return this._country;
    // Datei-Cache lesen (überlebt Restarts)
    try {
      if (fs.existsSync(this.ccPath)) {
        const j = JSON.parse(fs.readFileSync(this.ccPath, 'utf8'));
        if (j && j.code && Date.now() - (j.at || 0) < 6 * 3600e3) {
          this._country = { code: j.code, name: j.name, source: j.source };
          this._countryAt = Date.now();
          return this._country;
        }
      }
    } catch (e) { /* egal */ }

    let out = { code: 'DE', name: 'Deutschland', source: 'fallback' };
    const pickers = [
      ['https://ipwho.is/', (j) => (j && j.success !== false && j.country_code)
        ? { code: j.country_code, name: j.country || j.country_code } : null],
      ['https://ipapi.co/json/', (j) => (j && (j.country_code || j.countryCode))
        ? { code: j.country_code || j.countryCode, name: j.country_name || j.country || 'Land' } : null],
    ];
    for (const [u, pick] of pickers) {
      try {
        const res = await fetch(u, { headers: { 'User-Agent': 'LibreBeatbox/1.0' } });
        const j = await res.json();
        const r = pick(j);
        if (r && /^[A-Z]{2}$/.test(r.code)) {
          out = { code: r.code, name: r.name, source: 'ip' };
          break;
        }
      } catch (e) { /* nächster Dienst */ }
    }

    this._country = out;
    this._countryAt = Date.now();
    try {
      fs.writeFileSync(this.ccPath, JSON.stringify({ code: out.code, name: out.name, source: out.source, at: Date.now() }), 'utf8');
    } catch (e) { /* egal */ }
    console.log(`🌍 Radio-Landeserkennung: ${out.code} (${out.source})`);
    return out;
  }

  /**
   * Play a radio stream through the system player (ffplay/mpg123 on Pi, afplay on macOS).
   * Live streams are piped from HTTP(S) directly into the ALSA output.
   */
  async play(station) {
    // Accept a station object, an id, or a raw stream URL
    let url = null;
    if (typeof station === 'string') {
      if (station.startsWith('http')) {
        url = station;
      } else {
        const found = this.stations.find(s => s.id === station);
        url = found ? found.url : null;
      }
    } else if (station && station.url) {
      url = station.url;
    } else if (station && station.id) {
      const found = this.stations.find(s => s.id === station.id);
      url = found ? found.url : null;
    }

    if (!url) {
      console.warn('⚠️ play(): Keine gültige Station/URL übergeben');
      return false;
    }

    // VORHERIGE Wiedergabe SANFT beenden (SIGTERM → sauberes ALSA/dmix-Detach statt
    // SIGKILL, der Stale-IPC hinterlässt und den NÄCHSTEN Player 'unable to open slave' stirbt)
    const { killOrphanedPlayers } = require('../audio-janitor');
    killOrphanedPlayers();                       // Waisen-Hänger (dmix-Master-Blockierer) zuerst weg
    if (this.playerProcess) {
      this.isPlaying = false;
      const prev = this.playerProcess;
      await new Promise((done) => {
        const to = setTimeout(() => { try { prev.kill('SIGKILL'); } catch (e) {} setTimeout(done, 50); }, 400);
        prev.once('exit', () => { clearTimeout(to); done(); });
        try { prev.kill('SIGTERM'); } catch (e) { clearTimeout(to); done(); }
      });
      this.playerProcess = null;
      this.emit('playbackStopped');
    } else {
      this.stop();
    }

    try {
      const { spawn } = require('child_process');
      const isLinux = process.platform === 'linux';
      // ALSA DIREKT statt SDL: MP3-Streams → mpg123 -a default (der bewiesene hörbare Weg),
      // alles andere → ffmpeg -f alsa (ffplay blieb stumm: lief, aber SDL-Audio ohne Ton)
      const isMp3 = /\.mp3($|\?)|mp3/i.test(url);
      const cmd = isLinux ? (isMp3 ? 'mpg123' : 'ffmpeg') : 'afplay';
      const args = isLinux
        ? (isMp3 ? ['-q', '-a', 'default', url] : ['-loglevel', 'error', '-i', url, '-f', 'alsa', '-ar', '44100', '-ac', '2', 'default'])
        : [url];
      // stderr ins Journal (Stream-Fehler sichtbar statt quiet-verworfen) —
      // pro Versuch FRISCH ('w'), damit die Datei immer die Ausgabe des LETZEN Versuchs hält;
      // nicht mehr am Ende löschen (früher starb der Fehlerbeweis mit dem Logfile)
      const errPipe = require('fs').createWriteStream('/tmp/librebeatbox-radio-stream.log', { flags: 'w' });
      const t0 = Date.now();
      const errChunks = [];
      this.playerProcess = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      this.playerProcess.stderr.on('data', (d) => { if (errChunks.length < 12) errChunks.push(String(d).slice(0, 200)); this.playerProcess.stderr.pipe(errPipe); });
      this.playerProcess.on('exit', (code) => { try { errPipe.end(); } catch (e) {} });
      this.isPlaying = true;
      // Station-Infos mitliefern (Name/Kategorie), damit UI Titel zeigt
      const info = {
        url,
        name: (station && station.name) || (this.currentStation && this.currentStation.name) || '',
        category: (station && (station.category || station.tags)) ||
                  (this.currentStation && this.currentStation.category) || '',
        favicon: (station && station.favicon) || (this.currentStation && this.currentStation.favicon) || '',
      };
      // ═══ DISPLAY-SPRACHE (title/artist/cover) mitführen — sonst zeigt der Kiosk
      // bei Radio nichts an (Server broadcastet info via trackPlaying; die UI liest title/cover) ═══
      info.title = info.name || 'Radio';
      info.artist = info.category || 'Internet-Radio';
      info.cover = info.favicon || null;
      info.format = 'STREAM';
      info.durationMs = 0;
      info.source = 'radio';
      this.currentStation = info;
      this.lastStation = info;   // überlebt stop() (stop räumt currentStation) — für den ▶-Restart in der UI

      console.log(`▶️ Radio-Stream gestartet: ${info.name || url} (${cmd})`);
      this.emit('playbackStarted', info);
      this.emit('stationPlaying', {
        id: info.name || '',
        name: info.name,
        category: info.category,
      });
      
      this.playerProcess.on('exit', (code) => {
        if (this.isPlaying) {
          this.isPlaying = false;
          const ranMs = Date.now() - t0;
          const quick = ranMs < 4000;
          const errText = errChunks.join('').trim();
          if (quick) {
            console.warn(`⚠️ Radio-Stream (${cmd}) starb nach ${ranMs} ms — Code ${code} · Journal: /tmp/librebeatbox-radio-stream.log` +
              (errText ? ` · stderr: ${errText.split('\n').slice(0, 4).join(' | ').slice(0, 400)}` : ''));
            if (/busy|locked|resource/i.test(errText)) console.warn('🔴 ALSA-Gerät belegt — scripts/audio-share.sh (dmix) ausführen, damit Spotify-Speaker + Radio teilen.');
            if (/ENONET|Unknown error 524/i.test(errText)) console.warn('🔴 HDMI-Audio ohne angeschlossenen Bildschirm (-ENONET) — Wiedergabe unmöglich, bis ein Display/Ton-Ziel vorhanden ist.');
          }
          this.emit('playbackFinished', { code, url, deadMs: quick ? ranMs : 0, reason: quick && errText ? errText.split('\n')[0].slice(0, 140) : '' });
          const Jan = require('../audio-janitor');
          Jan.recordDeath({ kind: 'radio', cmd, code, ranMs, stderr: errText.slice(0, 600), url });
        }
      });
      
      return true;
    } catch (error) {
      console.error('❌ Radio-Wiedergabe fehlgeschlagen:', error.message);
      return false;
    }
  }

  /**
   * Play a radio station by ID (uses the system player for real audio output)
   */
  async playStation(stationId) {
    const station = this.stations.find(s => s.id === stationId);
    
    if (!station) {
      throw new Error('Station not found');
    }

    // Real playback through the system player (ffplay/afplay)
    const ok = await this.play(station);
    
    if (ok) {
      this.currentStation = station;
      this.emit('stationPlaying', {
        id: stationId,
        name: station.name,
        category: station.category
      });
    }
    
    return ok;
  }

  /**
   * Direkten Stream-URL abspielen (Suchergebnisse/Favoriten).
   * Die URL wird an den System-Player gereicht → ALSA → HiFiBerry.
   * Name/Kategorie werden mitgegeben, damit die UI Titel & Infos zeigt.
   */
  async playStream(streamUrl, options = {}) {
    if (!streamUrl || !/^https?:\/\//.test(streamUrl)) {
      throw new Error('Ungültige Stream-URL');
    }
    this.currentStation = {
      url: streamUrl,
      name: options.name || '',
      category: options.category || '',
    };
    const ok = await this.play({
      url: streamUrl,
      name: options.name || '',
      category: options.category || '',
    });
    if (!ok) throw new Error('Stream konnte nicht gestartet werden');
    return { url: streamUrl, ok: true };
  }

  pause() {
    this.isPlaying = false;
    if (this.playerProcess) {
      try { this.playerProcess.kill('SIGSTOP'); } catch (e) { /* noop */ }
    }
    this.emit('stationPaused');
    return true;
  }

  resume() {
    if (this.currentStation && this.playerProcess) {
      try { this.playerProcess.kill('SIGCONT'); } catch (e) { /* noop */ }
      this.isPlaying = true;
      this.emit('stationResumed');
    } else if (this.currentStation) {
      // Player was stopped - restart the stream
      return this.play(this.currentStation);
    }
    return this.isPlaying;
  }

  stop() {
    this.isPlaying = false;
    const wasStation = this.currentStation;
    this.currentStation = null;
    this.emit('stationStopped');
    // DISPLAY-BRIDGE: der Kiosk hört auf playbackStopped (trackPaused stopped:true) -
    // ohne diese Zeile blieb die Now-Playing-Leiste beim Radio-Stopp für immer stehen
    if (wasStation) this.emit('playbackStopped');
    
    // Stop playback buffer if available
    if (this.playbackBuffer) {
      this.playbackBuffer.stop();
      this.playbackBuffer = null;
    }
    
    // Kill the system player process (ffplay/afplay)
    if (this.playerProcess) {
      try {
        this.playerProcess.kill('SIGKILL');
      } catch (e) { /* process may already be gone */ }
      this.playerProcess = null;
    }
    
    return true;
  }

  seek(seconds) {
    if (this.currentStation) {
      // For live streams, seeking is typically not possible
      // unless we have a recorded stream or specific support
      console.warn('Seeking not supported for live radio streams');
      return false;
    }
    return true;
  }

  getStationInfo() {
    if (this.currentStation) {
      return this.currentStation;
    }
    return null;
  }

  // Generate sample stations for common categories
  generateSampleStations() {
    const samples = [
      { name: 'BBC World Service', url: 'https://stream.live.vc.bbcmedia.co.uk/bbc_world_service', category: 'News' },
      { name: 'NPR News Talk', url: 'https://npr-icecast.ssl.ak.cdn.npr.org/npr_for_all', category: 'News' },
      { name: 'KEXP 90.3 FM', url: 'https://kexp-mp3-2.kpublicradio.org/kexp/', category: 'Rock' },
      { name: 'Fritz柏林 Radio', url: 'https://fritz.de/download/fr-web.m3u8', category: 'Electronic' },
      { name: 'Classical WQXR', url: 'https://wqxr-1.fms.wqxr.org/wqxr', category: 'Classical' },
    ];
    
    samples.forEach(sample => {
      this.stations.push({
        id: `sample_${sample.name.replace(/\s+/g, '_').toLowerCase()}_${Date.now()}`,
        name: sample.name,
        url: sample.url,
        category: sample.category
      });
    });

    return samples;
  }
}

module.exports = RadioSource;
