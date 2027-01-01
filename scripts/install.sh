#!/usr/bin/env bash
# ============================================================================
#  LibreBeatbox – One-Command Installer für Raspberry Pi
#  Pi 3 (1GB) / Pi 4 (4GB) · HiFiBerry DAC+ Plus · Home Assistant MQTT
#
#  One-Command per SSH:
#    ssh oliver@raspberrypi "curl -fsSL https://raw.githubusercontent.com/Eguf72/librebeatbox/main/scripts/install.sh | sudo bash -s --"
#
#  Flags:
#    --gui          Minimal-GUI + Kiosk erzwingen (auch wenn X schon da ist)
#    --no-gui       Keine GUI installieren (reiner Headless-Server)
#    --hifiberry    Aktiviert dtoverlay=hifiberry-dacplus in /boot/config.txt
#    --spotifyd     Spotify Connect: Pi wird Gerät „LibreBeatbox Speaker"
#                   (spotifyd → ALSA; Steuerung über Web-UI mit Premium-Konto)
#    --rotate N     Systemrotation des Displays: 0|90|180|270
#                   (Framebuffer-Ebene → gilt für KIOSK **und** externe
#                    Seiten wie den Spotify-Login; danach UI-Rotation in
#                    den Einstellungen auf 0 lassen!)
#    --branch X     Anderer Branch klonen (default: main)
#    --repo URL     Eigenes Repo (default: Eguf72/librebeatbox)
#    --dir PFAD     Installationsverzeichnis (default: /opt/librebeatbox)
#    --no-service   Kein systemd-Dienst einrichten
#
#  GUI-Verhalten (auto):
#    Raspberry Pi OS Lite (ohne X): installiert MINIMALES Grafik-Stack
#      (X11, openbox, lightdm, Chromium) und zeigt die Web-UI automatisch
#      im Vollbild-Kiosk auf dem angeschlossenen Bildschirm/Pi-Display.
#    Raspberry Pi OS Desktop (X vorhanden): nichts zusätzlich installiert.
# ============================================================================
set -euo pipefail

# Voll-Protokoll + Abbruch-Ortung: JEDER Abbruch zeigt Zeile + letzte Schritte
exec 9> /tmp/librebeatbox-installer-trace.log
BASH_XTRACEFD=9; set -x
trap 'echo; err "Installateur ABBRUCH in Zeile $LINENO – letzte Schritte in /tmp/librebeatbox-installer-trace.log"; tail -10 /tmp/librebeatbox-installer-trace.log' ERR

# ── Konfiguration ───────────────────────────────────────────────────────────
REPO_URL="${LIBREBEATBOX_REPO:-https://github.com/Eguf72/librebeatbox.git}"
BRANCH="main"
INSTALL_DIR="/opt/librebeatbox"
SERVICE_NAME="librebeatbox"
ENABLE_HIFIBERRY=0
ENABLE_SPOTIFYD=0
CREATE_SERVICE=1
AUTO_REBOOT=1
CONNECT_ENABLED=1
SYSTEM_ROTATE=""
GUI_MODE="auto"   # auto | yes | no

# ── Flags parsen ────────────────────────────────────────────────────────────
while [ $# -gt 0 ]; do
  case "$1" in
    --gui)        GUI_MODE="yes" ;;
    --no-gui)     GUI_MODE="no" ;;
    --hifiberry)  ENABLE_HIFIBERRY=1 ;;
    --spotifyd)   ENABLE_SPOTIFYD=1 ;;
    --rotate)     SYSTEM_ROTATE="$2"; shift ;;
    --branch)     BRANCH="$2"; shift ;;
    --repo)       REPO_URL="$2"; shift ;;
    --dir)        INSTALL_DIR="$2"; shift ;;
    --no-service) CREATE_SERVICE=0 ;;
    --no-connect) CONNECT_ENABLED=0 ;;
    --no-reboot)  AUTO_REBOOT=0 ;;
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
            Raspberry Pi Musik-Player  ·  Installer v1.8
BANNER
echo -e "${NC}"

# ── Pi & OS erkennen ────────────────────────────────────────────────────────
PI_MODEL="Raspberry Pi"
[ -f /proc/device-tree/model ] && PI_MODEL="$(tr -d '\0' < /proc/device-tree/model)"
info "Erkannt: $PI_MODEL"
info "Benutzer: $SERVICE_USER · Verzeichnis: $INSTALL_DIR · Branch: $BRANCH"

OS_VERSION_ID=""
[ -f /etc/os-release ] && OS_VERSION_ID="$(. /etc/os-release && echo "${VERSION_ID:-}")"

# Hat das System bereits X11? (Raspberry Pi OS Desktop → ja, Lite → nein)
has_x11() {
  dpkg-query -W -f='${Status}' xserver-xorg-core 2>/dev/null | grep -q "install ok installed"
}

NEED_GUI=0
case "$GUI_MODE" in
  yes) NEED_GUI=1 ;;
  no)  NEED_GUI=0 ;;
  auto)
    if has_x11; then
      NEED_GUI=0
      info "X11 vorhanden – Desktop-System erkannt, GUI-Schritt wird übersprungen"
    else
      NEED_GUI=1
      info "Kein X11 vorhanden – Lite-System erkannt, minimales GUI wird installiert"
    fi
    ;;
