# Changelog

Alle nennenswerten Änderungen — Nummerierung nach [SemVer 2.0.0](https://semver.org/) (MAJOR.MINOR.PATCH).

## [2.2.0] — 28.12.2026

### Added
- **Auto-Nachlauf für Alben/Playlists**: sobald ein lokal abgespielter Titel endet, startet automatisch der nächste Eintrag der Server-Warteschlange (Journal: „Auto-Vorlauf: Titel X/N") — Alben laufen damit komplett durch (kiosk wie Web-UI, da zentral im Manager). Listenende stoppt sauber; kein Endlos-Loop

## [2.3.2] — 31.12.2026

### Fixed
- Spotify-Anzeigeflackern im Auszustand: das golr-Token-Verfahren antwortet kurzzeitig 204
  (keine laufende Spieler-Sitzung) — das LETZTE gueltige Token wird jetzt bestaendig
  gehalten (data/speaker-token.json, bis 50 min) und status/Wege nutzen es weiter

## [2.3.1] — 31.12.2026

### Fixed
- „Zugangsdaten fehlen“ am Kiosk-Menu-Eingang — /api/streaming zählt die SPEAKER-Kopplung jetzt als Verbindungsweg (clientIdSet/connected) → der Spotify-Bereich öffnet ohne OAuth, Charts/Suche/Historie laufen über das Speaker-Verfahren

## [2.3.0] — 31.12.2026

### Added — SPOTIFY-EINFACHWEG (Musik-Assistent-Stil)
- **Kopplung per Code reicht jetzt für ALLES**: `go-librespot /token` liefert das Spotify-Zugangs-Token der gepaarten Sitzung → Web-API (Charts · Suche · Historie · Alben-Cover) läuft **ohne Spotify-Anmeldeformular** (kein Redirect · kein URL-Paste · keine Zugangsdaten). Aktivierung: Knopf im Spotify-Tab („Web-Features über den Speaker aktivieren")
- **golr-Direct-Proxy** (`/api/streaming/golr/…`) + interne API-Helfer: `/context/tracks` (Kontextlisten ohne Web-API-Budget) und `/search/*` — Basis für vollständige Album-/Playlist-Listen
- Einstellungs-Tab: Einfach-Karte oben; die alte OAuth-Anmeldung rückt unter „Erweiterter Weg" (bleibt als Rückfall erhältlich)

## [2.2.1] — 29.12.2026

### Fixed
- **Spotify-URI-Listen (Album-Charts) laufen jetzt durch**: golr fiel nach einem URI-Einzeldruck in Spotify-Autoabspielen („similar") — die golr-Beobachtungsschleife erkennt die Abweichung und übernimmt: nächster Titel der Warteschlange (Sperrfrist 7 s, Journal-Zeile)
- **Album-Chart-Ladeprozess**: Album-GLEICHHEIT vor „enthält" (verwandte Live-Versionen bleiben draußen) — Rückfall auf den weichen Filter nur wenn nichts gleiches gefunden wird

## [2.4.0] — 29.12.2026

### Added — die CHARTS laufen über die INTERNE golr-API (kein Web-API-Budget mehr)
- Die Charts-SUCHE (`/api/streaming/search`) bedient sich ZUERST an der golr-Intern-Suche (pathfinder) — Feb-2026-immun, kein Budget, mit Cover + ALBUM-URI je Ergebnis; die Web-API bleibt nur als Rückfall
- **Album-Chart-Titellisten** auflösen über interne Suche + `/context/tracks` → die VOLLSTÄNDIGE Titelliste (kein Zehner-Deckel) + „▶ Album abspielen (läuft im Ganzen)"-Knopf (Kontext-Wiedergabe — golr spielt das Album nativ durch, kein Autoplay-Hijack)
- Album-Play: `POST /api/streaming/play {contextUri}` ✓

## [2.4.1] — 31.12.2026

### Changed
- SPOTIFY-ANZEIGE eindeutig: Übergangsphasen zeigen „Verbindung wird aufgebaut — bitte einen Moment“
  (Auto-Neuansicht alle 6 s bis 3×) statt Code-Aufforderungen · gebunden = „kein weiterer Schritt nötig“

## [2.4.2] — 01.01.2027

### Fixed
- **Nach Box-Neustarten fiel die Speaker-Anmeldung ab** (golr-Sitzung weg → beide Oberflaechen
  meldeten „Spotify nicht verbunden“). Der golr-Beobachter erkennt die leere Sitzung und startet
  den Connect-Dienst einmalig neu (Sperrfrist 3 min) — die gespeicherte Anmeldung kommt automatisch
  zurueck. Wiedergabe/Listenzugriff ohne Nutzeraktion nach jedem Neustart.

## [2.4.3] — 01.01.2027

### Changed
- Spotify-Reiter umgebaut: **1. Kopplung** (sichtbar: Status · Code · pair-Knopf · Name/Bitrate)
  **→ 2. Web-Verbindung** (Mit-Spotify-verbinden in NEUEM TAB + Zugangsdaten-Eingabe) — der
  OAuth-Login läuft jetzt in einem eigenen Browsertab und blockiert die Ansicht nicht mehr

## [2.4.5] — 01.01.2027

### Changed/Fixed — Feb-2026-Ehrlichkeit
- **Gelikte**: das Enumerationsfenster der Sammlung 8 s → 25 s + TEILFassungen werden geliefert
  (die geladenen Titel sind sofort nutzbar) — gelikte Songs zeigen sich damit verlässlich
- **Tote Ansichten aus der Oberfläche**: „Zuletzt“ · „Top-Titel" · „Hörbücher"-Kacheln im
  Kiosk-Menü entfernt (Spotify hat diese Webschnittstellen Feb-2026 abgeschaltet — geliefert werden
  kann es von KEINEM Weg mehr)

## [2.4.14] — 01.01.2027

### Polish
- Hörbuch-Favoriten tragen das Badge «⭐ Favorit» in der Ansicht; Cache-Busting auf 2.4.14

## [2.4.13] — 01.01.2027

### Fixed
- Hörbuch-Favoriten zweigleisig: `/me/audiobooks` bleibt erste Quelle, Fallback `/me/shows`
  (viele gespeicherte Hörbücher liegen als Show-Typ); Ferndiagnose-Zähler (`dbg`) in der Route

## [2.4.12] — 01.01.2027

### Added/Fixed — die 6 Punkte der Neuinstallation
- **②Album-Titel**: Bibliotheksalben enumerieren intern (context/tracks, 30 s) — keine leere
  Titelliste mehr ohne Web-Anmeldung
- **③PLAY in die Player-Ansicht**: Kontext-Play (Album/Interpret/Hörbuch/Playlist) öffnet
  jetzt die Player-Ansicht; Album/Kapitel/Playlist-Unteransichten haben einen PLAY-Knopf
- **⑤Charts & Automatik = reine Streaming-Sektion**: die lokalen Einträge (Entdeckungen ·
  Genre-Mix · Aus Deiner Sammlung) sind raus; leere Playlists (0 Titel) filtert die Bibliothek
- **⑥Interpreten**: eigene Kachel + Unteransicht (Interna: /library/artists + Artist-Kontext)
- **Kiosk-Cache**: client.js/icons.js laden mit Versions-Parameter (`?v=2.4.12`) — alte
  Fassungen im Display-Browser sind damit ausgeschlossen

## [2.4.11] — 01.01.2027

### Added
- **Hörbücher zweistufig**: ① FAVORITEN (die gespeicherten Hörbücher des Kontos, Web-Route
  `/me/audiobooks` — erscheinen oben, sobald die Web-Anmeldung einmal durch ist)
  ② interne Suche (golr shows — ohne Anmeldung immer verfügbar) ·
  **Kapitel intern**: eine Show/Hörbuch-Liste enumeriert der Daemon selbst (context/tracks —
  101 Einträge Live gemessen); die toten Kacheln „Zuletzt"/„Top-Titel" im Kiosk-Menü entfernt

## [2.4.10] — 01.01.2027

### Added
- **Selbstheilung der Box (Ferndiagnose ohne SSH)**: `GET /api/config/diag-golr` liest die
  Config/das Journal/die Routen des Spotify-Daemons selbst; `POST /api/config/golr-fix`
  schreibt die kanonische Fassung (Metadaten + Suche AKTIV, Schema der v0.10.8), startet
  den Dienst neu und misst danach erneut — Hebelblock in update.sh je Lauf (idempotent)
- Zweck: die leeren Ansichten (Titel-in-Album · Suche · Gelikte) hängen allein an der
  Metadaten-/Such-Schaltung des Daemons — wird sie heil, wirken alle Listen wieder

## [2.4.9] — 01.01.2027

### Fixed
- Kopplungs-Erkennung V2: der golr-Dienst speichert bereits beim Code-Erstellen ANONYME
  Geräte-Zertifikate in der state.json — die zählten weiterhin als «gebunden». Jetzt gilt
  nur noch eine echte Anmeldung (Username/UserID/Login-Credential) als gebunden ·
  connect-status liefert `stateDiag` (Profil-Lage) für die Fernmessung

## [2.4.8] — 01.01.2027

### Fixed
- **Kopplung der Web-UI sichtbar gemacht**: connect-status zählte ein LEERES
  `credentials`-Objekt aus dem frisch-installeren state.json fälschlich als «gebunden» —
  Folge: Kopplungs-Karte zeigte «gekoppelt» OHNE Code und OHNE Eintragungs-Knopf
  (der echte Code der golr-API wartete ungenutzt). Leere credentials zählen nicht mehr;
  der Karte erscheint der Code + Knopf, sobald ein Code wartet
- **Display-Meldung präzisiert**: der Code wird ausdrücklich «am PC oder Handy» eingegeben
  (der Display-Rahmen zeigt ihn nur an)

## [2.4.6] — 01.01.2027

### Changed
- Gelikte: Enumerationsfenster 25 s → 60 s (die Sammlung enumeriert beim ersten Öffnen länger) ·
  höfliche Aufbau-Meldung im Auszustand statt des „nicht verbunden“-Fehlers

## [2.4.7] — 01.01.2027

### Fixed
- Album-Zwischenspeicher-Rückgabe liefert contextUri mit — der «▶ Album abspielen»-Knopf erscheint
  auch für zwischengespeicherte Alben (das WIR-Album spielte bereits, der Knopf fehlte in der Ansicht)

## [2.1.8]## [2.1.8]## [2.1.8] — 28.12.2026## [2.1.8] — 28.12.2026

### Fixed
- **Kiosk: Album-Drill zeigte „Keine Treffer“** — der Interpreten-Drill übergibt eine Referenz NUR mit Albumnamen, das Album-Ladeverfahren splittete aber fälschlich auf Interpret/Album (Albumname landete im Interpret-Feld → Abfrage ohne Treffer). Jetzt: Interpretkontext wird mitgehalten, Albumname direkt benutzt + Rückfallesuche nur nach Album

## [2.1.7] — 28.12.2026

### Fixed
- `/api/sources/current-track` gab 500, sobald RADIO die aktive Quelle war (die Radio-Quelle erbt nicht die Basisquelle — die Funktion `getTrackInfo()` ist dort nicht vorhanden; der Manager ruft sie ungeschützt auf). Jetzt: Typ-Schutz + Rückfall auf den gespiegelten Titel (Titel/Interpret des laufenden Senders), Kiosk-Poll ohne Fehler

## [2.3.5] — 31.12.2026

### Fixed
- LOGIN vom PC ohne Umweg: die Weiterleitung der Anmeldung ist jetzt die VOLLSTÄNDIGE
  Box-Adresse (http://RECHNERNAME:3000/api/streaming/spotify/callback, aus dem anfragenden
  Gerät abgeleitet, Anzeige im Spotify-Reiter) — der Callback landet danach überall automatisch
  auf der Box (kein „Manuelle Vollendung“ mehr nötig) · Anleitungsanzeige mit der echten Adresse

## [2.1.6] — 28.12.2026

### Changed
- **Bibliothek sortiert Artikel ignorierend**: „Die Toten Hosen“ unter T, „The Beatles“ unter B, „Ein Freund“ unter F, „L’Amour“ unter A — Deutsch/Englisch/Franz (Anhang-Artikel) · Umlaute neutral für die Sortierhöhe (ä→a, ß→ss) · wirkt in Kiosk + PC-UI (Interpreten, Alben, Playlists, Alben eines Interpreten) — sofort, ohne Neuscan

## [2.1.5] — 28.12.2026

### Fixed
- Album-Chart-Cöver: der Apple-Album-Feed liefert `artworkUrl100` (Direkt-URL, kein artwork-Objekt) — Route + Vorwärmen lesen es und ziehen auf 500×500 hoch (vorher stand null in der Liste)

## [2.1.4] — 28.12.2026

### Changed
- **Album-Chart als Liste mit Album-Covern** (Zeielen-Klick/▾ Titel = Titelliste laden, Titelliste ebenfalls mit Cover-Spalte)
- **Cover-Vorschaubild in allen Chart-Tabellen** (Weekly-Singles: Apple-Senderbild/Spotify-Cover je Zeile)

## [2.1.3] — 28.12.2026

### Changed
- **Genre-Mixe umgezogen**: weg aus „Charts & Automatik" (Streaming-Sektion) — jetzt unter **Bibliothek → Playlisten** als eigene „Genre-Welle"-Sektion (Chips Pop/…/Dance, Mix baut sich live aus der Sammlung, ALLES-Knopf, klickbare Zeilen mit Coverspalte); Charts-Ansicht ist damit reine STREAMING-Liste

## [2.3.3] — 31.12.2026

### Changed (Spotify-Ansicht aufgeräumt)
- Status-Karte + klare 3-Schritte-Anleitung: ① Zugangsdaten holen (Spotify-Dashboard-LINK,
  Redirect-URI zum Kopieren) · ② Client-ID/Secret eintragen · ③ Verbinden
- Kopplung per Code + Manuelle Vollendung in Zusammenklapp-Zweige (selten nötig)



### Changed
- Spotify-Reiter: die OAuth-Anmeldung + Zugangsdaten (Client-ID/Secret) sind jetzt SICHTBAR
  unmittelbar nach der Einfach-Karte (kein eingeklapptes Fach mehr)

## [2.3.2] — 28.12.2026

### Fixed
- Jahrzehnte-Kacheln zeigten „NaNer" — die Route liefert `{name:'1980er', count}`; Zahl wird jetzt robust herausgezogen, Drill-Klick mit numerischem Jahrzehnt

## [2.1.1] — 28.12.2026

### Fixed
- Bibliothek-Klicks ab dem zweiten Wiederbetreten einer Kategorie (Geist-Referenz `renderLibList` — die Reiter schienen tot)
- **Cöver überall in der Bibliothek**: Alben-Kacheln mit echtem Albumcover, Titel-Tabellen mit Cover-Vorschauspalt (Album-Drills), Interpreten mit Initien-Avatar, Playlists/Genres/Jahrzehnte mit Piktogramm-Kacheln · Drill-Zurück-Knopf stabil · Playlisten-Klick läuft (`loadLibPlaylist` sauber verdrahtet)

## [2.1.0] — 27.12.2026

### Added
- **Radio-Browser in der PC-UI**: ⭐ Favoriten mit ★-Umschalter je Zeile (Box-Wahrheit `/api/radio/favs`), Genre-Chips mit Tag-Suche (`/search?tag=…`: Pop/Rock/Schlager/Jazz/Oldies/Dance/Techno/Klassik/News), Suchfeld mit Enter (`/search?q=…`), Top-250; Stern-Klick stoppt sauber den Zeilen-Play

### Fixed
- Installer: boot-logo.raw565 + .bmp werden bei FRISCH-Installation mitinstalliert (nicht nur .png)
- package-lock.json auf die laufende Version syncronisiert (npm ci sauber)

## [2.0.0] — 27.12.2026

### Added
- **PC-Weberfläche Revision 2** (:3007): Betriebsleiste (Quellwechsel · Uhr · Verbindungsanzeige), Bibliotheks-Baum, Start-Held (Cover · Fortschrittsring · Quell-Chips), Ansichten Start/Bibliothek (Drilling)/Charts/Jahres-Charts/Radio/Warteschlange, festes Transportband (Zeiten · LIVE-Zählung · Lautstärke · Quell-Badge)
- **Einstellungen im vollen Katalog** wie am Kiosk: Anzeige & Standby · Rechner + Reboot/Shutdown · Speicher & Bibliothek (SMB-Mount · Server-Suche · Scan mit Fortschritt · Ordnerwahl) · Netzwerk & WLAN (Status · Scan · Verbinden) · Spotify (Konto · Login · Speaker-Kopplung per Code/Pair · Name/Bitrate · automatische Install · Zugangsdaten · Manuelle Vollendung) · Home-Assistant-Status · GPIO-Taster-Belegung · Info & Update (versionFull · Box=Neuester-Stand-Abgleich · Update-Knopf mit Durchlaufüberwachung)
- **Historische Charts**: deutsche Single-Jahrescharts 1955–2026 (chartsurfer-Archiv), Top 50 je Jahr, persistent im Box-Cache (`data/charts-cache.json`), NAS-Treffer direkt abspielbar, Einzel-Nachfahre über `/api/streaming/play-by-name` (lokal zuerst, sonst 1 budget-gesicherte Spotify-Suche)
- **SemVer-Nummerierung** (dieser Wechsel) — dokumentiert in README, Zähler/Hash als reine Info

### Changed
- **Radio-Audio auf direkte ALSA-Wege**: MP3-Streams über `mpg123 -a default`, Rest über `ffmpeg -f alsa` (das SDL-basierte ffplay blieb stumm — Journal-bewiesen); WAV über `aplay -D default`; LUFS-Pegelangreifen in der ffmpeg-Kette
- **Radio-Steuerung**: Manager-Spiegel (isPlaying/currentTrack) an zentraler Quellen-Brücke — Starts von Kiosk, PC oder API erscheinen überall; ⏸/Pause bei Radio = echtes Stopp, ▶ startet den letzten Sender (`lastStation` überlebt stop()); Radio-Stop emittiert Display-Sprache (`playbackStopped`) → Now-Playing-Leisten räumen überall auf
- **Charts-Such-Drossel**: 3,5 s Mindestabstand zwischen Spotify-Suchen · 429-Cooling (Retry-After) mit freundlichen Meldungen · Vorwärmen: Cache-frisch-Skip, 4 s Abstand, Selbstansatz nach Budget-Freigabe · Teillisten komplette Apple-Reihenfolge + 30-min-TTL · CH_TTL 12 h · Prewarm-Killer (früher 90+ Suchen je Start = 17-h-429) behoben
- Ein-Player: `POST /api/sources/play` mit leerem Körper zählt als „kein Track" (Radio-Restart-Weg)

### Fixed
- Verbindungsanzeige hing am laufenden Titel — korrekt an der Statusantwort
- Warteschlangen-Marker liest `queueIndex` · Radio-Doppelknupfe (Tabellen-Klick + eigener Handler) entflechtet
- PC-Port liefert `Cache-Control: no-store` (kein Mischstand aus altem app.js)
- SpieltzeSchätzung: Epoch-Anker statt Absolutzeit („29972719:47"-Fehler) · LIVE-Ring für Streams
- Feld-Pakete von `/system`, `/network`, `/storage` entpackt (`system`/`network`-Nesting, `mountPoint`-Schreibweise)
- GPIO-Aktionen akzeptieren blanke Texte (kein Paar-Zerteilung → Ein-Buchstaben-Dropdowns)
- Boot-Logo-Verfahren: 565-Rohbild per mmap in fb0 (SDL/ANSI-Kompromisse beiseite) + Installer-Zweig auf oberster Ebene

## [1.0.0] — ursprüngliche Freigabe

- Kiosk-UI (:3000) mit Wiedergabe/Bibliothek/Radio/Spotify · NAS-Scan mit Genres/Cover · Spotify-Connect (spotifyd/golr) · HA-MQTT-Discovery · GPIO-Dienst · Installer/update.sh · dmix-Audio-Share
