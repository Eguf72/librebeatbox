#!/usr/bin/env bash
# ═══ LibreBeatbox BOOT-LOGO — direktes Framebuffer-Zeichnen (RGB565-Rohbild) ═══
# ① Python/mmap schreibt das Rohbild direkt in /dev/fb0 (keine Pakete, kein libpng)
# ② Fallback: fbi mit dem BMP  ③ Fallback: ANSI-Screen
FB=/dev/fb0
RAW=/opt/librebeatbox/public/boot-logo.raw565
RAW2=/usr/local/lib/librebeatbox/boot-logo.raw565
[ -f "$RAW" ] || RAW="$RAW2"

# ── ① Direkt in den Framebuffer ──
if command -v python3 >/dev/null 2>&1 && [ -f "$RAW" ]; then
  exec python3 -c '
import mmap, sys
raw = open(sys.argv[1], "rb").read()
f = open("/dev/fb0", "r+b")
mm = mmap.mmap(f.fileno(), len(raw))
mm[:] = raw
mm.flush()
t = (170 * 800 + 204) * 2
v = mm[t] | (mm[t + 1] << 8)
w = (238 >> 3) << 11 | (240 >> 2) << 5 | (247 >> 3)
n = (18 >> 3) << 11 | (18 >> 2) << 5 | (31 >> 3)
c = mm[(240 * 800 + 400) * 2] | (mm[(240 * 800 + 400) * 2 + 1] << 8)
print("FB-WRITE OK (glyph=%d navy=%d)" % (v, c)) if (v == w and c == n) else print("FB-WRITE MISMATCH glyph=%d/%d center=%d/%d" % (v, w, c, n))
' "$RAW"
fi

# ── ② fbi mit dem BMP (das BMP-Lesegerüst ist in fbi fest eingebaut) ──
IMG=/opt/librebeatbox/public/boot-logo.bmp
ALT=/usr/local/lib/librebeatbox/boot-logo.bmp
if [ ! -f "$IMG" ] && [ -f "$ALT" ]; then IMG="$ALT"; fi
if [ ! -f "$IMG" ]; then
  IMG=/opt/librebeatbox/public/boot-logo.png
  [ -f "$IMG" ] || IMG=/usr/local/lib/librebeatbox/boot-logo.png
fi
if command -v fbi >/dev/null 2>&1 && [ -f "$IMG" ]; then
  exec /usr/bin/fbi -T 1 -noverbose -a -d "$FB" "$IMG" >/dev/null 2>&1
fi

# ── ③ ANSI-Fallback (ohne fbi) ──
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
for ((r = 0; r < LINES; r++)); do
  ln=$(printf "%${COLS}s" '')
  case $r in
    $((TOP))    ) ln="$BG  $FGW  L I B R E B E A T B O X  $RS$BG$(printf '%*s' $((COLS-38)) '')$RS" ;;
    $((TOP+2))  ) ln="$BG  $FGP  N E T Z W E R K - M U S I K - P L A Y E R  $RS$BG$(printf '%*s' $((COLS-46)) '')$RS" ;;
  esac
  printf "%s\n" "$ln"
done
printf '\033[?25h'