esac

export DEBIAN_FRONTEND=noninteractive

# ── Schritt 1: System vorbereiten ───────────────────────────────────────────
step "1/9  Systempakete aktualisieren"
apt-get update -qq
apt-get install -y -qq git curl ca-certificates avahi-daemon > /dev/null
log "Basis-Pakete installiert"

# ── Schritt 2: Audio-Pakete (echte Abspieler für Local & Radio) ─────────────
step "2/9  Audio-Abhängigkeiten installieren"
apt-get install -y -qq alsa-utils ffmpeg mpg123 fbi > /dev/null
log "alsa-utils, ffmpeg (ffplay), mpg123 installiert"

# ── Schritt 3: Node.js LTS ──────────────────────────────────────────────────
step "3/9  Node.js 20.x LTS installieren"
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

# ── Schritt 4: Minimales GUI + Kiosk (Lite-Systeme) ────────────────────────
if [ "$NEED_GUI" -eq 1 ]; then
  step "4/9  Minimale grafische Oberfläche installieren (Lite → Kiosk)"
  # Absichtlich mit --no-install-recommends: nur das Nötigste (~150 MB statt
  # ~1,5 GB für das komplette Desktop-Image).
  #   xserver-xorg-core + fbdev : minimales X11 ( framebuffer, kein 3D-Desktop )
  #   libinput                  : Touch-Steuerung (Pi Display / Touchscreen)
  #   openbox                   : winziger Window-Manager (~3 MB)
  #   lightdm                   : Autologin auf den Desktop ohne Tastatur
  #   fonts-dejavu-core         : Basis-Fonts für die UI
  apt-get install -y -qq --no-install-recommends \
    xserver-xorg-core \
    xserver-xorg-video-fbdev \
    xserver-xorg-input-libinput \
    xinit \
    x11-xserver-utils \
    openbox \
    lightdm \
    unclutter \
    xinput \
    wmctrl \
    matchbox-keyboard \
    fonts-dejavu-core > /dev/null
  log "Minimales X11 + openbox + lightdm + unclutter installiert"

  # ── WICHTIG auf Pi 3B+ (1GB): Swap erhöhen, sonst killt der OOM-Killer
  #    apt beim Chromium-Entpacken und das Skript stirbt lautlos ──
  if command -v dphys-swapfile >/dev/null 2>&1; then
    CURRENT_SWAP=$(grep -E '^CONF_SWAPSIZE=' /etc/dphys-swapfile | cut -d= -f2 || echo 100)
    if [ "${CURRENT_SWAP%%\ *}" -lt 512 ] 2>/dev/null; then
      sed -i 's/^CONF_SWAPSIZE=.*/CONF_SWAPSIZE=512/' /etc/dphys-swapfile
      systemctl restart dphys-swapfile
      log "Swap auf 512MB erhöht (vorher ${CURRENT_SWAP}MB) – OOM-Schutz für Chromium"
    fi
  else
    apt-get install -y -qq dphys-swapfile > /dev/null
    sed -i 's/^CONF_SWAPSIZE=.*/CONF_SWAPSIZE=512/' /etc/dphys-swapfile
    systemctl restart dphys-swapfile
    log "dphys-swapfile installiert + Swap auf 512MB (OOM-Schutz)"
  fi

  info "Installiere Chromium (Kiosk-Browser)…"
  # Bookworm-Falle: RPi-'chromium-browser' ist ein STUB (exit 0, KEINE Binary!)
  # → Probe-Schleife über beide Paketnamen + echte Binary-Prüfung
  CHROMIUM_BIN=""
  for SPKG in chromium-browser chromium; do
    if apt-get install -y --no-install-recommends "$SPKG" > /tmp/chromium-$SPKG.log 2>&1; then
      CAND="$(command -v "$SPKG" 2>/dev/null || true)"
      CAND="${CAND:-$(command -v chromium 2>/dev/null || true)}"
      if [ -n "$CAND" ] && [ -x "$CAND" ]; then
        CHROMIUM_BIN="$CAND"
        log "Chromium $SPKG installiert: $CHROMIUM_BIN"
        break
      fi
      warn "Paket $SPKG installiert, aber keine Binary – nächster Versuch"
    fi
  done
  if [ -z "$CHROMIUM_BIN" ]; then
    warn "Chromium nicht verfügbar – Kiosk-Modus übersprungen (UI via Netzwerk-Browser nutzbar)"
    warn "Grund (RPi):   $(tail -2 /tmp/chromium-chromium-browser.log 2>/dev/null | tr '\n' ' ')"
    warn "Grund (Debian): $(tail -2 /tmp/chromium-chromium.log 2>/dev/null | tr '\n' ' ')"
  fi
  log "Chromium-Status: ${CHROMIUM_BIN:-FEHLER/FEHLT}" 

  # ── Kiosk-Konfiguration ──
  if [ -n "$CHROMIUM_BIN" ]; then
    # Chromium-Policies: Übersetzungs-Popup & Störquellen dauerhaft AUS
    # (gilt für das Debian- und das Raspberry-Pi-Chromium-Paket)
    for POLDIR in /etc/chromium-browser/policies/managed /etc/chromium/policies/managed; do
      mkdir -p "$POLDIR"
      cat > "$POLDIR/99-librebeatbox.json" <<'JSON'
{
  "TranslateEnabled": false,
  "DefaultBrowserSettingEnabled": false,
  "PasswordManagerEnabled": false,
  "SearchSuggestEnabled": false,
  "BrowserSignin": 0,
  "MetricsReportingEnabled": false,
  "SpellCheckEnabled": false,
  "UrlKeyedAnonymizedDataCollectionEnabled": false
}
JSON
    done
    log "Chromium-Policies gesetzt (Übersetzung/Auto-Popups aus)"

    # LightDM: direkter Autologin ohne Passwort (kein Tastatur-Eingriff nötig)
    mkdir -p /etc/lightdm/lightdm.conf.d
    cat > /etc/lightdm/lightdm.conf.d/50-librebeatbox-kiosk.conf <<EOF
