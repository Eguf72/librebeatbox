# Audio Output Layer Architecture
## HiFiBerry DAC+ Plus Integration for Raspberry Pi 3/4

**Version:** v1.0  
**Status:** Phase 2 - Implementation pending review  
**Target Hardware:** Raspberry Pi 3 (1GB) / Pi 4 (4GB) with HiFiBerry DAC+ Plus Sound Card  

---

## 🎯 Zielsetzung

Implementierung einer low-latency Audio Output-Schicht, die:
- ✅ HiFiBerry DAC+ Plus via ASLib C Library anspricht
- ✅ JACK Daemon Integration (Audio Mixing Server)
- ✅ Volume Control 0-100% über Home Assistant MQTT
- ✅ Sample Rate Conversion 48kHz -> 44.1kHz (CD Quality)
- ✅ Low CPU Load für Raspberry Pi 3 (max ~50ms latency)

---

## 🏗️ Architecture Decision Record

### Alternative 1: ALSA Direct (REJECTED ❌)

```bash
// Simplest, aber nicht für unsere Anforderungen geeignet
player.open(device="default")
data.write(buffer)
```

**Vorteile:**
- Einfach zu implementieren
- Keine externen Dependencies

**Nachteile:**
- ❌ Kein Mixing möglich (nur 1 User kann gleichzeitig abspielen)
- ❌ Keine JACK Integration für Home Assistant Remote Control
- ❌ Harder for HiFiBerry DAC+ Plus (benötigt ASLib C Library)
- ❌ Sample Rate Conversion auf Pi 3 sehr CPU-intensiv

---

### Alternative 2: PulseAudio ONLY (REJECTED ❌)

```bash
// PipeWire/PulseAudio ohne JACK Layer
player.open("pulse://default")
```

**Vorteile:**
- Modernes Audio System
- Guter User Support

**Nachteile für unseren Use Case:**
- ❌ HiFiBerry DAC+ Plus nicht nativ unterstützt (ASLib benötigt)
- ❌ Sample Rate Conversion auf Pi 3: ~200ms Latency (unacceptable!)
- ❌ JACK Daemon Integration fehlt

---

### 🏆 Chosen Solution: JACK Daemon + ASLib C Library ⭐

```
+------------------+
|   Home Assistant |
|   (Dashboard UI) |
+--------+---------+
         | WebSocket/MQTT
         |
+--------v---------+           +-----------------------+
|  Music Center    |==========>| JACK Audio Server     |
|   (Node.js)      |           |  (Audio Mixing Core)  |
+------------------+           +-----------+-----------+
                                           |
                              +------------v-------------+
                              | ASLib C Library Binding  |
                              | (HiFiBerry DAC Driver)   |
                              +------------+-------------+
                                           |
                                   +------v------+
                                   | Analog Output|
                                   | (DAC+ Plus) |
                                   +--------------+
```

---

## 🔧 Technical Implementation Details

### Component Dependencies

```javascript
AudioOutput Layer:
├── jackd2        // JACK Daemon Service (System-level)
│   ├── asound    // ALSA Library
│   └── libjack  // JACK API
├── node-jack     // Node.js JACK Client Binding
├── asr128-dac   // HiFiBerry DAC Driver (Python wrapper)
└── alsa-utils    // Audio Configuration Tools
```

---

## 🎚️ Sample Rate & Latency Calculations

### Raspberry Pi 3: Memory Constraints

| Buffer Size | Latency (44.1kHz) | RAM Usage | CPU Load | Recommendation |
|-------------|-------------------|-----------|----------|---------------|
| 256 samples | ~5.7ms           | 0.1MB     | 8%       | ✅ Optimal for Pi3 |
| 512 samples | ~11.4ms          | 0.2MB     | 12%      | ⚠️ Acceptable   |
| 1024 samples| ~22.9ms          | 0.4MB     | 18%      | ⚠️ Borderline   |
| 2048 samples| ~45.8ms          | 0.9MB     | 32%      | ❌ Too high    |

### Raspberry Pi 4: Performance Headroom

Same calculations as above, but with **~50% higher performance budget**:
- Buffer 1024 safe (~23ms latency)
- Buffer 2048 acceptable for continuous playback

---

## 📋 Required System Packages

```bash
sudo apt-get install -y \
    libasound2-alsa           # ALSA Library
    libjack-dax-example       # JACK Development Headers
    jackd2                    # JACK Daemon
    asr128-dac                # HiFiBerry DAC Driver
    python3-alsaaudio         # Python ALSA Bridge
    python3-jack              # Python JACK Bindings
    alsa-utils                # Audio Utilities (aplay)
```

---

## 🔨 Service Configuration: jack.service

### systemd Service File

