#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════
#  LibreBeatbox – Display drehen v4.7
#  Aufruf: /usr/local/bin/librebeatbox-rotate <0|90|180|270|info>
#
#  DSI-Panel: Drehung via X-Transform (im Kiosk-Kontext bewiesen) –
#  sofort + bootfest im Autostart; Touch via libinput CalibrationMatrix
#  (gleicher Snippet-Block). KEIN rotate= für DSI (vc4 ignoriert es /
#  Doppel-Flip-Gefahr).
#  HDMI: rotate= im video-Token. LEGACY: display_rotate in config.txt.
#
#  Ausgabe: KEY=VALUE-Zeilen
# ═══════════════════════════════════════════════════════════════
ANGLE="$1"
CMD_FILE="/boot/firmware/cmdline.txt"
[ -f "$CMD_FILE" ] || CMD_FILE="/boot/cmdline.txt"
CFG_FILE="/boot/firmware/config.txt"
[ -f "$CFG_FILE" ] || CFG_FILE="/boot/config.txt"
[ -f "$CMD_FILE" ] || { echo "MSG=cmdline.txt nicht gefunden"; exit 1; }

LINE=$(tr '\r\n' '  ' < "$CMD_FILE" | sed 's/[[:space:]]*$//')
LOGF="${USER_HOME:-/home/oliver}/librebeatbox-rotation.log"

TARGET_USER="${SUDO_USER:-}"
USER_HOME=""
for U in "$TARGET_USER" oliver pi; do
  [ -d "/home/$U" ] && USER_HOME="/home/$U" && break
done
[ -z "$USER_HOME" ] && USER_HOME="${HOME:-/home/oliver}"
[ -d "$USER_HOME" ] || USER_HOME="/home/$TARGET_USER"
OB_DIR="${USER_HOME}/.config/openbox"
AS_FILE="${OB_DIR}/autostart"
LOGF="${USER_HOME}/librebeatbox-rotation.log"

# X-Verbindung: als Ziel-Benutzer (bewiesener Weg: DISPLAY=:0, ohne Xauth-Zauber)
run_as_user() {
  if [ -n "$TARGET_USER" ]; then
    su -s /bin/sh "$TARGET_USER" -c "DISPLAY=:0 $*" >/dev/null 2>&1 && return 0
  fi
  DISPLAY=":0" "$@" >/dev/null 2>&1 && return 0
  return 1
}

detect_conn() {
  local d name status best="" any=""
  for d in /sys/class/drm/card*-*; do
    [ -e "$d" ] || continue
    status=$(cat "$d/status" 2>/dev/null)
    [ "$status" = "connected" ] || continue
    name=$(basename "$d"); name=${name#card[0-9]*-}
    any=${any:-$name}
    case "$name" in DSI-*) echo "$name"; return 0 ;; HDMI-*) best=${best:-$name} ;; esac
  done
  [ -n "$best" ] && echo "$best" || echo "$any"
}

CONN=""
if [ "$ANGLE" != "info" ]; then
  CONN=$(printf '%s' "$LINE" | grep -oE 'video=[A-Za-z0-9-]+:[^ ]*' | grep -oE 'video=[A-Za-z0-9-]+' | head -1 | sed 's/video=//')
fi
[ -z "$CONN" ] && CONN=$(detect_conn)
[ -z "$CONN" ] && CONN="DSI-1"
echo "CONN=$CONN"

DRIVER="KMS"
if [ -f "$CFG_FILE" ] && ! grep -Eq '(dtoverlay=[^#]*kms|dtoverlay=[^#]*v3d)' "$CFG_FILE" 2>/dev/null; then
  DRIVER="LEGACY"
fi
echo "DRIVER=$DRIVER"

# AKTIV: Kernel-Rotation (/proc/cmdline) ODER X-Transform (xrandr --verbose)
ACTIVE=0
PROC=$(cat /proc/cmdline 2>/dev/null)
A=$(printf '%s' "$PROC" | grep -oE 'rotate=[0-9]+' | grep -oE '[0-9]+' | head -1)
[ -z "$A" ] && case "$(printf '%s' "$PROC" | grep -oE 'panel_orientation=[a-z_]+' | head -1)" in
  *upside_down*)    A=180 ;;
  *left_side_up*)   A=90 ;;
  *right_side_up*)  A=270 ;;
esac
ACTIVE=${A:-0}
if [ "$ACTIVE" = "0" ]; then
  T=$(run_as_user "xrandr --verbose" 2>/dev/null | awk -v c="$CONN" '
    index($0, c" connected")==1 {f=1; next}
    f && /Transform:/ {getline; gsub(/^[[:space:]]*/,""); print; exit}')
  case "$T" in
    -1*) ACTIVE=180 ;;
    0,-*) ACTIVE=90 ;;
    0,1*) ACTIVE=270 ;;
  esac
  case "$T" in
    -1,) ACTIVE=180 ;;
    "0,-1,"*) ACTIVE=90 ;;
    "0,1,"*)  ACTIVE=270 ;;
  esac
fi
echo "ACTIVE_ROT=$ACTIVE"

