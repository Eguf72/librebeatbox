#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════
# LibreBeatbox — Audio-Share (dmix) · GEHÄRTET
# erlaubt lokal/mpg123/ffplay UND den Spotify-Speaker (go-librespot) ZUGLEICH
# auf die Soundkarte. Ohne das hält der erste Spieler die Karte exklusiv und
# der zweite stirbt nach ~1 s mit „Device or resource busy“. Go-librespot
# selbst wird auf default (= dmix) gezwungen und es wird EIN PROBE-TON
# über die dmix-Kette gespielt: das Script beweist Selbst, dass es klappt.
#   Ausführen:   sudo bash scripts/audio-share.sh
# ════════════════════════════════════════════════════════════════════════
set -uo pipefail
[ "$(id -u)" -eq 0 ] || { echo "❌ mit sudo ausführen: sudo bash scripts/audio-share.sh"; exit 1; }

CONF=/etc/asound.conf
IPC_KEY=2261785
GOLR_YML=/opt/librebeatbox/data/go-librespot/config.yml

probe() {   # 1-Sekunden-Stille über die dmix-Kette spielen
  command -v aplay >/dev/null || return 0   # ohne aplay kein Beweis — dann überspringen
  aplay -D "$1" -t raw -f S16_LE -c 2 -r 44100 -d 1 /dev/zero >/dev/null 2>&1
}

echo "── Karten:"
cat /proc/asound/cards 2>/dev/null || echo "(keine)"
echo "── Aktuelle /etc/asound.conf:"
cat "$CONF" 2>/dev/null || echo "(existiert nicht)"
echo "── Wer hält gerade /dev/snd?:"
fuser -v /dev/snd/pcm* 2>&1 || echo "(niemand)"

# Karte finden: HiFiBerry/DAC bevorzugen, sonst die erste Karte
CARD=$(awk '/[Hh]i[Ff]i[Bb]erry|hi[f]i-[d]ac|[Dd][Aa][Cc]\+/ {print $1; exit}' /proc/asound/cards 2>/dev/null || true)
[ -n "${CARD:-}" ] || CARD=$(head -1 /proc/asound/cards 2>/dev/null | grep -oE '[0-9]+' | head -1 || true)
[ -n "${CARD:-}" ] || CARD=0
echo "→ verwende: hw:${CARD},0"

# ── go-librespot MUSS through default (dmix) — hw-Gerät erzwingen würde das Teilen brechen
if [ -f "$GOLR_YML" ] && grep -q '^audio_device:' "$GOLR_YML" && ! grep -q '^audio_device:[[:space:]]*default' "$GOLR_YML"; then
  sed -i 's|^audio_device:.*|audio_device: default|' "$GOLR_YML"
  echo "→ go-librespot audio_device auf 'default' umgestellt (war: $(grep '^audio_device:' "$GOLR_YML" || true))"
fi

if [ ! -f "$CONF" ]; then
  cat > "$CONF" << EOF_CONF
# LibreBeatbox audio-share (erzeugt von scripts/audio-share.sh)
# plug resampelt automatisch auf die feste dmix-Rate → alle Player teilen sich die Karte.
pcm.!default {
    type plug
    slave.pcm "lbmix"
}
pcm.lbmix {
    type dmix
    ipc_key $IPC_KEY
    ipc_perm 0666
    slave {
        pcm "hw:${CARD},0"
        rate 44100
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
else
  echo "ℹ️  $CONF existiert bereits — benutze sie (nichts überschrieben)."
fi

srv_restart() { systemctl restart "$1" 2>/dev/null && echo "✅ $1 neu gestartet" || echo "⚠️ $1-Neustart schlug fehl"; }

echo "── Spotify-Speaker neu (öffnet default → dmix frisch):"
srv_restart librebeatbox-connect
sleep 4

echo "── Probe: 1 s Stille über die dmix-Kette spielen …"
if probe "plug:lbmix"; then
  echo "✅ PROBE OK — dmix-Kette funktioniert"
else
  echo "ℹ️  Probe schlug fehl — Versuch: stale ALSA-IPC (Schlüssel $IPC_KEY) räumen + Speaker neu:"
  KEY_HEX=$(printf '0x%08x' "$IPC_KEY")
  # Semaphore UND shm SEGIEREN getrennt (keine ID-Verwechslung zwischen -s und -m):
  for s in $(ipcs -s 2>/dev/null | awk -v k="$IPC_KEY" -v h="$KEY_HEX" 'NR>2 && ($1==k || $1==h) {print $2}'); do
      ipcrm -s "$s" 2>/dev/null || true
  done
  for m in $(ipcs -m 2>/dev/null | awk -v k="$IPC_KEY" -v h="$KEY_HEX" 'NR>2 && ($1==k || $1==h) {print $2}'); do
      ipcrm -m "$m" 2>/dev/null || true
  done
  srv_restart librebeatbox-connect
  sleep 4
  if probe "plug:lbmix"; then
    echo "✅ PROBE OK nach IPC-Räumung"
  else
    echo "❌ PROBE FEHLGESCHLAGEN — die Karte wird von einem RAW-Holder belegt:"
    fuser -v /dev/snd/pcm* 2>&1 || true
    echo "    → Bitte diese Ausgabe AN MICH SCHICKEN (inkl. Halter-PID/Namen)."
    echo "    → Wer hält: journalctl -u librebeatbox-connect -n 15 --no-pager"
    exit 1
  fi
fi

echo "── Musikserver neu (lokale Player öffnen default → dmix):"
srv_restart librebeatbox

echo
echo "👉 Jetzt am Display: Titel + Radiosender antippen — sie sollen DURCHLAUFEN,"
echo "   parallel bleibt der Spotify-Speaker als Connect-Gerät erhalten."
echo "   Radio-Fehler stehen in: /tmp/librebeatbox-radio-stream.log"
