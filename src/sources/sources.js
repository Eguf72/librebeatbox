/**
 * Sources Module - Centralized Source Management
 * Coordinates all audio sources (Local, Streaming, Radio)
 */

const LocalSource = require('./local');
const StreamingSource = require('./streaming');
const RadioSource = require('./radio');
const EventEmitter = require('events');

class SourcesManager extends EventEmitter {
  constructor() {
    super();
    this.sources = {};
    this.activeSourceId = null;
    this.currentTrack = null;
    this.isPlaying = false;
    // SERVER-SEITIGES QUEUE (Album/Playlist): jede UI (Display/PC/Telefon) sieht dieselbe Liste
    this.playQueue = [];        // [{path,title,artist,album,cover,durationMs,format}]
    this.playQueueIndex = -1;
    this.autoAdvanceBusy = false;
    
    // Ready promise: API routes await this to avoid race conditions
    this.readyPromise = this.initializeAll();
    this.readyPromise.then(() => {
      // ── AUTO-VORLAUF: lokal beendet ein Titel → der nächste aus der Server-Warteschlange ──
      try {
        if (this.sources.local && typeof this.sources.local.on === 'function') {
          this.sources.local.on('playbackFinished', () => { try { this.autoAdvanceLocal(); } catch (e) { /* egal */ } });
        }
      } catch (e) { /* egal */ }
    }).catch(() => {});
    this.readyPromise.catch(err => {
      console.error('⚠️ Quellen-Initialisierung teilweise fehlgeschlagen:', err.message);
    });
  }

  /**
   * Wait until all sources are initialized (or failed individually)
   */
  async whenReady() {
    await this.readyPromise;
    return this;
  }

  /**
   * Singleton access - API routes and Home Assistant bridge share one instance
   */
  static getInstance() {
    if (!SourcesManager._instance) {
      SourcesManager._instance = new SourcesManager();
    }
    return SourcesManager._instance;
  }

  async initializeAll() {
    console.log('🔧 Initializing audio sources...');
    
    // Initialize each source independently so one failure doesn't kill the rest

    // Local Source (USB, Network Shares)
    try {
      const localSource = new LocalSource({
        paths: [
          '/media/pi',
          '/media',
          '/mnt/media/',
          '/music',
          process.env.HOME ? require('path').join(process.env.HOME, 'Music') : null
        ].filter(Boolean)
      });
      
      await localSource.initialize();
      localSource.name = 'Local Media';
      this.sources.local = localSource;
      console.log('✅ Local Media Source bereit');
    } catch (error) {
      console.warn('⚠️ Local Source nicht verfügbar:', error.message);
    }
    
    // Streaming Source (Spotify) - client/OAuth comes later (Phase 3)
    try {
      const streamingSource = new StreamingSource('spotify');
      await streamingSource.initialize(null);
      streamingSource.name = 'Spotify';
      this.sources.spotify = streamingSource;
      console.log('✅ Spotify Source bereit (OAuth pending)');
    } catch (error) {
      console.warn('⚠️ Streaming Source nicht verfügbar:', error.message);
    }
    
    // Radio Source (TuneIn, Icecast, Shoutcast)
    try {
      const radioSource = new RadioSource();
      await radioSource.initialize();
      radioSource.name = 'Internet Radio';
      this.sources.radio = radioSource;
      console.log('✅ Internet Radio Source bereit');
    } catch (error) {
      console.warn('⚠️ Radio Source nicht verfügbar:', error.message);
    }
    
    console.log(`✅ Quellen-Initialisierung abgeschlossen: ${Object.keys(this.sources).join(', ') || 'keine'}`);
  }

  async getAvailableSources() {
    return Object.keys(this.sources).map(key => ({
      id: key,
      name: this.sources[key].name,
      available: true
    }));
  }

  async setSource(sourceId) {
    if (this.sources[sourceId]) {
      await this.sources[sourceId].initialize();
      this.activeSourceId = sourceId;
      
      // Emit source changed event for UI
      this.emit('sourceChanged', { id: sourceId, name: this.sources[sourceId].name });
      
      return true;
    }
    
    return false;
  }

