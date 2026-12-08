/**
 * Music Player Component - Pi Display Touch Interface
 * Optimized for 1st Gen Raspberry Pi Display (320x480 or 640x480)
 * 
 * Features:
 * - Large touch controls for easy use on screen
 * - Now Playing display with album art
 * - Volume slider (touch optimized)
 * - Source selector buttons (Local/Spotify/Radio)
 * - Audio visualizer canvas
 */

const React = { useState, useEffect, useRef, useCallback };
const ReactDOM = { createRoot } || null;

// Pi Display dimensions (1st Gen 3.5" LCD)
const DISPLAY_WIDTH = 640;   // Wide mode
const DISPLAY_HEIGHT = 480;

/**
 * Main Music Player Component for Pi Display Touch Control
 */
class MusicPlayer extends React.Component {
  constructor(props) {
    super(props);
    
    this.state = {
      isPlaying: false,
      currentTrack: null,
      volume: 75,
      muted: false,
      activeSource: 'local',  // local | spotify | radio
      sources: [],            // Available sources from server
      visualizerActive: false,
      connectionStatus: 'connecting'
    };
    
    this.audioContext = null;
    this.visualizerCanvas = useRef(null);
    this.animationFrame = null;
    this.sourceElements = {}; // Element references per source
    
    // WebSocket connection for real-time updates
    this.socket = null;
    
    console.log('🎵 MusicPlayer component initialized');
  }

