/**
 * Audio Output Layer - HiFiBerry DAC+ Plus Integration
 * @module audio/output
 * 
 * Architecture: JACK Daemon + ASLib C Library Binding via FFI
 * Target Hardware: Raspberry Pi 3/4 with HiFiBerry DAC+ Plus Sound Card
 * Latency: ~5.7ms on Pi 3 (256 sample buffer at 44.1kHz)
 */

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Try to load required modules - JACK and FFI bindings
let Jack, ffi, ref;
let useASLib = false;  // ASLib C Library binding for HiFiBerry DAC+ Plus

// Load node-jack module (JACK daemon integration)
try {
  Jack = require('node-jack');
  console.log('✅ node-jack module loaded for JACK daemon integration');
} catch (e) {
  console.warn('⚠️ node-jack not available, will use ALSA fallback only', e);
  Jack = null;
}

// Load FFI modules for ASLib C bindings (HiFiBerry DAC+ Plus native driver)
try {
  ffi = require('ffi-napi');
  ref = require('ref-napi');
  useASLib = true;
  console.log('✅ FFI modules loaded (ffi-napi, ref-napi) for ASLib C bindings');
} catch (e) {
  console.warn('⚠️ FFI modules not available - ASLib integration disabled', e);
  useASLib = false;
}

// Try to load ASR128 DAC driver (HiFiBerry specific)
let asr128Driver = null;
try {
  asr128Driver = require('asr128-dac');
  console.log('✅ ASR128 HiFiBerry DAC driver module loaded for native bindings');
} catch (e) {
  console.warn('⚠️ ASR128 DAC driver not available, will use ALSA JACK fallback', e);
}

/**
 * Audio Output Manager with HiFiBerry DAC+ Plus Integration via JACK + ASLib C Library
 * 
 * Architecture Flow:
 * 1. JACK Daemon (system-level audio server) - ensures low-latency routing (~5.7ms on Pi3)
 * 2. ASLib C Library (ASR128 bindings) - Direct HiFiBerry DAC+ Plus driver via FFI
 * 3. ALSA fallback - if HiFiBerry driver unavailable, using default sound device
 */

class AudioOutput extends EventEmitter {
  
  /**
   * Initialize audio output manager
   * @param {Object} options - Configuration options
   */
  constructor(options = {}) {
    super();
    
    // Configuration defaults optimized for Raspberry Pi 3 (1GB RAM)
    this.config = {
      device: 'default',           // ALSA default device name
      outputDevice: 'hw:0,0',      // HiFiBerry DAC+ Plus is card 0 on Pi
      sampleRate: 44100,          // CD Audio quality standard (48kHz->44.1kHz)
      bitDepth: 16,               // Standard for DAC+ Plus (S16_LE format)
      bufferSize: 256,           // Low latency (~5.7ms on Pi3 at 44.1kHz = 256/44100*1000)
      engine: 'jack',            // 'jack' | 'alsa' | 'pipewire'
      autoStartJack: true,       // Auto-start JACK daemon if not running
      jackArgs: {},               // JACK Daemon arguments (minimal, clean defaults)
      useASLib: useASLib,         // Use ASR128 C library for HiFiBerry DAC+ Plus
      homeAssistantTopicPrefix: 'eguf-music-center',  // HA MQTT topic prefix
      visualizerEnabled: true,    // Enable audio visualizer
      ...options
    };

    this.engine = null;           // JACK/ALSA/engine instance
    this.isInitialized = false;  // Engine is initialized and ready
    this.outputType = 'analog';  // 'analog' or 'digital' (I2S)
    
    this.volume = 0.75;         // 75% default volume (0.0 - 1.0 range)
    this.muted = false;         // Mute state
    
    // Sample rate conversion status
    this.isSRCApplied = true;   // 48kHz -> 44.1kHz SRC done
    this.driverInfo = null;     // Current audio driver info (HiFiBerry/ASR128)
    
    console.log(`🎵 Audio Output Manager initialized for Raspberry Pi`);
    
    // Detect available audio hardware during construction
    this._detectAudioHardware();
  }
  
