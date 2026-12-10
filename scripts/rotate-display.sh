#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════
#  LibreBeatbox – Display drehen v4 (VC4-Plane-Flip mit Mode-Token)
#  Aufruf: /usr/local/bin/librebeatbox-rotate <0|90|180|270|info>
#
#  1. SOFORT: xrandr --transform (funzt mit vc4/KMS, auch wenn --rotate
#     abgelehnt wird – Touch folgt der Transformation korrekt)
#  2. DAUERHAFT: Block im openbox-Autostart (jeder X-Start wendet an)
#  3. BEST-EFFORT: cmdline-Token (rotate/panel_orientation)
#
#  Ausgabe: KEY=VALUE-Zeilen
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
  CONN=$(printf '%s' "$LINE" | grep -oE 'video=[A-Za-z0-9-]+:[^ ]*(rotate=[0-9]*|panel_orientation=)' | grep -oE 'video=[A-Za-z0-9-]+' | head -1 | sed 's/video=//')
fi
[ -z "$CONN" ] && CONN=$(detect_conn)
[ -z "$CONN" ] && CONN="DSI-1"
echo "CONN=$CONN"

DRIVER="KMS"
if [ -f "$CFG_FILE" ] && ! grep -Eq '(dtoverlay=[^#]*kms|dtoverlay=[^#]*v3d)' "$CFG_FILE" 2>/dev/null; then
  DRIVER="LEGACY"
fi
echo "DRIVER=$DRIVER"

TARGET_USER="${SUDO_USER:-}"
USER_HOME=""
for U in "$TARGET_USER" oliver pi; do
  if [ -d "/home/$U" ]; then USER_HOME="/home/$U"; break; fi
done
[ -z "$USER_HOME" ] && USER_HOME="${HOME:-/home/oliver}"

# AKTIVE Kernel-Rotation (/proc/cmdline)
ACTIVE=0
PROC=$(cat /proc/cmdline 2>/dev/null)
A=$(printf '%s' "$PROC" | grep -oE 'rotate=[0-9]*' | grep -oE '[0-9]+' | head -1)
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

# GESPEICHERTE Rotation (Datei)
SAVED="$ANGLE"
if [ "$ANGLE" = "info" ]; then
  SAVED=0
  if [ "$DRIVER" = "LEGACY" ]; then
    S=$(grep -oE 'display_rotate=[0-9]' "$CFG_FILE" 2>/dev/null | grep -oE '[0-9]' | head -1)
    case "$S" in
      1) SAVED=90 ;; 2) SAVED=180 ;; 3) SAVED=270 ;;
    esac
  else
    S=$(printf '%s' "$LINE" | grep -oE 'rotate=[0-9]*' | grep -oE '[0-9]+' | head -1)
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
fi
echo "SAVED_ROT=$SAVED"

OB_DIR="${USER_HOME}/.config/openbox"
AS_FILE="${OB_DIR}/autostart"
AUTO_START=0
if [ -f "$AS_FILE" ] && grep -q '# LibreBeatbox-Rotation beginn' "$AS_FILE"; then
  AUTO_START=1
fi
echo "AUTOSTART=$AUTO_START"

if [ "$ANGLE" = "info" ]; then
  echo "MSG=info ok"
  exit 0
fi

case "$ANGLE" in
  0|90|180|270) ROT="inverted" ;;
  *) echo "MSG=ungültiger Winkel"; exit 1 ;;
esac
# xrandr --rotate-Name je Winkel
case "$ANGLE" in
  0)   XROT_NAME="normal" ;;
  90)  XROT_NAME="right" ;;
  180) XROT_NAME="inverted" ;;
  270) XROT_NAME="left" ;;
esac

# ══════ 1/2) DAUERHAFT (Korrekt-Token; Sofort-X-Transform wird von vc4 nicht unterstützt) ══════
# vc4-Doku (6by9): rotate= wirkt als Plane-Flip NUR mit Modus-Angabe:
#   video=DSI-1:800x480@60,rotate=180
# Touch dreht mit: dtoverlay=vc4-kms-dsi-7inch,invx,invy (config.txt)

OB_DIR="${USER_HOME}/.config/openbox"
AS_FILE="${OB_DIR}/autostart"
# Veralteten (zerrissenen) X-Transform-Block entfernen, falls vorhanden
if [ -f "$AS_FILE" ]; then
  awk 'BEGIN{skip=0}
       /^# LibreBeatbox-Rotation beginn/ {skip=1; next}
       /^# LibreBeatbox-Rotation end/    {skip=0; next}
       skip==0 {print}' "$AS_FILE" > "${AS_FILE}.tmp" && mv "${AS_FILE}.tmp" "$AS_FILE"