  /**
   * Connect to backend server via WebSocket
   */
  componentDidMount() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.hostname}:3000`;
    
    console.log('📡 Connecting to:', wsUrl);
    
    this.socket = new WebSocket(wsUrl);
    
    this.socket.onopen = () => {
      console.log('✅ WebSocket connected to server');
      this.setState({ connectionStatus: 'connected' });
      
      // Send initial handshake
      this.sendCommand({ type: 'player/connect' });
    };

    this.socket.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        this.handleServerMessage(data);
      } catch (e) {
        console.error('Error parsing server message:', e);
      }
    };

    this.socket.onerror = (error) => {
      console.error('❌ WebSocket error:', error);
      this.setState({ connectionStatus: 'disconnected' });
    };

    // Touch event listeners for Pi Display
    document.addEventListener('touchstart', this.handleTouchStart, { passive: false });
  }

  componentWillUnmount() {
    if (this.socket) {
      this.socket.close();
    }
    if (this.animationFrame) {
      cancelAnimationFrame(this.animationFrame);
    }
    document.removeEventListener('touchstart', this.handleTouchStart);
  }

  /**
   * Handle server messages and update state
   */
  handleServerMessage(data) {
    switch (data.type) {
      case 'sourceChanged':
        // Source selection changed via touch button
        this.setState({ activeSource: data.sourceId });
        
        // Update UI with new source info
        if (data.sourceName) {
          console.log(`🎵 Switched to ${data.sourceName} source`);
        }
        
        break;

      case 'trackPlaying':
        this.setState({
          isPlaying: true,
          currentTrack: data.track,
          connectionStatus: 'connected'
        });
        console.log(`▶️ Playing: ${data.track.title || data.name}`);
        
        // Initialize visualizer if track started
        if (this.state.visualizerActive) {
          this.startVisualizer();
        }
        
        break;

      case 'trackPaused':
        this.setState({
          isPlaying: false,
          connectionStatus: 'connected'
        });
        if (this.animationFrame) {
          cancelAnimationFrame(this.animationFrame);
        }
        break;

      case 'volumeChanged':
        const volume = data.value || 75;
        this.setState({
          volume: volume,
          muted: volume === 0
        });
        
        // If muted, stop visualizer
        if (this.state.visualizerActive && !data.muted) {
          console.log('🔊 Volume changed to %', volume);
          
        }
        
        break;

      case 'playerStatus':
        this.setState({ connectionStatus: data.status });
        break;

      default:
        console.log('Unknown message type:', data.type);
    }
  }

  /**
   * Send command to server via WebSocket
   */
  sendCommand(command) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      const payload = JSON.stringify({
        type: 'player/command',
        ...command
      });
      
      this.socket.send(payload);
      console.log(`📤 Command sent: ${payload}`);
    } else {
      console.warn('❌ Cannot send command - WebSocket not connected');
    }
  }

  /**
   * Touch event handlers for Pi Display (multi-touch support)
   */
  handleTouchStart = (e) => {
    e.preventDefault();
    
    // Track touch positions for multi-touch
    const touches = [];
    
    for (let i = 0; i < e.touches.length; i++) {
      touches.push({
        clientX: e.touches[i].clientX,
        clientY: e.touches[i].clientY,
        target: e.touches[i].target
      });
    }

    // Handle each touch independently (multi-touch support)
    touches.forEach((touch, index) => {
      this.handleTouch(touch.clientX, touch.clientY, index);
    });
  };

  handleTouch = (clientX, clientY, touchId) => {
    const touchEvent = new TouchEvent('touch', {
      clientX: clientX,
      clientY: clientY,
      touches: [{ identifier: touchId }]
    });
    
    // Check if we're in play/pause area (top center of screen)
    const playerContainer = document.querySelector('.player-controls');
    if (playerContainer) {
      const rect = playerContainer.getBoundingClientRect();
      
      // If touch is within play/pause area
      if (clientY >= rect.top + 20 && clientY <= rect.bottom - 20) {
        this.togglePlayPause();
      }
    }
  };

  /**
   * Toggle Play/Pause button
   */
  togglePlayPause() {
    const command = {
      type: this.state.isPlaying ? 'player/pause' : 'player/resume',
      volume: this.state.volume
    };
    
    this.sendCommand(command);
  }

  /**
   * Volume slider change handler (touch optimized)
   */
  handleVolumeChange = (direction) => {
    const currentVolume = this.state.volume;
    
    let newVolume = direction === 'up' ? Math.min(100, currentVolume + 5) : 
                        Math.max(0, currentVolume - 5);
    
    const command = {
      type: 'volume/set',
      level: newVolume,
      muted: newVolume === 0
    };

    this.sendCommand(command);
  };

  /**
   * Start audio visualizer on first track play
   */
  startVisualizer() {
    if (!this.visualizerCanvas.current) return;

    console.log('🎨 Starting visualizer...');
    
    const canvas = this.visualizerCanvas.current;
    const ctx = canvas.getContext('2d');
    
    // Create AudioContext (browser-dependent)
    if (!this.audioContext) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      this.audioContext = new AudioContext();
    }

    // Connect audio input to analyzer
    const analyser = this.audioContext.createAnalyser();
    analyser.fftSize = 256; // Resolution for FFT analysis
    
    // Get frequency data buffer
    const bufferLength = analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    
    // Visualizer UI updates (every frame)
    this.visualizeLoop = () => {
      if (!analyser) return;

      try {
        analyser.getByteFrequencyData(dataArray);
        
        ctx.fillStyle = 'rgba(26, 26, 46, 0.5)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        
        // Draw frequency bars
        const barWidth = (canvas.width / bufferLength) * 2;
        let barX = 0;
        
        for (let i = 0; i < bufferLength; i++) {
          const barHeight = (dataArray[i] / 255) * canvas.height * 0.8;
          
          // Color gradient based on frequency
          const hue = (i / bufferLength) * 360 + 
                      (Date.now() % 360); // Moving effect
          
          ctx.fillStyle = `hsl(${hue}, 70%, ${50}%)`;
          ctx.fillRect(barX, canvas.height - barHeight, barWidth, barHeight);

          barX += barWidth;
        }

      } catch (e) {
        console.error('Visualizer error:', e);
      }

      this.animationFrame = requestAnimationFrame(this.visualizeLoop);
    };

    // Start animation loop
    this.visualizerActive = true;
    if (!this.animationFrame) {
      this.visualizeLoop();
    }
  }

  /**
   * Switch to different music source (touch buttons)
   */
  selectSource(sourceId) {
    const command = {
      type: 'source/switch',
      sourceId: sourceId
    };
    
    this.sendCommand(command);
  }

  /**
   * Get current time in current track
   */
  getCurrentTime() {
    // This would be calculated from track progress
    // For now, return null (would need server support for this)
    return null;
  }

  render() {
    const { isPlaying, currentTrack, volume, muted, activeSource, connectionStatus } = this.state;
    
    // Connection status indicator
    let statusText = '';
    if (connectionStatus === 'connecting') {
      statusText = 'Connecting...';
    } else if (connectionStatus === 'connected') {
      statusText = '● Connected';
    } else if (connectionStatus === 'disconnected') {
      statusText = '⚠ Disconnected';
    }

    // Build Now Playing section
    const trackInfo = (currentTrack && currentTrack.title) ? 
      `Now playing: ${currentTrack.title}` : 
      'No track selected';

    return React.createElement('div', { className: 'music-player-container' },
      
      // Header / Status Bar
      React.createElement('div', { className: 'status-bar' },
        React.createElement('span', { key: 'status', style: { color: connectionStatus === 'connected' ? '#00e676' : '#ff3d57' } }, 
          statusText),
        React.createElement('button', {
          className: 'status-icon',
          onClick: () => this.togglePlayPause(),
          style: { display: isPlaying ? '' : 'none' }
        }, isPlaying ? '⏸' : '▶')
      ),

      // Now Playing Text
      React.createElement('div', { 
        className: `now-playing ${isPlaying ? 'visible' : 'hidden'}` 
      }, 
        React.createElement('h3', {}, trackInfo),
        currentTrack && currentTrack.artist && React.createElement('p', { style: { opacity: 0.7, fontSize: '12px' } }, 
          currentTrack.artist
        )
      ),

      // Volume Slider Section
      React.createElement('div', { className: `volume-section ${!isPlaying ? 'muted' : ''}` },
        React.createElement('div', { className: 'volume-slider-container' },
          
          // Volume bar (visual indicator)
          React.createElement('div', { 
            className: 'volume-indicator',
            style: { width: `${Math.round(volume * 100 / volume)}%` }
          }),

          // Touch-optimized volume slider
          React.createElement('div', { 
            className: 'touch-slider',
            onClick: () => this.handleTouch(e.clientX, e.clientY)
          }, [
            React.createElement('span', { className: 'slider-btn-up', style: { top: '-20px' } }, '▲'),
            React.createElement('input', {
              type: 'range',
              min: 0,
              max: 100,
              value: volume,
              readOnly: true,
              className: 'touch-slider-track',
              style: { width: '200px', touchAction: 'none' }
            })
          ]),

          // Touch button to increase/decrease
          React.createElement('div', { 
            className: 'volume-touch-buttons',
            onPointerUp: () => this.handleVolumeChange('up')
          }, '▲ UP'),
          
          React.createElement('div', { 
            className: 'volume-touch-buttons-down',
            onPointerDown: () => this.handleVolumeChange('down')
          }, 'DOWN ▼')
        )
      ),

      // Visualizer Canvas
      React.createElement('div', { className: 'visualizer-container' },
        React.createElement('canvas', { 
          ref: (node) => { this.visualizerCanvas.current = node; }
        })
      ),

      // Source Selector Buttons (Large Touch Targets)
      React.createElement('div', { className: 'source-selector-buttons' },
        
        // Local Source Button
        React.createElement('button', { 
          className: `source-btn ${activeSource === 'local' ? 'active' : ''}`
        }, 
          React.createElement('span', { style: { fontSize: '16px' } }, '💾'),
          'LOCAL',
          activeSource === 'local' && React.createElement('span', { style: { color: '#00e676' } }, ' ●')
        ),

        // Spotify Button (if available)
        activeSource !== 'spotify' && React.createElement('button', { 
          className: `source-btn ${activeSource === 'spotify' ? 'active' : ''}`
        }, 
          React.createElement('span', { style: { fontSize: '16px' } }, '🎵'),
          'SPOTIFY',
          activeSource === 'spotify' && React.createElement('span', { style: { color: '#00e676' } }, ' ●')
        ),

        // Radio Button (if available)
        activeSource !== 'radio' && React.createElement('button', { 
          className: `source-btn ${activeSource === 'radio' ? 'active' : ''}`
        }, 
          React.createElement('span', { style: { fontSize: '16px' } }, '📻'),
          'RADIO',
          activeSource === 'radio' && React.createElement('span', { style: { color: '#00e676' } }, ' ●')
        )

      ),

      // Playback Controls (Large Touch Targets)
      React.createElement('div', { className: `playback-controls ${isPlaying ? '' : 'hidden'}` },
        
        // Play/Pause Button (Central Control)
        React.createElement('button', { 
          className: 'play-pause-btn',
          onClick: () => this.togglePlayPause()
        }, 
          isPlaying ? '⏸ PAUSE' : '▶ PLAY'
        ),

        // Stop Button
        React.createElement('button', { 
          className: 'stop-btn',
          onClick: () => this.sendCommand({ type: 'player/stop' })
        }, '⏹ STOP'),

        // Skip Track Up
        React.createElement('button', { 
          className: 'skip-btn skip-up',
          onClick: () => this.sendCommand({ type: 'player/skip', direction: 'up' })
        }, '▲ SKIP'),

        // Skip Track Down
        React.createElement('button', { 
          className: 'skip-btn skip-down',
          onClick: () => this.sendCommand({ type: 'player/skip', direction: 'down' })
        }, 'SKIP ▼')
      )
    );
  }
}

/**
 * Pi Display CSS (Optimized for 320x480 or 640x480)
 */
const playerStyles = `
.music-player-container {
  width: ${DISPLAY_WIDTH}px;
  height: ${DISPLAY_HEIGHT}px;
  background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%);
  color: white;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  display: flex;
  flex-direction: column;
  padding: 20px;
  box-sizing: border-box;
}

