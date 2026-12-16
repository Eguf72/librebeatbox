#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════
# golr-protect — Spotify-Anmeldedaten (go-librespot state.json) SCHÜTZEN
# Restart-Fenster können state.json verlieren oder corruptieren → die Box
# scheint "nicht gekoppelt" und der Nutzer muss sich neu koppeln. Darum:
#   backup   — vor jedem Dienst-Eingriff ein Backup ziehen
#   restore  — nach Neustarts: fehlt/beschädigt state.json → Backup zurück
#   status   — kurzer Bericht (für Journal/Ausgaben)
# Verwendet in: scripts/update.sh, scripts/audio-share.sh
# ════════════════════════════════════════════════════════════════════════
GOLR_DIR="${GOLR_DIR:-/opt/librebeatbox/data/go-librespot}"
STATE="$GOLR_DIR/state.json"
BAK="$GOLR_DIR/state.json.bak"

 OWNER() { stat -c '%U' /opt/librebeatbox 2>/dev/null || echo oliver; }

case "${1:-}" in
  backup)
    if [ -s "$STATE" ]; then
      cp -a "$STATE" "$BAK" 2>/dev/null || true
      echo "🔐 Spotify-Anmeldedaten gesichert (state.json → .bak)"
    fi ;;
  restore)
    if [ ! -s "$STATE" ] && [ -s "$BAK" ]; then
      cp -a "$BAK" "$STATE" 2>/dev/null || true
      chown -R "$(OWNER)" "$GOLR_DIR" 2>/dev/null || true
      echo "🔁 Spotify-Anmeldedaten AUS DEM BACKUP wiederhergestellt (state.json war weg/leer)"
    fi ;;
  status)
    if [ -s "$STATE" ]; then echo "🔐 Anmeldedaten vorhanden ($(wc -c < "$STATE") Bytes)"; else echo "⚠️ state.json fehlt/leer"; fi
    [ -s "$BAK" ] && echo "🔐 Backup vorhanden ($(wc -c < "$BAK") Bytes)" || echo "ℹ️ noch kein Backup" ;;
  "") echo "nutze: golr-protect.sh backup | restore | status" ;;
esac
