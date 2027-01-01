# Basispfade HIER OBEN (der Heilblock am Ende braucht sie auf jeden Fall)
SVC_USER="$(stat -c "%U" /opt/librebeatbox 2>/dev/null || echo oliver)"
CONNECT_CONF="/opt/librebeatbox/data/go-librespot"
#!/bin/bash
# ============================================================================
#  LibreBeatbox Update-Helper (root, via sudoers): Code + SELBSTHILFE
#  Zusätzlich zum Code-Zug stellt er fehlende Komponenten NACH — z. B. den
#  Spotify-Connect-Dienst (go-librespot «LibreBeatbox Speaker»), so dass die
#  Oberfläche alles ohne manuelles Installer-Lauf einrichten kann.
# ============================================================================
set -u
cd /opt/librebeatbox || exit 1
echo "── Update von $(git rev-parse --short HEAD 2>/dev/null || echo '?') …"
git fetch origin 2>&1 | tail -1 || exit 1
LOCAL=$(git rev-parse --short HEAD)
REMOTE=$(git rev-parse --short origin/main)
if [ "$LOCAL" = "$REMOTE" ]; then
  echo "Bereits aktuell ($LOCAL)"
else
  git reset --hard origin/main 2>&1 | tail -1 || exit 1
  echo "── Neuer Stand: $(git rev-parse --short HEAD)"
fi

# ── Komponenten-Nachholgarantie: Spotify Connect (go-librespot) ─────────────
GOLR_VERSION="v0.10.8"
GOLR_BIN="/usr/local/bin/go-librespot"
# ── Anmeldedaten-SCHUTZ: VOR dem go-librespot-Eingriff Backup ──
if [ -f /opt/librebeatbox/scripts/golr-protect.sh ]; then
  bash /opt/librebeatbox/scripts/golr-protect.sh backup || true
fi
NEED_GOLR=0
if [ ! -x "$GOLR_BIN" ]; then NEED_GOLR=1; fi
SHAPE="$(uname -m)"
if [ "$SHAPE" = "aarch64" ]; then
  GOLR_URL="https://github.com/devgianlu/go-librespot/releases/download/${GOLR_VERSION}/go-librespot_linux_arm64.tar.gz"
elif [ "$SHAPE" = "armv7l" ] || [ "$SHAPE" = "armv6l" ]; then
  GOLR_URL="https://github.com/devgianlu/go-librespot/releases/download/${GOLR_VERSION}/go-librespot_linux_armv6_rpi.tar.gz"
else
  GOLR_URL=""
fi
if [ "$NEED_GOLR" -eq 1 ]; then
  if [ -n "$GOLR_URL" ]; then
    echo "── Spotify-Speaker nachinstallieren (go-librespot, $SHAPE) …"
    TMP="$(mktemp -d)"
    if curl -fsSL "$GOLR_URL" -o "$TMP/golr.tar.gz" && tar -C "$TMP" -xzf "$TMP/golr.tar.gz" \
       && [ -n "$(find "$TMP" -type f -name 'go-librespot' | head -1)" ]; then
      install -m 0755 "$(find "$TMP" -type f -name 'go-librespot' | head -1)" "$GOLR_BIN"
      rm -rf "$TMP"
      SVC_USER="$(stat -c '%U' /opt/librebeatbox 2>/dev/null || echo oliver)"
      CONNECT_CONF="/opt/librebeatbox/data/go-librespot"
      mkdir -p "$CONNECT_CONF"
      if [ ! -f "$CONNECT_CONF/config.yml" ]; then
        cat > "$CONNECT_CONF/config.yml" <<GOLRCONF
log_level: info
device_name: "LibreBeatbox Speaker"
device_type: speaker
zeroconf_enabled: true            # Die Spotify-App findet die Box selbst im Netz — sitzung dauert ueber Neustarts
credentials:
  type: device_auth              # Kopplung via spotify.com/pair (Code in der Web-UI)
server:
  enabled: true                  # lokale API :3680 → /auth/code
  port: 3680
volume_normalisation: true    # LAUTHEIT-ANGLEICH: Spotify-Tracker auf ein Zielpegel
normalisation_method: dynamic
metadata:
  enabled: true            # Titel der Wiedergabeliste sichtbar