fi

# ══════ 2) BEST-EFFORT / KORREKT: cmdline + config.txt ══════
if [ "$DRIVER" = "LEGACY" ]; then
  # Legacy: display_rotate (0/1/2/3) idempotent in config.txt
  if grep -qE '^[#]?\s*display_rotate=' "$CFG_FILE"; then
    sed -i.bak -E "s/^[#]?\s*display_rotate=[0-9]*/display_rotate=${LEG}/" "$CFG_FILE"
    rm -f "$CFG_FILE.bak"
  else
    printf '\ndisplay_rotate=%s\n' "$LEG" >> "$CFG_FILE"
  fi
  echo "SAVED_OK=1"
  echo "IMMEDIATE=0"
  echo "MSG=Legacy-Rotation ${ANGLE}° gespeichert – Neustart nötig (sudo reboot)"
elif echo "$CONN" | grep -q '^DSI'; then
  # VC4 + DSI: Mode-Token MIT Auflösung (sonst wird rotate ignoriert!)
  # Strip: ALLE Tokens des Konnektors (auch leere Mode-Tokens)
  LINE_C=$(printf '%s' "$LINE" | sed -E "s/[ ]*video=${CONN}:[^ ]*//g")
  LINE_C=$(printf '%s' "$LINE_C" | sed -E 's/[ ]{2,}/ /g; s/,$//')
  if [ "$ANGLE" = "0" ]; then
    TOKEN="video=${CONN}:800x480@60"
  else
    TOKEN="video=${CONN}:800x480@60,rotate=$ANGLE"
  fi
  LINE_C=$(printf '%s %s' "$LINE_C" "$TOKEN")
  printf '%s\n' "$LINE_C" > "$CMD_FILE"
  chmod 0644 "$CMD_FILE" 2>/dev/null || true

  # Touch-Invertierung passend drehen (180° = invx,invy)
  if grep -qE '^dtoverlay=vc4-kms-dsi-7inch' "$CFG_FILE" 2>/dev/null; then
    case "$ANGLE" in
      180)
        if ! grep -qE '^dtoverlay=vc4-kms-dsi-7inch.*invx' "$CFG_FILE"; then
          sed -i.bak 's/^dtoverlay=vc4-kms-dsi-7inch$/dtoverlay=vc4-kms-dsi-7inch,invx,invy/' "$CFG_FILE"
          rm -f "$CFG_FILE.bak"
        fi
        ;;
      0)
        sed -i.bak 's/^\(dtoverlay=vc4-kms-dsi-7inch\),invx,invy/\1/' "$CFG_FILE"
          rm -f "$CFG_FILE.bak"
        ;;
      # 90/270: swapxy-Varianten (experimental)
      90)
        sed -i 's/^dtoverlay=vc4-kms-dsi-7inch$/dtoverlay=vc4-kms-dsi-7inch,swapxy/' "$CFG_FILE" 2>/dev/null || true
        ;;
    esac
  fi

  echo "SAVED_OK=1"
  echo "IMMEDIATE=0"
  echo "MSG=Plane-Flip ${ANGLE}° gespeichert (cmdline video ${TOKEN#*=}) – Neustart nötig (sudo reboot)"
else
  # HDMI & Co: rotate= direkt im video-Token
  # Strip: ALLE Tokens des Konnektors (auch leere Mode-Tokens)
  LINE_C=$(printf '%s' "$LINE" | sed -E "s/[ ]*video=${CONN}:[^ ]*//g")
  LINE_C=$(printf '%s' "$LINE_C" | sed -E 's/[ ]{2,}/ /g; s/,$//')
  if [ "$ANGLE" = "0" ]; then
    :
  else
    TOKEN="video=${CONN}:rotate=${ANGLE}"
    LINE_C=$(printf '%s %s' "$LINE_C" "$TOKEN")
  fi
  printf '%s\n' "$LINE_C" > "$CMD_FILE"
  chmod 0644 "$CMD_FILE" 2>/dev/null || true
  echo "SAVED_OK=1"
  echo "IMMEDIATE=0"
  echo "MSG=Rotation ${ANGLE}° gespeichert – Neustart nötig (sudo reboot)"
fi
