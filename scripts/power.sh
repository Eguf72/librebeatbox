#!/usr/bin/env bash
# ============================================================================
#  LibreBeatbox Power-Helper
#  Neu starten / Herunterfahren des Players — per NOPASSWD-sudoers aus der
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
  spotifyd-restart)
    systemctl enable spotifyd >/dev/null 2>&1 || true
    systemctl restart spotifyd
    sleep 3
    systemctl is-active spotifyd
    ;;
  spotifyd-status)
    systemctl is-active spotifyd || true
    ;;
  connect-restart)
    systemctl restart librebeatbox-connect
    sleep 4
    systemctl is-active librebeatbox-connect || true
    ;;
  '')
    echo "USAGE: librebeatbox-power reboot|shutdown|spotifyd-restart|spotifyd-status"
    exit 1
    ;;
  *)
    echo "Unbekannte Aktion: $ACTION (erlaubt: reboot|shutdown)"
    exit 1
    ;;
esac
