#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════
# LibreBeatbox — Audio-Share (dmix)
# erlaubt lokal/mpg123/ffplay UND den Spotify-Speaker (go-librespot) ZUGLEICH
# auf die Soundkarte. Ohne das hält der erste Spieler die Karte exklusiv und
# der zweite stirbt nach ~1 s mit „Device or resource busy“.
#   Ausführen:   sudo bash scripts/audio-share.sh
#   Idempotent:  schreibt /etc/asound.conf NUR, wenn sie noch nicht existiert.
#   Test danach: Titel am Display antippen → soll durchlaufen (kein „nichts
#                mehr angewählt“ nach 1 s). Radio: Stream-Fehler stehen in
#                /tmp/librebeatbox-radio-stream.log
# ════════════════════════════════════════════════════════════════════════
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "❌ mit sudo ausführen: sudo bash scripts/audio-share.sh"; exit 1; }

CONF=/etc/asound.conf

# Karte finden: HiFiBerry/DAC bevorzugen, sonst die erste Karte
CARD=$(awk '/[Hh]i[Ff]i[Bb]erry|hi[f]i-[d]ac|[Dd][Aa][Cc]\+/ {print $1; exit}' /proc/asound/cards 2>/dev/null || true)
if [ -z "${CARD:-}" ]; then
  CARD=$(head -1 /proc/asound/cards 2>/dev/null | grep -oE '[0-9]+' | head -1 || true)
fi
[ -n "${CARD:-}" ] || CARD=0
echo "🎚️  verwende Soundkarte: hw:CARD=$CARD,0"

if [ -f "$CONF" ]; then
  echo "ℹ️  $CONF existiert bereits — nichts überschrieben."
  if ! grep -q lbmix "$CONF"; then
    echo "⚠️  bestehende asound.conf hat kein lbmix (dmix) — prüfe sie von Hand, wenn das Problem bleibt."
  fi
  exit 0
fi

cat > "$CONF" << EOF_CONF
# LibreBeatbox audio-share (erzeugt von scripts/audio-share.sh)
# plug resampelt automatisch auf die feste dmix-Rate → alle Player teilen sich die Karte.
pcm.!default {
    type plug
    slave.pcm "lbmix"
}
pcm.lbmix {
    type dmix
    ipc_key 2261785        # einzigartiger Schlüssel für das dmix-SHM
    ipc_perm 0666          # alle Dienste-Benutzer dürfen zugreifen
    slave {
        pcm "hw:CARD=$CARD,0"
        rate 44100         # Spotify-OGG-Native-Rate → Spotify ohne Resampling
        format S16_LE
        period_time 0
        period_size 1024
        buffer_size 8192
    }
}
ctl.!default {
    type hw
    card $CARD
}
EOF_CONF

chmod 644 "$CONF"
echo "✅ $CONF geschrieben (dmix)."

# Dienste neu lassen — go-librespot (default → lbmix) und Server neu öffnen
if systemctl list-unit-files 2>/dev/null | grep -q librebeatbox-connect; then
  systemctl restart librebeatbox-connect 2>/dev/null && echo "✅ Spotify-Speaker neu gestartet" || echo "⚠️ librebeatbox-connect-Neustart schlug fehl"
fi
systemctl restart librebeatbox 2>/dev/null && echo "✅ librebeatbox neu gestartet" || echo "⚠️ librebeatbox-Neustart schlug fehl"

echo
echo "👉 Danach: Titel + Radiosender antippen — sie sollen jetzt DURCHLAUFEN,"
echo "   während der Spotify-Speaker dauerhaft als Connect-Gerät bleibt."
echo "   Bei Radio-Fehlern: cat /tmp/librebeatbox-radio-stream.log"