[Seat:*]
autologin-user=${SERVICE_USER}
autologin-user-timeout=0
user-session=openbox
EOF
    getent group autologin >/dev/null 2>&1 && usermod -aG autologin "$SERVICE_USER" 2>/dev/null || true

    # openbox Autostart: Cursor ausblenden, Bildschirm nicht abschalten,
    # Kiosk-URL starten
    USER_HOME="$(getent passwd "$SERVICE_USER" | cut -d: -f6)"
    OB_DIR="${USER_HOME}/.config/openbox"
    mkdir -p "$OB_DIR"
    cat > "${OB_DIR}/autostart" <<EOF
# LibreBeatbox Kiosk-Autostart

# Mauszeiger ausblenden (Touch-Display) – sofort, nicht erst nach Leerlauf
unclutter -idle 0 -root >/dev/null 2>&1 &

xset -dpms
xset s off

# Warten, bis der LibreBeatbox-Server antwortet (max. 60 s)
for i in \$(seq 1 60); do
  curl -fs http://localhost:3000/api/status >/dev/null 2>&1 && break
  sleep 1
done

${CHROMIUM_BIN} --disable-gpu --kiosk --noerrdialogs --disable-infobars \\
  --no-first-run --no-default-browser-check \\
  --lang=de \\
  --disable-session-crashed-bubble --hide-crash-restore-bubble \\
  --password-store=basic \\
  --disable-features=Translate,TranslateUI,TranslateMessage \\
  --disk-cache-dir=/tmp/chromium-cache \\
  --overscroll-history-navigation=0 --disable-pinch \\
  --app=http://localhost:3000 >/dev/null 2>&1 &
EOF
    chown -R "$SERVICE_USER":"$SERVICE_USER" "${USER_HOME}/.config" 2>/dev/null \
      || chown -R "$SERVICE_USER" "${USER_HOME}/.config"

    # Boot-Ziel auf grafisch stellen
    systemctl set-default graphical.target
    log "Kiosk konfiguriert: Autologin → openbox → Chromium im Vollbild (Cursor aus, Übersetzung aus)"
    info "Nach dem Boot zeigt der Bildschirm automatisch http://localhost:3000"

    # Bullseye-only: etwas mehr GPU-Speicher für Chromium (Bookworm nutzt KMS)
    if [ "${OS_VERSION_ID%%.*}" = "11" ] && [ -f /boot/config.txt ] \
       && ! grep -q '^gpu_mem=' /boot/config.txt; then
      echo 'gpu_mem=128' >> /boot/config.txt
      log "gpu_mem=128 in /boot/config.txt gesetzt (Bullseye)"
    fi

    REBOOT_HINT=1
  fi
else
  if [ "$GUI_MODE" = "no" ]; then
    info "4/9  GUI übersprungen (--no-gui)"
  else
    info "4/9  Desktop-/X11-System erkannt – nichts zu installieren"
    info "     (Kiosk-Patching vorhandener Setups: Installer erneut mit --gui ausführen)"
  fi
fi

# ── Schritt 5: HiFiBerry DAC+ aktivieren (optional) ────────────────────────
if [ "$ENABLE_HIFIBERRY" -eq 0 ]; then
  # AUTO-Erkennung: steht ein HiFiBerry-Overlay in der config (frühere Installation),
  # aktivieren wir automatisch — ohne Flag.
  CFG="/boot/firmware/config.txt"
  [ -f "$CFG" ] || CFG="/boot/config.txt"
  if grep -q 'dtoverlay=hifiberry' "$CFG" 2>/dev/null; then
    ENABLE_HIFIBERRY=1
    log "HiFiBerry erkannt (config.txt) — Overlay aktiviert automatisch"
  fi
