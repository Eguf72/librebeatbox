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

# --lab: Bedienungs-Test ohne Ton-Gerät → stiller Kernel-Loopback (snd-aloop)
LAB=0
for a in "$@"; do [ "$a" = "--lab" ] && LAB=1; done

command -v aplay >/dev/null || { echo "❌ aplay fehlt (alsa-utils) — bitte nachinstallieren"; exit 1; }

probe() { aplay -D "$1" -t raw -f "$2" -c 2 -r "$3" -d 1 /dev/zero >/dev/null 2>&1; }

echo "── Karten:"; cat /proc/asound/cards 2>/dev/null || echo "(keine)"
echo "── aplay -l:"; aplay -l 2>&1 | head -8
echo "── Wer hält gerade /dev/snd?:"; fuser -v /dev/snd/pcm* 2>&1 || echo "(niemand)"

# ── Kartensuche: NUR Karten anspielen, die RAW wirklich nehmen (ENONET-Schutz):
# Reihenfolge: HiFiBerry/DAC zuerst, dann alle anderen (vc4hdmi mit angeschlossenem HDMI zählt)
HIFI=""
for c in $(awk '{print $1}' /proc/asound/cards 2>/dev/null); do
  id=$(cat "/proc/asound/card$c/id" 2>/dev/null || true)
  case "$id" in *[Hh]i[Ff]i*|[Dd][Aa][Cc]*) HIFI="$c"; break;; esac
done
ORDER=""
[ -n "${HIFI:-}" ] && ORDER="$HIFI "
ORDER="${ORDER}$(awk '{print $1}' /proc/asound/cards 2>/dev/null)"
CARD=""
CARD_ID=""
echo "── Kartenscan (RAW 48k/44.1k, nach KARTENNAME statt Nummer — Nummern tauschen sich bei Boot):"
for c in $ORDER; do
  [ -d "/proc/asound/card$c/pcm0p" ] || continue
  id=$(cat "/proc/asound/card$c/id" 2>/dev/null || echo "?")
  if probe "hw:$id,0" S16_LE 48000 || probe "hw:$id,0" S16_LE 44100; then
    echo "   ✓ Karte $c ($id) — NIMMTON ✓"
    CARD="$c"; CARD_ID="$id"; break
  else
    echo "   ✗ Karte $c ($id) verweigert ($id: HDMI-Sink fehlt? DSI trägt keinen Ton?)"
  fi
done

# ── Labor-Modus (--lab): ohne echtes Ton-Gerät still testen — snd-aloop laden + persistieren
if [ -z "${CARD:-}" ] && [ "$LAB" = "1" ]; then
  echo "── Labor-Modus: stiller ALSA-Loopback (snd-aloop) laden …"
  if modprobe snd-aloop 2>/dev/null; then
    echo 'snd-aloop' > /etc/modules-load.d/00-librebeatbox-loop.conf   # überlebt Neustarts
    sleep 1
    for c in $(awk '{print $1}' /proc/asound/cards 2>/dev/null); do
      id=$(cat "/proc/asound/card$c/id" 2>/dev/null || echo "?")
      case "$id" in
        *Lo[o]pback*)
          if probe "hw:$id,0" S16_LE 48000 || probe "hw:$id,0" S16_LE 44100; then
            echo "   ✓ Loopback-Karte $c ($id) übernimmt (stiller Betrieb — Bedienung voll testbar)"
            CARD="$c"; CARD_ID="$id"
          fi ;;
      esac
      if [ -n "${CARD:-}" ]; then break; fi
    done
  else
    echo "   ✗ snd-aloop-Modul fehlt im Kernel"
  fi
fi

# fallback: erste Karte der Liste (falls Scan leer blieb)
[ -n "${CARD:-}" ] || CARD=$(head -1 /proc/asound/cards 2>/dev/null | grep -oE '[0-9]+' | head -1 || true)
[ -n "${CARD:-}" ] || CARD=0
[ -n "${CARD_ID:-}" ] || CARD_ID=$(cat "/proc/asound/card${CARD}/id" 2>/dev/null || echo "${CARD}")
DEV="hw:${CARD_ID},0"
echo "→ Ziel-Gerät (NAME-basiert, boot-stabil): $DEV"

