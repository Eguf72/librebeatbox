#!/usr/bin/env bash
# ============================================================================
#  LibreBeatbox – One-Command Installer für Raspberry Pi
#  Pi 3 (1GB) / Pi 4 (4GB) · HiFiBerry DAC+ Plus · Home Assistant MQTT
#
#  One-Command per SSH:
#    ssh pi@raspberrypi "curl -fsSL https://raw.githubusercontent.com/<USER>/librebeatbox/main/scripts/install.sh | sudo bash -s --"
#
#  Optional mit HiFiBerry-Konfiguration:
#    ssh pi@raspberrypi "curl -fsSL .../install.sh | sudo bash -s -- --hifiberry"
#
#  Flags:
#    --hifiberry   Aktiviert dtoverlay=hifiberry-dacplus in /boot/config.txt
#    --branch X    Anderer Branch klonen (default: main)
#    --repo URL    Eigenes Repo (default: automatisch erkannt)
#    --dir PFAD    Installationsverzeichnis (default: /opt/librebeatbox)
#    --no-service  Kein systemd-Dienst einrichten
# ============================================================================
set -euo pipefail

# ── Konfiguration ───────────────────────────────────────────────────────────
REPO_URL="${LIBREBEATBOX_REPO:-https://github.com/Eguf72/librebeatbox.git}"
BRANCH="main"
INSTALL_DIR="/opt/librebeatbox"
SERVICE_NAME="librebeatbox"
ENABLE_HIFIBERRY=0
CREATE_SERVICE=1

# ── Flags parsen ────────────────────────────────────────────────────────────
while [ $# -gt 0 ]; do
  case "$1" in
    --hifiberry) ENABLE_HIFIBERRY=1 ;;
    --branch)    BRANCH="$2"; shift ;;
    --repo)      REPO_URL="$2"; shift ;;
    --dir)       INSTALL_DIR="$2"; shift ;;
    --no-service) CREATE_SERVICE=0 ;;
    *) echo "Unbekannte Option: $1" >&2; exit 1 ;;
  esac
  shift
done

# ── Farben & Logging ────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; CYAN='\033[0;36m'; NC='\033[0m'
log()  { echo -e "${GREEN}[✓]${NC} $1"; }
warn() { echo -e "${YELLOW}[!]${NC} $1"; }
err()  { echo -e "${RED}[✗]${NC} $1"; }
info() { echo -e "${BLUE}[i]${NC} $1"; }
step() { echo -e "\n${CYAN}━━ $1 ━━${NC}"; }

# ── Root-Rechte sicherstellen (curl | bash tolerant) ───────────────────────
if [ "$(id -u)" -ne 0 ]; then
  if sudo -n true 2>/dev/null; then
    exec sudo bash "$0" "$@"
  else
    err "Dieses Skript benötigt Root-Rechte."
    err "Bitte ausführen als:  sudo bash install.sh   oder   curl ... | sudo bash -s --"
    exit 1
  fi
fi

# Ziel-Benutzer für den Dienst (nicht root!)
SERVICE_USER="${SUDO_USER:-}"
if [ -z "$SERVICE_USER" ] || [ "$SERVICE_USER" = "root" ]; then
  # Ersten regulären Benutzer mit Home-Verzeichnis finden (pi, alex, ...)
  for U in pi "$(logname 2>/dev/null || true)"; do
    if [ -n "$U" ] && id "$U" &>/dev/null; then SERVICE_USER="$U"; break; fi
  done
  if [ -z "$SERVICE_USER" ]; then
    SERVICE_USER="$(ls /home | head -1 || echo pi)"
  fi
fi

