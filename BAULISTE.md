# LibreBeatbox — Bauliste (offene Wünsche & Rückstand)
Stand: 18.12.2026 · Einträge kommen von Oliver — Bauauftrag erfolgt einzeln („bauen“)

## Gebaut 26.–27.12.2026 (nicht von dieser Liste beauftragt)
- **PC-Weboberfläche Revision 2** (:3007) — Anregung Volumio/moOde, eigenständig: Start · Bibliothek · Charts & Automatik · Jahres-Charts · Radio · Warteschlange · ⚙ volle Einstellungen (wie am Kiosk: Anzeige/Standby, Rechner/Gerät, Speicher/NAS, Netzwerk/WLAN, Spotify-Kopplung/Login, HA, GPIO, Info/Update)
- **Radioton auf allen Wegen** — ALSA-Direktwege (mpg123/ffmpeg) statt stummem ffplay-SDL · Stopp räumt Leisten auf (Display-Sprache) · ▶ = letzter Sender · Manager-Spiegel für direkte Quellenwege
- **Historische Charts** 1955–2026 (chartsurfer-Archiv) · Charts-Such-Drossel + Vorwürmen-Hygiene (Such-Tageslimit geschützt)
- **Boot-Logo** — Rohbild (RGB565) per mmap in fb0 · Boot-Screen ab früher Phase
- **SemVer** ab 2.0.0 (README/CHANGELOG)

## Von Oliver (18.12.2026)

### 1. Spotify: „Charts & Automatisches“ — ✅ GEBUT (18.12./20.12.2026) + Feb-2026-Erweiterung (26.12.)
- Wochens-Songs/Album-Charts laufen vom Apple-RSS-Feed (kein Account) + Spotify-Track-Suche
- Top50/Viral50: Feb-2026 liest fremde Chartlisten NICHT (404 items / Forbidden tracks — bewiesen) → «Alles abspielen» = Connect-Playlist-URI (ein Knopf läuft)
- Entdeckungen & Genre-Mix: Spotify-Empfehlungen Feb-2026 eingeschränkt → Fallback = eigener Katalog nach Genre (Lokale Liste ✓ anspielbar)
- Cover fehlt bei Spotify-Feb-2026-Trackern → Cover-Nachschlage über Track-Suche (Display+PC)
Karte in der Spotify-Ansicht (Display + PC) mit diesen Listen je Zeile:
- **Wochen-Singles Top 20** — Spotify-Chartliste „Top 50 – Global/Deutschland“, auf 20 gekürzt
  (Liste zur Laufzeit per Suche + Owner-Check auf Spotify — unempfindlich gegen Namens-/ID-Änderungen)
- **Wochen-Alben Top 10** — Apple-RSS „Meistgespielte Alben“ (DE/Global), mit Cover, kein Account
- **Top 50 – Deutschland** — Spotify-Chartliste
- **Viral 50** — Spotify-Chartliste (Global/DE-Wahl)
- **Entdeckungen** — Web-API /recommendations, Seeds aus den lokal-bibliothek-Genres
- **Genre-Auto-Listen** — Empfehlungen per Genre-Chips (Pop/Rock/Schlager/HipHop/Techno/Oldies/Jazz/Metal/Dance)
- **Jahre aus der eigenen Sammlung** — Sprung in die vorhandene Jahrzehnten-Ansicht der lokalen Bibliothek
Verhalten: jede Liste tippen → Titelansicht (Titel abspielbar · „Liste abspielen“ → Warteschlange) ·
Stündlicher Cache + „Stand:-Zeitstempel“ · braucht nur die bestehende Spotify-Anmeldung (ggf. einmal Neukopplung mit Leserechten)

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
- 26.12: Cover-Nachschlage (Lookup)-Route — zweite Wildcard-Schattensuche-Form entdeckt und beseitigt (Routen-Reihenfolge)