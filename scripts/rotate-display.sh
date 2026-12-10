#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════
#  LibreBeatbox – Display-Bildausgabe drehen (Framebuffer/KMS)
#  Aufruf via NOPASSWD-sudo:  /usr/local/bin/librebeatbox-rotate <0|90|180|270|info>
#
#  Macht:
#   1. Erkennt angeschlossenen Videokonnektor (DSI-1 bevorzugt, sonst HDMI)
#   2. Schreibt video=<CONN>:rotate=<deg> in /boot/firmware/cmdline.txt
#      (idempotent: alte Rotation-Tokens werden ersetzt, doppelt gesäubert)
#   3. Versucht SOFORT-Rotation via xrandr (X11); bei Erfolg IMMEDIATE=1,
#      sonst Neustart nötig
#  Ausgabe: KEY=VALUE-Zeilen (maschinenlesbar für die API)
# ═══════════════════════════════════════════════════════════════
ANGLE="$1"
CMD_FILE="/boot/firmware/cmdline.txt"
[ -f "$CMD_FILE" ] || CMD_FILE="/boot/cmdline.txt"
if [ ! -f "$CMD_FILE" ]; then
  echo "MSG=cmdline.txt nicht gefunden"
  exit 1
fi

# cmdline komplett einlesen (Datei ist meist eine Zeile, manchmal ohne \n am Ende)
LINE=$(tr '\r\n' '  ' < "$CMD_FILE" | sed 's/[[:space:]]*$//')

# Konnektor bestimmen: angeschlossene anzeigen, DSI bevorzugt, dann HDMI
detect_conn() {
  local d name status best="" any=""
  for d in /sys/class/drm/card*-*; do
    [ -e "$d" ] || continue
    status=$(cat "$d/status" 2>/dev/null)
    [ "$status" = "connected" ] || continue
    name=$(basename "$d")
    name=${name#card[0-9]*-}
    any=${any:-$name}
    case "$name" in
      DSI-*) echo "$name"; return 0 ;;
      HDMI-*) best=${best:-$name} ;;
    esac
  done
  [ -n "$best" ] && echo "$best" || echo "$any"
}

CONN=""
if [ "$ANGLE" != "info" ]; then
  CONN=$(printf '%s' "$LINE" | grep -oE 'video=[A-Za-z0-9-]+:[^ ]*rotate=[0-9]+' | grep -oE 'video=[A-Za-z0-9-]+' | head -1 | sed 's/video=//')
fi
[ -z "$CONN" ] && CONN=$(detect_conn)
[ -z "$CONN" ] && CONN="DSI-1"
echo "CONN=$CONN"

if [ "$ANGLE" = "info" ]; then
  CUR=$(printf '%s' "$LINE" | grep -oE 'rotate=[0-9]+' | grep -oE '[0-9]+' | head -1)
  echo "ROTATE_CURRENT=${CUR:-0}"
  echo "MSG=info ok"
  exit 0
fi

case "$ANGLE" in
  0)   ROT="normal";   K=0   ORIENT="normal" ;;
  90)  ROT="right";    K=90  ORIENT="left_side_up" ;;
  180) ROT="inverted"; K=180 ORIENT="upside_down" ;;
  270) ROT="left";     K=270 ORIENT="right_side_up" ;;
  *) echo "MSG=ungültiger Winkel"; exit 1 ;;
esac

# Alte Rotation-Tokens & Waisenfragmente entfernen (auch kaputte von Hand-Edits)
LINE=$(printf '%s' "$LINE" | sed -E '
  s/[ ]*video=[^ ]*(rotate=[0-9]+|panel_orientation=)[^ ]*//g;
  s/[ ]*,?panel_orientation=[a-z_]+//g;
  s/[ ]{2,}/ /g;
  s/,([ ]|$)/\1/g;
  s/,$//
')

# Neues Token anhängen (rotate= + panel_orientation als robuster Zusatz)
TOKEN="video=${CONN}:rotate=${K},panel_orientation=${ORIENT}"
LINE=$(printf '%s %s' "$LINE" "$TOKEN")
printf '%s\n' "$LINE" > "$CMD_FILE"
chmod 0644 "$CMD_FILE" 2>/dev/null || true
echo "CMDLINE_OK=1"

# Sofort-Versuch über xrandr (X-Session des Benutzers)
IMMEDIATE=0
TARGET_USER="${SUDO_USER:-}"
XAUTH=""
for U in "$TARGET_USER" oliver pi; do
  if [ -f "/home/$U/.Xauthority" ]; then XAUTH="/home/$U/.Xauthority"; break; fi
done
if command -v xrandr >/dev/null 2>&1 && [ -n "$XAUTH" ]; then
  if DISPLAY=:0 XAUTHORITY="$XAUTH" xrandr --output "$CONN" --rotate "$ROT" >/dev/null 2>&1; then
    IMMEDIATE=1
  fi
fi
echo "IMMEDIATE=$IMMEDIATE"
if [ "$IMMEDIATE" = "1" ]; then
  echo "MSG=Systemrotation ${ANGLE}° SOFORT angewendet (xrandr)"
else
  echo "MSG=Systemrotation ${ANGLE}° gespeichert – Neustart nötig (sudo reboot)"
fi
