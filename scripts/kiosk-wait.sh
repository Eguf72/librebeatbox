#!/usr/bin/env bash
# ============================================================================
#  LibreBeatbox Kiosk-Warteschleife — Chromium startet erst, wenn der
#  Musik-Server erreichbar ist (max. 2 Minuten). Verhindert den weißen
#  Screen nach einem Reboot/Netzstecker-Ziehen.
#  Aufruf im openbox-Autostart VOR der Chromium-Zeile; blockt kurz.
# ============================================================================
for i in $(seq 1 240); do
  curl -sf http://localhost:3000/api/status >/dev/null 2>&1 && exit 0
  sleep 0.5
done
# Server kommt nicht — trotzdem durchstarten (UI zeigt dann ihren Fehlerzustand)
exit 0
