#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════
#  LibreBeatbox – Display drehen v3 (X11-Transform, treiberunabhängig)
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
  CONN=$(printf '%s' "$LINE" | grep -oE 'video=[A-Za-z0-9-]+:[^ ]*(rotate=[0-9]+|panel_orientation=)' | grep -oE 'video=[A-Za-z0-9-]+' | head -1 | sed 's/video=//')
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

# ══════ 1) SOFORT-Aktivierung ══════
# X-Verbindung: Xauthority vom laufenden Xserver-Process, Display aus Sockets
XA=""
for PROC_FILE in /proc/[0-9]*/cmdline; do
  ARGS=$(tr '\0' ' ' < "$PROC_FILE" 2>/dev/null)
  case "$ARGS" in
    *"/usr/bin/X"*|*" Xorg "*) 
      AUTH=$(printf '%s' "$ARGS" | grep -oE '\-auth [^ ]+' | cut -d' ' -f2 | head -1)
      [ -n "$AUTH" ] && [ -e "$AUTH" ] && XA="$AUTH" && break ;;
  esac
done
DISPLAY_NUM=""
for s in /tmp/.X11-unix/X*; do [ -e "$s" ] && DISPLAY_NUM="${s##*X}" && break; done
[ -n "$DISPLAY_NUM" ] && D=":$DISPLAY_NUM" || D=":0"

run_x() {
  if [ -n "$XA" ]; then
    if env DISPLAY="$D" XAUTHORITY="$XA" xrandr "$@" >/dev/null 2>&1; then return 0; fi
    if env DISPLAY="$D" xrandr "$@" >/dev/null 2>&1; then return 0; fi
  fi
  if env DISPLAY="$D" xrandr "$@" >/dev/null 2>&1; then return 0; fi
  if [ -n "$TARGET_USER" ]; then
    if su -s /bin/sh "$TARGET_USER" -c "DISPLAY=$D xrandr $* 2>/dev/null" >/dev/null 2>&1; then return 0; fi
  fi
  return 1
}

XROT=none
IMMEDIATE=0
if command -v xrandr >/dev/null 2>&1; then
  DIM=$(run_x --query 2>/dev/null | grep "^${CONN} connected" | grep -oE '[0-9]+x[0-9]+' | head -1)
  W=${DIM%x*}; H=${DIM#*x}
  if [ -n "$W" ] && [ -n "$H" ]; then
    W_=$((W - 1)); H_=$((H - 1))
    case "$ANGLE" in
      180) MAT="-1,0,${W_},0,-1,${H_},0,0,1" ;;
      90)  MAT="0,-1,${H_},1,0,0,0,0,1" ;;
      270) MAT="0,1,0,-1,0,${W_},0,0,1" ;;
      0)   MAT="1,0,0,0,1,0,0,0,1" ;;
    esac
    run_x --output "$CONN" --rotate "$XROT_NAME"
    if run_x --output "$CONN" --transform "$MAT"; then
      XROT=transform
      IMMEDIATE=1
    fi
  fi
fi
echo "XROT=$XROT"
echo "IMMEDIATE=$IMMEDIATE"

# ══════ 2) DAUERHAFT: Autostart-Block ══════
mkdir -p "${OB_DIR}"
[ -f "$AS_FILE" ] || touch "$AS_FILE"
# Alten Block entfernen
awk 'BEGIN{skip=0}
     /^# LibreBeatbox-Rotation beginn/ {skip=1; next}
     /^# LibreBeatbox-Rotation end/    {skip=0; next}
     skip==0 {print}' "$AS_FILE" > "${AS_FILE}.tmp" && mv "${AS_FILE}.tmp" "$AS_FILE"

if [ "$ANGLE" != "0" ]; then
  {
    echo "# LibreBeatbox-Rotation beginn (${ANGLE}°)"
    echo "if command -v xrandr >/dev/null 2>&1 && xrandr --query 2>/dev/null | grep -q \"^${CONN} connected\"; then"
    echo "  DIM=\$(xrandr --query 2>/dev/null | grep \"^${CONN} connected\" | grep -oE '[0-9]+x[0-9]+' | head -1)"
    echo "  W=\${DIM%x*}; H=\${DIM#*x}"
    echo "  H=\${H%%+*}"
    echo "  W=\$((W - 1)); H=\$((H - 1))"
    case "$ANGLE" in
      180) echo "  xrandr --output ${CONN} --transform '-1,0,\${W},0,-1,\${H},0,0,1' >/dev/null 2>&1 &" ;;
      90)  echo "  xrandr --output ${CONN} --transform '0,-1,\${H},1,0,0,0,0,1' >/dev/null 2>&1 &" ;;
      270) echo "  xrandr --output ${CONN} --transform '0,1,0,-1,0,\${W},0,0,1' >/dev/null 2>&1 &" ;;
    esac
    echo "fi"
    echo "# LibreBeatbox-Rotation end"
  } >> "$AS_FILE"
fi
chown "${TARGET_USER}:${TARGET_USER}" "$AS_FILE" 2>/dev/null

# ══════ 3) BEST-EFFORT: cmdline-Token ══════
LINE_C=$(printf '%s' "$LINE" | sed -E '
  s/[ ]*video=[^ ]*(rotate=[0-9]+|panel_orientation=)[^ ]*//g;
  s/[ ]*,?panel_orientation=[a-z_]+//g;
  s/[ ]{2,}/ /g;
  s/,([ ]|$)/\1/g;
  s/,$//
')
if [ "$ANGLE" != "0" ]; then
  case "$CONN" in
    DSI*) TOKEN="video=${CONN}:panel_orientation=upside_down" ;;
    *)    TOKEN="video=${CONN}:rotate=${ANGLE}=" ;;
  esac
  case "$ANGLE" in
    90)  TOKEN="video=${CONN}:panel_orientation=left_side_up" ;;
    270) TOKEN="video=${CONN}:panel_orientation=right_side_up" ;;
    180) TOKEN="video=${CONN}:panel_orientation=upside_down" ;;
  esac
  LINE_C=$(printf '%s %s' "$LINE_C" "$TOKEN")
fi
printf '%s\n' "$LINE_C" > "$CMD_FILE"
chmod 0644 "$CMD_FILE" 2>/dev/null || true

if [ "$IMMEDIATE" = "1" ]; then
  echo "MSG=Rotation ${ANGLE}° SOFORT angewendet (X-Transform)"
else
  echo "MSG=Rotation ${ANGLE}° persistent im Autostart – beim nächsten Start (oder sudo reboot) aktiv"
fi
