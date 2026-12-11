#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════
#  LibreBeatbox – Display drehen v4.4
#  Aufruf: /usr/local/bin/librebeatbox-rotate <0|90|180|270|info>
#
#  Mechanismus (nur EINER, kein Doppel-Flip):
#   · DSI-Panel (vc4): X-Transform-Matrix (sofort try/retry +
#     bootfest im openbox-Autostart). cmdline bekommt KEINEN
#     rotate-Token (vc4-DSI ignoriert ihn/hängt doppelt).
#   · HDMI (vc4): cmdline rotate= (Plane-Flip wirkt).
#   · LEGACY (kein KMS): display_rotate in config.txt.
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
if ! command -v xinput >/dev/null 2>&1; then
  apt-get install -y xinput > /dev/null 2>&1 || true
fi
# Log-Datei für BEIDE Schreiber (Root-Tool + oliver-Snippet) nutzbar machen:
if [ -n "$TARGET_USER" ] && [ -f "$LOGF" ]; then
  chown "$TARGET_USER" "$LOGF" 2>/dev/null
  chmod 0664 "$LOGF" 2>/dev/null
fi
touch "$LOGF" 2>/dev/null && chown "$TARGET_USER" "$LOGF" 2>/dev/null && chmod 0664 "$LOGF" 2>/dev/null
run_xr() {
  # Bewiesener Weg zuerst: als Ziel-Benutzer mit DISPLAY=:0
  if [ -n "$TARGET_USER" ] && su -s /bin/sh "$TARGET_USER" -c "DISPLAY=:0 xrandr $*" >/dev/null 2>&1; then return 0; fi
  DISPLAY=":0" xrandr "$@" >/dev/null 2>&1 && return 0
  return 1
}

# Touch-Rotation via libinput CalibrationMatrix (passt zur Bildrotation)
apply_touch_rotation() {
  command -v xinput >/dev/null 2>&1 || { echo "$(date '+%F %T') touch: xinput fehlt" >> "$LOGF"; return; }
  local ANG="$1" DEVS DEV M
  DEVS=$(DISPLAY=":0" xinput list 2>/dev/null | grep -iE 'touch|ft5x|ft5406|raspberrypi-ts' | grep -oE 'id=[0-9]+' | grep -oE '[0-9]+' || true)
  [ -n "$DEVS" ] || echo "$(date '+%F %T') touch: kein Touch-Gerät (xinput-Liste leer)" >> "$LOGF"
  for DEV in $DEVS; do
    case "$ANG" in
      0)   M="1 0 0 0 1 0 0 0 1" ;;
      90)  M="0 -1 1 1 0 0 0 0 1" ;;
      180) M="-1 0 1 0 -1 1 0 0 1" ;;
      270) M="0 1 0 -1 0 1 0 0 1" ;;
    esac
    if DISPLAY=":0" xinput set-prop "$DEV" --type=float "libinput Calibration Matrix" $M >/dev/null 2>&1; then
      echo "$(date '+%F %T') touch: id=$DEV → $ANG°" >> "$LOGF"
    fi
  done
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

# AKTIV: Kernel (/proc/cmdline) ODER X-Transform (Autostart, läuft nach Boot)
ACTIVE=0
PROC=$(cat /proc/cmdline 2>/dev/null)
A=$(printf '%s' "$PROC" | grep -oE 'rotate=[0-9]+' | grep -oE '[0-9]+' | head -1)
[ -z "$A" ] && case "$(printf '%s' "$PROC" | grep -oE 'panel_orientation=[a-z_]+' | head -1)" in
  *upside_down*)    A=180 ;;
  *left_side_up*)   A=90 ;;
  *right_side_up*)  A=270 ;;
esac
ACTIVE=${A:-0}
# X-Transform prüfen (falls der Kernel-Schreibzugriff nicht greift, greift der Autostart)
if [ "$ACTIVE" = "0" ]; then
  DIM=$(su -s /bin/sh "$TARGET_USER" -c "DISPLAY=:0 xrandr --query 2>/dev/null" 2>/dev/null | grep "^DTOP" | head -1)
  case "$(DISPLAY=:0 xrandr --verbose 2>/dev/null | awk '/Transform:/{getline; print substr($2,1,2); exit}')" in
    -1) ACTIVE=180 ;;
  esac
  [ -n "$DIM" ] && echo "$DIM" >> "$LOGF" 2>/dev/null
fi
echo "ACTIVE_ROT=$ACTIVE"

# GESPEICHERT: bei DSI aus dem Autostart-Marker, sonst aus der Datei
if [ "$ANGLE" = "info" ]; then
  SAVED=0
  if grep -q 'LibreBeatbox-Rotation beginn' "$AS_FILE" 2>/dev/null; then
    SAVED=$(sed -n 's/.*beginn (\([0-9]*\)°).*/\1/p' "$AS_FILE" | head -1)
  fi
  [ -n "$SAVED" ] || SAVED=$(printf '%s' "$LINE" | grep -oE 'rotate=[0-9]+' | grep -oE '[0-9]+' | head -1)
  [ -n "$SAVED" ] || SAVED=0
  echo "SAVED_ROT=$SAVED"
  AUTOSTART=0
  grep -q 'LibreBeatbox-Rotation beginn' "$AS_FILE" 2>/dev/null && AUTOSTART=1
  echo "AUTOSTART=$AUTOSTART"
  echo "MSG=info ok"
  exit 0
fi

case "$ANGLE" in
  0|90|180|270) ;;
  *) echo "MSG=ungültiger Winkel"; exit 1 ;;
esac

