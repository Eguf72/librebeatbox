# 🚀 Installation Guide - Raspberry Pi 3 (1GB RAM)

**Eguf MusikCenter v1.0.0**  
HiFi-Ausgabe mit HiFiBerry DAC + Full Home Assistant Integration

---

## ⚠️ Voraussetzungen

- [ ] Raspberry Pi 3 Model B+/A+ (1GB RAM)
- [ ] HiFiBerry DAC+ Plus oder DAC Mini Sound Card
- [ ] Node.js 18.x installiert (oder via nvm install 18.x)
- [ ] MQTT Broker erreichbar (Home Assistant Docker container)

---

## 📥 Schritt 1: Klone Repository

```bash
cd ~
git clone https://github.com/eguf-musikcenter/EgufMusikCenter.git
cd EgufMusikCenter
```

---

## 🔧 Schritt 2: Audio Setup (HiFiBerry DAC)

### Option A: ASLib + JACK Daemon (Empfohlen - moOde Style)

```bash
# Install dependencies
sudo apt update && sudo apt upgrade -y
sudo apt install -y libasound2-alsa jackd asr128-dac \
                     build-essential git curl

# Start JACK Daemon (Audio Server)
sudo systemctl enable jack.service
sudo systemctl start jack.service

# Warte bis JACK läuft:
sudo systemctl status jack.service

# Install HiFiBerry DAC Support
curl https://raw.githubusercontent.com/hifiberry/audio-support/master/install-hifiberry-dac.sh | sudo bash

# Konfiguriere Audio Device (.asoundrc)
cat > ~/.asoundrc << CONF
ctl.card=0
dac.card=1025
use-dac=1
CONF

# Test Audio Output:
sudo aplay -l
```

### Option B: ALSA Direct (Einfacher, aber nur für einen User)

```bash
# Install nur ALSA (kein JACK/Mixing)
sudo apt install -y libasound2-alsa

# HiFiBerry Config
cat > ~/.hifiberry-hifi.conf << CONF
use-pwm=1
CONF

systemctl restart jack.service
```

---

## 🏗️ Schritt 3: Installation von Eguf MusikCenter

```bash
# Dependencies installieren (aus package.json)
npm install

# Optional: Entwicklungsmodus
# npm run dev

# Starten
npm start
```

---

## 🌐 Schritt 4: Zugriffspunkte

Die Applikation läuft unter `http://localhost:3000`

**Vom Pi selbst:** 
- Öffne im Browser http://localhost:3000  
- **ODER** nutze den Pi Display direkt (Touch UI)

**Von anderen Geräten:**
- Falls Pi im Netzwerk ist, erhalte die IP Adresse:
  ```bash
  hostname -I | awk '{print $1}'
  ```
- Öffne `http://<PI_IP>:3000` vom NAS oder Laptop

---

## 🏠 Schritt 5: Home Assistant Integration

### Auto-Discovery (automatisch)

Die Applikation registriert sich bei HA über MQTT Topics:

```yaml
# Wird automatisch erstellt:
media_player:
  - platform: eguf_music_center
    name: Eguf MusikCenter
    entity_id: media_player.eguf_musikcenter
```

### Manuelle Integration (falls Auto-Discovery nicht funktioniert)

Erstelle im Lovelace Dashboard → Config → Add Integration → MQTT Discovery oder direkt:

```yaml
type: custom.eguf-music-player-card
title: Eguf MusikCenter
entity: media_player.eguf_musikcenter
show_controls: true
visualizer: true
sources:
  - "Spotify"
  - "Internet Radio"
  - "Local Media"
equalizer: true
```

---

## 🔌 Schritt 6: Hardware Anschluss (Pi Display)

### 1st Gen Raspberry Pi Display Setup

**Option A: HDMI (Empfohlen für 1st Gen)**
```bash
# Boot Options Editieren
sudo nano /boot/config.txt

# Hinzufügen (für native Touch Support):
hdmi_group=1
hdmi_mode=16
touch_calib_file=/config/touch_cal.dat
dtoverlay=vc4-kms-v3d
enable_audio=0
```

**Option B: USB-C Display Port (Falls unterstützt)**
```bash
# Boot Configuration:
dtoverlay=pi3-display-poweroff
dtoverlay=vc4-kms-v3d
disable_compositor=true
```

---

## 🎵 Schritt 7: Quellen Setup

### Lokale Medienquelle (USB-Stick / NAS)

