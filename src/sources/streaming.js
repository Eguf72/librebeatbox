/**
 * Streaming Sources Module
 * Handles Spotify and other streaming service integrations
 */

const EventEmitter = require('events');
const musicMetadata = require('music-metadata');

// Optional Spotify modules - graceful fallback if unavailable
// spider-client: Spotify Connect protocol (requires librespot/spider native build)
// spotify-web-api-node: Official Spotify Web API wrapper (Phase 3 OAuth flow)
let SpiderClient = null;
let SpotifyWebApi = null;
try {
  const spiderModule = require('spider-client');
  SpiderClient = spiderModule.SpiderClient || spiderModule.default || spiderModule;
} catch (e) {
  console.warn('⚠️ spider-client nicht verfügbar - Spotify Connect deaktiviert (Phase 3)');
}
try {
  const webapiModule = require('spotify-web-api-node');
  SpotifyWebApi = webapiModule.default || webapiModule;
} catch (e) {
  console.warn('⚠️ spotify-web-api-node nicht verfügbar - Web API deaktiviert (Phase 3)');
}

class StreamingSource extends EventEmitter {
  constructor(serviceType, options) {
    super();
    this.id = `streaming_${serviceType}`;
    this.name = `${serviceType} Streaming`;
    this.serviceType = serviceType;
    this.client = null;
    this.isConnected = false;
    this.currentTrack = null;
    this.isPlaying = false;
    
    if (options && options.client) {
      this.client = options.client;
    }
  }

  async initialize(client) {
    // Client is optional at init time (OAuth/Connect comes later in Phase 3)
    if (client) {
      this.client = client;
    }
    this.isConnected = !!this.client;
    console.log(`🎧 ${this.name} initialisiert (verbunden: ${this.isConnected})`);
    return true;
  }

  async connect(client) {
    await this.initialize(client);
    if (this.client) {
      this.emit('connected', { service: this.serviceType });
      console.log(`✅ ${this.serviceType} connection established`);
    }
    return this;
  }

  async disconnect() {
    this.isConnected = false;
    if (this.client) {
      try {
        await this.client.disconnect();
      } catch (err) {
        console.error('Spotify disconnect error:', err.message);
      }
    }
    this.emit('disconnected', { service: this.serviceType });
  }

  async getCurrentTrack() {
    try {
      const track = await this.client.getMyCurrentTrack();
      return {
        title: track.item.name,
        artist: track.item.artists[0].name,
        album: track.item.albums[0].name,
        cover: track.item.images[0]?.url || '/images/spotify-default-cover.jpg',
        uri: track.item.uri,
        id: track.item.id
      };
    } catch (err) {
      return null;
    }
  }

  async playTrack(trackUri) {
    try {
      await this.client.seek(trackUri, 0);
      return true;
    } catch (err) {
      console.error('Spotify play error:', err.message);
      return false;
    }
  }

  async pause() {
    try {
      await this.client.pause();
      return true;
    } catch (err) {
      console.error('Spotify pause error:', err.message);
      return false;
    }
  }

  async resume() {
    try {
      await this.client.resume();
      return true;
    } catch (err) {
      console.error('Spotify resume error:', err.message);
      return false;
    }
  }

  async seek(seconds) {
    const currentTrack = await this.getCurrentTrack();
    if (currentTrack) {
      await this.client.seek(currentTrack.uri, seconds * 1000);
      return true;
    }
    return false;
  }

  async getAvailableTracks(query) {
    try {
      // Search for tracks, albums, or artists
      const searchResult = await this.client.search({ q: query, type: 'track' });
      
      if (searchResult && searchResult.tracks) {
        return searchResult.tracks.map(track => ({
          title: track.name,
          artist: track.artists[0]?.name || 'Unknown',
          album: track.album?.name || 'Unknown Album',
          cover: track.images[0]?.url || '/images/spotify-default-cover.jpg',
          uri: track.uri,
          id: track.id
        }));
      }
      return [];
    } catch (err) {
      console.error('Search error:', err.message);
      return [];
    }
  }

  async getLikedTracks() {
    try {
      const liked = await this.client.getMyLikedTracks();
      if (liked && liked.tracks) {
        return liked.tracks.map(track => ({
          title: track.item.name,
          artist: track.item.artists[0]?.name || 'Unknown',
          album: track.item.albums[0]?.name || 'Unknown Album',
          cover: track.item.images[0]?.url || '/images/spotify-default-cover.jpg',
          uri: track.item.uri,
          id: track.item.id
        }));
      }
      return [];
    } catch (err) {
      console.error('Liked tracks error:', err.message);
      return [];
    }
  }

  async getMyTopTracks() {
    try {
      const topTracks = await this.client.getMyTopTracks();
      if (topTracks && topTracks.tracks) {
        return topTracks.tracks.map(track => ({
          title: track.name,
          artist: track.artists[0]?.name || 'Unknown',
          album: track.album?.name || 'Unknown Album',
          cover: track.images[0]?.url || '/images/spotify-default-cover.jpg',
          uri: track.uri,
          id: track.id
        }));
      }
      return [];
    } catch (err) {
      console.error('Top tracks error:', err.message);
      return [];
    }
  }
}

module.exports = StreamingSource;