search:
  enabled: true            # interne Suche (OHNE Web-API-Budget — Charts/Lookups laufen hierüber)
audio_backend: alsa
audio_device: default            # auto: HiFiBerry aktiv → DAC+; sonst Analog/HDMI
bitrate: 160
volume_steps: 100
GOLRCONF
      fi
      chown -R "$SVC_USER:$SVC_USER" "$CONNECT_CONF" 2>/dev/null || chown -R "$SVC_USER" "$CONNECT_CONF"
      # server.port: 3680 GARANTIEREN (fehlt, bindet der Daemon einen Zufallsport)
      if [ -f "$CONNECT_CONF/config.yml" ] && ! grep -q '^  port: 3680' "$CONNECT_CONF/config.yml"; then
        sed -i '/^  enabled: true/a\  port: 3680' "$CONNECT_CONF/config.yml"
      fi

      if [ -f "$CONNECT_CONF/config.yml" ] && grep -q '^device_name:.*LibreBeatbox Speaker' "$CONNECT_CONF/config.yml" && ! grep -q "·" "$CONNECT_CONF/config.yml"; then
        sed -i "s/^device_name:.*/device_name: \"LibreBeatbox Speaker · $(hostname -s)\"/" "$CONNECT_CONF/config.yml"
      fi
      # ── Heil 2.4.10: Metadaten + Suche ERZWINGEN (idempotent, je Lauf) ──
      if [ -f "$CONNECT_CONF/config.yml" ]; then
        grep -q '^metadata:' "$CONNECT_CONF/config.yml" || printf 'metadata:\n  enabled: true\n  context_sweep: true\n  max_tracks: 800\n' >> "$CONNECT_CONF/config.yml"
        grep -q '^search:' "$CONNECT_CONF/config.yml" || printf 'search:\n  enabled: true\n' >> "$CONNECT_CONF/config.yml"
        sed -i '/^metadata:/,/^search:/ s/^  enabled: false/  enabled: true/' "$CONNECT_CONF/config.yml"
        chown -R "$SVC_USER" "$CONNECT_CONF" 2>/dev/null || true
      fi
      if [ ! -f /etc/systemd/system/librebeatbox-connect.service ]; then
        cat > /etc/systemd/system/librebeatbox-connect.service <<GOLRUNIT
[Unit]
Description=LibreBeatbox Spotify Connect (go-librespot, LibreBeatbox Speaker)
After=network-online.target librebeatbox.service
Wants=network-online.target

[Service]
Type=simple
User=${SVC_USER}
SupplementaryGroups=audio
ExecStart=/usr/local/bin/go-librespot --config_dir ${CONNECT_CONF}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
GOLRUNIT
      fi
      systemctl daemon-reload
      systemctl enable librebeatbox-connect -q 2>/dev/null || true

      bash /opt/librebeatbox/scripts/golr-protect.sh restore 2>/dev/null || true
      echo "── Spotify-Speaker installiert ✓ (Kopplung: Web-UI → Einstellungen → Spotify)"
    else
      echo "── go-librespot-Download fehlgeschlagen — übersprungen"
      rm -rf "$TMP"
    fi
  else
    echo "── go-librespot: keine Build für $(uname -m) — übersprungen"
  fi
else
  echo "── Spotify-Speaker: bereits installiert ✓"
fi

# ── Spotify-NORMALEUNG nachtragen (alte Konfigs ohne die Zeilen) ──
GOLR_CONF_EXIST="/opt/librebeatbox/data/go-librespot/config.yml"
if [ -f "$GOLR_CONF_EXIST" ] && ! grep -q '^volume_normalisation' "$GOLR_CONF_EXIST"; then
  sed -i '/^audio_backend:/i volume_normalisation: true\nnormalisation_method: dynamic\n' "$GOLR_CONF_EXIST"
  bash /opt/librebeatbox/scripts/golr-protect.sh restore 2>/dev/null || true
  systemctl restart librebeatbox-connect 2>/dev/null || true
  bash /opt/librebeatbox/scripts/golr-protect.sh restore 2>/dev/null || true
  echo "── Spotify-Lautstärke-Normalisierung aktiviert ✓"
fi

systemctl restart librebeatbox