fi
if [ "${ENABLE_HIFIBERRY:-0}" -eq 1 ]; then
  step "5/9  HiFiBerry DAC+ aktivieren (Flag oder Auto-Erkennung)"
  CFG="/boot/firmware/config.txt"
  [ -f "$CFG" ] || CFG="/boot/config.txt"
  if [ -f "$CFG" ]; then
    sed -i 's/^dtparam=audio=on/#dtparam=audio=on   # deaktiviert durch LibreBeatbox-Installer/' "$CFG"
    grep -q '^dtoverlay=hifiberry-dacplus' "$CFG" || \
      echo 'dtoverlay=hifiberry-dacplus' >> "$CFG"
    log "HiFiBerry DAC+ Overlay in $CFG gesetzt (Neustart erforderlich)"
    REBOOT_HINT=1
  else
    warn "config.txt nicht gefunden – HiFiBerry-Overlay übersprungen"
  fi
else
  info "5/9  HiFiBerry übersprungen (Flag --hifiberry nicht gesetzt)"
fi

# ── Schritt 5b: Display-Systemrotation ──────────────────────────────────────
# HINWEIS: Die Rotation selbst passiert NACH Schritt 9 — dann ist das Tool
# /usr/local/bin/librebeatbox-rotate installiert (X-Transform + Touch-Matrix,
# vc4-DSI ignoriert cmdline-rotate= → cmdline wird vom Tool stattdessen
# GEREINIGT). Hier nur eine Vormerkung.
if [ -n "$SYSTEM_ROTATE" ]; then
  info "5b/9  Systemrotation ${SYSTEM_ROTATE}° vorgemerkt → wird nach Schritt 9 via librebeatbox-rotate aktiv"
else
  info "5b/9  Systemrotation nicht angefordert (--rotate N)"
fi

# ── Schritt 5c: Spotify Connect (go-librespot, Spotify-kompatibler Client) ──
# Bewährtes Muster (SpotOn/Lyrion): ein librespot-Client wird EINMAL über den
# spotify.com/pair-Code gekoppelt (im Display/PC-UI angezeigt) und bleibt dann
# dauerhaft als Gerät des Kontos angemeldet — Wiedergabe über den HiFiBerry,
# ganz ohne offene Spotify-Apps und ohne Passwort-Formular.
GOLR_VERSION="v0.10.8"
# arm64 (Pi OS 64-bit) ODER armv6_rpi (Pi OS 32-bit: armv7l/armv6l)
case "$(uname -m)" in
  aarch64) GOLR_URL="https://github.com/devgianlu/go-librespot/releases/download/${GOLR_VERSION}/go-librespot_linux_arm64.tar.gz" ;;
  armv7l|armv6l) GOLR_URL="https://github.com/devgianlu/go-librespot/releases/download/${GOLR_VERSION}/go-librespot_linux_armv6_rpi.tar.gz" ;;
  *) GOLR_URL="" ;;
esac
# Connect (go-librespot) ab jetzt STANDARDMÄSSIG installiert — die Audio-Ausgabe
# passt sich automatisch an: HiFiBerry-Overlay aktiv → DAC+; sonst Analog/HDMI ('default').
if [ "${CONNECT_ENABLED:-1}" -eq 1 ]; then
  step "5c/9  Spotify Connect (go-librespot — Box wird eigenes Spotify-Gerät)"
  if [ -z "$GOLR_URL" ]; then
    warn "go-librespot keine Build für $(uname -m) — übersprungen"
  else
    systemctl disable --now spotifyd 2>/dev/null || true
    GOLR_TMP="$(mktemp -d)"
    if curl -fsSL "$GOLR_URL" -o "$GOLR_TMP/golr.tar.gz" \
       && tar -C "$GOLR_TMP" -xzf "$GOLR_TMP/golr.tar.gz" \
       && [ -n "$(find "$GOLR_TMP" -type f -name 'go-librespot' | head -1)" ]; then
      install -m 0755 "$(find "$GOLR_TMP" -type f -name 'go-librespot' | head -1)" /usr/local/bin/go-librespot
      rm -rf "$GOLR_TMP"
      CONNECT_CONF="/opt/librebeatbox/data/go-librespot"
      mkdir -p "$CONNECT_CONF"
      cat > "$CONNECT_CONF/config.yml" <<GOLRCONF
log_level: info
device_name: "LibreBeatbox Speaker"
device_type: speaker
zeroconf_enabled: true           # Spotify-App findet die Box selbst im Netz — Sitzung läuft über Neustarts
credentials:
  type: device_auth              # Spotify zeigt einen Code → spotify.com/pair (UI zeigt ihn an)
server:
  enabled: true                  # lokale API: GET /auth/code liefert den Kopplungscode
  port: 3680                     # (Achtung: KEIN allow_unauthenticated — sonst startet der Daemon nicht!)
metadata:
  enabled: true            # Titel der Wiedergabeliste sichtbar
search:
  enabled: true            # INTERNE Suche: Charts/Lookups über den Speaker — ohne Webschnittstelle
volume_normalisation: true    # LAUTHEIT-ANGLEICH: Spotify-Tracker auf ein Zielpegel
normalisation_method: dynamic
audio_backend: alsa
audio_device: default            # auto: HiFiBerry aktiv → DAC+; sonst Analog/HDMI
bitrate: 160
volume_steps: 100
GOLRCONF
      chown -R "${SERVICE_USER}:${SERVICE_USER}" "$CONNECT_CONF" 2>/dev/null || true
      DEVICE_N="LibreBeatbox Speaker $(hostname -s)"
      sed -i "s/^device_name:.*/device_name: \"$DEVICE_N\"/" "$CONNECT_CONF/config.yml" 2>/dev/null
      cat > /etc/systemd/system/librebeatbox-connect.service <<GOLRUNIT
