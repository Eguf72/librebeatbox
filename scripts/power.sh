#!/usr/bin/env bash
# ============================================================================
#  LibreBeatbox Power-Helper
#  Neu starten / Herunterfahren der Wand-Box — per NOPASSWD-sudoers aus der
#  App aufrufbar:  sudo /usr/local/bin/librebeatbox-power reboot|shutdown
# ============================================================================
set -euo pipefail

ACTION="${1:-}"

case "$ACTION" in
  reboot)
    sync
    /sbin/reboot 2>/dev/null || systemctl reboot || shutdown -r now
    ;;
  shutdown)
    sync
    /sbin/poweroff 2>/dev/null || systemctl poweroff || shutdown -h now
    ;;
  '')
    echo "USAGE: librebeatbox-power reboot|shutdown"
    exit 1
    ;;
  *)
    echo "Unbekannte Aktion: $ACTION (erlaubt: reboot|shutdown)"
    exit 1
    ;;
esac
