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
DATA_DIR="$(dirname "$GOLR_DIR")"
SETT="$DATA_DIR/settings.json"
SETT_BAK="$DATA_DIR/settings.json.bak"

 OWNER() { stat -c '%U' /opt/librebeatbox 2>/dev/null || echo oliver; }

case "${1:-}" in
  backup)
    if [ -s "$STATE" ]; then
      cp -a "$STATE" "$BAK" 2>/dev/null || true
      echo "🔐 Spotify-Anmeldedaten gesichert (state.json → .bak)"
    fi
    if [ -s "$SETT" ]; then
      cp -a "$SETT" "$SETT_BAK" 2>/dev/null || true
      echo "🔐 Spotify-App-Zugangsdaten gesichert (settings.json → .bak)"
    fi ;;
  restore)
    if [ ! -s "$STATE" ] && [ -s "$BAK" ]; then
      cp -a "$BAK" "$STATE" 2>/dev/null || true
      chown -R "$(OWNER)" "$GOLR_DIR" 2>/dev/null || true
      echo "🔁 Spotify-Anmeldedaten AUS DEM BACKUP wiederhergestellt (state.json war weg/leer)"
    fi
    # settings.json: den 'spotify'-Block ZURÜCKMERGEN, wenn er weg ist und das Backup ihn hat
    if [ -s "$SETT" ] && [ -s "$SETT_BAK" ] && ! grep -q '"spotify"' "$SETT" && grep -q '"spotify"' "$SETT_BAK"; then
      python3 - "$SETT" "$SETT_BAK" <<PYEOF
import json, sys
try:
    cur = json.load(open(sys.argv[1], encoding='utf-8'))
    if not isinstance(cur, dict): cur = {}
except Exception: cur = {}
try:
    bak = json.load(open(sys.argv[2], encoding='utf-8'))
except Exception: bak = {}
if isinstance(bak, dict) and 'spotify' in bak and 'spotify' not in cur:
    cur['spotify'] = bak['spotify']
    try:
        open(sys.argv[1], 'w', encoding='utf-8').write(json.dumps(cur, indent=2, ensure_ascii=False))
        print('🔁 Spotify-App-Zugangsdaten (Client-ID/Secret) ZURÜCKGEFÜHRT (settings.json)')
    except Exception as e:
        print('⚠️ Rückführung fehlgeschlagen:', e)
PYEOF
    fi ;;
  status)
    if [ -s "$STATE" ]; then echo "🔐 Anmeldedaten vorhanden ($(wc -c < "$STATE") Bytes)"; else echo "⚠️ state.json fehlt/leer"; fi
    [ -s "$BAK" ] && echo "🔐 Backup vorhanden ($(wc -c < "$BAK") Bytes)" || echo "ℹ️ noch kein Backup"
    if [ -s "$SETT" ] && grep -q '"spotify"' "$SETT"; then echo "🔐 App-Zugangsdaten (Client-ID/Secret) vorhanden"; else echo "⚠️ App-Zugangsdaten (Client-ID/Secret) FEHLEN — einmal in Einstellungen → Spotify eintragen"; fi ;;
  "") echo "nutze: golr-protect.sh backup | restore | status" ;;
esac