[Unit]
Description=LibreBeatbox Spotify Connect (go-librespot, LibreBeatbox Speaker)
After=network-online.target librebeatbox.service
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
SupplementaryGroups=audio
# doppelgestrichen! pflag liest -c sonst als override (systemd übergibt Inline-Kommentare ALS ARGUMENTE!)
ExecStart=/usr/local/bin/go-librespot --config_dir ${CONNECT_CONF}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
GOLRUNIT
      systemctl daemon-reload
      systemctl enable librebeatbox-connect -q 2>/dev/null || true
      systemctl restart librebeatbox-connect
      sleep 4
      if systemctl is-active --quiet librebeatbox-connect; then
        log "Spotify Connect aktiv — Kopplungscode erscheint in der Web-UI (Einstellungen → Spotify → Spotify-Speaker)"
      else
        warn "librebeatbox-connect noch nicht aktiv — Log: journalctl -u librebeatbox-connect -n 20 --no-pager"
      fi
    else
      rm -rf "$GOLR_TMP"
      warn "go-librespot-Download fehlgeschlagen — Spotify Connect übersprungen"
    fi
  fi
else
  info "5c/9  Spotify Connect übersprungen (--spotifyd nicht gesetzt)"
fi

# ── Schritt 6: Projekt klonen / aktualisieren ──────────────────────────────
step "6/9  LibreBeatbox nach $INSTALL_DIR"
# Selbstheilende Update-Logik: kaputte .git-Reste → sauberer Re-Clone
if [ -d "$INSTALL_DIR/.git" ]; then
  cd "$INSTALL_DIR"
  if git fsck --no-progress --no-dangling > /dev/null 2>&1 && git fetch --all -q 2> /tmp/git-clone-error.log; then
    git reset --hard "origin/$BRANCH" -q
    log "Bestehende Installation aktualisiert ($BRANCH)"
  else
    warn "Git-Repository beschädigt oder unerreichbar – Re-Clone in TEMP-Verzeichnis…"
    if git clone -q --depth 1 --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR.new" 2> /tmp/git-clone-error.log; then
      mkdir -p /tmp/lbb-data-keep
      if [ -d "$INSTALL_DIR/data" ]; then cp -a "$INSTALL_DIR/data/." /tmp/lbb-data-keep/ 2>/dev/null || true; fi
      cp -f "$INSTALL_DIR/.env" "$INSTALL_DIR.new/.env" 2>/dev/null || true
      rm -rf "$INSTALL_DIR"
      mv "$INSTALL_DIR.new" "$INSTALL_DIR"
      mkdir -p "$INSTALL_DIR/data"
      cp -a /tmp/lbb-data-keep/. "$INSTALL_DIR/data/" 2>/dev/null || true
      rm -rf /tmp/lbb-data-keep
      cd "$INSTALL_DIR"
      log "Repository selbstheilend neu geklonnt (.env + data/ gesichert)"
    else
      err "Re-Clone fehlgeschlagen: $(tail -1 /tmp/git-clone-error.log)"
      [ -d "$INSTALL_DIR" ] && cd "$INSTALL_DIR" && warn "Bestehendes Verzeichnis blieb erhalten"
    fi
  fi
else
  cp -f "$INSTALL_DIR/.env" /tmp/librebeatbox-env-backup 2>/dev/null || true
  # data/ RETTEN (Schritt 5c schreibt Spotify-Konfig VOR dem Klont; Anmeldedaten · Bibliohekk · Einstellungen bleiben)
  mkdir -p /tmp/lbb-data-keep
  if [ -d "$INSTALL_DIR/data" ]; then cp -a "$INSTALL_DIR/data/." /tmp/lbb-data-keep/ 2>/dev/null || true; fi
  rm -rf "$INSTALL_DIR"
  git clone -q --depth 1 --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR" 2> /tmp/git-clone-error.log \
    || { err "Konnte Repository nicht klonen: $REPO_URL"
         err "Grund: $(tail -1 /tmp/git-clone-error.log)"
         exit 1; }
  mkdir -p "$INSTALL_DIR/data"
  if [ -d /tmp/lbb-data-keep ] && [ -n "$(ls -A /tmp/lbb-data-keep 2>/dev/null || true)" ]; then
    cp -a /tmp/lbb-data-keep/. "$INSTALL_DIR/data/" 2>/dev/null || true
    log "data/ aus der Vor-Klont-Rettungsphase zurückgesichert (Spotify-Kopplung · Einstellungen · Bibliothek)"
  fi
  rm -rf /tmp/lbb-data-keep
  cd "$INSTALL_DIR"
  log "Repository geklonnt"
fi
# ── Schritt 7: npm-Abhängigkeiten ───────────────────────────────────────────
step "7/9  npm-Abhängigkeiten installieren (Pi-optimiert)"
if command -v npm >/dev/null 2>&1; then
  npm ci --omit=dev --no-audit --no-fund --loglevel=error 2>/dev/null \
    || npm install --omit=dev --no-audit --no-fund --loglevel=error
  log "Produktions-Abhängigkeiten installiert"
