#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════
#  LibreBeatbox – Display drehen v4.2 (X-Transform, vc4-bewährt)
#  Aufruf: /usr/local/bin/librebeatbox-rotate <0|90|180|270|info>
#
#  1. SOFORT: xrandr --transform-Matrix (funktioniert zuverlässig
#     mit vc4/KMS – der Plane-Flip via rotate= wird ignoriert und
#     xrandr --rotate wird abgelehnt; Touch folgt korrekt)
#  2. DAUERHAFT: Transform-Block im openbox-Autostart (jeder X-Start)
#  3. BEST-EFFORT: cmdline/panel_orientation-Token für die Zukunft
#
#  Ausgabe: KEY=VALUE-Zeilen (CONN, DRIVER, ACTIVE_ROT, SAVED_ROT,
#           AUTOSTART, XROT, IMMEDIATE, MSG)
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

# AKTIVE Kernel-Rotation (/proc/cmdline – Wahrheit nach Reboot)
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
AUTOSTART=0
if [ -f "$AS_FILE" ] && grep -q '# LibreBeatbox-Rotation beginn' "$AS_FILE"; then
  AUTOSTART=1
fi
echo "AUTOSTART=$AUTOSTART"

if [ "$ANGLE" = "info" ]; then
  echo "MSG=info ok"
  exit 0
fi

case "$ANGLE" in
  0|90|180|270) ;;
  *) echo "MSG=ungültiger Winkel"; exit 1 ;;
esac

XAUTH=""
for U in "$TARGET_USER" oliver pi root; do
  [ -f "/home/$U/.Xauthority" ] && XAUTH="/home/$U/.Xauthority" && break
done

run_xr() {
  # Bewiesener Weg zuerst: als Ziel-Benutzer mit DISPLAY=:0
  if [ -n "$TARGET_USER" ] && su -s /bin/sh "$TARGET_USER" -c "DISPLAY=:0 xrandr $*" >/dev/null 2>&1; then return 0; fi
  if [ -n "$XAUTH" ] && DISPLAY=":0" XAUTHORITY="$XAUTH" xrandr "$@" >/dev/null 2>&1; then return 0; fi
  DISPLAY=":0" xrandr "$@" >/dev/null 2>&1 && return 0
  return 1
}

# Aktuell wirksame X-Transform-Matrix (für Doppel-Drehung-Schutz)
current_x_transform() {
  run_xr --verbose 2>/dev/null | awk -v c="$CONN" \
    'index($0, c" connected")==1 {f=1; next} f && /Transform:/{getline; gsub(/^[[:space:]]*/,""); print; exit}'
}

# ══════════ SOFORT: X-Transform anwenden ══════════
IMMEDIATE=0
XROT=none
# Doppel-Drehung-Schutz: ist der Ziel-Zustinand im X schon aktiv?
T_NOW=$(current_x_transform)
ALREADY=0
case "$ANGLE" in
  180) echo "$T_NOW" | grep -qE '^-1' && ALREADY=1 ;;
  90)  echo "$T_NOW" | grep -qE '^0[ ,]-1' && ALREADY=1 ;;
  270) echo "$T_NOW" | grep -qE '^0[ ,]+1' && ALREADY=1 ;;
  0)   echo "$T_NOW" | grep -qE '^1[ ,]' && ALREADY=1 ;;
esac

RDIM=$(run_xr --query 2>/dev/null | grep "^${CONN} connected" | grep -oE '[0-9]+x[0-9]+' | head -1)
if [ "$ALREADY" = "1" ]; then
  XROT=transform
elif [ -n "$RDIM" ]; then
  W=$(( ${RDIM%%x*} - 1 ))
  HRAW=${RDIM#*x}
  H=$(( ${HRAW%%+*} - 1 ))
  case "$ANGLE" in
    180) MAT="-1,0,${W},0,-1,${H},0,0,1" ;;
    90)  MAT="0,-1,${H},1,0,0,0,0,1" ;;
    270) MAT="0,1,0,-1,0,${W},0,0,1" ;;
    0)   MAT="1,0,0,0,1,0,0,0,1" ;;
  esac
  if run_xr --output "$CONN" --transform "$MAT"; then
    XROT=transform
    IMMEDIATE=1
  fi
fi
echo "XROT=$XROT"
echo "IMMEDIATE=$IMMEDIATE"

# ══════════ DAUERHAFT: Block in den openbox-Autostart ══════════
mkdir -p "$OB_DIR"
[ -f "$AS_FILE" ] || touch "$AS_FILE"
awk 'BEGIN{skip=0}
     /^# LibreBeatbox-Rotation beginn/ {skip=1; next}
     /^# LibreBeatbox-Rotation end/    {skip=0; next}
     skip==0 {print}' "$AS_FILE" > "${AS_FILE}.tmp" && mv "${AS_FILE}.tmp" "$AS_FILE"

