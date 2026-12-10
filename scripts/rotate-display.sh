#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════
#  LibreBeatbox – Display-Bildausgabe drehen (Framebuffer/KMS v2)
#  Aufruf via NOPASSWD-sudo: /usr/local/bin/librebeatbox-rotate <0|90|180|270|info>
#
#  Strategie je Konnektor & Treiber (das ist der Unterschied zu v1):
#   - KMS + DSI-Panel  → video=DSI-1:panel_orientation=<orient>
#     (rotate= wird vom vc4-DSI-Treiber oft ignoriert!)
#   - KMS + HDMI       → video=HDMI-X:rotate=<deg>
#   - LEGACY-Treiber   → config.txt: display_rotate=<0|1|2|3>
#
#  Ausgabe (KEY=VALUE-Zeilen, maschinenlesbar):
#   CONN, DRIVER, ACTIVE_ROT (aus /proc/cmdline = NACH Reboot wirksam),
#   SAVED_ROT (in Datei gespeichert), IMMEDIATE, MSG
# ═══════════════════════════════════════════════════════════════
ANGLE="$1"
CMD_FILE="/boot/firmware/cmdline.txt"
[ -f "$CMD_FILE" ] || CMD_FILE="/boot/cmdline.txt"
CFG_FILE="/boot/firmware/config.txt"
[ -f "$CFG_FILE" ] || CFG_FILE="/boot/config.txt"
if [ ! -f "$CMD_FILE" ]; then
  echo "MSG=cmdline.txt nicht gefunden"
  exit 1
fi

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
  CONN=$(printf '%s' "$LINE" | grep -oE 'video=[A-Za-z0-9-]+:[^ ]*(rotate=[0-9]+|panel_orientation=)' | grep -oE 'video=[A-Za-z0-9-]+' | head -1 | sed 's/video=//')
fi
[ -z "$CONN" ] && CONN=$(detect_conn)
[ -z "$CONN" ] && CONN="DSI-1"
echo "CONN=$CONN"

# Treiber erkennen
DRIVER="KMS"
if [ -f "$CFG_FILE" ] && ! grep -Eq '(dtoverlay=[^#]*kms|dtoverlay=[^#]*v3d)' "$CFG_FILE" 2>/dev/null; then
  DRIVER="LEGACY"
fi
echo "DRIVER=$DRIVER"

# AKTUELL im Kernel aktive Rotation (/proc/cmdline – Wahrheit nach Reboot)
ACTIVE=0
PROC=$(cat /proc/cmdline 2>/dev/null)
A=$(printf '%s' "$PROC" | grep -oE 'rotate=[0-9]+' | grep -oE '[0-9]+' | head -1)
if [ -z "$A" ]; then
  case "$(printf '%s' "$PROC" | grep -oE 'panel_orientation=[a-z_]+' | head -1)" in
    *upside_down*)    A=180 ;;
    *left_side_up*)   A=90 ;;
    *right_side_up*)  A=270 ;;
    *normal*)         A=0 ;;
  esac
fi
ACTIVE=${A:-0}
echo "ACTIVE_ROT=$ACTIVE"

# In Datei gespeicherte Rotation (kommende nach Reboot)
SAVED=0
if [ "$DRIVER" = "LEGACY" ]; then
  S=$(grep -oE 'display_rotate=[0-9]' "$CFG_FILE" 2>/dev/null | grep -oE '[0-9]' | head -1)
  case "$S" in
    1) SAVED=90 ;; 2) SAVED=180 ;; 3) SAVED=270 ;; *) SAVED=0 ;;
  esac
else
  S=$(printf '%s' "$LINE" | grep -oE 'rotate=[0-9]+' | grep -oE '[0-9]+' | head -1)
  if [ -z "$S" ]; then
    case "$(printf '%s' "$LINE" | grep -oE 'panel_orientation=[a-z_]+' | head -1)" in
      *upside_down*)    S=180 ;;
      *left_side_up*)   S=90 ;;
      *right_side_up*)  S=270 ;;
      *normal*)         S=0 ;;
    esac
  fi
  SAVED=${S:-0}