else
  err "npm nicht gefunden – Node.js-Installation prüfen!"
  exit 1
fi

# ── Schritt 8: Konfiguration & Berechtigungen ──────────────────────────────
step "8/9  Konfiguration anlegen"
# .env-Rettung: bei Re-Clone den alten Stand wiederherstellen
if [ -f /opt/librebeatbox-old.env ] && [ ! -f .env ]; then
  mv /opt/librebeatbox-old.env .env
fi
if [ ! -f .env ] && [ -f .env.example ]; then
  cp .env.example .env
  log ".env aus Vorlage erstellt (Broker/Passwort bei Bedarf anpassen)"
fi
chown -R "$SERVICE_USER":"$SERVICE_USER" "$INSTALL_DIR" 2>/dev/null \
  || chown -R "$SERVICE_USER" "$INSTALL_DIR"
log "Besitzer: $SERVICE_USER"

# ── Schritt 9: systemd-Dienst ───────────────────────────────────────────────
if [ "$CREATE_SERVICE" -eq 1 ]; then
  step "9/9  systemd-Dienst einrichten"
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
  # ── BOOT-LOGO (Rohbild → framebuffer; ffplay-ersatzlos, während des Linux-Boots sichtbar) ──
  install -m 0755 "$INSTALL_DIR/scripts/boot-logo.sh" /usr/local/bin/librebeatbox-bootlogo
  mkdir -p /usr/local/lib/librebeatbox
  install -m 0644 "$INSTALL_DIR/public/boot-logo.raw565" /usr/local/lib/librebeatbox/boot-logo.raw565
  install -m 0644 "$INSTALL_DIR/public/boot-logo.bmp" /usr/local/lib/librebeatbox/boot-logo.bmp
  install -m 0644 "$INSTALL_DIR/public/boot-logo.png" /usr/local/lib/librebeatbox/boot-logo.png
  cp "$INSTALL_DIR/scripts/boot-logo.service" /etc/systemd/system/librebeatbox-bootlogo.service
  systemctl daemon-reload
  systemctl enable librebeatbox-bootlogo -q 2>/dev/null || true
  # Boot-Texte STUMM schalten (sonst überschreiben die Systemd-Zeilen das Logo):
  if [ -f /boot/firmware/cmdline.txt ] && ! grep -q 'loglevel=' /boot/firmware/cmdline.txt; then
    sed -i 's/$/ quiet loglevel=3 systemd.show_status=auto/' /boot/firmware/cmdline.txt
  fi
  systemctl daemon-reload
  systemctl enable "$SERVICE_NAME" -q
  systemctl restart "$SERVICE_NAME"
  sleep 3
  if systemctl is-active --quiet "$SERVICE_NAME"; then
    log "Dienst läuft: systemctl status $SERVICE_NAME"
  else
    warn "Dienst noch nicht aktiv – Log: journalctl -u $SERVICE_NAME -f"
  fi

  # ── Audio-Share (dmix): lokal/Radio UND Spotify-Speaker teilen die Karte ──
  # (ohne dmix stirbt lokal/Radio nach ~1 s mit 'Device or resource busy')
  if [ -f "$INSTALL_DIR/scripts/audio-share.sh" ]; then
    bash "$INSTALL_DIR/scripts/audio-share.sh" 2>&1 | while IFS= read -r line; do log "$line"; done || warn "audio-share.sh scheiterte — sudo bash scripts/audio-share.sh manuell ausführen"
  fi

  # Display-Rotations-Tool (root-helper + NOPASSWD-sudo für den Benutzer)
  if [ -f "$INSTALL_DIR/scripts/rotate-display.sh" ]; then
    install -m 0755 "$INSTALL_DIR/scripts/rotate-display.sh" /usr/local/bin/librebeatbox-rotate
    printf '%s ALL=(root) NOPASSWD: /usr/local/bin/librebeatbox-rotate\n' "$SERVICE_USER" \
      > /etc/sudoers.d/0-librebeatbox-rotate
    chmod 0440 /etc/sudoers.d/0-librebeatbox-rotate
    if visudo -cf /etc/sudoers.d/0-librebeatbox-rotate > /dev/null 2>&1; then
      log "Systemrotations-Tool bereit (Einstellungen → Bildausgabe)"
    else
      rm -f /etc/sudoers.d/0-librebeatbox-rotate
      warn "Sudoers-Validierung fehlgeschlagen – Rotation-Button ohne Root-Wirkung"
    fi
    # Angeforderte Rotation JETZT anwenden (X-Transform + Touch-Matrix + cmdline-Bereinigung)
    if [ -n "$SYSTEM_ROTATE" ]; then
      if /usr/local/bin/librebeatbox-rotate "$SYSTEM_ROTATE" 2>&1 | tail -2; then
        log "Display-Rotation ${SYSTEM_ROTATE}° gesetzt (X-Transform, rebootfest)"
      else
        warn "Rotations-Tool Fehler — manuell: sudo /usr/local/bin/librebeatbox-rotate ${SYSTEM_ROTATE}"
      fi
    fi
    # Power-Helper (Neustart/Herunterfahren aus den Einstellungen)
    if [ -f "$INSTALL_DIR/scripts/power.sh" ]; then
      install -m 0755 "$INSTALL_DIR/scripts/power.sh" /usr/local/bin/librebeatbox-power
      printf '%s ALL=(root) NOPASSWD: /usr/local/bin/librebeatbox-power\n' "$SERVICE_USER" \
        > /etc/sudoers.d/1-librebeatbox-power
      chmod 0440 /etc/sudoers.d/1-librebeatbox-power
      if visudo -cf /etc/sudoers.d/1-librebeatbox-power > /dev/null 2>&1; then
        log "Power-Helper bereit (Neustart/Herunterfahren in Einstellungen → System)"
      else
        rm -f /etc/sudoers.d/1-librebeatbox-power
        warn "Power-Sudoers-Validierung fehlgeschlagen — Neustart-Button ohne Wirkung"
      fi
    fi
    # Storage-Helper (Netzwerk-Ordner für Musik: SMB/NFS mounten/trennen) + inotify-Limit
    if [ -f "$INSTALL_DIR/scripts/storage.sh" ]; then
      apt-get update -qq >/dev/null 2>&1 || true
      if ! apt-get install -y cifs-utils nfs-common avahi-utils smbclient samba-common-bin > /tmp/lbb-smb-install.log 2>&1; then
        warn "SMB-Pakete: apt fehlgeschlagen — wird in Schritt 10/9 erneut versucht (Log: /tmp/lbb-smb-install.log)"
      fi
      # File-Watcher-Limit (große Musikbibliotheken) — sonst ENOSPC im Watcher
      echo "fs.inotify.max_user_watches=524288" > /etc/sysctl.d/90-librebeatbox.conf
      sysctl -p /etc/sysctl.d/90-librebeatbox.conf >/dev/null 2>&1 || true
      install -m 0755 "$INSTALL_DIR/scripts/storage.sh" /usr/local/bin/librebeatbox-storage
      printf '%s ALL=(root) NOPASSWD: /usr/local/bin/librebeatbox-storage\n' "$SERVICE_USER" \
        > /etc/sudoers.d/2-librebeatbox-storage
      chmod 0440 /etc/sudoers.d/2-librebeatbox-storage
      if visudo -cf /etc/sudoers.d/2-librebeatbox-storage > /dev/null 2>&1; then
        log "Storage-Helper bereit (Netzwerk-Ordner in Einstellungen → Speicher)"
      else
        rm -f /etc/sudoers.d/2-librebeatbox-storage
        warn "Storage-Sudoers-Validierung fehlgeschlagen — Mount-Button ohne Wirkung"
      fi
    fi
    # Update- + WLAN-Helper (Einstellungen → Info/Version  ·  Einstellungen → Netzwerk/WLAN)
    if [ -f "$INSTALL_DIR/scripts/update.sh" ]; then
      install -m 0755 "$INSTALL_DIR/scripts/update.sh" /usr/local/bin/librebeatbox-update
      printf '%s ALL=(root) NOPASSWD: /usr/local/bin/librebeatbox-update