if [ "$ANGLE" != "0" ]; then
  cat >> "$AS_FILE" <<EOF
# LibreBeatbox-Rotation beginn (${ANGLE}°)
if command -v xrandr >/dev/null 2>&1 && xrandr --query 2>/dev/null | grep -q "^${CONN} connected"; then
  RDIM=\$(xrandr --query 2>/dev/null | grep "^${CONN} connected" | grep -oE "[0-9]+x[0-9]+" | head -1)
  echo "Rotations-Snippet RDIM=\$RDIM ANGLE=${ANGLE}" >> /tmp/librebeatbox-rotation.log
  ANGLE_ROT=${ANGLE}
  if [ -n "\$RDIM" ]; then
    W=\$(( \${RDIM%%x*} - 1 ))
    H=\$(( \${RDIM##*x} - 1 ))
    case "\$ANGLE_ROT" in
      90)  xrandr --output ${CONN} --transform "0,-1,\$H,1,0,0,0,0,1" >/dev/null 2>&1 & ;;
      180) xrandr --output ${CONN} --transform "-1,0,\$W,0,-1,\$H,0,0,1" >/dev/null 2>&1 & ;;
      270) xrandr --output ${CONN} --transform "0,1,0,-1,0,\$W,0,0,1" >/dev/null 2>&1 & ;;
    esac
  fi
fi
# LibreBeatbox-Rotation end
EOF
fi
[ -n "$TARGET_USER" ] && chown "$TARGET_USER" "$AS_FILE" 2>/dev/null
AUTOSTART=$([ "$ANGLE" != "0" ] && echo 1 || echo 0)
echo "AUTOSTART=$AUTOSTART"

# ══════════ BEST-EFFORT: cmdline/panel_orientation ══════════
if [ "$DRIVER" = "LEGACY" ]; then
  if grep -qE '^[#]?\s*display_rotate=' "$CFG_FILE"; then
    sed -i.bak -E "s/^[#]?\s*display_rotate=[0-9]*/display_rotate=${LEG:-0}/" "$CFG_FILE"
    rm -f "$CFG_FILE.bak"
  else
    printf '\ndisplay_rotate=%s\n' "${LEG:-0}" >> "$CFG_FILE"
  fi
  echo "MSG=Legacy-Rotation ${ANGLE}° gespeichert – Neustart nötig (sudo reboot)"
elif echo "$CONN" | grep -q '^DSI'; then
  # VC4 + DSI: rotate= hat OHNE Modus-Angabe KEINE Wirkung; mit Modus-
  # Angabe wirkt der Plane-Flip (getestet) – wir setzen ihn zusätzlich
  # zu der laufenden X-Transform (doppelt hält besser, beide identisch)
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

  # Touch-Invertierung passend zum Bild (180° = invx,invy)
  if grep -qE '^dtoverlay=vc4-kms-dsi-7inch' "$CFG_FILE" 2>/dev/null; then
    case "$ANGLE" in
      180)
        if ! grep -qE '^dtoverlay=vc4-kms-dsi-7inch.*invx' "$CFG_FILE"; then
          sed -i.bak 's/^dtoverlay=vc4-kms-dsi-7inch$/dtoverlay=vc4-kms-dsi-7inch,invx,invy/' "$CFG_FILE"
          rm -f "$CFG_FILE.bak"
        fi
        ;;
      0)
        if grep -qE '^dtoverlay=vc4-kms-dsi-7inch,invx,invy' "$CFG_FILE"; then
          sed -i.bak 's/^dtoverlay=vc4-kms-dsi-7inch,invx,invy$/dtoverlay=vc4-kms-dsi-7inch/' "$CFG_FILE"
          rm -f "$CFG_FILE.bak"
        fi
        ;;
    esac
  fi
else
  # HDMI & Co: rotate= direkt im video-Token
  LINE_C=$(printf '%s' "$LINE" | sed -E "s/[ ]*video=${CONN}:[^ ]*//g")
  LINE_C=$(printf '%s' "$LINE_C" | sed -E 's/[ ]{2,}/ /g; s/,$//')
  if [ "$ANGLE" != "0" ]; then
    TOKEN="video=${CONN}:rotate=${ANGLE}"
    LINE_C=$(printf '%s %s' "$LINE_C" "$TOKEN")
  fi
  printf '%s\n' "$LINE_C" > "$CMD_FILE"
  chmod 0644 "$CMD_FILE" 2>/dev/null || true
fi

if [ "$ALREADY" = "1" ]; then
  echo "MSG=${ANGLE}° waren bereits aktiv – Autostart/cmdline bestätigt (keine Doppel-Drehung)"
elif [ "$IMMEDIATE" = "1" ]; then
  echo "MSG=Rotation ${ANGLE}° SOFORT aktiv (X-Transform) und bootfest (Autostart)"
else
  echo "MSG=Rotation ${ANGLE}° bootfest im Autostart eingetragen – beim nächsten Start aktiv"
fi
