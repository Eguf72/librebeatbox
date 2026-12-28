# 🎵 LibreBeatbox

<p align="center">
  <img src="LibreBeatbox_16_9.jpg" alt="LibreBeatbox Logo" width="480">
</p>

<p align="center">
  <strong>Netzwerk-Musik-Player für Raspberry Pi</strong> · HiFiBerry DAC+ · Spotify · Internet-Radio · Home Assistant<br>
  <a href="#-installation-mit-einem-befehl">🚀 Installation</a> ·
  <a href="#-features">✨ Features</a> ·
  <a href="#-voraussetzungen-minimum--empfohlen">🧾 Voraussetzungen</a> · <a href="#-konfiguration">⚙️ Konfiguration</a> ·
  <a href="#-architektur">🏗️ Architektur</a>
</p>

---

# 🎵 LibreBeatbox — Netzwerk-Music-Player für Raspberry Pi

[![Node.js](https://img.shields.io/badge/Node.js-18%2B-%236DAF5F?logo=node.js)](https://nodejs.org/)  
[![Version](https://img.shields.io/badge/Version-2.1.5%20(SemVer)-7a47ef)](#-versionierung-semver)  
[![PC-UI](https://img.shields.io/badge/Weberfl%C3%A4che-Revision%202-2fdc7f)](#-zwei-oberfl%C3%A4chen)  
[![RaspberryPi](https://img.shields.io/badge/RaspberryPi-3%7C4-%23C51F64?logo=raspberrypi)](https://www.raspberrypi.com/)  
[![Home Assistant](https://img.shields.io/badge/Home-Assistant-41B883?logo=home-assistant)](https://www.home-assistant.io/)  
[![License](https://img.shields.io/badge/License-MIT-blue)](#-license)

---

## 🧾 Voraussetzungen (Minimum & Empfohlen)

**Betriebserprobt auf:** Raspberry Pi 4 (4 GB) · Raspberry Pi OS Lite, Debian 13 (trixie), 64-bit · Node v20 · HiFiBerry DAC+ · Kiosk-Display 800×480

### Software

| Komponente | Minimum | Empfohlen |
|---|---|---|
| Betriebssystem | Raspberry Pi OS **Lite** (Bookworm 12) 32/64-bit | Raspberry Pi OS Lite **Bookworm/Trixie, 64-bit** (Installer setzt bei Lite ein Mini-GUI ≈ 150 MB auf, falls Kiosk gewünscht) |
| Node.js | **18 LTS** (Installer installiert selbst) | 20 LTS (aktuell am Boxeinsatz: v20.20.2) |
| Systempakete | ffmpeg · mpg123 · alsa-utils · fbi (alle vom Installer) | — |
| Spotify-Konto | *(nicht nötig)* — Musik (NAS) & Radio laufen ohne Konto | **Premium** — für Spotify-Connect (Box als Wiedergabegerät) & Charts/Suche; Kopplung per Code oder Logon in der Web-UI |
| NAS/USB-Freigabe | *(optional)* — keine Musik im Netz → kein lokaler Modus | SMB-Freigabe mit Musik-Metadaten (ID3-Tags mit Cover/Genre/Jahr); Scan & Historische Charts profitieren |

### Hardware

| Bauteil | Minimum | Empfohlen |
|---|---|---|
| Rechner | Raspberry Pi 3B (1 GB) — **headless** (ohne Kiosk-Anzeige) | Raspberry Pi **4 (2–4 GB)** für Kiosk + alle Quellen parallel |
| Audio-Ausgabe | 3,5-mm-Klinke oder HDMI | **HiFiBerry DAC+ / DAC+ Pro** (Installer-Detektion; Overlays rebootfest) |
| microSD-Karte | 16 GB (System + Abhängigkeiten ≈ 4 GB) | 32 GB **Class 10/A1**; Musik auf NAS/USB-SSD statt SD |
| Netz | Wi-Fi 2,4/5-GHz-Wechsel über die Web-UI | **Kabel-LAN** oder starkes WLAN (Streaming-Reserve) |
| Netzteil | 5 V/2,5 A (Pi 3) | Offizielles **5 V/3 A** (USB-Drosseln vermeiden) |
| Display *(optional)* | beliebig per HDMI | Offizielles 7″-Touch 800×480 → Kiosk-UI + Boot-Logo |

> **Headless ohne Display?** Alles (bis auf das Touch-Aussehen) läuft in der PC-Weberfläche unter `:3007` — inklusive aller Einstellungen.

## 🚀 Installation mit einem Befehl

Per SSH **ein einziger Befehl** auf dem Pi – installiert alles automatisch:

```bash
ssh pi@raspberrypi "curl -fsSL https://raw.githubusercontent.com/Eguf72/librebeatbox/main/scripts/install.sh | sudo bash -s --"
```

### Varianten

```bash
# Die Box ERKENNT die Hardware selbst: ein HiFiBerry-Overlay aus einer früheren
# Installation wird automatisch übernommen; Spotify-Connect (die Box als eigenes
# Spotify-Gerät zur Kopplung über spotify.com/pair) ist STANDARDMÄSSIG drin:
ssh pi@raspberrypi "curl -fsSL https://raw.githubusercontent.com/Eguf72/librebeatbox/main/scripts/install.sh | sudo bash -s --"

# Optional erzwingen/abwählen:
#   --hifiberry    HiFiBerry DAC+ Overlay erzwingen
#   --spotifyd     (Alias: zwingt Connect zusätzlich an)
#   --no-connect   Spotify-Connect-Dienst NICHT installieren
# Audio-Ausgabe: Klinke/HDMI/HiFiBerry — 'default' adaptiv, kein Flag nötig.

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
<summary><b>Was der Installer macht</b> (automatische Schritte, endet mit Auto-Reboot)</summary>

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
| Netzwerk-Player (Kiosk-Display) | `http://<PI-IP>:3000` |
| **PC-Steuerung (Maus/Monitor)** | `http://<PI-IP>:3007` |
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

### Wiedergabe
- ✅ **Lokale Medien & NAS** – Mount per One-Klick (SMB/NFS), Ordnerwahl am Display oder PC, Musik-Bibliothek mit Scan-Datenbank
- ✅ **Musik-Bibliothek** – Interpreten → Alben → Titel · **Genres/Jahrzehnte** aus Tags, automatisch angereichert via Spotify-Interpret-Suche (Fallback MusicBrainz) · **Alben-Cover** aus ID3-Tags (pro Album dedupliziert) · Ansichtsumschalter Liste/Duo/Gross (pro Kategorie gemerkt) · Playlisten (.m3u/.pls/.xspf) · Volltext-Suche
- ✅ **Spotify** – OAuth 2.0 (PKCE), Zugangsdaten liegen in `data/settings.json` (überlebt Neuinstallationen), Spotify-Connect über spotifyd (`--spotifyd`) oder jedes andere Gerät; Feb-2026-Web-API-kompatibel
- ✅ **Internet-Radio** – TuneIn/Shoutcast/Icecast, Kachelmenü mit Favouriten/Suche/Land/Jahrzehnte/Genres

### Zwei Oberflächen
- 📺 **Kiosk-UI am Netzwerk-Player (:3000)** – Touch-optimiert (800×480), Themes Standard/Dunkel/Hell, Deutsch/English, Bildschirm-Tastatur einstellbar, Standby- & Display-Dim-Timer (nur ohne laufende Musik) · Boot-Logo (Rohbild → framebuffer) während des Startens
- 🖥️ **PC-Steuerung (:3007) — Revision 2** (Anregung Volumio/moOde, eigenständig umgesetzt) – Betriebsleiste oben (Quell-Wechsel · Uhr · Verbindungsanzeige) + Bibliotheks-Baum links + Hero-Spieler (Cover · Fortschrittsring · Quell-Chips) + festes Transportband unten
  - Ansichten: **Start** (Schnellzugriff · Jahres-Charts-Karten) · **Bibliothek** (Interpreten/Alben/Genres/Jahrzehnte/Playlists, Drillling) · **Charts & Automatik** · **Jahres-Charts** (1955–2026) · **Radio** (⭐ Favoriten zuerst) · **Warteschlange** (klickbar ab jedem Titel) · **⚙ Einstellungen** (reiterweise VOLL: Anzeige/Standby · Rechner/Gerät steuern · Speicher & Bibliothek · Netzwerk & WLAN · Spotify inkl. Kopplung/Login · Home-Assistant · GPIO · Info & Update)
  - Transportband: Play/Pause · Spotify next/previous + Warteschlangensprünge (lokal) · Zeitanzeige (LIVE-Zählung bei Streams) · Lautstärke (Spotify) · Quell-Badge

### Einstellungen & Betrieb
- ⚙️ **Allgemein** – Aussehen/Sprache/Tastatur als Pulldowns
- ⚙️ **System** – CPU-Auslastung, Standby/Display-Zeiten, Neustart/Herunterfahren, Display-Rotation rebootfest
- ⚙️ **Netzwerk** – Live-Status + WLAN-Wechsel direkt aus der UI
- ⚙️ **Speicher** – Mount-Browser, Freigaben, Musik-Ordner + Scan mit Fortschritt
- ⚙️ **Info** – Versions-/Build-Check gegen GitHub + **Update per Knopf** (Werkzeuge werden vom Installer final geprüft und ggf. nachinstalliert)

### Charts & Automatik / Historische Charts
- ✅ **Wöchentliche Charts** – Apple-RSS „Meistgespielte" (Singles Top 20/50 DE & Global, Alben Top 10) + Spotify-Track-Mapping · Top 50 DE/Viral 50 über Connect (Feb-2026: fremde Titellisten nicht lesbar, Abspielen aber ✓)
- ✅ **Automatik** – „Entdeckungen" + Genre-Mixe (Pop/Rock/Schlager/HipHop/Techno/Oldies/Jazz/Metal/Dance) mit NAS-Treffer-Fallback (nie leer) · **Such-Drossel** schützt das Spotify-Suchbudget (429-Cooling, Vorwärmen mit Abständen, Teillisten mit gültiger Apple-Reihenfolge)
- ✅ **Historische Charts** – deutsche Single-Jahrescharts **1955–2026**, Top 50 je Jahr, 30-Tage-Cache, NAS-Treffer direkt abspielbar, Einzel-Nachfahre per Live-Suche (budget-gesichert), persistent in `data/charts-cache.json`
- ✅ **Radio auf allen Wegen** – Kiosk · PC-UI · API; direkter ALSA-Ausgang (`mpg123 -a default` für MP3-Streams, `ffmpeg -f alsa` für den Rest) · ⏸/Stopp räumt die Leisten, ▶ holt den letzten Sender

### Sonstiges
- 🏠 **Home Assistant** – MQTT-Discovery, Steuerung als `media_player`
- 🔘 **GPIO-Taster** – belegbar per UI (Vorbelegung vorhanden)
- 🔊 **HiFiBerry DAC+** – per `--hifiberry` (Overlay rebootfest); ALSA-Fallback überall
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
`SPOTIFY_CLIENT_ID` in `.env`). Steuerung (Track-Tap, Pause/Next/Volume) **steuert den Player** —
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
**Status:** ✅ Implemented via Open-Source Search Engine (RadioBrowser.info)

Zugriff auf Tausende von Online-Stationen:
- Beliebtheit sortierte Suchen über RadioBrowser.info
- Shoutcast/Icecast direkte Streams
- Kategorien: News, Jazz, Classical, Sports, Talk, etc.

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

## 🧭 Versionierung (SemVer)

LibreBeatbox folgt `MAJOR.MINOR.PATCH` [^(SemVer 2.0.0)](https://semver.org/):

| Stufe | Erhöhen, wenn … |
|---|---|
| **MAJOR** | Oberflächen-/Protokoll-Bruch (API-Felder, Kiosk-/PC-Verfahren geändert) |
| **MINOR** | Neue Funktionen rückwärtsverträglich (z. B. neue Ansicht, neue Liste) |
| **PATCH** | Nur Bug-Fixes/Feinschleifen |

- Die Nummer lebt in `package.json` und läuft über `/api/config/version` in Kiosk + PC-UI.
- **Bau-Hash** (z. B. `9ae1527`, git short HEAD) und der **Commit-Zähler** sind reine INFORMATION — kein Teil der Versionsnummer.
- Boxfeld-Vergleich: „Stand der Box = neuester Stand ✓" im Info-Tab; Updates per Knopf (Info & Update).
- Aktuelle Version: **2.1.0** — Historie im [CHANGELOG.md](CHANGELOG.md).
- **WICHTIG an dieses Kapitel**: die Nummer wird MANUELL mit dem Bauauftrag gezogen — jede Funktions-/Fix-Commit-Runde bump `package.json` mit (MINOR bei Funktionen, PATCH bei Fixes). Der Bau-Hash ändert sich immer; allein ein Hash-Wechsel heißt NICHT Versions-Sprung.

## 📜 Changelog

- **2.1.0 (27.12.2026)** — Radio-Browser in der PC-UI (⭐ Favoriten verwalten · Genre-Chips · Suche) · Installer-Completeness (Boot-Logo-Rohbild frisch) — Details: [CHANGELOG.md](CHANGELOG.md)
- **2.0.0 (27.12.2026)** — PC-Oberfläche Revision 2 + volle Einstellungen · Radioton auf allen Wegen (ALSA-Direktwege statt stummem SDL-ffplay) · Stopp räumt Leisten, ▶ = letzter Sender · Manager-Spiegel für direkte Quellenwege · Historische Charts 1955–2026 · Such-Drossel/Teillisten-Hygiene · Boot-Logo-Bildverfahren · **SemVer-Einführung. Details: [CHANGELOG.md](CHANGELOG.md)**
- **1.0.0** — erste Freigabe (Kiosk-UI, NAS-Bibliothek, Spotify-Connect, Radio-Basis, HA-MQTT)

## 📜 License & Acknowledgments

This project is inspired by open-source audio frameworks:
- **Volumio** - Node.js audio architecture and plugin system inspiration
- **moOde Player** - Minimalist design philosophy for audiophile systems

© 2026 LibreTeam - All rights reserved.  
Made with ❤️ for smart home enthusiasts & audiophiles