  async play(track) {
    if (!this.activeSourceId || !this.sources[this.activeSourceId]) {
      throw new Error('No active source');
    }
    // LEERER TRACK-Körper ({}) zählt als NICHTS — der Play-Route übergibt sonst ein
    // truthy Leer-Objekt und der Radio-Restart darunter würde übersprungen
    if (track && typeof track === 'object'
        && !track.path && !track.filename && !track.uri && !track.url && !track.stationId && !track.id) {
      track = undefined;
    }
    // RADIO-RESTART: ▶ ohne Track bei Radio = den LETZEN Sender nochmal (UI-⏸/▶-Weg) —
    // stop() räumt currentStation weg, darum hält lastStation die Erinnerung
    if (!track && this.activeSourceId === 'radio') {
      track = this.sources.radio.currentStation || this.sources.radio.lastStation || null;
    }

    const source = this.sources[this.activeSourceId];
    const success = await source.play(track);
    
    if (success) {
      this.isPlaying = true;
      // Titel-Anzeige aus der Quelle übernehmen (has reiche Metadaten wie Titel/Interpret)
      this.currentTrack = (typeof source.getTrackInfo === 'function' && source.getTrackInfo()) || track;
      
      // Update Home Assistant
      this.updateHomeAssistant();
    }
    
    return success;
  }

  async pause() {
    if (!this.activeSourceId || !this.sources[this.activeSourceId]) {
      throw new Error('No active source');
    }

    const source = this.sources[this.activeSourceId];
    // RADIO: ⏸ = echtes Stopp (SIGSTOP-Freeze hinterließ Titel/Leiste und klemmte Restarts)
    if (this.activeSourceId === 'radio') return this.stop();
    await source.pause();
    
    this.isPlaying = false;
    this.updateHomeAssistant();
    
    return true;
  }

  async resume() {
    if (!this.activeSourceId || !this.sources[this.activeSourceId]) {
      throw new Error('No active source');
    }

    const source = this.sources[this.activeSourceId];
    await source.resume();
    
    this.isPlaying = true;
    this.currentTrack = source.getTrackInfo();
    
    this.updateHomeAssistant();
    
    return true;
  }

  async seek(seconds) {
    if (!this.activeSourceId || !this.sources[this.activeSourceId]) {
      throw new Error('No active source');
    }

    const source = this.sources[this.activeSourceId];
    await source.seek(seconds);
    
    return true;
  }

  stop() {
    if (this.activeSourceId && this.sources[this.activeSourceId]) {
      this.sources[this.activeSourceId].stop();
    }
    
    this.isPlaying = false;
    this.currentTrack = null;
    
    // Update Home Assistant
    this.updateHomeAssistant();
    
    return true;
  }

  getCurrentTrack() {
    if (!this.activeSourceId || !this.sources[this.activeSourceId]) return null;
    const src = this.sources[this.activeSourceId];
    // RADIO erbt nicht die Basisquelle (kein getTrackInfo) — der ungeschützte Ruf gab 500,
    // sobald Radio die aktive Quelle war; dann gilt der gespiegelte Manager-Titel
    if (typeof src.getTrackInfo === 'function') {
      const t = src.getTrackInfo();
      if (t) return t;
    }
    return this.currentTrack || null;
  }

  /** SERVER-WARTESCHLANGESCHUTZ für lokal gespielte Alben/Playlisten */
  setPlayQueue(queue, index) {
    this.playQueue = (Array.isArray(queue) ? queue : []).filter((it) => it && (it.path || it.uri));
    this.playQueueIndex = Number.isInteger(index) ? index : -1;
  }