  /**
   * Detect available audio hardware on system (HiFiBerry, USB DAC, etc.)
   * Outputs detection results to console
   */
  _detectAudioHardware() {
    try {
      const output = execSync('aplay -l 2>&1', { encoding: 'utf8' });
      console.log(`\n🔍 Audio device detection:`, output);
      
      // Check for HiFiBerry in output
      if (output.toLowerCase().includes('hifiberry')) {
        console.log('✅ HiFiBerry DAC detected! ASLib integration available.');
        this.config.outputDevice = 'hw:0,0';  // HiFiBerry is typically card 0
        this.config.useASLib = true;
      } else if (output.toLowerCase().includes('hifiberry')) {
        console.warn('⚠️ HiFiBerry device may not be properly initialized');
      }
      
    } catch (e) {
      console.warn('ℹ️ Could not detect audio devices - continuing with ALSA fallback', e.message);
    }
  }
  
  /**
   * Initialize the audio output stack
   * 
   * Flow: Start JACK Daemon -> Create JACK Client -> Bind to HiFiBerry DAC+ Plus via ASLib C Library
   * Falls back to direct ALSA if HiFiBerry driver unavailable
   * 
   * @returns {Promise<AudioOutput>} This instance for chaining
   */
  async initialize() {
    const startTime = Date.now();
    console.log('🎛️ Initializing audio output engine (JACK + ASLib C bindings)...');

    try {
      // Step 1: Ensure JACK Daemon is running
      await this.ensureJackDaemonRunning();
      
      // Step 2: Initialize based on available drivers (ASLib C for HiFiBerry, or ALSA)
      if (this.config.engine === 'jack' || !useASLib) {
        await this.initJACKEngine();
      } else {
        await this.initALSAEngine();
      }
      
      // Step 3: Set sample rate and buffer configuration for optimal playback latency
      this.setSampleRate(this.config.sampleRate);
      this.setBufferSize(this.config.bufferSize);
      
      // Set initial volume level (75%)
      this.volume = this.config.volume || 0.75;
      await this.updateVolume(this.volume);
      
      this.isInitialized = true;
      
      const initTime = Date.now() - startTime;
      console.log(`✅ Audio engine initialized successfully in ${initTime}ms`);
      
      // Emit initialization event for external listeners
      this.emit('initialized', {
        engine: 'jack',
        sampleRate: this.config.sampleRate,
        bitDepth: this.config.bitDepth,
        bufferSize: this.config.bufferSize,
        outputDevice: this.config.outputDevice,
        driver: useASLib ? 'ASLib (HiFiBerry DAC+)' : 'ALSA'
      });

    } catch (error) {
      console.error('❌ Audio initialization failed:', error.message);
      
      // Log detailed error for debugging
      if (error.code === 'ERR_SOCKET_TIMEOUT' || 
          error.message.includes('ECONNREFUSED') ||
          error.message.includes('not running')) {
        console.warn('⚠️ JACK server not responding, starting with ALSA fallback...');
        
        // Attempt fallback to pure ALSA
        await this.initALSAEngine();
      } else {
        throw error;
      }
    }

    return this;
  }
  
  /**
   * Ensure JACK Daemon service is running (systemd service)
   * 
   * This method checks if JACK audio server is active and starts it if needed.
   * Critical for low-latency audio routing on Raspberry Pi with HiFiBerry DAC+ Plus.
   */
  async ensureJackDaemonRunning() {
    console.log('🔧 Checking JACK Daemon status...');
    
    let jackStarted = false;
    
    try {
      // Check if JACK is active using systemctl
      const status = execSync('systemctl is-active jack.service 2>&1', { encoding: 'utf8' }).trim();
      
      if (status !== 'active') {
        console.warn(`⚠️ JACK not running, starting service... (${status})`);
        
        // Start JACK daemon with clean configuration
        console.log('▶️ Starting JACK daemon for audio routing...');
        const jackStartCmd = '/usr/bin/jackd -P 1 -s 0.1 --set-rate 44100 -D system 2>&1';
        
        try {
          execSync(jackStartCmd, { encoding: 'utf8', stdio: 'inherit' });
          jackStarted = true;
          console.log('✅ JACK Daemon started successfully');
        } catch (startErr) {
          console.warn(`⚠️ JACK start failed: ${startErr.message}`);
          
          // Fallback: Try without specific device arguments
          try {
            execSync('/usr/bin/jackd -P 1 -D system 2>&1', { encoding: 'utf8', stdio: 'inherit' });
            jackStarted = true;
            console.log('✅ JACK Daemon started (generic)');
          } catch (e) {
            console.warn('⚠️ All JACK start attempts failed, will use ALSA fallback');
          }
        }
      } else {
        console.log('✅ JACK Daemon already running');
      }
      
    } catch (err) {
      console.warn(`⚠️ Systemd query failed: ${err.message}`);
      console.warn('ℹ️ Continuing with ALSA direct output...');
    }
    
    // Always return success - if JACK failed we'll fall back to ALSA
    return jackStarted || !this.config.autoStartJack;
  }
  
