/**
 * Internet Radio Database & Player
 * Handles online radio stations from TuneIn, Shoutcast, Icecast, etc.
 */

const EventEmitter = require('events');
const https = require('https');
const http = require('http');

class RadioSource extends EventEmitter {
  constructor(options) {
    super();
    this.id = 'radio';
    this.name = 'Internet Radio';
    this.stations = [];
    this.currentStation = null;
    this.isPlaying = false;
    this.playbackBuffer = null;
    
    // Default categories for TuneIn integration
    if (options && options.categories) {
      this.categories = options.categories;
    } else {
      this.categories = [
        'News', 'Sports', 'Music', 'Talk', 'Entertainment',
        'Jazz', 'Classical', 'Rock', 'Pop', 'Oldies'
      ];
    }
  }

  async fetchStations() {
    try {
      console.log('📡 Fetching Internet Radio stations...');
      
      // Fetch from TuneIn API (free tier)
      const tuneinUrl = 'https://api.tunein.com/v1/radio/categories';
      
      await this.fetchFromSource(tuneinUrl, 'TuneIn');

      // Also fetch Shoutcast/Icecast directly if configured
      await this.fetchShoutcastStations();
      
      this.emit('stationsLoaded', { count: this.stations.length });
      return this.stations;

    } catch (error) {
      console.error('Radio stations fetch error:', error.message);
      return [];
    }
  }

  async fetchFromSource(url, sourceName) {
    try {
      return new Promise((resolve, reject) => {
        const request = url.startsWith('https') ? https : http;
        
        request.get(url, (response) => {
          let body = '';
          
          response.on('data', (chunk) => {
            body += chunk.toString();
          });
          
          response.on('end', () => {
            try {
              const data = JSON.parse(body);
              this.parseStations(data, sourceName);
              resolve();
            } catch (e) {
              console.warn('Failed to parse API response:', e.message);
            }
          });
        }).on('error', (err) => reject(err));
      });
    } catch (error) {
      console.error(`Failed to fetch from ${sourceName}:`, error.message);
    }
  }

  async fetchShoutcastStations() {
    // Shoutcast/Icecast server discovery
    const servers = [
      'https://icecast.somafm.com',
      'https://shoutcast.radio.co',
      'https://stream.zeno.fm'
    ];

    for (const serverUrl of servers) {
      try {
        await this.fetchFromSource(serverUrl, serverUrl);
      } catch (err) {
        console.warn(`Could not fetch from ${serverUrl}: ${err.message}`);
      }
    }
  }

  async addStation(name, url, category = null) {
    try {
      const station = {
        id: `custom_${Date.now()}_${Math.random().toString(36).substr(2, 8)}`,
        name: name || 'Custom Radio',
        url: url || '',
        category: category || 'Uncategorized',
        type: 'stream' // or 'shoutcast', 'icecast', 'mp3'
      };

      this.stations.push(station);
      this.emit('stationAdded', station);
      
      return true;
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

    // Stop current playback first
    this.stop();

    try {
      const { spawn } = require('child_process');
      const isLinux = process.platform === 'linux';
      const cmd = isLinux ? 'ffplay' : 'afplay';
      const args = isLinux
        ? ['-nodisp', '-autoexit', '-loglevel', 'quiet', url]
        : [url];

      this.playerProcess = spawn(cmd, args, { stdio: 'ignore' });
      this.isPlaying = true;
      this.currentStation = this.currentStation || { url };
      
      console.log(`▶️ Radio-Stream gestartet: ${url} (${cmd})`);
      this.emit('playbackStarted', { url });
      
      this.playerProcess.on('exit', (code) => {
        if (this.isPlaying) {
          this.isPlaying = false;
          this.emit('playbackFinished', { code, url });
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

  async playStream(streamUrl, options = {}) {
    try {
      const streamConfig = options || {};
      
      // Create HTTP range request for streaming
      const response = await fetch(streamUrl, {
        headers: { 'Range': '0-1' },
        redirect: 'follow'
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} error`);
      }

      return {
        url: streamUrl,
        response: response
      };

    } catch (error) {
      console.error('Stream playback failed:', error.message);
      throw error;
    }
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
    this.currentStation = null;
    this.emit('stationStopped');
    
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
