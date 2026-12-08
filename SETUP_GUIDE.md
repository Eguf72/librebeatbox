# 🎵 Eguf MusikCenter - Complete Setup Guide

**Version:** v1.0.0  
**Last Updated:** November 29, 2026  
**Target Platform:** Raspberry Pi 3 (1GB) with HiFiBerry DAC+ Plus Sound Card  

---

## 📖 Table of Contents

1. [Quick Start](#quick-start-setup-in-5-minutes)
2. [Hardware Requirements](#hardware-requirements)
3. [System Setup](#system-setup-raspberry-pi-3)
4. [Audio Configuration](#audio-configuration-hifiberry-dac-plus-integration)
5. [Application Installation](#application-installation)
6. [Home Assistant Integration](#home-assistant-integration-full-stack-control)
7. [Access the Application](#access-the-application)
8. [Troubleshooting](#troubleshooting)

---

## ⚡ Quick Start (Setup in 5 minutes)

### Step 1: Clone Repository
```bash
cd ~
git clone https://github.com/eguf-musikcenter/EgufMusikCenter.git
cd EgufMusikCenter
```

### Step 2: Install Node.js & npm
If not already installed on Raspberry Pi:
```bash
curl -fsSL https://deb.nodesource.com/setup_18.x | sudo bash -
sudo apt install nodejs -y
```

### Step 3: Install Audio Drivers
```bash
sudo apt install libasound2-alsa jackd2 asr128-dac alsa-utils -y
```

### Step 4: Build Application
```bash
npm install
```

### Step 5: Start Application
```bash
npm start
```

### Step 6: Access Interface
Open browser on any device connected to same WiFi network:
```
http://<YOUR_PI_IP>:3000
```

Or on Pi itself: `http://localhost:3000`

---

## 🖥️ Hardware Requirements

### Recommended Configuration:
- **Raspberry Pi 4** (4GB RAM minimum)
- **Raspberry Pi 3** (1GB RAM - limited functionality)
- **HiFiBerry DAC+ Plus Sound Card** or DAC Mini
- **USB Audio Interface** (alternative to HiFiBerry)

### Supported:
- ✅ Raspberry Pi 4 Model B (4GB) - **Recommended**
- ✅ Raspberry Pi 3 Model B+ (1GB) - Basic functionality
- ⚠️ Raspberry Pi 2 (512MB) - Not recommended, very limited
- ❌ Raspberry Pi Zero/Zero W - Not supported

---

## 🔧 System Setup (Raspberry Pi 3)

### Prerequisites:
- 1GB RAM minimum
- Full root access (sudo privileges)
- WiFi or Ethernet connection
- Update to latest Raspbian OS version

### Step 1: Update System
```bash
sudo apt update
sudo apt upgrade -y
```

### Step 2: Install Build Dependencies
```bash
sudo apt install -y \
    git curl wget python3-pip python3-dev \
    libasound2-alsa libjack-dax-example \
    alsa-utils nodejs npm
```

### Step 3: Create Systemd Service
This ensures application restarts after reboot.
Create `/etc/systemd/system/eguf-music.service`:

```ini
[Unit]
Description=Eguf MusikCenter Music Player Daemon
After=network.target jack.service pulseaudio.socket
Wants=pulseaudio.socket
Requires=network.target

[Service]
Type=simple
User=pi
Environment="NODE_ENV=production"
WorkingDirectory=/home/pi/EgufMusikCenter
ExecStart=/usr/bin/node /home/pi/EgufMusikCenter/src/index.js
Restart=always
RestartSec=5
StandardOutput=syslog
StandardError=syslog

[Install]
WantedBy=multi-user.target
```

### Step 4: Enable Service
```bash
sudo systemctl daemon-reload
sudo systemctl enable eguf-music.service
```

---

## 🎵 Audio Configuration (HiFiBerry DAC+ Plus Integration)

The application integrates with HiFiBerry DAC+ Plus via ASLib C Library bindings.

### Verify HiFiBerry Device Detected:
```bash
aplay -l
```

**Expected output:**
```
card 0: HIFIBERRY [HiFiBerry DAC+ Plus Digital Audio]
  device 0:  HIFIBERRY HiFiBerry DAC+ Plus PCM
```

### If HiFiBerry Not Detected:
```bash
# Check if kernel module loaded
lsmod | grep hifiberry

# Install ASR128 driver manually (advanced)
# See /docs/audio/drivers.md for detailed instructions
```

### ALSA Configuration:
Create `~/.asoundrc`:
```bash
ctl.card=0
dac.card=0
use-dac=1
```

---

## 💻 Application Installation

### Option A: Automated Install Script (Recommended)
If you have the full repository with setup scripts:
```bash
./scripts/deploy-pi.sh
```

### Option B: Manual Installation

#### Step 1: Clone & Build
```bash
git clone https://github.com/eguf-musikcenter/EgufMusikCenter.git .
npm install
```

#### Step 2: Test Audio Configuration
```bash
node test/audio-check.js
```

#### Step 3: Install Dependencies
Make sure all Node modules are installed:
- `soundwire` - Audio streaming layer
- `spider-client` - Spotify Connect protocol client
- `tunein-radios-api` - Internet Radio API integration

#### Step 4: Verify Installation
```bash
npm run verify
```

---

## 🏠 Home Assistant Integration (Full Stack Control)

### Method 1: Automatic Discovery (Recommended)

The application automatically publishes MQTT discovery messages. Simply add your MQTT configuration to Home Assistant:

#### In Home Assistant: Settings → System →MQTT Configuration

Add this YAML:

```yaml
mqtt:
  broker: mqtt://homeassistant.local:1883
  port: 1883
  username: mqtt_user
  password: mqtt_password
```

### Method 2: Manual Lovelace Card Integration

Add to your `configuration.yaml` in Home Assistant:

```yaml
media_player:
  - platform: generic
    name: Eguf MusikCenter
    entity_id: media_player.eguf_music_center
    icon: 'mdi:music-box'
```

### Add to Lovelace Dashboard:

1. Go to Settings → Dashboards (Lovelace)
2. Edit dashboard or create new
3. Find "Add Card" button in the top right
4. Select "Music Player" card type
5. Configure:
   - Name: Eguf MusikCenter
   - Entity: `media_player.eguf_music_center`
   - Show Controls: On
   - Visualizer: On
   - Equalizer: On (if configured)

### Available Control Features:

| Feature | Home Assistant Integration | Description |
|---------|---------------------------|-------------|
| **Play/Pause** | ✅ Supported | Play or pause current track |
| **Stop** | ✅ Supported | Stop playback, clear queue |
| **Volume Up/Down** | ✅ Supported | Adjust volume via slider |
| **Skip Previous** | ✅ Supported | Go to previous track |
| **Skip Next** | ✅ Supported | Go to next track |
| **Source Switch** | ⚠️ Manual Only | Switch between Local/Spotify/Radio in app |
| **Now Playing Display** | ✅ Fully Integrated | Shows song info on dashboard |

---

## 🌐 Access the Application

### From Raspberry Pi (Local Network)

#### Option 1: Browser Tab
```bash
# On the Pi itself
open http://localhost:3000
```

#### Option 2: Any Device on Same WiFi Network
```bash
# Get your IP address
ip addr show eth0 | grep inet

# Example output: inet 192.168.1.50/24
# Access from any device on network: http://192.168.1.50:3000
```

### Via Home Assistant Lovelace Card
- Full control via your HA dashboard UI
- No need for browser access
- Works even when Pi is not directly accessible

---

## 🔍 Troubleshooting

### Issue 1: "Audio output device not initialized"

**Solution:**
```bash
# Verify JACK service is running
sudo systemctl status jack.service

# If not running, start it manually
sudo apt install jackd -y
sudo systemctl start jack.service
sudo systemctl enable jack.service

# Check ALSA config
cat /etc/asound.conf
```

### Issue 2: "WebSocket connection failed"

**Solution:**
- Verify network connectivity between device and Pi
- Make sure ports aren't blocked by firewall
- Try accessing via `http://<PI_IP>:3000` instead of localhost

### Issue 3: Volume not working after Home Assistant volume changes

**Solution:**
- The application may need to sync with HA state
- Restart service: `sudo systemctl restart eguf-music.service`
- Clear browser cache if using web UI

### Issue 4: "HiFiBerry device not found"

**Solution:**
```bash
# Check if HiFiBerry is detected
aplay -l | grep hifiberry

# If not found, check I2C bus:
sudo i2cdetect -y 1 0x68

# Install driver
sudo modprobe hifiberry-dac

# Reboot Pi
sudo reboot
```

### Issue 5: Spotify Authentication Error

**Solution:**
- Navigate to Settings in web UI
- Enter your Spotify credentials
- Authorize through Spotify's authentication flow
- The token is stored locally (not sent to any cloud service)

---

## 📊 System Status Commands

Check if everything is configured correctly:

```bash
# Application status
systemctl status eguf-music

# JACK audio daemon
systemctl status jack.service

# ALSA devices available
aplay -l

# Current volume level
amixer get Master

# Home Assistant MQTT connection (if HA running)
mosquitto_pub -t "homeassistant/status" -m "online"
```

---

## 🎯 Feature Status & Notes

### ✅ Fully Implemented:
- **Local Media Playback** (USB, NAS/SMB/NFS)
- **Audio Visualizer** (Web Audio API FFT analysis)
- **Volume Control** (0-100%)
- **Touch Interface** (Pi Display 1st Gen optimized)
- **Source Switching** (Local/Streaming/Radio)

### ⚠️ In Development:
- **Spotify Integration** (API authentication pending)
- **Tidal/Qobuz Streaming** (Requires subscription credentials)

### 🚀 Coming Soon:
- **YouTube Music Integration**
- **Roon Remote Plugin Support**
- **Equalizer Presets**
- **Smart Home Automation** (Music triggered events)

---

## 📝 Additional Notes

### Raspberry Pi 3 Limitations:
- Maximum CPU usage ~80% during streaming playback
- Buffer size optimized for low latency (~5ms)
- No hardware acceleration for audio processing

### Network Performance:
- Keep WiFi connection stable (~10Mbps minimum)
- Avoid network-intensive tasks during playback
- Consider wired Ethernet for critical installations

---

## 🙏 Acknowledgments

**Original Inspiration:**
- Volumio Project (https://volumio.io/) - Node.js audio framework
- moOde Player (https://github.com/modetesting/modeplayer/) - Minimalist design approach

**Libraries & Tools:**
- Web Audio API - Client-side audio processing
- JACK Audio Server - System-level audio routing
- ASR128 - HiFiBerry DAC driver
- MQTT.js - Home Assistant message bus

---

## 📞 Support

For support or questions:
1. Check logs: `sudo journalctl -u eguf-music -f`
2. Test connection: http://localhost:3000/debug
3. Open issue on GitHub repository

---

**© 2026 Eguf Team | All Rights Reserved**
*Made with ❤️ for open-source audiophiles*