# ── Diagnose 1: öffnet die Karte überhaupt RAW? (unabhängig von dmix)
# ── go-librespot MUSS über default (dmix) laufen — ein RAW-Gerät bricht das Teilen
if [ -f "$GOLR_YML" ] && grep -q '^audio_device:' "$GOLR_YML" && ! grep -q '^audio_device:[[:space:]]*default' "$GOLR_YML"; then
  sed -i 's|^audio_device:.*|audio_device: default|' "$GOLR_YML"
  echo "→ go-librespot audio_device auf 'default' umgestellt"
fi

CTL_CARD=$(head -1 /proc/asound/cards 2>/dev/null | grep -oE '[0-9]+' | head -1 || true)
[ -n "${CTL_CARD:-}" ] || CTL_CARD=0    # Mischer-Kontrolle NICHT auf eine Loopback-Karte legen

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
    card "$CARD_ID"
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

srv_restart() { systemctl restart "$1" 2>/dev/null && echo "✅ $1 neu gestartet" || echo "⚠️ $1-Neustart fehl"; }

# ── Anmeldedaten-SCHUTZ: vor Neustarts sichern, danach Selbstwiederherstellung
PROT="$(cd "$(dirname "$0")" && pwd)/golr-protect.sh"
bash "$PROT" backup 2>/dev/null || true

# Wurde der dmix-Verbund von der Box schon MAL benutzt? Dann löst ALSA das
# Gerätereferat bei jedem Öffnen frisch auf → KEIN Speaker-Neustart nötig
# (Neustarts sind exakt das Fenster, in dem Anmeldedaten kippen).
HAD_DMX=0
[ -f "$CONF" ] && grep -q lbmix "$CONF" && HAD_DMX=1

foreign_backup
echo "── Spotify-Speaker frisch (NUR bei Ersteinrichtung; danach löst ALSA die Geräte selbst neu auf):"
if [ "$HAD_DMX" = "1" ]; then
  echo "ℹ️  Speaker-Dienst bleibt UNBERÜHRT (Anmeldedaten-Schutz)"
  systemctl is-active --quiet librebeatbox-connect || srv_restart librebeatbox-connect
  sleep 1
else
  srv_restart librebeatbox-connect
  sleep 4
fi
bash "$PROT" restore 2>/dev/null || true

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
  if grep -qi "524\|ENONET" <<< "$(aplay -D "$DEV" -t raw -f S16_LE -c 2 -r 48000 -d 1 /dev/zero 2>&1)"; then
    echo "🔴 -ENONET: an diesem Ton-Ausgang hängt KEIN Gerät (HDMI ohne Monitor/DSI-Display)."
    echo "   → Ton-Ziel anschließen: HDMI-Monitor, USB-Audio-Stick oder analog (Klinke) einrichten,"
    echo "     DANN dieses Script erneut ausführen. Auf 'Klinke' (bcm2835): /boot/firmware/config.txt Zeile 'dtparam=audio=on'"
    echo "   💡 Nur die BEDIENUNG testen (ohne Ton)?  sudo bash scripts/audio-share.sh --lab"
  fi
  echo "   journalctl -u librebeatbox-connect -n 15 --no-pager"
  exit 1
fi

echo "── Musikserver neu (lokale Player öffnen default → dmix):"
srv_restart librebeatbox

bash "$PROT" restore 2>/dev/null || true

echo
echo "👉 Jetzt am Display: Titel + Radiosender antippen — sie sollen DURCHLAUFEN,"
echo "   parallel bleibt der Spotify-Speaker als Connect-Gerät erhalten."
echo "   Radio-Fehler stehen in: /tmp/librebeatbox-radio-stream.log"
