/**
 * Base Source Class
 * Abstract base class for all audio sources
 */

class BaseSource {
  constructor(id, name) {
    this.id = id;
    this.name = name;
    this.currentTrack = null;
    this.isPlaying = false;
    this.position = 0;
    this.duration = 0;
  }

  async play(track, options = {}) {
    throw new Error('play() must be implemented by subclass');
  }

  pause() {
    throw new Error('pause() must be implemented by subclass');
  }

  stop() {
    throw new Error('stop() must be implemented by subclass');
  }

  seek(seconds) {
    throw new Error('seek() must be implemented by subclass');
  }

  getTrackInfo() {
    return this.currentTrack || null;
  }

  getCurrentPosition() {
    return this.position || 0;
  }

  isPlaying() {
    return this.isPlaying;
  }

  shutdown() {
    // Cleanup resources
  }
}

module.exports = BaseSource;
