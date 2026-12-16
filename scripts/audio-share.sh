#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════
# LibreBeatbox — Audio-Share (dmix) · SELBST-TUNEND
# erlaubt lokal/mpg123/ffplay UND den Spotify-Speaker (go-librespot) ZUGLEICH
# auf die Soundkarte. Das Script TESTET mehrere dmix-Konfigurationen mit einem
# echten 1-s-Probeton und schreibt die erste klingende Variante nach
# /etc/asound.conf. Scheitert alles, druckt es die RAW-Diagnose zum Schicken.
#   Ausführen:   sudo bash scripts/audio-share.sh
# ════════════════════════════════════════════════════════════════════════
set -uo pipefail
[ "$(id -u)" -eq 0 ] || { echo "❌ mit sudo ausführen: sudo bash scripts/audio-share.sh"; exit 1; }

CONF=/etc/asound.conf
IPC_KEY=2261785
GOLR_YML=/opt/librebeatbox/data/go-librespot/config.yml
MARK="# LibreBeatbox audio-share"

command -v aplay >/dev/null || { echo "❌ aplay fehlt (alsa-utils) — bitte nachinstallieren"; exit 1; }

probe() { aplay -D "$1" -t raw -f "$2" -c 2 -r "$3" -d 1 /dev/zero >/dev/null 2>&1; }

echo "── Karten:"; cat /proc/asound/cards 2>/dev/null || echo "(keine)"
echo "── aplay -l:"; aplay -l 2>&1 | head -8
echo "── Wer hält gerade /dev/snd?:"; fuser -v /dev/snd/pcm* 2>&1 || echo "(niemand)"

# Karte finden: HiFiBerry/DAC bevorzugen, sonst die erste Karte
CARD=$(awk '/[Hh]i[Ff]i[Bb]erry|hi[f]i-[d]ac|[Dd][Aa][Cc]\+/ {print $1; exit}' /proc/asound/cards 2>/dev/null || true)
[ -n "${CARD:-}" ] || CARD=$(head -1 /proc/asound/cards 2>/dev/null | grep -oE '[0-9]+' | head -1 || true)
[ -n "${CARD:-}" ] || CARD=0
DEV="hw:${CARD},0"
echo "→ Ziel-Gerät: $DEV"

# ── Diagnose 1: öffnet die Karte überhaupt RAW? (unabhängig von dmix)
echo "── RAW-Probe $DEV (S16_LE 48k / 44.1k):"
for r in 48000 44100; do
  if probe "$DEV" S16_LE "$r"; then echo "   ✓ RAW $r S16_LE OK"; else echo "   ✗ RAW $r S16_LE schlägt fehl (siehe /proc/asound/constraints)"; fi
done
cat "/proc/asound/card${CARD}/pcm0p/sub0/constraints" 2>/dev/null | head -12 || true

# ── go-librespot MUSS über default (dmix) laufen — ein RAW-Gerät bricht das Teilen
if [ -f "$GOLR_YML" ] && grep -q '^audio_device:' "$GOLR_YML" && ! grep -q '^audio_device:[[:space:]]*default' "$GOLR_YML"; then
  sed -i 's|^audio_device:.*|audio_device: default|' "$GOLR_YML"
  echo "→ go-librespot audio_device auf 'default' umgestellt"
fi

write_conf() {  # $1=rate $2=format — klingende Variante wird final
  cat > "$CONF" << EOF_CONF
$MARK (auto-getestet: rate $1 / format $2)
# plug resampelt automatisch auf die dmix-Rate → alle Player teilen sich die Karte.
pcm.!default {
    type plug
    slave.pcm "lbmix"
}
pcm.lbmix {
    type dmix
    ipc_key $IPC_KEY
    ipc_perm 0666
    slave {
        pcm "$DEV"
        rate $1
        format $2
    }
}
ctl.!default {
    type hw
    card $CARD
}
EOF_CONF
  chmod 644 "$CONF"
}

foreign_backup() {  # fremde asound.conf NICHT anfassen ohne Backup; dann trotzdem weiter (Appliance)
  if [ -f "$CONF" ] && ! grep -q "$MARK" "$CONF"; then
    cp "$CONF" "${CONF}.lb-backup-$(date +%Y%m%d-%H%M%S)"
    echo "ℹ️  $CONF war FREMD — Sicherungskopie gelegt (${CONF}.lb-backup-*), dann überschrieben."
  fi
}

clean_ipc() {  # veraltete ALSA-SHM/Sems NUR vom eigenen Schlüssel
  KEY_HEX=$(printf '0x%08x' "$IPC_KEY")
  for s in $(ipcs -s 2>/dev/null | awk -v k="$IPC_KEY" -v h="$KEY_HEX" 'NR>2 && ($1==k || $1==h) {print $2}'); do
      ipcrm -s "$s" 2>/dev/null || true
  done
  for m in $(ipcs -m 2>/dev/null | awk -v k="$IPC_KEY" -v h="$KEY_HEX" 'NR>2 && ($1==k || $1==h) {print $2}'); do
      ipcrm -m "$m" 2>/dev/null || true
  done
}

srv_restart() { systemctl restart "$1" 2>/dev/null && echo "✅ $1 neu gestartet" || echo "⚠️ $1-Neustart fehl"; }

foreign_backup
echo "── Spotify-Speaker frisch (default → dmix):"
srv_restart librebeatbox-connect
sleep 4

# ── KASKADE: jede Kombination TESTEN, die erste klingende gewinnt
# (vc4-HDMI ist oft nur 48 kHz glücklich; ohne Zwangs-Periode/Buffer lässt man ALSA verhandeln)
WIN=""
for c in "48000 S16_LE" "44100 S16_LE" "48000 S24_LE" "44100 S24_LE" "48000 S32_LE" "44100 S32_LE"; do
  set -- $c
  write_conf "$1" "$2"
  if probe "plug:lbmix" "$2" "$1"; then
    WIN="$c"; echo "✅ KLINGT: dmix mit rate $1 / format $2"; break
  else
    echo "   … rate $1 / format $2 klingt nicht — nächste Variante"
    clean_ipc
  fi
done

if [ -z "$WIN" ]; then
  echo "❌ KEINE dmix-Variante klingt — Diagnose zum Schicken:"
  echo "   aplay -D $DEV -t raw -f S16_LE -c 2 -r 48000 -d 1 /dev/zero"
  aplay -D "$DEV" -t raw -f S16_LE -c 2 -r 48000 -d 1 /dev/zero 2>&1 | head -4
  echo "   journalctl -u librebeatbox-connect -n 15 --no-pager"
  exit 1
fi

echo "── Musikserver neu (lokale Player öffnen default → dmix):"
srv_restart librebeatbox

echo
echo "👉 Jetzt am Display: Titel + Radiosender antippen — sie sollen DURCHLAUFEN,"
echo "   parallel bleibt der Spotify-Speaker als Connect-Gerät erhalten."
echo "   Radio-Fehler stehen in: /tmp/librebeatbox-radio-stream.log"