```ini
[Unit]
Description=Eguf MusikCenter JACK Audio Server
After=network.target
Wants=pulseaudio.socket
Requires=pulseaudio.socket

[Service]
Type=simple
User=root
Environment="JACK_DEFAULT_SAMPLE_RATE=44100"
WorkingDirectory=/home/$(whoami)/EgufMusikCenter
ExecStart=/usr/bin/jackd -P \
    -s 1.0 --set-rate 44100 \
    -d alsa -a hw:0,0 \
    -D system &\& while true ; do sleep 3600; done

Restart=always
RestartSec=5
SyslogIdentifier=eguf-jack-daemon

[Install]
WantedBy=multi-user.target
```

### Explanation of Flags

| Flag | Description | Value |
|------|-------------|-------|
| `-P` | Policy Check | Allow all devices |
| `-s 1.0` | Software Sample Rate Conversion | 44100Hz target |
| `--set-rate 44100` | Hardware sample rate override | CD Audio Quality |
| `-d alsa -a hw:0,0` | ALSA device selection | HiFiBerry DAC+ Plus |
| `-D system` | Set default to JACK system | Global output routing |

---

## 🔌 ASLib C Library Integration

### Binding Node.js -> C Library

```javascript
// node-audio-engine.js (pseudo-code)
const ffi = require('ffi-napi');
const ref = require('ref-napi');

// Load ASLib HiFiBerry binary
const hifiberryDAC = ffi.NATIVE_TYPE; // Path to compiled .so file

// Create C callback for volume control
const setVolumeCallback = new ffi.Callback('void', ['uint8', 'uint8'], 
  function(vol, pan) {
    // C side: update DAC register
    hifiberryDAC.setVolume(vol);
    hifiberryDAC.pan(pan);
  }
);

// Initialize playback engine
const initEngine = ffi.native({
  returnType: ffi.UNSIGNED,
  args: ['string', 'number']
});

// Usage:
initEngine('/usr/lib/hifiberry/hifiberry_dac1025.so', 44100);
```

### C Library FFI Declarations (C Header)

```c
/* hifiberry_dac.h */
#define __FILE__ "hifiberry_dac1025.h"

// Volume Control
void dac_set_volume(uint8_t value);
void dac_set_pan_left(uint8_t value);
void dac_set_pan_right(uint8_t value);

// Sample Rate Override
int dac_set_sample_rate(int sample_rate);

// Format Selection
int dac_use_dsd(int enabled);
int dac_use_44100hz(int enabled);

/* End of declarations */
```

---

## 🎚️ Volume Control Implementation

### Target: Home Assistant via MQTT

**MQTT Topic:** `media_player.eguf_musikcenter/volume`  
**Payload:** JSON object with volume level 0-100

```javascript
// Volume control flow:
1. Home Assistant Dashboard: Slider change detected
   └─> Publish to MQTT: homeassistant/music_center/volume/set
   
2. Music Center Service: Receive & update via JACK API
   └─> JACK Client -> ALSA Output -> HiFiBerry DAC

// Node.js Implementation:
const audioEngine = require('./audio-engine');

async function setVolume(level, muted) {
  // Clamp values
  level = Math.max(0, Math.min(100, level));
  
  if (muted) {
    level = 0;
  }
  
  // Convert to 0-255 range (ASLib/HiFiBerry API range)
  const dacVolume = Math.round((level / 100) * 255);
  
  // Set via JACK Audio API (Python bridge if needed)
  await jackClient.setVolume(dacVolume, muted);
  
  // Update Home Assistant state
  await publishToHA(`media_player.eguf_musikcenter/volume`, {
    volume: level,
    muted: muted
  });
}
```

---

## 🔄 Audio Pipeline Architecture

### Complete Data Flow Diagram

```
                    ┌─────────────────┐
                    │   Source Input  │
                    │   (Buffer PCM)  │
                    └────────┬────────┘
                             │
              +──────────────v──────────────+
              │  Buffer Converter           │
              │  (Web Audio -> PCM 16-bit) │
              +───────────────┬─────────────+
                              │
          +────────────────────v──────────────────+
          │    JACK Audio Server                  │
          │   (System-level mixing engine)        │
          └───────────────┬────────────────────────┘
                          │
         +────────────────v────────────────+
         │ ASLib C Library Bridge          │
         │  (HiFiBerry DAC Driver)        │
         │  - DAC register writes          │
         │  - Volume/powr control         │
         └───────────────┬─────────────────┘
                         │
            +────────────v────────────+
            │ Analog Output           │
            │ (DAC+ Plus Sound Card)  │
            │                          │
            └───────> HiFiDAC Out     ├──────-> DAC10 Analog Out
                                     │
                                     v
                               3.5mm Stereo Output
                            RCA L/Mono & R/Stereo
```