' "$SERVICE_USER" \
        > /etc/sudoers.d/3-librebeatbox-update
      chmod 0440 /etc/sudoers.d/3-librebeatbox-update
      if visudo -cf /etc/sudoers.d/3-librebeatbox-update > /dev/null 2>&1; then
        log "Update-Helper bereit (Einstellungen → Info: neue Version anwenden)"
      else
        rm -f /etc/sudoers.d/3-librebeatbox-update
        warn "Update-Sudoers-Validierung fehlgeschlagen — Update-Button ohne Wirkung"
      fi
    fi
    if [ -f "$INSTALL_DIR/scripts/wifi.sh" ]; then
      apt-get install -y -qq wireless-tools wpasupplicant >/dev/null 2>&1 || true
      install -m 0755 "$INSTALL_DIR/scripts/wifi.sh" /usr/local/bin/librebeatbox-wifi
      printf '%s ALL=(root) NOPASSWD: /usr/local/bin/librebeatbox-wifi
' "$SERVICE_USER" \
        > /etc/sudoers.d/4-librebeatbox-wifi
      chmod 0440 /etc/sudoers.d/4-librebeatbox-wifi
      if visudo -cf /etc/sudoers.d/4-librebeatbox-wifi > /dev/null 2>&1; then
        log "WLAN-Helper bereit (Netzwerk → WLAN-Zugang ändern)"
      else
        rm -f /etc/sudoers.d/4-librebeatbox-wifi
        warn "WLAN-Sudoers-Validierung fehlgeschlagen — WLAN-Wechsel ohne Root-Wirkung"
      fi
    fi
  else
    if [ -n "$SYSTEM_ROTATE" ]; then
      warn "rotate-display.sh nicht gefunden — Rotation übersprungen"
    fi
  fi

  # ── GPIO-Taster (physische Tasten → Player-Aktionen; vor-konfiguriert) ──
  if [ -f "$INSTALL_DIR/scripts/gpio-buttons.py" ]; then
    step "9b/9  GPIO-Taster einrichten"
    if apt-get install -y -qq python3-gpiozero >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
      cat > /etc/systemd/system/librebeatbox-gpio.service <<GPIOUNIT