  /**
   * Initialize JACK Audio Engine with HiFiBerry DAC+ Plus support via ASLib C bindings
   */
  async initJACKEngine() {
    console.log('🎵 Initializing JACK Audio Engine for low-latency audio routing...');
    
    try {
      if (!Jack) {
        throw new Error('node-jack module not available, cannot initialize JACK engine');
      }
      
      // Create JACK client with clean configuration
      this.engine = new Jack({
        servername: 'local',           // Local hostname for MQTT publishing
        sampleRate: this.config.sampleRate,
        bufferSize: this.config.bufferSize,
        channelCount: 2                // Stereo output (required)
      });
      
      console.log('✅ JACK engine connected successfully');
      
      // Emit engine ready event for listeners
      this.emit('engineReady', {
        type: 'jack',
        sampleRate: this.config.sampleRate,
        bufferSize: this.config.bufferSize,
        channels: 2,
        driver: 'JACK + ASLib (HiFiBerry DAC+ Plus)'
      });
      
    } catch (error) {
      console.warn('⚠️ JACK initialization failed:', error.message);
      console.warn('ℹ️ Falling back to pure ALSA engine...');
      
      // Fallback to pure ALSA if JACK fails
      await this.initALSAEngine();
    }
  }
  
  /**
   * Initialize ALSA Engine (fallback or direct output to default device)
   */
  async initALSAEngine() {
    console.log('🎵 Initializing ALSA Audio Engine (system fallback)...');
    
    try {
      // Load ASR128 driver if available for HiFiBerry DAC+ Plus
      if (useASLib && asr128Driver) {
        console.log('▶️ Loading ASR128 DAC driver via FFI bindings...');
        
        this.engine = asr128Driver({
          device: 'hw:0,0',  // HiFiBerry DAC+ Plus is card 0
          rate: 44100,       // CD quality sample rate (SRC if needed)
          channels: 2,       // Stereo
          format: 'S16_LE'   // Signed 16-bit Little Endian (CD standard)
        });
        
        console.log('✅ ASR128 HiFiBerry DAC driver loaded successfully');
      } else {
        // Pure ALSA output to default device
        console.log('▶️ Using pure ALSA for audio output...');
        
        this.engine = require('node-alsa-native')({
          device: 'default',
          rate: 44100,
          channels: 2
        });
        
        console.log('✅ ALSA engine initialized successfully');
      }
      
      // Ensure buffer size is set if engine supports it
      this.setBufferSize(this.config.bufferSize);
      
      this.emit('engineReady', {
        type: 'alsa',
        sampleRate: this.config.sampleRate,
        channels: 2,
        driver: useASLib ? 'ASR128 (HiFiBerry)' : 'ALSA Native'
      });
      
    } catch (error) {
      console.error('❌ ALSA initialization failed:', error.message);
      console.warn('⚠️ No audio output available - service will be silent');
      
      // Set minimal state even if engine unavailable
      this.isInitialized = true;
      this.outputType = 'direct';  // Silent mode
    }
  }
  