1. **USB-Stick** - Automatisch unter `/media/` oder `/mnt/media/`
2. **NAS (SMB/CIFS)** - Mount manuell, füge Pfad hinzu:
   ```bash
   mount -t cifs //192.168.1.10/share /mnt/nas_share
   ```

### Home Assistant Entity Control

```yaml
# In HA → Automation
- alias: Musik abspielen via MQTT
  action:
    - service: media_player.play_media
      target:
        entity_id: media_player.eguf_musikcenter
      media_content_type: audio/mp4
      media_content_id: "URL zum Stream"
```

---

## ⚙️ Schritt 8: Konfiguration anpassen

### API Konfiguration (`config/api.js`)

```javascript
module.exports = {
  port: 3000,
  hostname: 'raspberrypi.local', // Für Netzwerk-Aufrufe
  
  audio: {
    outputDevice: 'default',
    sampleRate: 44100,
    bitDepth: 16,
  },
  
  spotify: {
    clientId: 'DEINE_SPOTIFY_CLIENT_ID',
    clientSecret: 'DEINE_SPOTIFY_CLIENT_SECRET',
  },
  
  homeAssistant: {
    mqttBroker: 'mqtt://homeassistant.local:1883',
    websocketUrl: 'ws://homeassistant.local:8123/api/websocket',
  },
};
```

---

## 🔍 Schritt 9: Troubleshooting

### Audio läuft nicht / Kein Sound

```bash
# Prüfe JACK Status
systemctl status jack.service

# Teste ALSA Output
aplay -l

# Checke ASLib Device
asound_list -c 0 | grep hifiberry

# Falls Pi3 zu schwach ist: Reduziere Audio Bitrate
sudo nano ~/.asoundrc
# Ändere auf: use-44100hz=1
```

### Home Assistant Entity nicht gefunden

```bash
# Prüfe MQTT Broker Verbindung (falls Docker)
docker exec -it mqtt-server bash
mosquitto_pub -t "homeassistant/status" -m "online"

# Teste direkte Registrierung
curl -H "Content-Type: application/json" \
  -d '{"method":"call_service","service":"homeassistant/device_registry/create"}' \
  http://homeassistant.local:8123/api/call_service
```

### Pi Display Touch nicht reagiert

```bash
# Teste GPIO/Touch Calibration
sudo cat /sys/class/backlight/panel0/freq_hz
  
# Neu-kalibrieren nötig (erstmal HDMI-Modus umgehen via USB-C)
```

---

## 🎯 Schritt 10: Starten & Testen

```bash
npm start

# Browser öffnen:
http://localhost:3000

# Home Assistant Dashboard prüfen:
- [ ] media_player.eguf_musikcenter erscheint
- [ ] "Source" Entity für Quellenumstellung
- [ ] Visualizer läuft (falls konfiguriert)
```

---

## ✅ Success Checklist

- [ ] Pi startet ohne Errors
- [ ] JACK/Audio Service läuft stabil
- [ ] Local Media Source erkennt Dateien auf USB/NAS
- [ ] Home Assistant Lovelace Dashboard zeigt Player Card
- [ ] Audio Output funktioniert über HiFiBerry DAC
- [ ] Spotify Connect Verbindung möglich (falls Account vorhanden)

---

## 🐛 Debug Commands

```bash
# Server Status
curl http://localhost:3000/api/status

# Available Sources
curl http://localhost:3000/api/sources

# Test Spotify Connection
curl -X POST http://localhost:3000/api/streaming/spotify/authenticate

# Home Assistant State
curl -H "Content-Type: application/json" \
  -d '{"service":"media_player.play_media","entity_id":"media_player.eguf_musikcenter"}' \
  http://homeassistant.local:8123/api/call_service
```

---

## 📚 Resources

- [Volumio Documentation](https://volumio.io/docs/)
- [Home Assistant MQTT Integration Guide](https://www.home-assistant.io/integrations/mqtt/)
- [HiFiBerry Audio Support Scripts](https://github.com/hifiberry/audio-support)
- [Node.js ALSA Wrapper](https://nodejs.org/api/os.html#osalsa)

---

## 🛠️ System Info (Post-Install Check)

```bash
echo "=== Raspberry Pi 3 ==="
uptime
free -h

echo "=== Audio Devices ==="
aplay -l

echo "=== HiFiBerry Status ==="
cat /sys/devices/platform/hifiberry_dac1025/power_state

echo "=== Node.js Version ==="
node --version

echo "=== Git Info ==="
git remote -v
```

---

**🎵 Viel Spaß mit Eguf MusikCenter!**