echo -e "${CYAN}"
cat << 'BANNER'
     _               _      _              _
    | |    __ _  ___| | __ | |  _ __  ___| |__  _   _  __ _
    | |   / _` |/ __| |/ / | | | '_ \/ __| '_ \| | | |/ _` |
    | |__| (_| | (__|   <  |_| | |_) \__ \ | | | |_| | (_| |
    |_____\__,_|\___|_|\_\_____| .__/|___/_| |_|\__,_|\__, |
                              |_|                     |___/
            Raspberry Pi Musik-Player  ·  Installer v1.0
BANNER
echo -e "${NC}"

# ── Pi-Modell erkennen ──────────────────────────────────────────────────────
PI_MODEL="Raspberry Pi"
[ -f /proc/device-tree/model ] && PI_MODEL="$(tr -d '\0' < /proc/device-tree/model)"
info "Erkannt: $PI_MODEL"
info "Benutzer: $SERVICE_USER · Verzeichnis: $INSTALL_DIR · Branch: $BRANCH"

# ── Schritt 1: System vorbereiten ───────────────────────────────────────────
step "1/8  Systempakete aktualisieren"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git curl ca-certificates avahi-daemon > /dev/null
log "Basis-Pakete installiert"

# ── Schritt 2: Audio-Pakete (echte Abspieler für Local & Radio) ─────────────
step "2/8  Audio-Abhängigkeiten installieren"
# ffmpeg (= ffplay) spielt FLAC/OGG/WAV, mpg123 spielt MP3 – beide über ALSA
apt-get install -y -qq alsa-utils ffmpeg mpg123 > /dev/null
log "alsa-utils, ffmpeg (ffplay), mpg123 installiert"

# ── Schritt 3: HiFiBerry DAC+ aktivieren (optional) ────────────────────────
if [ "$ENABLE_HIFIBERRY" -eq 1 ]; then
  step "3/8  HiFiBerry DAC+ aktivieren"
  CFG="/boot/firmware/config.txt"
  [ -f "$CFG" ] || CFG="/boot/config.txt"
  if [ -f "$CFG" ]; then
    # Alte interne Audio-Overlays deaktivieren, HiFiBerry aktivieren
    sed -i 's/^dtparam=audio=on/#dtparam=audio=on   # deaktiviert durch LibreBeatbox-Installer/' "$CFG"
    grep -q '^dtoverlay=hifiberry-dacplus' "$CFG" || \
      echo 'dtoverlay=hifiberry-dacplus' >> "$CFG"
    log "HiFiBerry DAC+ Overlay in $CFG gesetzt (Neustart erforderlich)"
  else
    warn "config.txt nicht gefunden – HiFiBerry-Overlay übersprungen"
  fi
else
  info "3/8  HiFiBerry übersprungen (Flag --hifiberry nicht gesetzt)"
fi

# ── Schritt 4: Node.js LTS ──────────────────────────────────────────────────
step "4/8  Node.js 20.x LTS installieren"
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed 's/^v\([0-9]*\).*/\1/')"
  if [ "$NODE_MAJOR" -ge 18 ]; then
    NEED_NODE=0
    log "Node.js $(node -v) bereits vorhanden"
  fi
fi
if [ "$NEED_NODE" -eq 1 ]; then
  if curl -fsSL https://deb.nodesource.com/setup_20.x -o /tmp/nodesource_setup.sh 2>/dev/null; then
    bash /tmp/nodesource_setup.sh > /dev/null 2>&1
    apt-get install -y -qq nodejs > /dev/null
    log "Node.js $(node -v) via NodeSource installiert"
  else
    warn "NodeSource nicht erreichbar – Fallback auf Distribution-Paket"
    apt-get install -y -qq nodejs npm > /dev/null
    log "Node.js $(node -v) aus apt installiert"
  fi
fi

# ── Schritt 5: Projekt klonen / aktualisieren ──────────────────────────────
step "5/8  LibreBeatbox nach $INSTALL_DIR"
if [ -d "$INSTALL_DIR/.git" ]; then
  cd "$INSTALL_DIR"
  git fetch --all -q
  git reset --hard "origin/$BRANCH" -q
  log "Bestehende Installation aktualisiert ($BRANCH)"
else
  rm -rf "$INSTALL_DIR"
  git clone -q --depth 1 --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR" 2>/dev/null \
    || err "Konnte Repository nicht klonen: $REPO_URL"
  cd "$INSTALL_DIR"
  log "Repository geklonnt"
fi

# ── Schritt 6: npm-Abhängigkeiten ───────────────────────────────────────────
step "6/8  npm-Abhängigkeiten installieren (Pi-optimiert)"
if command -v npm >/dev/null 2>&1; then
  npm ci --omit=dev --no-audit --no-fund --loglevel=error 2>/dev/null \
    || npm install --omit=dev --no-audit --no-fund --loglevel=error
  log "Produktions-Abhängigkeiten installiert"
else
  err "npm nicht gefunden – Node.js-Installation prüfen!"
  exit 1
fi

# ── Schritt 7: Konfiguration & Berechtigungen ──────────────────────────────
step "7/8  Konfiguration anlegen"
if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  log ".env aus Vorlage erstellt (Broker/Passwort bei Bedarf anpassen)"
fi
chown -R "$SERVICE_USER":"$SERVICE_USER" "$INSTALL_DIR" 2>/dev/null \
  || chown -R "$SERVICE_USER" "$INSTALL_DIR"
log "Besitzer: $SERVICE_USER"

# ── Schritt 8: systemd-Dienst ───────────────────────────────────────────────
if [ "$CREATE_SERVICE" -eq 1 ]; then
  step "8/8  systemd-Dienst einrichten"
  cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=LibreBeatbox Musik-Player
After=network-online.target sound.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${INSTALL_DIR}
Environment=NODE_ENV=production
Environment=PORT=3000
EnvironmentFile=-${INSTALL_DIR}/.env
ExecStart=$(command -v node) ${INSTALL_DIR}/src/server.js
Restart=always
RestartSec=5
# Audio-Zugriff (ALSA) erlauben
SupplementaryGroups=audio

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable "$SERVICE_NAME" -q
  systemctl restart "$SERVICE_NAME"
  sleep 3
  if systemctl is-active --quiet "$SERVICE_NAME"; then
    log "Dienst läuft: systemctl status $SERVICE_NAME"
  else
    warn "Dienst noch nicht aktiv – Log: journalctl -u $SERVICE_NAME -f"
  fi
else
  info "8/8  systemd-Dienst übersprungen (--no-service)"
fi

# ── Abschluss ───────────────────────────────────────────────────────────────
PI_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo -e "\n${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo -e "${GREEN}  🎵 LibreBeatbox installation abgeschlossen!${NC}"
echo -e "${GREEN}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
echo ""
echo -e "  Web-Interface:      ${CYAN}http://${PI_IP:-<PI-IP>}:3000${NC}"
echo -e "  Auf dem Pi selbst:  ${CYAN}http://localhost:3000${NC}"
echo -e "  API-Status:         ${CYAN}http://${PI_IP:-<PI-IP>}:3000/api/status${NC}"
echo ""
echo -e "  Home Assistant:     Entity ${CYAN}media_player.librebeatbox${NC}"
echo -e "                      (MQTT-Broker in ${INSTALL_DIR}/.env konfigurieren)"
echo ""
echo -e "  Dienst verwalten:   ${CYAN}sudo systemctl {start|stop|restart} $SERVICE_NAME${NC}"
echo -e "  Logs ansehen:       ${CYAN}journalctl -u $SERVICE_NAME -f${NC}"
if [ "$ENABLE_HIFIBERRY" -eq 1 ]; then
  echo -e "\n  ${YELLOW}⚠️  HiFiBerry-Overlay gesetzt – bitte einmal neu starten: sudo reboot${NC}"
fi
echo ""