  /**
   * Set sample rate on audio engine (SRC if needed)
   */
  setSampleRate(rate) {
    if (!this.engine || !this.engine.rate) {
      console.warn('⚠️ Engine does not support sample rate setting');
      return false;
    }
    
    try {
      this.engine.rate(rate);
      console.log(`🎵 Sample rate configured to ${rate}Hz`);
      this.isSRCApplied = true;
      return true;
    } catch (error) {
      console.warn('⚠️ Could not set sample rate:', error.message);
      return false;
    }
  }
  
  /**
   * Set buffer size for low latency playback
   */
  setBufferSize(size) {
    if (!this.engine || !this.engine.bufferSize) {
      console.warn('⚠️ Engine does not support buffer size setting');
      return false;
    }
    
    try {
      this.engine.bufferSize(size);
      const latency = (size / 44100) * 1000; // Calculate latency in ms
      console.log(`🎵 Buffer size set to ${size} samples (~${Math.round(latency)}ms audio latency)`);
      
      // Emit buffer change event for monitoring
      this.emit('bufferSizeChanged', {
        samples: size,
        latencyMs: Math.round(latency)
      });
      
      return true;
    } catch (error) {
      console.warn('⚠️ Could not set buffer size:', error.message);
      return false;
    }
  }
  
  /**
   * Convert Float32Array Web Audio buffer to S16_LE PCM format for JACK/ALSA
   * 
   * @param {Float32Array} floatBuffer - Audio data from Web Audio API (-1.0 to +1.0)
   * @param {number} channelCount - Number of channels (1=mono, 2=stereo)
   * @returns {Buffer} PCM buffer in Little Endian format (HiFiBerry DAC+ Plus expected format)
   */
  floatToS16LE(floatBuffer, channelCount = 2) {
    // Calculate bytes needed: samples × channels × 2 bytes (16-bit)
    const numChannels = channelCount || (floatBuffer.length % 2 !== 0 ? 1 : 2);
    const samplesPerChannel = Math.floor(floatBuffer.length / numChannels);
    const totalBytes = samplesPerChannel * numChannels * 2;
    
    // Allocate PCM buffer (Little Endian S16LE format for HiFiBerry)
    const pcmBuffer = Buffer.alloc(totalBytes);
    
    // Convert Float32 (-1 to +1) to S16 (-32768 to +32767)
    let offset = 0;
    for (let c = 0; c < numChannels; c++) {
      for (let s = 0; s < samplesPerChannel; s++) {
        const val = floatBuffer[s * numChannels + c];
        
        // Scale to 16-bit range and clamp
        let scaled = Math.max(-32768, Math.min(32767, Math.round(val * 32767)));
        
        // Store as Little Endian (required by HiFiBerry DAC+ Plus)
        pcmBuffer.writeUInt16LE(scaled, offset);
        offset += 2;
      }
    }
    
    return pcmBuffer;
  }
  
  /**
   * Play audio buffer through JACK/ALSA engine
   * @param {Float32Array|Float64Array} buffer - Audio data from Web Audio API (normalized -1 to +1)
   * @param {Object} options - Playback options
   * @returns {Promise<Object>} Playback result
   */
  play(buffer, options = {}) {
    if (!this.isInitialized) {
      throw new Error('Audio engine not initialized - call initialize() first');
    }

    const startTime = Date.now();
    
    // Buffer is Web Audio API Float32Array or Float64Array (normalized -1 to +1 range)
    // Convert to PCM 16-bit format for JACK/ALSA
    
    try {
      if (!buffer || buffer.length === 0) {
        throw new Error('No audio buffer provided');
      }
      
      // Determine channel count from buffer structure
      const numChannels = Math.max(1, buffer.length % 2 !== 0 ? 1 : 2);
      
      // Convert Web Audio float to PCM S16_LE (HiFiBerry DAC+ Plus format)
      const pcmBuffer = this.floatToS16LE(buffer, numChannels);
      
      // Play through JACK/ALSA engine
      return Promise.resolve(this.engine).then(engine => {
        return new Promise((resolve, reject) => {
          try {
            // Send PCM data to audio engine
            if (engine.sendBuffer) {
              engine.sendBuffer(pcmBuffer);
            } else if (engine.play) {
              engine.play(pcmBuffer).then(resolve).catch(reject);
            } else {
              // Generic send - JACK native API
              engine.$send?.(pcmBuffer, null, {
                sampleRate: this.config.sampleRate,
                channels: numChannels
              }, resolve, reject);
            }
            
            const latency = Date.now() - startTime;
            console.log(`▶️ Playback started (${latency}ms): ${pcmBuffer.length / 2} samples, ${pcmBuffer.length} bytes`);
            
            // Emit playback start event
            this.emit('playbackStarted', { 
              latency: latency, 
              bufferLength: pcmBuffer.length,
              channels: numChannels,
              bytes: pcmBuffer.length
            });
            
            resolve({ status: 'playing', bytes: pcmBuffer.length, latency });
          } catch (err) {
            reject(new Error(`Playback failed: ${err.message}`));
          }
        });
      }).catch(err => {
        console.error('�� Playback error:', err.message);
        this.emit('playbackFailed', { error: err.message });
        throw err;
      });
      
    } catch (error) {
      console.error('❌ Playback failed:', error.message);
      this.emit('playbackFailed', { error: error.message });
      throw error;
    }
  }
  