# ═══════════════════════════════════════════════════════════════════════
# CONNECT-UNIT GARANTIERT SAUBER (oberste Ebene — die install.sh-Fassung
# hatte einen Inline-Kommentar HINTER dem ExecStart: systemd übergibt ihn
# ALS ARGUMENTE — go-librespot las „sonst" als Override → Endlos-Dienstcrash)
# ═══════════════════════════════════════════════════════════════════════
if [ -f /usr/local/bin/go-librespot ] && [ -f /etc/systemd/system/librebeatbox-connect.service ]; then
  if grep -q '#.*sonst' /etc/systemd/system/librebeatbox-connect.service 2>/dev/null; then
    log "🔧 Connect-Unit heilen (Inline-Kommentar-Gift entfernen)"
  fi
  cat > /etc/systemd/system/librebeatbox-connect.service <<GOLRUNIT
[Unit]
Description=LibreBeatbox Spotify Connect (go-librespot, LibreBeatbox Speaker)
After=network-online.target librebeatbox.service
Wants=network-online.target

[Service]
Type=simple
User=${SVC_USER}
SupplementaryGroups=audio
ExecStart=/usr/local/bin/go-librespot --config_dir ${CONNECT_CONF}
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
GOLRUNIT
  systemctl daemon-reload
  systemctl restart librebeatbox-connect 2>/dev/null || true
fi
# ── Anmeldedaten-Schutz: nach allen Neustarts Selbstwiederherstellung falls state.json weg/leer ──
if [ -f /opt/librebeatbox/scripts/golr-protect.sh ]; then
  bash /opt/librebeatbox/scripts/golr-protect.sh backup    || true
fi

# ── Audio-Share (dmix) garantieren: lokal/Radio UND Spotify-Speaker teilen die Karte ──
# (ohne dmix stirbt lokal/Radio nach ~1 s mit 'Device or resource busy')
if [ -f /opt/librebeatbox/scripts/audio-share.sh ]; then
  bash /opt/librebeatbox/scripts/audio-share.sh 2>&1 | sed 's/^/  /'
fi
if [ -f /opt/librebeatbox/scripts/golr-protect.sh ]; then
  bash /opt/librebeatbox/scripts/golr-protect.sh restore   || true
fi

# ── Helfer-Kopien aktualisieren (war sonst vom letzten INSTALLER-Stand) ─────
# am Ende ausgeführt — der gerade laufende Prozess wird dadurch nicht verändert.
install -m 0755 /opt/librebeatbox/scripts/update.sh /usr/local/bin/librebeatbox-update 2>/dev/null || true
install -m 0755 /opt/librebeatbox/scripts/power.sh  /usr/local/bin/librebeatbox-power  2>/dev/null || true
install -m 0755 /opt/librebeatbox/scripts/wifi.sh   /usr/local/bin/librebeatbox-wifi   2>/dev/null || true
install -m 0755 /opt/librebeatbox/scripts/audio-share.sh /usr/local/bin/librebeatbox-audio-share 2>/dev/null || true

# ── BOOT-LOGO installieren (jedes Update — oberste Ebene, nicht mehr im Spotify-Zweig) ──
install -m 0755 /opt/librebeatbox/scripts/boot-logo.sh /usr/local/bin/librebeatbox-bootlogo 2>/dev/null || true
mkdir -p /usr/local/lib/librebeatbox 2>/dev/null || true
install -m 0644 /opt/librebeatbox/public/boot-logo.raw565 /usr/local/lib/librebeatbox/boot-logo.raw565 2>/dev/null || true
install -m 0644 /opt/librebeatbox/public/boot-logo.bmp /usr/local/lib/librebeatbox/boot-logo.bmp 2>/dev/null || true
install -m 0644 /opt/librebeatbox/public/boot-logo.png /usr/local/lib/librebeatbox/boot-logo.png 2>/dev/null || true
cp /opt/librebeatbox/scripts/boot-logo.service /etc/systemd/system/librebeatbox-bootlogo.service 2>/dev/null || true
systemctl daemon-reload 2>/dev/null || true
systemctl enable librebeatbox-bootlogo -q 2>/dev/null || true
if [ -f /boot/firmware/cmdline.txt ] && ! grep -q 'loglevel=' /boot/firmware/cmdline.txt; then
  sed -i 's/$/ quiet loglevel=3 systemd.show_status=auto/' /boot/firmware/cmdline.txt
fi

echo "UPDATE OK"