# ══════ DSI (vc4): X-Transform — sofort (3 Versuche) + Autostart ══════
if echo "$CONN" | grep -q '^DSI'; then
  # X-Verbindung: als Ziel-Benutzer (bewiesener Weg)
  DIM=$(su -s /bin/sh "$TARGET_USER" -c "DISPLAY=:0 xrandr --query 2>/dev/null" 2>/dev/null | grep "^${CONN} connected" | grep -oE '[0-9]+x[0-9]+' | head -1)
  [ -n "$DIM" ] || { echo "$(date '+%F %T') KEIN X-Funds (RDIM leer) – Transform übersprungen" >> "$LOGF"; }
  W=$(( ${DIM%%x*} - 1 ))
  H=$(( ${DIM#*x} - 1 ))
  case "$ANGLE" in
    180) MAT="-1,0,${W},0,-1,${H},0,0,1" ;;
    90)  MAT="0,-1,${H},1,0,0,0,0,1" ;;
    270) MAT="0,1,0,-1,0,${W},0,0,1" ;;
    0)   MAT="1,0,0,0,1,0,0,0,1" ;;
  esac

  if [ "$ANGLE" != "0" ]; then
    IMMED_OK=0
    for i in 1 2 3; do
      echo "$(date '+%F %T') sofort-Versuch $i: xrandr $CONN transform ($ANGLE°)" >> "$LOGF"
      if su "$TARGET_USER" -c "DISPLAY=:0 XAUTHORITY=$USER_HOME/.Xauthority xrandr --output $CONN --transform '$MAT' 2>>$LOGF" \
         || su "$TARGET_USER" -c "DISPLAY=:0 xrandr --output $CONN --transform '$MAT' 2>>$LOGF"; then
        IMMED_OK=1; break
      fi
      sleep 1
    done
  fi

  # Autostart-Block nur mit dieser Matrix bauen (baked Zahlen)
  mkdir -p "$OB_DIR"
  [ -f "$AS_FILE" ] || touch "$AS_FILE"
  awk 'BEGIN{skip=0}
       /^# LibreBeatbox-Rotation beginn/ {skip=1; next}
       /^# LibreBeatbox-Rotation end/    {skip=0; next}
       skip==0 {print}' "$AS_FILE" > "${AS_FILE}.tmp" && mv "${AS_FILE}.tmp" "$AS_FILE"
  if [ "$ANGLE" != "0" ]; then
    {
      echo "# LibreBeatbox-Rotation beginn (${ANGLE}°)"
      echo 'if command -v xrandr >/dev/null 2>&1; then'
      echo "  RDIM=\$(xrandr --query 2>/dev/null | grep '^${CONN} connected' | grep -oE '[0-9]+x[0-9]+' | head -1)"
      echo '  W=$(( ${RDIM%%x*} - 1 ))'
      echo '  H=$(( ${RDIM##*x} - 1 ))'
      echo "  xrandr --output ${CONN} --transform \"${MAT}\" >/dev/null 2>&1"
      echo '  case "$ANGLE_ROT" in'
      echo '    180) for DEV in $(xinput list 2>/dev/null | grep -iE "touch|ft5x|raspberrypi-ts" | grep -oE "id=[0-9]+" | grep -oE "[0-9]+"); do xinput set-prop "$DEV" --type=float "libinput Calibration Matrix" -1 0 1 0 -1 1 0 0 1; done ;;'
      echo '    90)  for DEV in $(xinput list 2>/dev/null | grep -iE "touch|ft5x|raspberrypi-ts" | grep -oE "id=[0-9]+" | grep -oE "[0-9]+"); do xinput set-prop "$DEV" --type=float "libinput Calibration Matrix" 0 -1 1 1 0 0 0 0 1; done ;;'
      echo '    270) for DEV in $(xinput list 2>/dev/null | grep -iE "touch|ft5x|raspberrypi-ts" | grep -oE "id=[0-9]+" | grep -oE "[0-9]+"); do xinput set-prop "$DEV" --type=float "libinput Calibration Matrix" 0 1 0 -1 0 1 0 0 1; done ;;'
      echo '  esac'
      echo 'fi'
      echo "# LibreBeatbox-Rotation end"
    } >> "$AS_FILE"
  fi
  chown "$TARGET_USER" "$AS_FILE" 2>/dev/null
  AUTOSTART=0
  grep -q 'LibreBeatbox-Rotation beginn' "$AS_FILE" 2>/dev/null && AUTOSTART=1
  echo "AUTOSTART=$AUTOSTART"

  # cmdline: Rotations-Reste für DSI ENTFERNEN (der Flip läuft via X —
  # ein zusätzlicher rotate=-Token erzeugt sonst Doppel/Konfusion)
  LINE=$(printf '%s' "$LINE" | sed -E "s/[ ]*video=${CONN}:[^ ]*//g; s/[ ]{2,}/ /g; s/,$//; s/^ //")
  printf '%s\n' "$LINE" > "$CMD_FILE"
  chmod 0644 "$CMD_FILE" 2>/dev/null || true

  # Touch passend drehen (180° = invx,invy; 0° = zurück)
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

  if [ "${IMMED_OK:-0}" = "1" ]; then
    apply_touch_rotation
    echo "IMMEDIATE=1"
    echo "MSG=Rotation ${ANGLE}° SOFORT aktiv (X-Transform) und bootfest (Autostart)"
  else
    echo "IMMEDIATE=0"
    echo "MSG=Rotation ${ANGLE}° bootfest im Autostart eingetragen – beim nächsten Start aktiv"
  fi
  exit 0
fi

# ══════ HDMI (vc4): rotate= im video-Token ══════
if [ "$CONN" = "HDMI-1" ] || [ "$CONN" = "HDMI-A-1" ] || echo "$CONN" | grep -q '^HDMI'; then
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
