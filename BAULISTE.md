# LibreBeatbox — Bauliste (offene Wünsche & Rückstand)
Stand: 18.12.2026 · Einträge kommen von Oliver — Bauauftrag erfolgt einzeln („bauen“)

## Von Oliver (18.12.2026)

### 1. Spotify: automatische Playlisten — umsetzbar ✓ (Aufwand: mittel)
Automatisch zusammengestellte Listen in der Spotify-Karte:
- **Entdeckungen** — Web-API `/v1/recommendations` (Seed: Lieblings-Genres/Titel)
- **Deine Top-Hits** — `/v1/me/top/tracks`
- **Zuletzt gespielt** — `/v1/me/player/recently-played`
- **Gefällt-mir-Songs** — `/v1/me/tracks` (Routen-Half existiert schon)
- Jede Liste antippbar → Titel über die Connect-Steuerung abspielen (playSpUri-Pad ✓)
- Grundlage: die bestehende OAuth-Anmeldung (Web-API-Token) — kein neues Setup nötig

### 2. Quellen-übergreifender Auto-DJ mit Genre-Auswahl — umsetzbar ✓ (Aufwand: mittel-groß)
- Server-Modul „Auto-DJ“: Genre(n) wählen → baut eine **gemischte Warteschlange** aus
  - lokalen Titeln (Bibliothek hat Genres ✓) und
  - Spotify-Empfehlungen (`/v1/recommendations?seed_genres=…` ✓)
- Läuft von selbst weiter: bei Track-Ende (playbackFinished-Event ✓) nachlegen; keine Wiederholung
  innerhalb X Minuten; Skip springt zum nächsten Mix-Titel
- Spotify-Wege: Titel in die go-librespot-Connect-Liste spulen (falls Route unterstützt) oder
  einzeln nachlegen — beides testbar
- Radio: in v1 **nicht** im Auto-Mix (Live-Streams „enden“ nicht) — optional als Dauerstation nach Genre

### 3. Bluetooth-Ausgabegeräte — umsetzbar ✓ (Aufwand: groß; Detailrisiko vorhanden)
- Ziel: BT-Lautsprecher koppelbar als **Ausgabe** (A2DP-Quelle), wählbar in Einstellungen
- Weg: **BlueALSA** (BlueZ-ALSAPugin) → BT-Lautsprecher erscheint als ALSA-PCM → Quellwahl
  „Lautsprecher DAC / Bluetooth / Beide gleich“
- Risiken/Bauaufwand: Paketverfügbarkeit auf Raspberry Pi OS Lite prüfen, Koppel-UI (Scan/Pair/Trust/
  Connect), Zusammenleben mit der dmix-Audio-Share-Konfiguration, stabile A2DP-Verbindung
- Alternative (größer): Umstieg auf PipeWire — richtig langfristig, aber Audio-Stack-Wechsel mitten im Projekt

## Bestehend (offen)
- HA-MQTT-Formular (klein)
- Radio: Echtzeit-Pegeleausgleich (echtzeitbegrenzender Weg — größer) oder manuelle Stations-Offsets (klein)
- Multi-Room (mehrere Boxen gemeinsam)
- Lossless/Soloist-Wege (groß)
- ~~Ordner-Ausschluss beim Bibliotheks-Scan~~ — Gestrichen (18.12.2026, Oliver: ein Musik-Ordner mit nur Musik)