fi
echo "SAVED_ROT=$SAVED"

if [ "$ANGLE" = "info" ]; then
  echo "MSG=info ok"
  exit 0
fi

case "$ANGLE" in
  0)   K=0   ORIENT="normal"       LEG=0 ;;
  90)  K=90  ORIENT="left_side_up"   LEG=1 ;;
  180) K=180 ORIENT="upside_down"    LEG=2 ;;
  270) K=270 ORIENT="right_side_up"  LEG=3 ;;
  *) echo "MSG=ungültiger Winkel"; exit 1 ;;
esac

# ── Anwendung ──
IMMEDIATE=0
if [ "$DRIVER" = "LEGACY" ]; then
  # config.txt: display_rotate (idempotent)
  if grep -qE '^[#]?\s*display_rotate=' "$CFG_FILE"; then
    sed -i -E "s/^[#]?\s*display_rotate=[0-9]+/display_rotate=${LEG}/" "$CFG_FILE"
  else
    printf '\ndisplay_rotate=%s\n' "$LEG" >> "$CFG_FILE"
  fi
  echo "SAVED_OK=1"
  echo "MSG=Legacy-Rotation ${ANGLE}° gespeichert – Neustart nötig (sudo reboot)"
else
  # KMS: Alte Rotation-Tokens ENTFERNEN (rotate= auch für DSI wirkungslos)
  LINE=$(printf '%s' "$LINE" | sed -E '
    s/[ ]*video=[^ ]*(rotate=[0-9]+|panel_orientation=)[^ ]*//g;
    s/[ ]*,?panel_orientation=[a-z_]+//g;
    s/[ ]{2,}/ /g;
    s/,([ ]|$)/\1/g;
    s/,$//
  ')

  if [ "$ORIENT" = "normal" ]; then
    # 0°: kein Token nötig – alte Token wurden entfernt, fertig
    printf '%s\n' "$LINE" > "$CMD_FILE"
    chmod 0644 "$CMD_FILE" 2>/dev/null || true
    echo "SAVED_OK=1"
    echo "IMMEDIATE=0"
    echo "MSG=Rotation zurückgesetzt (0°) – Neustart nötig (sudo reboot)"
  else
    if [ "$CONN" = "DSI-1" ] || [ "${CONN:0:3}" = "DSI" ]; then
      TOKEN="video=${CONN}:panel_orientation=${ORIENT}"
    else
      TOKEN="video=${CONN}:rotate=${K}"
    fi
    LINE=$(printf '%s %s' "$LINE" "$TOKEN")
    printf '%s\n' "$LINE" > "$CMD_FILE"
    chmod 0644 "$CMD_FILE" 2>/dev/null || true
    echo "SAVED_OK=1"
  fi

  # Sofortversuch über xrandr (X11); vc4-DSI lehnt Rotation meist ab
  TARGET_USER="${SUDO_USER:-}"
  XAUTH=""
  for U in "$TARGET_USER" oliver pi; do
    if [ -f "/home/$U/.Xauthority" ]; then XAUTH="/home/$U/.Xauthority"; break; fi
  done
  if [ -n "$XAUTH" ] && command -v xrandr >/dev/null 2>&1; then
    if DISPLAY=:0 XAUTHORITY="$XAUTH" xrandr --output "$CONN" --rotate "$ROT" >/dev/null 2>&1; then
      IMMEDIATE=1
    fi
  fi
  echo "IMMEDIATE=$IMMEDIATE"
  if [ "$IMMEDIATE" = "1" ]; then
    echo "MSG=Systemrotation ${ANGLE}° SOFORT angewendet (xrandr)"
  elif [ -n "$SAVED_OK" ]; then
    echo "MSG=Systemrotation ${ANGLE}° gespeichert – Neustart nötig (sudo reboot)"
  fi
fi