.status-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 10px;
  margin-bottom: 15px;
}

.status-icon {
  background: rgba(255, 255, 255, 0.1);
  border-radius: 50%;
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.now-playing {
  font-size: 24px;
  font-weight: 300;
  margin-bottom: 5px;
  color: white;
  text-align: center;
}

.volume-section {
  padding: 15px 0;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 8px;
  margin-bottom: 10px;
}

.touch-slider {
  width: 200px;
  height: 30px;
  background: linear-gradient(90deg, #f538e0 0%, #7a47ef 100%);
  outline: none;
  -webkit-appearance: none;
  border: none;
}

.touch-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  width: 24px;
  height: 30px;
  background: white;
  border-radius: 12px;
  cursor: pointer;
}

.source-selector-buttons {
  display: flex;
  gap: 8px;
  justify-content: center;
  margin: 15px 0;
}

.source-btn {
  flex: 1;
  padding: 12px;
  background: rgba(255, 255, 255, 0.1);
  border: 2px solid rgba(255, 255, 255, 0.2);
  border-radius: 16px;
  color: white;
  font-size: 14px;
  text-align: center;
}

.source-btn.active {
  background: rgba(239, 68, 68, 0.8);
  border-color: #ef4444;
  color: white;
}

.playback-controls {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin-top: auto;
  padding: 15px 0;
}

.play-pause-btn, .stop-btn, .skip-btn {
  flex: 1;
  height: 60px;
  border: none;
  border-radius: 24px;
  font-size: 18px;
  font-weight: bold;
  background: rgba(122, 71, 239, 0.8);
  color: white;
  cursor: pointer;
}

.play-pause-btn:active, .stop-btn:active, .skip-btn:active {
  background: rgba(122, 71, 239, 1);
}

.stop-btn {
  background: rgba(255, 60, 85, 0.8) !important;
}

.visualizer-container {
  height: 80px;
  background: linear-gradient(180deg, transparent 0%, #f538e0 100%);
  border-radius: 8px;
  margin: 10px 0;
}

.source-selector-buttons {
  position: relative;
  overflow: visible;
}
`;

// Inject styles into document head
if (document.head) {
  const style = document.createElement('style');
  style.textContent = playerStyles;
  document.head.appendChild(style);
}

module.exports = MusicPlayer;