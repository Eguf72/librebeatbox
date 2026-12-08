# 🎵 Eguf MusikCenter - Installation Guide

**Version:** v1.0.0  
**Datum:** 30. November 2026  
**Ziel-Hardware:** Raspberry Pi 3 (1GB RAM) mit HiFiBerry DAC+ Plus

---

## 📋 Inhalt

1. [Schnellstart-Anleitung](#schnellstart-5-minuten-zu-einem-smarten-musikplayer) - In Minuten losgegang
2. [Voraussetzungen](#voraussetzungen-systeme-required) - Was Sie brauchen
3. [Schritt-für-Schritt Installation](#schritt-für-schritt-installation-detaillierte-anweisungen) - Vollständige Installation
4. [Home Assistant Integration](#home-assistant-integration-volle-steuerung) - Smart Home Kontrolle
5. [Testen & Verifizieren](#testen-und-verifizieren-prüfe-ob-alles-funktioniert) - Validiere Setup

---

## ⚡ Schnellstart (5 Minuten zu einem Smart Musikplayer)

### Schritt 1: Repository Clonen
```bash
cd ~
git clone https://github.com/eguf-musikcenter/EgufMusikCenter.git
cd EgufMusikCenter
```

### Schritt 2: Node.js & Dependencies installieren
```bash
npm install
```

### Schritt 3: Anwendung starten
```bash
npm start
```

### Schritt 4: Interface zugänglich machen
Browser öffnen auf jedem Gerät im selben WiFi-Netzwerk:
```
http://<YOUR_PI_IP>:3000
```

Oder auf Pi selbst: `http://localhost:3000`

---

## 🔧 Voraussetzungen - Systeme Required

### Hardware Anforderungen

**Minimum:**
- Raspberry Pi 3 Model B+ (1GB RAM) ✅ Supported
- HiFiBerry DAC+ Plus sound card OR USB audio interface

**Empfohlen:**
- Raspberry Pi 4 Model B (4GB RAM) ⭐ Beste Performance
- HiFiBerry DAC+ Plus or DAC Mini I2S

---

## 📦 Schritt-für-Schritt Installation (Detaillierte Anweisungen)

### Teil 1: Raspberry Pi System vorbereiten

#### 1. System-Pakete aktualisieren
```bash
sudo apt update && sudo apt upgrade -y
```

#### 2. Erforderliche Abhängigkeiten installieren
```bash
sudo apt install -y \
    git curl wget python3-pip python3-dev \
    libasound2-alsa libjack-dax-example \
    alsa-utils nodejs npm ca-certificates avahi-daemon
```

**Wichtige Komponenten:**
- `libasound2-alsa` - ALSA (Advanced Linux Sound Architecture)
- `jackd2` - JACK Audio Server für Low-Latency Audio-Routing
- `avahi-daemon` - mDNS/Avahi für homeassistant.local Namensauflösung

### Teil 2: HiFiBerry DAC+ Plus konfigurieren (falls verwendet)

#### 1. Verifizieren ob HiFiBerry erkannt wurde
```bash
aplay -l
```

**Erwarteter Output wenn funktionsfähig:**
```
card 0: HIFIBERRY [HiFiBerry DAC+ Plus Digital Audio]
  device 0:  HIFIBERRY HiFiBerry DAC+ Plus PCM
    Sampling rates:  44100Hz
    ...
```

#### 2. Falls HiFiBerry nicht erkannt, Kernel Module laden
```bash
# ASR128 DAC Driver laden (falls verfügbar)
sudo modprobe hifiberry-dac

# Oder generische HIFIBERRY_DAC+ driver laden
sudo modprobe snd_sof_hda_card0 sof_hda_card0

# Neustart um sicherzustellen der driver persistiert
sudo reboot
```

#### 3. Verifizieren nach Load
```bash
aplay -l | grep -A 5 "HIFIBERRY\|HiFiBerry"
```

### Teil 3: MusikCenter installieren & konfigurieren

#### 1. Repository Clonen
```bash
cd ~
git clone https://github.com/eguf-musikcenter/EgufMusikCenter.git
cd EgufMusikCenter
```

#### 2. Node.js Dependencies installieren
```bash
npm install
```

**Hinweis:** Dies installiert:
- `express` - HTTP Server für Web Interface
- `socket.io` - WebSocket Echtzeit-Kommunikation
- `mqtt.js` - Home Assistant Message Bus Client
- `music-metadata` - Mediendatei Metadaten Extraktion
- `chokidar` - Dateisystem Watching für USB/NAS

#### 3. Audio Output Device konfigurieren
Erstelle oder bearbeite `/etc/asound.conf`:

```bash
sudo tee /etc/asound.conf << 'EOF'
ctl.card=0
dac.card=0
use-dac=1
EOF
```

**Erklärung:**
- `ctl.card=0` - Control Device ist card 0 (HiFiBerry)
- `dac.card=0` - DAC Output Device ist card 0
- `use-dac=1` - Verwende DAC für digitales Audio Output

### Teil 4: Home Assistant MQTT Connection einrichten

#### 1. MQTT Broker Settings in Home Assistant konfigurieren

Füge zu deiner `configuration.yaml`:

```yaml
mqtt:
  broker: mqtt://homeassistant.local:1883
  port: 1883
  client_id: 'eguf-music-client'
  username: music_user          # Optional - only if you set password
  password: your_password       # Optional - only if you set password
```

**Home Assistant Konfiguration Schritte:**
1. Öffne Home Assistant
2. Gehe zu **Settings → System → MQTT** tab (Register)
3. Konfiguriere Broker connection details:
   - Broker IP: `homeassistant.local` (or actual Pi 4 IP if running HA there)
   - Port: `1883`
   - Username/Password: As configured

#### 2. MQTT Discovery testen
```bash
node scripts/test-ha-mqtt-discovery.js
```

Dieser Script wird:
- Verbinden mit deiner Home Assistant Instance via MQTT
- Discovery Payload publishen zur Auto-Registration des Music Player Entities
- Verbindung überprüfen ob funktioniert

### Teil 5: Systemd Service für Auto-Start einrichten

#### 1. Service File kopieren nach Raspberry Pi

Kopiere die systemd service file aus dem `config/` directory:

```bash
sudo cp config/systemd-musikcenter.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start eguf-music-center
sudo systemctl enable eguf-music-center  # Enable auto-start on boot
```

#### 2. Verifizieren service läuft
```bash
sudo systemctl status eguf-music-center
```

**Erwarteter Output (green):**
```
● eguf-music-center - Eguf MusikCenter Music Player Service
   Active: active (running) since ...
   Main PID: 12345 (node)
   Status: Sound streaming...
   CGroup: /system.slice/eguf-music-center.service
           └─┬ node /home/pi/EgufMusikCenter/src/index.js
             ├ 0 * [pid=12345] ... 
```

---

## 🏠 Home Assistant Integration - Volle Steuerung

### Methode 1: Automatic Discovery (Recommended) ⭐

Dein Music Player erscheint automatisch in Home Assistant! Keine Konfiguration benötigt:

```yaml
# Simply connect via MQTT - entity discovered automatically
mqtt:
  broker: mqtt://homeassistant.local:1883
```

**Ergebnis:** Entity `media_player.librebeatbox` wird auto-registriert.

### Verfügbare Controls:

**Play/Pause/Stop:**
- Voice: "Play music", "Pause playback"
- Lovelace UI buttons (full control palette)

**Volume Control:**
- Voice: "Turn up the volume", "Set volume to 50%"
- Slider control (0-100% range)

**Navigation:**
- Next/Previous track via voice or dashboard

---

## 🧪 Testen & Verifizieren - Prüfe ob alles funktioniert

### Test 1: Service Status

```bash
# Verify service is running
sudo systemctl status eguf-music-center

# Should show "active (running)" in green
```

### Test 2: Audio Device Detection

```bash
# List available audio devices
aplay -l

# Expected output for HiFiBerry DAC+ Plus:
# card 0: HIFIBERRY [HiFiBerry DAC+ Plus Digital Audio]
```

### Test 3: JACK Server Status

```bash
# Check if JACK server is running
systemctl status jack.service

# If not running, start it manually
sudo systemctl start jack.service
```

### Test 4: Home Assistant Discovery

```bash
# Connect to HA via MQTT and test discovery
node scripts/test-ha-mqtt-discovery.js
```

**Expected behavior:**
- ✅ MQTT connection successful
- ✅ Discovery payload published
- ✅ Entity `media_player.eguf_musikcenter` appears in HA
- ✅ Control buttons work (Play/Pause/Stop)
- ✅ Volume slider updates correctly

---

## 🔧 Konfiguration Optionen

### Environment Variables (`.env`):

```bash
# Application settings
NODE_ENV=production
PORT=3000

# Home Assistant MQTT connection
MQTT_BROKER=mqtt://homeassistant.local:1883
MQTT_USERNAME=music_user
MQTT_PASSWORD=your_password

# Audio configuration (HiFiBerry DAC+ Plus)
AUDIO_ENGINE=jack
AUDIO_DEVICE=hifiberry-dac
SAMPLE_RATE=44100
BUFFER_SIZE=256  # Low latency for Pi 3 (~5.7ms)
```

Siehe [`.env.example`](.env.example) für full configuration options.

---

## 🎛️ APIs & Control

### WebSocket API:

```javascript
// Connect to server
wss://localhost:3000/ws

// Send commands
socket.send(JSON.stringify({ type: 'play' }))
socket.send(JSON.stringify({ type: 'pause', volume: 75 }))
socket.send(JSON.stringify({ type: 'stop' }))
socket.send(JSON.stringify({ type: 'volume', level: 80 }))
```

### Home Assistant MQTT Topics:

**Discovery (auto-published on start):**
```
Topic: homeassistant/music_player/eguf_musikcenter/config
Payload: { entity: media_player.eguf_musikcenter, ...full discovery }
```

**State Updates:**
```
Topic: eguf-music-center/state
Message: { isPlaying: true, volume: 75, media_title: "Song Name", ... }
```

**Command Handling:**
```
Topic: eguf-music-center/command
Message: { type: 'play' | 'pause' | 'stop' | 'volume_set' | 'next' | 'previous' }
```

---

## 📜 License & Credits

Inspired by open-source audio frameworks:
- **Volumio** - Node.js audio architecture inspiration
- **moOde Player** - Minimalist design philosophy for audiophile systems

© 2026 LibreTeam - All rights reserved.

Made with ❤️ for smart home enthusiasts & audiophiles.