  /** AUTO-VORLAUF: Alben/Playlisten laufen automatisch weiter (lokal beendet → nächster Queue-Titel) */
  autoAdvanceLocal() {
    if (this.autoAdvanceBusy) return;
    if (this.activeSourceId !== 'local') return;   // Radio/Spotify verwalten ihr Ende selbst
    const q = this.playQueue || [];
    const next = this.playQueueIndex + 1;
    if (!q.length || next <= -1 || next >= q.length) return;   // Ende der Liste — kein Endlos-Loop
    const it = q[next];
    if (!it || !(it.path || it.uri)) return;
    this.autoAdvanceBusy = true;
    console.log('▶️ Auto-Vorlauf: Titel ' + (next + 1) + '/' + q.length + (it.title ? ' · ' + it.title : ''));
    this.playFromQueue(1)
      .then((r) => {
        this.autoAdvanceBusy = false;
        if (r && r.done) { this.isPlaying = false; this.playQueue = []; }   // Listenende → sauber aufhören
      })
      .catch((e) => { this.autoAdvanceBusy = false; console.warn('⚠️ Auto-Vorlauf-Fehler:', String(e.message || e).slice(0, 100)); });
  }

  /** ▶ Weiter/◀ Zurück innerhalb der Server-Warteschlange (Lokale Quelle) */
  async playFromQueue(dir) {
    const q = this.playQueue || [];
    let i = this.playQueueIndex + dir;
    if (i < 0 || i >= q.length) return { done: true, index: Math.max(0, q.length - 1) };
    this.playQueueIndex = i;
    const item = q[i];
    if (item.uri && !item.path) {
      // SPOTIFY-ELEMENT (Chartlisten): über Connect abspielen
      try { await this.sources.spotify.play({ uri: item.uri }); } catch (e) { /* Speaker evtl. aus */ }
      this.isPlaying = true;
      this.currentTrack = this.currentTrack || { title: item.title || item.uri, source: 'spotify' };
      this.updateHomeAssistant();
      return { done: false, index: i };
    }
    const local = this.sources.local;
    if (!local) return { done: true };
    await local.play({
      path: item.path, filename: item.path,
      title: item.title, artist: item.artist, album: item.album,
      cover: item.cover, durationMs: item.durationMs, format: item.format,
    });
    this.isPlaying = true;
    this.currentTrack = local.currentTrack;
    this.updateHomeAssistant();
    return { done: false, index: i };
  }

  isPlaying() {
    return this.isPlaying;
  }

  getActiveSourceId() {
    return this.activeSourceId;
  }

  async updateHomeAssistant() {
    // Push current state to the Home Assistant MQTT bridge
    try {
      const HomeAssistantIntegration = require('../homeassistant');
      if (typeof HomeAssistantIntegration === 'function') {
        if (!HomeAssistantIntegration._instance) {
          HomeAssistantIntegration._instance = new HomeAssistantIntegration({
            hostname: process.env.MQTT_HOST || 'homeassistant.local',
            port: parseInt(process.env.MQTT_PORT || '1883', 10)
          });
        }
        await HomeAssistantIntegration._instance.updateMusicState({
          isPlaying: this.isPlaying,
          paused: false,
          volume: this.volumeLevel || 75,
          source: this.activeSourceId,
          track: this.currentTrack || null
        });
      }
    } catch (err) {
      console.warn('⚠️ Home Assistant State-Update fehlgeschlagen:', err.message);
    }
  }

  // Convenience methods for common operations
  async playFromLocal(trackPath) {
    if (this.sources.local) {
      return await this.play({ path: trackPath, filename: trackPath });
    }
    throw new Error('No local source available');
  }

  async playFromSpotify(trackUri) {
    if (this.sources.spotify) {
      return await this.sources.spotify.playTrack(trackUri);
    }
    throw new Error('Spotify not configured');
  }

  async loadSampleStations() {
    if (!this.sources.radio) {
      throw new Error('Radio source not available');
    }
    const samples = this.sources.radio.generateSampleStations();
    
    for (const sample of samples) {
      if (!sample.url || !sample.name) continue;
      
      await this.sources.radio.addStation(sample.name, sample.url);
    }
    return samples.length;
  }

  shutdown() {
    Object.keys(this.sources).forEach(key => {
      if (this.sources[key] && this.sources[key].stop) {
        this.sources[key].stop();
      }
    });
    
    // Emit final state to Home Assistant
    this.updateHomeAssistant();
  }
}

module.exports = SourcesManager;