# GESPEICHERT: Autostart-Marker (DSI) / Datei (HDMI, LEGACY)
SAVED="$ANGLE"
if [ "$ANGLE" = "info" ]; then
  SAVED=0
  if grep -q 'LibreBeatbox-Rotation beginn' "$AS_FILE" 2>/dev/null; then
    S=$(sed -n 's/.*beginn (\([0-9]*\)°).*/\1/p' "$AS_FILE" | head -1)
    [ -n "$S" ] && SAVED="$S"
  else
    if [ "$DRIVER" = "LEGACY" ]; then
      S=$(grep -oE 'display_rotate=[0-9]' "$CFG_FILE" 2>/dev/null | grep -oE '[0-9]' | head -1)
      case "$S" in 1) SAVED=90 ;; 2) SAVED=180 ;; 3) SAVED=270 ;; *) SAVED=0 ;; esac
    else
      S=$(printf '%s' "$LINE" | grep -oE 'rotate=[0-9]+' | grep -oE '[0-9]+' | head -1)
      [ -n "$S" ] && SAVED="$S"
    fi
  fi
fi
echo "SAVED_ROT=$SAVED"

# AUTOSTART-Block vorhanden?
AUTOSTART=0
grep -q "LibreBeatbox-Rotation beginn" "$AS_FILE" 2>/dev/null && AUTOSTART=1
echo "AUTOSTART=$AUTOSTART"

if [ "$ANGLE" = "info" ]; then
  echo "MSG=info ok"
  exit 0
fi

case "$ANGLE" in
  0|90|180|270) ;;
  *) echo "MSG=ungültiger Winkel"; exit 1 ;;
esac

# ══════ DSI (vc4): Autostart-Block (Transform + Touch-Matrix) und sofort-Anwendung ══════
if echo "$CONN" | grep -q '^DSI'; then
  DIM=$(su -s /bin/sh "$TARGET_USER" -c "DISPLAY=:0 xrandr --query 2>/dev/null" 2>/dev/null | grep "^${CONN} connected" | grep -oE '[0-9]+x[0-9]+' | head -1)
  W=$(( ${DIM%%x*} - 1 ))
  H=$(( ${DIM#*x} - 1 ))
  case "$ANGLE" in
    180) MAT="-1,0,${W},0,-1,${H},0,0,1" ;;
    90)  MAT="0,-1,${H},1,0,0,0,0,1" ;;
    270) MAT="0,1,0,-1,0,${W},0,0,1" ;;
    0)   MAT="1,0,0,0,1,0,0,0,1" ;;
  esac

  # Autostart: alten Rotations-Block ersetzen / neuen anfangen
  mkdir -p "$OB_DIR"
  [ -f "$AS_FILE" ] || touch "$AS_FILE"
  awk 'BEGIN{skip=0}
       /^# LibreBeatbox-Rotation beginn/ {skip=1; next}
       /^# LibreBeatbox-Rotation end/    {skip=0; next}
       skip==0 {print}' "$AS_FILE" > "${AS_FILE}.tmp" && mv "${AS_FILE}.tmp" "$AS_FILE"

  if [ "$ANGLE" != "0" ]; then
    {
      echo '# LibreBeatbox-Rotation beginn'
      echo "CONNECTOR=\"$CONN\""
      echo "ANGLE_ROT=$ANGLE"
      echo "echo \"\$(date '+%F %T') Rotation-Snippet GESTARTET\" >> \"$LOGF\""
      echo 'if command -v xrandr >/dev/null 2>&1; then'
      echo "    xrandr --output '$CONN' --transform '$MAT' >/dev/null 2>&1"
      echo 'else'
      echo '  exit 0'
      echo 'fi'
      echo '# Touch: Property-Kalibrierung mit RETRY (Boot: X-Gerät/Property erscheint verzögert)'
      echo 'TRY=0; OK=0'
      echo 'while [ "$OK" -eq 0 ] && [ "$TRY" -lt 30 ]; do'
      echo '  TRY=$((TRY+1))'
      echo "  DEVS=\$(DISPLAY=":0" xinput list 2>/dev/null | grep -i 'touch' | grep -oE 'id=[0-9]+' | grep -oE '[0-9]+')"
      echo '  [ -n "$DEVS" ] || { sleep 2; continue; }'
      echo '  for D in $DEVS; do'
      echo '    if xinput list-props "$D" 2>/dev/null | grep -q "libinput Calibration Matrix"; then'
      echo "      xinput set-prop "\$D" --type=float \"libinput Calibration Matrix\" ${TMAT}"
      echo "      echo "\$(date '+%T') touch: id=\$D → \$ANGLE_ROT° (Versuch \$TRY)" >> \"$LOGF\""
      echo '      OK=1'
      echo '    fi'
      echo '  done'
      echo '  [ "$OK" -eq 0 ] && sleep 2'
      echo 'done'
      echo "# LibreBeatbox-Rotation end"
    } >> "$AS_FILE"
  fi
  [ -n "$TARGET_USER" ] && chown "$TARGET_USER" "$AS_FILE" 2>/dev/null
  AUTOSTART=0
  grep -q "LibreBeatbox-Rotation beginn" "$AS_FILE" 2>/dev/null && AUTOSTART=1
  echo "AUTOSTART=$AUTOSTART"

  # SOFORT: Transform + Touch anwenden (im oliver-Kontext, wie der manuelle,
  # nachweislich funktionierende Weg — mit expliziter Xauthority)
  IMMEDIATE=0
  DIM=$(su "$TARGET_USER" -c "DISPLAY=:0 XAUTHORITY=$USER_HOME/.Xauthority xrandr --query 2>/dev/null" 2>/dev/null | grep "^${CONN} connected" | grep -oE '[0-9]+x[0-9]+' | head -1)
  if [ -n "$DIM" ]; then
    W=$(( ${DIM%%x*} - 1 ))
    H=$((${DIM#*x} - 1))
    case "$ANGLE" in
      180) MAT="-1,0,${W},0,-1,${H},0,0,1"
           TMAT="-1 0 1 0 -1 1 0 0 1" ;;
      90)  MAT="0 -1 ${H} 1 0 0 0 0 1"
           TMAT="0 -1 1 1 0 0 0 0 1" ;;
      270) MAT="0 1 0 -1 0 ${W} 0 0 1"
           TMAT="0 1 0 -1 0 1 0 0 1" ;;
      0)   MAT="1 0 0 0 1 0 0 0 1"
           TMAT="1 0 0 0 1 0 0 0 1" ;;
    esac
    if su "$TARGET_USER" -c "DISPLAY=:0 XAUTHORITY=$USER_HOME/.Xauthority xrandr --output $CONN --transform '$MAT' 2>>$LOGF"; then
      XROT=transform
      IMMEDIATE=1
      DEVS=$(su "$TARGET_USER" -c "DISPLAY=:0 XAUTHORITY=$USER_HOME/.Xauthority xinput list 2>/dev/null" | grep -iE 'touch|ft5x|ft5406' | grep -oE 'id=[0-9]+' | grep -oE '[0-9]+' || true)
      for DEV in $DEVS; do
        su "$TARGET_USER" -c "DISPLAY=:0 XAUTHORITY=$USER_HOME/.Xauthority xinput set-prop '$DEV' --type=float 'libinput Calibration Matrix' '$TMAT' 2>>$LOGF" \
          && echo "$(date '+%F %T') touch: id=$DEV → calibration gesetzt" >> "$LOGF"
      done
    fi
  fi

  # cmdline: DSI-Rotations-Reste entfernen (der Flip läuft via X)
  LINE=$(printf '%s' "$LINE" | sed -E "s/[ ]*video=${CONN}:[^ ]*//g; s/[ ]{2,}/ /g; s/,\?panel_orientation=[a-z_]+//g; s/,$//; s/^ //")
  printf '%s\n' "$LINE" > "$CMD_FILE"
  chmod 0644 "$CMD_FILE" 2>/dev/null || true

  # Touch-Hardware-Invertierung in der config.txt (overlay-Parameter)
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

  if [ "$IMMEDIATE" = "1" ]; then
    echo "MSG=Rotation ${ANGLE}° SOFORT aktiv (Transform + Touch) und bootfest (Autostart)"
  else
    echo "MSG=Rotation ${ANGLE}° bootfest im Autostart eingetragen – beim nächsten Start aktiv"
  fi
  exit 0