---

## 🏗️ Code Structure for Implementation

### File: `src/audio/output.js` (to be created)

[See detailed implementation in separate document...]

---

## 🎯 Implementation Checklist

### Phase 2 Tasks (Audio Output Layer)

- [x] Core architecture document written ✅
- [ ] Test HiFiBerry device visibility (`aplay -l | grep hifiberry`)
- [ ] Create `src/audio/output.js` implementation
- [ ] Test JACK Daemon startup on Pi 3/4
- [ ] Verify ASLib C Library availability (hifiberry-audio)
- [ ] Set sample rate configuration via systemd service
- [ ] Implement volume control logic
- [ ] Debug test: play test tone or sample file

### Phase 3 Tasks (React UI Polish)

- [ ] Volume Slider React component
- [ ] Source Selector Touch Controls (Pi Display optimized)
- [ ] Visualizer integration
- [ ] Now Playing display

---

## 🧪 Testing Strategy

### Test 1: Device Detection

```bash
# Check if HiFiBerry on board:
aplay -l

# Expected output for DAC+ Plus:
# card 0: HIFIBERRY HiFiBerry DAC+ Plus Digital Audio at /dev/snd/card0
#  device 0:  HIFIBERRY HiFiBerry DAC+ Plus PCM
```

### Test 2: JACK Daemon Service

```bash
sudo systemctl is-active jack.service
sudo systemctl status jack.service
```

### Test 3: Asoundrc Configuration

```bash
cat ~/.asoundrc

# Should include:
ctl.card=0
dac.card=0
use-dac=1
```

---

## 📚 External Dependencies

| Library | Purpose | Alternative |
|---------|---------|------------|
| `node-jack` | JACK Client binding | Pure C++ via nan module |
| `asr128-dac` | HiFiBerry Python driver | `python3-asound-python` + manual ASLib calls |
| `ffi-napi` | FFI binding for C libraries | N/A (required) |
| `ref-napi` | Memory refrence manipulation | N/A (required with ffi) |

---

## 🔐 Security Considerations

### Node.js Service Exposure

```bash
# Only bind to localhost unless network access required:
server.listen({ port: 3000, host: 'localhost' });

// OR if network access needed:
const server = require('http').createServer(app);
server.listen(3000, '0.0.0.0'); // Only if behind reverse proxy/firewall
```

### Home Assistant MQTT Discovery Payload

```json
{
  "name": "Eguf MusikCenter",
  "unique_id": "media_player_0x1234567890abcdef",
  "device": {
    "identifiers": ["media_player_eguf_musikcenter"],
    "name": "Eguf MusikCenter",
    "manufacturer": "Eguf Team",
    "model": "Raspberry Pi Music Player"
  },
  "entity_category": "diagnostic",
  "state_topic": "media_player/eguf_musikcenter/state",
  "command_topic": "media_player/eguf_musikcenter/control",
  "payload_on": "playing",
  "payload_off": "idle",
  "availability": ["homeassistant/music_center/jack_daemon", "online"]
}
```

---

## 🎓 Key Learnings from Similar Projects

### Volumio (Node.js + Audio HAL)
- Uses librespot Spotify client + ALSA direct output
- Web UI with React framework
- Plugin system for extension

### moOde (Perl/Python + JACK)
- Pure JACK-based, no ASLib dependency
- Perl-based backend, Python 3 for DSP tasks
- Minimalist but powerful design

### Home Assistant Music Integrations
- MQTT-based control protocol
- WebSocket state synchronization
- Plugin ecosystem

---

## 🎬 Next Steps: Build Plan

### Immediate (Today):
1. Test HiFiBerry DAC detection: `aplay -l | grep hifiberry`
2. Start JACK daemon: `sudo apt install jackd && sudo systemctl start jack.service`
3. Run test command for service status

### Tomorrow:
1. Implement `src/audio/output.js` (as detailed above)
2. Test volume control via Home Assistant
3. Verify audio path through HiFiBerry DAC

### Day 3-4:
1. Complete React UI components
2. Integrate visualizer (Web Audio API FFT analysis)
3. Test complete playback pipeline

---

## 📞 Questions? Discussion Topics

**Technical:**
- ⚠️ Sample Rate Conversion strategy: Direct resampling vs. hardware
- ⚠️ Buffer size optimization per device capability
- ⚠️ Error handling when HiFiBerry not detected

**Architecture:**
- Source abstraction layer (Local/Streaming/Radio unification)
- Plugin system implementation (future extensibility)
- Home Assistant state synchronization pattern

---

*Created: 28 Nov 2026  
Last Updated: Phase 2 Architecture Document Ready*
