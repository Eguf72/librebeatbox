#!/bin/bash
# LibreBeatbox-WLAN: list (Scan) / connect <ssid> <psk> (psk leer = offenes Netz)
IF="${LIBREBEATBOX_WIFI_IF:-wlan0}"
CONF="/etc/wpa_supplicant/wpa_supplicant.conf"
case "${1:-}" in
  list)
    wpa_cli -i "$IF" scan > /dev/null 2>&1
    sleep 3
    wpa_cli -i "$IF" scan_results | tail -n +3 | awk -F'\t' 'NF>=5 {printf "%s|%s|%s\n", $3, $4, $5}' | awk 'NF'
    ;;
  connect)
    ssid="${2:-}"; psk="${3:-}"
    if [ -z "$ssid" ]; then echo "ERR: keine SSID"; exit 1; fi
    cp "$CONF" "${CONF}.lb.bak.$(date +%s)" 2>/dev/null
    {
      echo ""
      echo "network={"
      echo "  ssid=\"$ssid\""
      if [ -n "$psk" ]; then
        wpa_passphrase "$ssid" "$psk" | sed -n 's/^\tpsk=\(.*\)$/  psk="\1"/p' || echo "  key_mgmt=NONE"
      else
        echo "  key_mgmt=NONE"
      fi
      echo "  priority=10"
      echo "}"
    } >> "$CONF"
    wpa_cli -i "$IF" reconfigure > /dev/null 2>&1
    sleep 3
    wpa_cli -i "$IF" status 2>/dev/null | awk '/^ssid=|^wpa_state=/ {printf "%s ", $0}'
    echo ""
    ;;
  *)
    echo "Usage: $0 list | connect <ssid> <psk>"
    exit 1
    ;;
esac
