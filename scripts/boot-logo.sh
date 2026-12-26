#!/usr/bin/env bash
# ═══ LibreBeatbox BOOT-LOGO (Ansi-Farben auf der Boot-Konsole — keine Pakete nötig) ═══
# Oneshot-Unit; der BROWSER überdeckt später automatisch. Sauber zentriert:
TTY=/dev/tty1
[ -w "$TTY" ] || TTY=$(ls /dev/tty[0-9] 2>/dev/null | head -1)
[ -e "$TTY" ] || exit 0
exec >"$TTY" 2>&1
export TERM=linux
clear 2>/dev/null
printf '\033[?25l'
LINES=$(tput lines 2>/dev/null || echo 30)
COLS=$(tput cols 2>/dev/null || echo 100)
BG='\033[48;5;18m'         # Navy
RESET='\033[0m'
FGW='\033[97m'
FGP='\033[38;5;141m'       # Lila
# Ganzen Bildschirm Navy füllen:
LOGO_LINES=(
  ''
  ''
  ''
  '        ██╗     █████╗     ██╗██████╗  ██████╗ ███████╗███████╗██████╗ ██████╗ ███████╗'
  '        ██║    ║╔══██╗    ║╚║██╔══██╗██╔══██╗██╔════╝██╔════╝████╔══██╗██╔══██╗██╔════╝'
  '        ██║    ║║  ██║    ║ ║██║  ███╗██████╔╝█████╗  █████╗  ██████╔╝██████╔╝███████╗'
  '        ██║    ║║  ██║    ║ ║██║ ██╔╝██╔══██╗██╔══╝  ██╔══╝  ██╔══██╗██╔══██╗╚════██║'
  '        ███████╗╚██████╗    ║ ╚█████╔╝ ██║  ██║███████╗███████╗██████╔╝██║  ██║███████╗'
  '        ╚══════╝ ╚═════╝    ╚╝  ╚════╝  ╚═╝  ╚═╝╚══════╝╚══════╝╚═════╝ ╚═╝  ╚═╝╚══════╝'
  ''
  '                            N E T Z W E R K - M U S I K - P L A Y E R'
  '')
TOP=$(( (LINES - 14) / 2 )); [ "$TOP" -lt 0 ] && TOP=0
i=0
for ((r = 0; r < LINES; r++)); do
  ln=$(printf "%${COLS}s" '')
  if [ $r -ge $TOP ] && [ $i -lt ${#LOGO_LINES[@]} ]; then
    ln=${LOGO_LINES[$i]}
    i=$((i + 1))
  fi
  printf "$BG%s$RESET\n" "$ln"
done
printf '\033[?25h'