[Unit]
Description=LibreBeatbox GPIO-Taster
After=network-online.target ${SERVICE_NAME}.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/bin/python3 ${INSTALL_DIR}/scripts/gpio-buttons.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
GPIOUNIT
      systemctl daemon-reload
      systemctl enable librebeatbox-gpio -q 2>/dev/null || true
      systemctl restart librebeatbox-gpio
      sleep 2
      if systemctl is-active --quiet librebeatbox-gpio; then
        log "GPIO-Dienst läuft — vor-konfigurierte Belegung: Einstellungen → GPIO"
      else
        warn "GPIO-Dienst noch nicht aktiv — Log: journalctl -u librebeatbox-gpio -n 20 --no-pager"
      fi
    else
      warn "python3-gpiozero nicht installierbar — GPIO-Taster übersprungen"
    fi
  fi

  # ── Kiosk-Warteschleife: Chromium startet erst, wenn der Server da ist ──
  AUTOSTART="$(eval getent passwd "$SERVICE_USER" | cut -d: -f6)/.config/openbox/autostart"
  if [ -f "$INSTALL_DIR/scripts/kiosk-wait.sh" ] && [ -f "$AUTOSTART" ] && \
     ! grep -q 'librebeatbox-kiosk-wait' "$AUTOSTART"; then
    install -m 0755 "$INSTALL_DIR/scripts/kiosk-wait.sh" /usr/local/bin/librebeatbox-kiosk-wait
    cp "$AUTOSTART" "${AUTOSTART}.bak" 2>/dev/null || true
    # Die Warteschleife VOR der ersten Chromium-Zeile einfügen
    sed -i '/^[[:space:]]*\(chromium\|chromium-browser\)/i /usr/local/bin/librebeatbox-kiosk-wait' "$AUTOSTART"
    log "Kiosk-Warteschleife im Autostart (kein weißer Screen mehr nach Reboot)"
  else
    info "Kiosk-Warteschleife: bereits aktiv oder keine Autostart-Datei"
  fi
else
  info "9/9  systemd-Dienst übersprungen (--no-service)"
fi

# ── 10/9  Systemwerkzeuge FINAL: prüfen + fehlende SELBST reparieren ───────
step "10/9  Werkzeuge prüfen/repair (smbclient · cifs · wmctrl · matchbox · git · node)"
apt-get update -qq >/dev/null 2>&1 || true
check_tool() {
  local TOOL="$1" PKG="$2"
  if command -v "$TOOL" >/dev/null 2>&1; then
    log "$TOOL: bereit ✓"
    return 0
  fi
  warn "$TOOL fehlt — installiere nach …"
  apt-get install -y "$PKG" 2>&1 | tail -2 || true
  if command -v "$TOOL" >/dev/null 2>&1; then
    log "$TOOL: nachinstalliert ✓"
  else
    warn "$TOOL: IMMER NOCH nicht da — bitte einmal manuell: sudo apt-get install -y $PKG"
  fi
}
check_tool git          git
check_tool smbclient    smbclient
check_tool mount.cifs   cifs-utils
check_tool wmctrl       wmctrl
check_tool matchbox-keyboard matchbox-keyboard
command -v node >/dev/null 2>&1 || warn "node fehlt — Installer-Schritt 3 hätte es installieren müssen (Log prüfen)"
if command -v smbclient >/dev/null 2>&1 && command -v mount.cifs >/dev/null 2>&1; then
  log "✓ Netzwerk-Speicher vollständig: Freigaben + Mounts funktionieren"
else
  warn "Netzwerk-Speicher: smbclient/mount.cifs fehlen — Einstellungen → Speicher zeigt klaren Hinweis"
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
if [ "${REBOOT_HINT:-0}" -eq 1 ]; then
  echo -e "\n  ${YELLOW}⚠️  System-Konfiguration geändert – im Laufe des Neustarts aktiviert sie sich.${NC}"
  echo -e "  ${YELLOW}   Danach zeigt der Bildschirm automatisch die LibreBeatbox-UI.${NC}"
fi

# ── Automatischer Reboot (Standard an; --no-reboot verhindert ihn) ──────────
if [ "${AUTO_REBOOT:-0}" -eq 1 ]; then
  echo ""
  echo -e "${YELLOW}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
  echo -e "${YELLOW}  🔁 Automatischer Neustart in 10 Sekunden${NC}"
  echo -e "${YELLOW}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
  echo ""
  echo -e "  Nach dem Neustart zeigt das ${CYAN}Wand-Display${NC} automatisch die LibreBeatbox-UI."
  echo -e "  PC-Steuerung:            ${CYAN}http://${PI_IP:-<PI-IP>}:3007${NC}"
  echo -e "  (Kein Neustart gewünscht? Installateur beim nächsten Mal mit --no-reboot.)"
  echo ""
  for i in $(seq 10 -1 1); do
    echo -ne "  ${i} … 
"
    sleep 1
  done
  echo ""
  log "Gehe neu — bis gleich!"
  sync
  sleep 1
  reboot
fi
echo ""
