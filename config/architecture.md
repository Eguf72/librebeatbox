# Eguf MusikCenter - System Architecture

## Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│                         HOME ASSISTANT                              │
│  ┌───────────────────────────────────────────────────────────┐    │
│  │  Lovelace Dashboard Card (Full Control)                    │    │
│  │  MQTT Topics: music_player.eguf_musikcenter/              │    │
│  └───────────────────────────────────────────────────────────┘    │
│                           │                                         │
│                      Home Assistant Bridge                          │
│                        (MQTT + WebSocket)                           │
└──────────────────────┬──────────────────────────────────────────────┘
                       │
                    ┌──▼────────────────────────────────┐
                    │   Node.js Backend Server          │
                    │  (Express + Socket.IO)           │
                    │                                   │
│  ┌────────────────┴─────────────┐   ┌──────────────┐ │
│  │   Audio Engine Manager       │   │ Sources Hub  │ │
│  │  - ASLib/HiFiBerry          │   │ (Router)     │ │
│  │  - Volume Control           │   └──────┬───────┘ │
│  │  - Sample Rate             │────────────│         │
│  │  - Output Device Mgmt      │            │         │
│  └─────────────────────────────┘           │         │
│                                            │         │
│  ┌────────────────────────────────────┐    │         │
│  │   Source Handlers (Async)         │    │         │
│  │                                   │    │         │
│  │  Local Media                     ├──┴─┬──────┴──┤
│  │  - USB/Network Scanning          │     │         │
│  │  - File System Watch (Chokidar) │     │         │
│  │  - Metadata Extraction           │     │         │
│  └───────────────────────────────────┘    │         │
│         ▲        │        │                │         │
│         │        │        │                │         │
│         │        │        │                │         │
│  ┌──────┴───────▼───────────┴───────────────▼───────┐
│  │   Streaming Services                               │
│  │  ┌─────────────────────────────────────────┐     │
│  │  │ Spotify (Spider Client + Web API)      │     │
│  │  │ - Browse/Search                        │     │
│  │  │ - Play/Pause/Seek                     │     │
│  │  │ - Top Tracks/Liked Songs              │     │
│  │  └─────────────────────────────────────────┘     │
│  │                                                    │
│  │  ┌─────────────────────────────────────────┐     │
│  │  │ Internet Radio (TuneIn API)             │     │
│  │  │ - Station Search & Discovery            │     │
│  │  │ - Live Stream Playback                  │     │
│  │  │ - Category Browsing                     │     │
│  │  └─────────────────────────────────────────┘     │
│  │                                                    │
│  │  ┌─────────────────────────────────────────┐     │
│  │  │ Shoutcast/Icecast                        │     │
│  │  │ - Direct Stream Playback                │     │
│  │  └─────────────────────────────────────────┘     │
│  └──────────────────────────────────────┴───────────┘
│                                            │
┌────────────────────────────────────────────▼────────────────────────┐
│                        AUDIO OUTPUT HIERARCHY                       │
│                                                                     │
│  ┌─────────────────────────────────────────────────────────────┐  │
│  │                    HiFiBerry DAC (DAC10)                     │  │
│  │  ┌──────────────────┐  ┌──────────────────────────────┐    │  │
│  │  │   ASLib          │→ │  Jack Daemon                  │    │  │
│  │  │  (C Library)     │  │  (Audio Server)              │    │  │
│  │  └──────────────────┘  └──────────────────────────────┘    │  │
│  │                    │                                        │  │
│  │         ALSA/PipeWire/Music                              │  │
│  │                    │                                        │  │
│  │         ┌──────────▼──────────┐                           │  │
│  │         │ Analog Output        │                           │  │
│  │         │ (32-bit / 44.1kHz)   │                           │  │
│  │         └──────────────────────┘                           │  │
│  └─────────────────────────────────────────────────────────────┘  │
│                                                                     │
│                    Pi Display Interface                              │
│        ┌─────────────────────────────────────────┐                 │
│        │     HDMI/USB-C Touch Display            │                 │
│        │         (Native Integration)            │                 │
│        │    ┌───────────────────────────┐       │                 │
│        │    │   Web UI Client           │       │                 │
│        │    │  React Components         │       │                 │
│        │    │  - Touch Controls         │       │                 │
│        │    │  - Visualizer Canvas      │       │                 │
│        │    │  - Source Selector        │       │                 │
│        │    └───────────────────────────┘       │                 │
│        └─────────────────────────────────────────┘                 │
└────────────────────────────────────────────────────────────────────┘

## Data Flow Diagrams

### 1. Local Media Playback
```
File System → Chokidar Watch → Node Stream 
→ ALSA/PulseAudio → HiFiBerry DAC → Analog Output

API Endpoints:
- POST /api/local/scan      → Scan & list files
- GET  /api/local/dir/:path  → Get directory structure
- POST /api/local/play-file  → Start playback
```

### 2. Spotify Streaming
```
Spotify Connect 
→ Spider Client (WebSocket) 
→ Node.js Server Bridge 
→ Audio Engine Manager 
→ ALSA Output

Flow:
1. Browser/Touch → Web API or Spotify Connect Client
2. Track selected via /api/streaming/play/:uri
3. Spider-Client handles authentication & track fetch
4. Audio engine processes PCM stream
```