fi

# ══════ HDMI (vc4): rotate= im video-Token ══════
if echo "$CONN" | grep -q '^HDMI'; then
  LINE=$(printf '%s' "$LINE" | sed -E "s/[ ]*video=${CONN}:[^ ]*//g; s/[ ]{2,}/ /g; s/,$//; s/^ //")
  if [ "$ANGLE" != "0" ]; then
    LINE=$(printf '%s %s' "$LINE" "video=${CONN}:rotate=${ANGLE}")
  fi
  printf '%s\n' "$LINE" > "$CMD_FILE"
  chmod 0644 "$CMD_FILE" 2>/dev/null || true
  echo "SAVED_OK=1"
  echo "IMMEDIATE=0"
  echo "MSG=Rotation ${ANGLE}° gespeichert – Neustart nötig (sudo reboot)"
  exit 0
fi

# ══════ LEGACY (kein KMS): display_rotate in config.txt ══════
case "$ANGLE" in
  0) LEG=0 ;; 90) LEG=1 ;; 180) LEG=2 ;; 270) LEG=3 ;;
esac
if grep -qE '^[#]?\s*display_rotate=' "$CFG_FILE"; then
  sed -i.bak -E "s/^[#]?\s*display_rotate=[0-9]*/display_rotate=${LEG}/" "$CFG_FILE"
  rm -f "$CFG_FILE.bak"
else
  printf '\ndisplay_rotate=%s\n' "$LEG" >> "$CFG_FILE"
fi
echo "SAVED_OK=1"
echo "IMMEDIATE=0"
echo "MSG=Legacy-Rotation ${ANGLE}° gespeichert – Neustart nötig (sudo reboot)"