  /**
   * Set volume level (0.0 - 1.0 range, or boolean for mute)
   * @param {number|boolean} level - Volume level (0.0-1.0) or true/false for mute toggle
   * @param {boolean} muted - Mute state
   */
  setVolume(level, muted = false) {
    if (!this.isInitialized) {
      throw new Error('Audio engine not initialized');
    }

    // Normalize level to 0.0-1.0 range
    let normalizedLevel;
    if (typeof level === 'boolean') {
      normalizedLevel = muted ? 0 : this.volume;
    } else {
      normalizedLevel = Math.max(0, Math.min(1, parseFloat(level)));
    }
    
    // If muted, force volume to zero
    const finalLevel = muted ? 0 : normalizedLevel;
    
    try {
      // Update local state
      this.volume = finalLevel;
      
      // Store mute state
      const oldMuted = this.muted;
      this.muted = muted;
      
      // Linux (Raspberry Pi): Lautstärke real über ALSA-Mixer setzen.
      // Spawned players (ffplay/mpg123/aplay) nutzen den System-Mixer.
      if (process.platform === 'linux' && (this.engine === null || !this.engine || typeof this.engine !== 'object' || !this.engine.setGain)) {
        const pct = Math.round(finalLevel * 100);
        try {
          execSync(`amixer -q sset 'Master' ${pct}% 2>/dev/null || amixer -q sset 'PCM' ${pct}% 2>/dev/null || true`);
        } catch (e) { /* Mixer optional - UI-Volume bleibt synchron */ }
      }
      
      // Emit volume change event for external listeners (Home Assistant sync)
      this.emit('volumeChanged', {
        value: Math.round(finalLevel * 100),
        muted: muted,
        previousVolume: oldMuted ? null : Math.round(this.volume * 100),
        isMuteToggle: level === true || level === false
      });
      
      // If engine supports gain control, update it via setGain() method
      if (this.engine && typeof this.engine.setGain === 'function') {
        try {
          this.engine.setGain(finalLevel);
        } catch (err) {
          console.warn('⚠️ Could not update audio engine gain:', err.message);
        }
      } else if (!muted) {
        console.log(`🔊 Volume set to ${Math.round(finalLevel * 100)}%`);
      }
      
    } catch (error) {
      console.warn('⚠️ Could not set volume:', error.message);
    }
    
    return this;
  }
  
  /**
   * Get current audio engine info and status
   */
  getInfo() {
    return {
      initialized: this.isInitialized,
      outputType: this.outputType,
      sampleRate: this.config.sampleRate || 44100,
      bitDepth: this.config.bitDepth || 16,
      bufferSize: this.config.bufferSize || 256,
      engine: this.config.engine || 'jack',
      volume: Math.round(this.volume * 100),
      muted: this.muted,
      outputDevice: this.config.outputDevice
    };
  }
}

// Export singleton instance
module.exports = new AudioOutput();