### 3. Internet Radio Playback
```
TuneIn API → Station Search & Metadata 
→ Shoutcast/Icecast Stream URL 
→ HTTP Range Request (0-1) 
→ Icecast Client Node.js 
→ Audio Engine Manager 
→ ALSA Output

API Endpoints:
- POST /api/radio/add    → Add custom station
- GET  /api/radio/stations → List all stations
- POST /api/radio/play/:id → Play selected station
```

### 4. Home Assistant Integration
```
Home Assistant → MQTT Broker 
→ Topic: homeassistant/metadata/+/attributes
→ Payload: Current playback state (JSON)
↓
Node.js Server receives discovery event
→ Registers entities with HA
↓
User Control from HA Dashboard:
- media_player.play_pause()
- media_player.volume_up_down()
- scripts.execute_script()
```

## Component Specifications

### Audio Engine Manager
```javascript
class AudioEngine {
  initialize() // Set up ASLib + JACK Daemon
  play(buffer) // Buffer playback with gain control
  stop() // Disconnect audio chain
  setVolume(level) // Volume fader 0-100%
}
```

### Source Interface
```javascript
abstract class BaseSource {
  async play(track, options)   // Start track playback
  async pause()                // Pause current track
  async stop()                 // Stop and clear buffer
  seek(seconds)               // Skip in track (if possible)
  getTrackInfo()              // Current playing info
  isPlaying()                 // Playback status
}

// Implementation: LocalSource (File System)
// Implementation: StreamingSource (Spotify/etc)
// Implementation: RadioSource (TuneIn, Shoutcast, Icecast)
```

### Home Assistant Bridge
```javascript
class HomeAssistantIntegration {
  initialize()                 // Connect via MQTT/WS
  updateMusicState(status)    // Push current playback state to HA
  async volumeUp()            // Raise volume through server
  async volumeDown()          // Lower volume
  handleServiceCall(service)  // Handle media_player.*/play_* actions
}
```

## Installation Checklist (Raspberry Pi 3+)

### Prerequisites
- Node.js 18.x or higher
- apt package manager (Debian/ Raspbian)
- Root access for Audio setup

### Step 1: System Prep
```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Install build essentials & tools
sudo apt install -y git curl python3 pip npm \
                    libasound2 jackd asr128-dac

# Add user to audio groups (no password prompt)
sudo useradd -m music && sudo usermod -aG audio,pipewire music

# Enable JACK Daemon
sudo systemctl enable jack.service
sudo systemctl start jack.service
```

### Step 2: Application Install
```bash
git clone <repository> .
npm install
npm start
```

### Step 3: Audio Output Config (HiFiBerry DAC+)
```bash
# Create config directory for ALSA
mkdir -p ~/.asoundrc

# Configure HiFiBerry settings
cat > ~/.asoundrc << CONF
ctl.card=0
dac.card=1025
use-dac=1
CONF

# Restart Audio
systemctl restart jack.service
```

### Step 4: Verify Setup
```bash
# Check JACK service
systemctl status jack.service

# List audio devices (should show HiFiBerry)
aplay -l

# Test playback with sample file
sudo aplay /usr/share/sounds/alsa/Front_Center.wav
```

## Network Architecture (Optional)

For advanced setups with networked music server:

```
                    ┌──────────────┐
                    │  Raspberry Pi│
                    │   (Client)    │
                    └──────┬───────┘
                           │
            ┌──────────────▼──────────────┐
            │     Network Switch          │
            └──────────────┬──────────────┘
                           │
         ┌─────────────────┴──────────────────┐
         │                                    │
┌────────▼──────────────┐      ┌──────────────┴──────────────┐
│   Network Attached    │      │      Music Server           │
│     Storage (NAS)     │      │  (Raspberry Pi 4/5,       │
│                       │      │   NUC, Mini PC              │
│   /mnt/media/smb     ├──→───│   with high-power DAC)      │
│   NFS Mount          │      └──────┬──────────────────────┘
└──────────────────────┴─────────────┼──────────────────────
                                      │
                              ┌───────▼──────┐
                              │  Eguf Pi     │
                              │ (Client)     │
                              └──────────────┘
```

## Future Extensions

- [ ] **Plugin Architecture**: Dynamic loading of external services
- [ ] **Multi-instance support**: Run multiple instances for different zones
- [ ] **WebRTC streaming**: Cast to other devices in network
- [ ] **MQTT pub/sub pattern**: Decouple components further
- [ ] **Docker containerization**: Easier deployment & networking

## Known Limitations (Raspberry Pi 3)

⚠️ **CPU Load on Spotify**: Raspberry Pi 3 may struggle with real-time decoding from streaming services during peak processing. Suggested workaround: use external USB DAC or Network Attached Music Server for heavy workloads.

✅ **Recommended for Pi 3**: Light loads, local media playback (MP3/FLAC), radio streams

⚡ **Optimized for Pi 4+**: Full feature set including high-bitrate streaming services

---
*Last updated: Nov 28, 2026*
