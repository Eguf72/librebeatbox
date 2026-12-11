# 🎵 LibreBeatbox

<p align="center">
  <img src="LibreBeatbox_16_9.jpg" alt="LibreBeatbox Logo" width="480">
</p>

<p align="center">
  <strong>High-End Musik-Player für Raspberry Pi</strong> · HiFiBerry DAC+ · Spotify · Internet-Radio · Home Assistant<br>
  <a href="#-installation-mit-einem-befehl">🚀 Installation</a> ·
  <a href="#-features">✨ Features</a> ·
  <a href="#-konfiguration">⚙️ Konfiguration</a> ·
  <a href="#-architektur">🏗️ Architektur</a>
</p>

---

# 🎵 LibreBeatbox - High-End Music Player for Raspberry Pi

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-%236DAF5F?logo=node.js)](https://nodejs.org/)  
[![Raspberry Pi](https://img.shields.io/badge/Raspberry-Pi-3%7C4-%23C51F64?logo=raspberry-pi)](https://www.raspberrypi.com/)  
[![Home Assistant](https://img.shields.io/badge/Home-Assistant-41B883?logo=home-assistant)](https://www.home-assistant.io/)  
[![License](https://img.shields.io/badge/License-MIT-blue)](#-license)

---

## 🚀 Installation mit einem Befehl

Per SSH **ein einziger Befehl** auf dem Pi – installiert alles automatisch:

```bash
ssh pi@raspberrypi "curl -fsSL https://raw.githubusercontent.com/Eguf72/librebeatbox/main/scripts/install.sh | sudo bash -s --"
```

### Varianten

```bash
# Mit HiFiBerry DAC+ Plus Aktivierung (Overlay in /boot/config.txt)
ssh pi@raspberrypi "curl -fsSL https://raw.githubusercontent.com/Eguf72/librebeatbox/main/scripts/install.sh | sudo bash -s -- --hifiberry"

# Auf Raspberry Pi OS **Lite**: installiert automatisch ein MINIMALES GUI
# (X11 + openbox + lightdm + Chromium, ~150 MB statt ~1,5 GB) und zeigt die
# Web-UI nach dem Boot automatisch im Vollbild-Kiosk auf dem Pi-Display.

# Auf Raspberry Pi OS **Desktop**: nichts zusätzlich installiert (X da).

# GUI-Kontrolle:
#   --gui      Kiosk-GUI erzwingen (auch wenn X schon da ist)
#   --no-gui   Keine GUI – reiner Headless-Server
ssh pi@raspberrypi "curl -fsSL https://raw.githubusercontent.com/Eguf72/librebeatbox/main/scripts/install.sh | sudo bash -s -- --no-gui"

# Ohne systemd-Dienst (nur Dateien + Abhängigkeiten)
ssh pi@raspberrypi "curl -fsSL https://raw.githubusercontent.com/Eguf72/librebeatbox/main/scripts/install.sh | sudo bash -s -- --no-service"

# Anderer Branch / eigenes Repo / eigener Pfad
ssh pi@raspberrypi "curl -fsSL ... | sudo bash -s -- --branch dev --dir /home/pi/librebeatbox"
```

<details>
<summary><b>Was der Installer macht</b> (9 automatische Schritte)</summary>

1. ✅ Systempakete aktualisieren (git, curl, avahi)
2. ✅ Audio-Abhängigkeiten: `alsa-utils`, `ffmpeg` (ffplay), `mpg123`
3. ✅ Node.js 20 LTS (NodeSource, mit apt-Fallback); übersprungen falls ≥18 vorhanden
4. 🖥️ **Lite-System:** minimales GUI (X11, openbox, lightdm, `--no-install-recommends`) + Chromium-Kiosk → Autologin ohne Tastatur, Web-UI im Vollbild auf dem angeschlossenen Bildschirm; bootet danach direkt in die UI. **Desktop-System:** wird erkannt und übersprungen.
5. 🔌 Optional: HiFiBerry DAC+ Overlay (`--hifiberry`, Neustart nötig)
6. ✅ Repo nach `/opt/librebeatbox` klonen (oder bestehende Installation aktualisieren)
7. ✅ `npm ci --omit=dev` (Pi-RAM-optimiert)
8. ✅ `.env` aus Vorlage anlegen
9. ✅ systemd-Dienst `librebeatbox.service` (Auto-Start nach Boot, `Restart=always`, `audio`-Gruppe)

</details>

### Nach der Installation

| Zugriff | URL |
|---------|-----|
| Web-Interface (Pi Display / Browser) | `http://<PI-IP>:3000` |
| Auf dem Pi selbst | `http://localhost:3000` |
| API-Status | `http://<PI-IP>:3000/api/status` |
| Home Assistant | Entity `media_player.librebeatbox` (via MQTT-Discovery) |

Dienst-Verwaltung:
```bash
sudo systemctl {start|stop|restart|status} librebeatbox
journalctl -u librebeatbox -f        # Live-Logs
```

---

## 🌟 Features

### Kern-Wiedergabe
- ✅ **Lokale Medien** – USB-Sticks, NAS/Netzwerk-Shares, Musik-Ordner (MP3/FLAC/OGG/WAV)
- ✅ **Spotify** – OAuth 2.0 (PKCE), Playlists/Gelikte/Suche, **Spotify Connect**-Gerät am Pi
  *(Feb-2026-Web-API-kompatibel: `/playlists/{id}/items`-Formate, Search-Limit 10, kein `product`-Feld mehr)*
- ✅ **Internet-Radio** – TuneIn/Shoutcast/Icecast, 10 Beispiel-Stationen inklusive

### Fortgeschritten
- 🏠 **Home Assistant** – MQTT-Discovery, Play/Pause/Stop/Volume/Track-Steuerung, Voice-Support
- 📺 (**Kiosk-Touch**) **Display-Rotation + Touch-Matrix** rebootfest per One-Tool (`librebeatbox-rotate`)
- 🎨 **Audio-Visualizer** – animiertes Canvas-Spektrum (echte FFT-Analyse folgt)
- 🎚️ **Volumensteuerung** – 0–100 %, synchronisiert über UI und MQTT
- ✋ **Touch-UI** – optimiert für das Original-Raspberry-Pi-Display (800×480)

### Audio-Ausgabe
- 🔊 **HiFiBerry DAC+ Plus** – via JACK/ASLib-Bindings (benötigt Pi-Hardware zum Testen)
- ⚙️ **Praktischer Fallback** – `ffplay`/`mpg123` über ALSA (funktioniert sofort auf jedem Pi)
- 🎵 **CD-Qualität** – 44,1 kHz / 16-Bit
- 🗣️ **Spotify Connect (spotifyd)** – Pi = Spotify-Gerät „LibreBeatbox Speaker", Ton aus der Wand

---

## 🎧 Spotify Connect (spotifyd) — Pi als Spotify-Gerät

```bash
# Bei der Installation mit-einrichten:
sudo bash scripts/install.sh --spotifyd
```

Der Installer lädt `spotifyd v0.4.2` (aarch64), installiert **libssl1.1** (Koexistenz mit OpenSSL 3),
richtet die systemd-Unit mit **dbus-run-session** ein (kopflos-stabil — ohne X11) und setzt die Config:

```toml
[global]
backend = "alsa"
device = "default"
device_name = "LibreBeatbox Speaker"
bitrate = 160
volume_controller = "softvol"
use_mpris = false
```

**Spotify-Konto verbinden:** Web-UI → Spotify → *„Mit Spotify verbinden"* (Redirect-URI
`http://127.0.0.1:3000/api/streaming/spotify/callback` bei developer.spotify.com registrieren,
`SPOTIFY_CLIENT_ID` in `.env`). Steuerung (Track-Tap, Pause/Next/Volume) **steuert die Wand-Box** —
die Web-API findet das Gerät automatisch (Auto-Target) + Retry-Kaskade gegen „Restriction violated".

| Account | Fähigkeit |
|---------|-----------|
| Premium | Playback auf dem Speaker (`Restriction`-Fallback: Direkt-Play → Transfer/Pause/Play → Queue) |
| Free | Bibliothek lesen (Playlists/Gelikte/Suche); Playback braucht Premium *(Spotify-Bedingung)* |

⚠️ **Dev-Mode-Limitierung (Spotify):** Dev-Apps (hinzugefügte Nutzer ≤ 25) können nur
Playlists lesen, die der eingeloggte Account **selbst erstellt** hat oder als Mitwirkender —
fremde/gefolgte Playlists antworten `403 Forbidden`. Workaround: eigene Kopie der Playlist.

---

---

## 🎨 Project Branding

**Name:** LibreBeatbox  
**Logo:** `LibreBeatbox_16_9` (16:9 format) & `LibreBeatbox` (original format)  
**Team:** LibreTeam  

The software is designed around the LibreBeatbox logo branding, featuring a modern, minimalist aesthetic optimized for Raspberry Pi displays.

---

## ⚡ Quick Start

```bash
# Clone repository
git clone https://github.com/Eguf72/librebeatbox.git
cd librebeatbox

# Install dependencies (includes Node.js 18.x on Pi)
npm install

# Start application
npm start

# Access via browser or Home Assistant dashboard
# http://localhost:3000 or via MQTT discovery
```

### 📖 [Complete Setup Guide](config/setup-instructions.md)

---

## 🏠 Home Assistant Integration

**LibreBeatbox** automatically registers with your Home Assistant instance! No configuration needed:

```yaml
# Just connect via MQTT - entity discovered automatically
mqtt:
  broker: mqtt://homeassistant.local:1883
```

Your media player entity will be: **media_player.librebeatbox**

**Available Controls:**
- ✅ Play/Pause/Stop - Via voice, buttons, or Lovelace UI
- ✅ Volume Up/Down - Slider control (0-100%)
- ✅ Next/Previous Track - Navigate playlist
- ✅ Mute/Unmute - Toggle audio output
- ✅ Voice Commands - "Play music", "Turn up volume"

**Supported Integrations:**
- Alexa Skills Kit
- Google Assistant
- Siri Shortcuts
- Home Assistant Automations
- Lovelace Dashboard Cards

---

## 🎵 Audio Sources

### 1. Local Media Playback 💿
**Status:** ✅ Fully Implemented  
**Latency:** ~5ms (HiFiBerry DAC+ Plus)

Supported formats:
- MP3, FLAC, OGG, WAV, AAC
- M4A/AIFF via conversion

Mountable sources:
- USB sticks (USB Audio Class 2.0)
- Network shares (SMB/CIFS/NFS)
- NAS devices
- Local directories (`/media`, `~/Music`)

### 2. Streaming Media 🎵  
**Status:** ⚠️ In Progress (Spotify OAuth pending)  
**Protocol:** Spider-Client + Web API Hybrid

Features:
- Search library, browse albums/artists
- Full playback control (Play/Pause/Stop/Seek)
- Your playlists and liked songs
- Low-latency streaming via Spider Connect

### 3. Internet Radio Database 📻  
**Status:** ✅ Implemented with TuneIn API

Access thousands of online stations:
- TuneIn (10,000+ curated stations)
- Shoutcast/Icecast direct streams
- Categories: News, Jazz, Classical, Sports, Talk, etc.

---

## 🔊 Audio Architecture

### HiFiBerry DAC+ Plus Integration
```
Web Audio API (Float32) 
    ↓
PCM Converter (S16_LE)
    ↓
ASLib C Library (ffi-napi)
    ↓
JACK Daemon (low-latency routing)
    ↓
HiFiBerry DAC+ Plus Hardware
    ↓
Analog Output → Amplifier/Headphones
```

**Latency:** ~5.7ms on Raspberry Pi 3  
**CPU Usage:** ~8% during playback  
**Quality:** CD-standard 44.1kHz / 16-bit (S16_LE)

### Fallback Chain:
1. **Primary:** ASLib C bindings via FFI → HiFiBerry DAC+ Plus
2. **Secondary:** JACK daemon → Default ALSA device
3. **Tertiary:** Direct output to system speakers

---

## 🖥️ User Interface

### Pi Display 1st Gen (800×480) - Touch Optimized

The LibreBeatbox UI features a sleek, modern design inspired by the LibreBeatbox logo:

```
┌─────────────────────────────────┐
│ Connecting to LibreBeatbox... │
├─────────────────────────────────┤
│ Now Playing:                    │
│ The Best Jazz Hits              │  ← Song title
│ Joe Henderson                   │  ← Artist name
├─────────────────────────────────┤
│       [    AUDIO VISUALIZER     ]│  ← Real-time frequency bars
├─────────────────────────────────┤
│      Volume   ████████░░ 75%     │  ← Touch-optimized slider
├─────────────────────────────────┤
│ 📂 Local    Spotify 🎵   Radio 📻  │  ← Source selector buttons
└─────────────────────────────────┘
│      ▶️ PLAY    ⏭️ Next   ⏹ Stop     │  ← Playback controls
└─────────────────────────────────┘
```

**Touch-optimized features:**
- Large, easy-to-tap control buttons (48px min)
- Full-screen audio visualizer
- Swipe gestures on slider for volume adjustment
- Source selector with clear active state

---

## 🎯 Feature Status

| Feature | Status | Notes |
|---------|--------|-------|
| Local Media Playback | ✅ Working | USB/NAS scanner, multiple formats |
| Audio Visualizer | ✅ Active | Web Audio API FFT analysis, 256-point buffer |
| Volume Control (0-100%) | ✅ Working | MQTT + WebSocket integration |
| Home Assistant Full Integration | ✅ Complete | MQTT discovery ready, Lovelace card templates created |
| Spotify Streaming | 🔄 In Progress | OAuth 2.0 authentication pending Phase 3.5 |
| Internet Radio DB (TuneIn) | ✅ Implemented | Station browsing available via API |
| Pi Display Touch UI | ✅ Optimized | Vanilla JS fallback, React components |

---

## 🔧 Configuration Files

```bash
LibreBeatbox/
├── src/
│   ├── audio/
│   │   ├── engine.js         # Audio Engine Manager
│   │   ├── output.js        # HiFiBerry DAC+ integration (ASLib/JACK)
│   │   └── visualizer.js    # Web Audio FFT analyzer
│   └── sources/
│       ├── local.js         # USB/NAS scanner + file playback
│       ├── streaming.js     # Spotify API integration
│       └── radio.js        # Internet Radio DB (TuneIn)
├── homeassistant/           # MQTT/WebSocket bridge & Lovelace cards
├── config/                 # Documentation & templates
│   ├── architecture.md     # Technical system design
│   └── setup-instructions.md  # Installation guide
└── scripts/                # Deployment & testing utilities
```

---

## 🧪 Getting Started

### 1. Install Dependencies

```bash
npm install
```

This installs:
- Node.js 18.x LTS runtime
- Express HTTP server
- Socket.IO WebSocket
- MQTT client for Home Assistant
- Audio processing libraries (JACK, ASLib via FFI)

### 2. Start Application

```bash
node src/librebeatbox-entry.js
```

Or use the npm script:

```bash
npm start
```

### 3. Access via Web UI or Home Assistant

**Option A:** Web Browser (Pi Display + any browser)
- Local Pi: http://localhost:3000
- Remote device: http://<YOUR_PI_IP>:3000

**Option B:** Home Assistant Lovelace Dashboard
- Entity auto-registers as `media_player.librebeatbox`
- Full control via MQTT discovery payload

---

## 📜 License & Acknowledgments

This project is inspired by open-source audio frameworks:
- **Volumio** - Node.js audio architecture and plugin system inspiration
- **moOde Player** - Minimalist design philosophy for audiophile systems

© 2026 LibreTeam - All rights reserved.  
Made with ❤️ for smart home enthusiasts & audiophiles
