#!/usr/bin/env bash
# ═══ LibreBeatbox BOOT-LOGO: Bild über fbi direkt auf den Framebuffer ═══
# (wirkt auch im DRM-Zeitalter; der Browser überdeckt es später automatisch)
FB=/dev/fb0
IMG=/opt/librebeatbox/public/boot-logo.bmp
LOGO=/usr/local/lib/librebeatbox/boot-logo.bmp
if [ ! -f "$IMG" ] && [ -f "$LOGO" ]; then IMG="$LOGO"; fi
if [ ! -f "$IMG" ]; then
  IMG=/opt/librebeatbox/public/boot-logo.png
  [ -f "$IMG" ] || IMG=/usr/local/lib/librebeatbox/boot-logo.png
fi

if command -v fbi >/dev/null 2>&1 && [ -f "$IMG" ]; then
  exec /usr/bin/fbi -T 1 -noverbose -a -d "$FB" "$IMG" >/dev/null 2>&1
fi

# ── Fallback: ANSI-Screen (ohne fbi) ──
TTY=/dev/tty1
[ -w "$TTY" ] || TTY=$(ls /dev/tty[0-9] 2>/dev/null | head -1)
[ -e "$TTY" ] || exit 0
exec >"$TTY" 2>&1
export TERM=linux
clear 2>/dev/null
printf '\033[?25l'
LINES=$(tput lines 2>/dev/null || echo 30)
COLS=$(tput cols 2>/dev/null || echo 100)
BG='\033[48;5;18m'; FGW='\033[97m'; FGP='\033[38;5;141m'; RS='\033[0m'
TOP=$(( (LINES - 6) / 2 )); [ "$TOP" -lt 0 ] && TOP=0
i=0
for ((r = 0; r < LINES; r++)); do
  ln=$(printf "%${COLS}s" '')
  case $r in
    $((TOP))    ) ln="$BG  $FGW  L I B R E B E A T B O X  $RS$BG$(printf '%*s' $((COLS-38)) '')$RS" ;;
    $((TOP+2))  ) ln="$BG  $FGP  N E T Z W E R K - M U S I K - P L A Y E R  $RS$BG$(printf '%*s' $((COLS-46)) '')$RS" ;;
  esac
  printf "%s\n" "$ln"
done
printf '\033[?25h'
