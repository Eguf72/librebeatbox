/**
 * Audio Engine Manager - Central audio processing hub
 * @module audio/engine
 * 
 * Delegates to output layer (HiFiBerry DAC+ Plus via JACK/ASLib)
 */

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

/**
 * Audio Engine Manager Class
 */
class AudioEngineManager {
  
  constructor(options = {}) {
    this.config = {
      ...options,
      outputModule: 'output',  // Default module name for audio output
      autoInit: true          // Auto-initialize on import
    };
    
    this.audioOutput = null;       // Reference to output layer instance
    this.activeSource = null;      // Currently active media source
    this.isInitialized = false;    // Engine initialized
    
    // Track buffer playback for each source
    this.activeBuffers = {};
    
    // Sample rate tracking (48kHz input -> 44.1kHz output)
    this.inputSampleRate = 48000;   // Modern streaming is typically 48kHz
    this.outputSampleRate = 44100;  // CD standard
    
    console.log('🎵 Audio Engine Manager initialized');
    
    if (this.config.autoInit) {
      this.initialize();
    }
  }
  
  /**
   * Initialize audio engine with all required dependencies
   */
  async initialize() {
    console.log('🚀 Initializing Audio Engine Manager...');
    
    try {
      // Load output layer (HiFiBerry DAC integration)
      const OutputClass = require('./output');
      this.audioOutput = new OutputClass();
      
      await this.audioOutput.initialize();
      
      this.isInitialized = true;
      
      console.log('✅ Audio Engine Manager initialized successfully');
      
      // Emit initialization complete event
      this.emit('initialized', {
        module: 'eguf-musikcenter-audio-engine',
        outputType: this.audioOutput.config.engine,
        sampleRate: this.audioOutput.config.sampleRate,
        channels: 2
      });
      
    } catch (error) {
      console.error('❌ Audio engine initialization failed:', error.message);
      throw error;
    }
    
    return this;
  }
  
  /**
   * Check if audio output is initialized and ready
   */
  async healthCheck() {
    if (!this.isInitialized) {
      console.warn('⚠️ Audio engine not initialized');
      return {
        status: 'uninitialized',
        message: 'Audio engine has not been initialized yet'
      };
    }
    
    const info = this.audioOutput.getInfo();
    
    if (!info.initialized) {
      return {
        status: 'not-ready',
        message: 'Output device not initialized'
      };
    }
    
    return {
      status: 'healthy',
      outputType: info.outputType,
      sampleRate: info.sampleRate,
      volume: info.volume,
      muted: info.muted,
      engine: info.engine
    };
  }
  
  /**
   * Set active source for playback (Local/Streaming/Radio)
   */
  setSource(sourceName, options = {}) {
    if (!this.isInitialized) {
      throw new Error('Audio engine not initialized');
    }
    
    this.activeSource = sourceName;
    console.log(`🎵 Switched to audio source: ${sourceName}`);
    
    // Track the source's buffer position separately
    this.activeBuffers[sourceName] = options.buffer || {};
  }
  
  /**
   * Play track from current active source
   */
  async play(buffer, options = {}) {
    if (!this.isInitialized) {
      throw new Error('Audio engine not initialized');
    }

    const startTime = Date.now();
    const sourceName = this.activeSource || 'local';
    
    console.log(`▶️ Playing track from ${sourceName}...`);

    try {
      // Validate buffer
      if (!buffer || buffer.length === 0) {
        throw new Error('No audio buffer provided');
      }
      
      // Set source for this playback
      this.setSource(sourceName, { buffer });
      
      // Play through JACK/ALSA output layer
      const result = await this.audioOutput.play(buffer, options);
      
      const latency = Date.now() - startTime;
      
      console.log(`✅ Playback started successfully (${latency}ms)`);
      
      // Emit playback event for UI
      this.emit('trackPlaying', {
        source: sourceName,
        bufferLength: buffer.length,
        sampleRate: this.audioOutput.config.sampleRate,
        latency: latency
      });
      
    } catch (error) {
      console.error('❌ Playback failed:', error.message);
      this.emit('trackFailed', { source: sourceName, error: error.message });
      throw error;
    }
    
    return result;
  }
  
  /**
   * Pause current playback
   */
  async pause() {
    if (!this.isInitialized) {
      throw new Error('Audio engine not initialized');
    }
    
    console.log('⏸️ Pausing playback...');
    
    try {
      // For JACK/ALSA, pausing means disconnecting from output or stopping buffer
      const paused = await this.audioOutput.pause();
      
      if (paused) {
        this.isPaused = true;
        
        // Update HA state via MQTT (if connected)
        await this.updateHASService('paused');
        
        console.log('✅ Playback paused successfully');
      }
      
    } catch (error) {
      console.error('❌ Pause failed:', error.message);
      throw error;
    }
    
    return true;
  }
  
  /**
   * Resume paused playback
   */
  async resume() {
    if (!this.isInitialized || this.isPaused) {
      throw new Error('Audio engine not initialized or not paused');
    }
    
    console.log('▶️ Resuming playback...');
    
    try {
      const resumed = await this.audioOutput.resume();
      
      if (resumed) {
        this.isPaused = false;
        
        // Update HA state via MQTT
        await this.updateHASService('playing');
        
        console.log('✅ Playback resumed successfully');
      }
      
    } catch (error) {
      console.error('❌ Resume failed:', error.message);
      throw error;
    }
    
    return true;
  }
  
  /**
   * Stop playback and clear buffers
   */
  async stop() {
    if (!this.isInitialized) {
      throw new Error('Audio engine not initialized');
    }
    
    console.log('⏹️ Stopping playback...');
    
    try {
      // Disconnect all active sources from output
      const stopped = await this.audioOutput.stop();
      
      // Clear buffers
      Object.keys(this.activeBuffers).forEach(source => {
        delete this.activeBuffers[source];
      });
      
      this.activeSource = null;
      this.isPaused = false;
      
      // Update HA state via MQTT
      await this.updateHASService('idle');
      
      console.log('✅ Playback stopped successfully');
      
    } catch (error) {
      console.error('❌ Stop failed:', error.message);
      throw error;
    }
    
    return true;
  }
  
  /**
   * Seek to position in current track
   */
  async seek(seconds) {
    if (!this.isInitialized || !this.activeSource) {
      throw new Error('No active source or engine not initialized');
    }
    
    console.log(`⏭️ Seeking ${seconds} seconds...`);
    
    try {
      // For JACK/ALSA streaming, seek typically requires seeking back to beginning
      // (true seeking is only possible with MP3 streams that support it)
      const result = await this.audioOutput.seek(seconds);
      
      this.emit('seeked', { seconds });
      
      return result;
      
    } catch (error) {
      console.error('❌ Seek failed:', error.message);
      throw error;
    }
  }
  
  /**
   * Update Home Assistant state via MQTT
   */
  async updateHASService(state) {
    try {
      // This connects to the HA MQTT integration for state syncing
      const ha = require('../homeassistant/index');
      
      if (ha && ha.mqttClient) {
        const payload = JSON.stringify({
          player_state: state,
          volume_level: this.audioOutput.volume * 100,
          is_muted: this.audioOutput.muted
        });
        
        const mqttTopic = 'homeassistant/music_player.eguf_musikcenter/state';
        ha.mqttClient.publish(mqttTopic, payload);
        
        console.log(`📡 Published state to Home Assistant: ${state}`);
      } else {
        console.log('ℹ️ Home Assistant not connected, skipping state update');
      }
    } catch (error) {
      console.warn('⚠️ Could not update HA state:', error.message);
    }
  }
}

module.exports = new AudioEngineManager();
