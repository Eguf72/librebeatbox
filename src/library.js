/**
 * Musik-Bibliothek — Scanner + Datenbank (JSON) + Genre-Index
 *
 * Scannt die lokalen Musik-Ordner (USB / NAS-Mounts) nach:
 *   - Titeln  (mp3/flac/ogg/m4a/wav/…; Tags via music-metadata)
 *   - Playlisten (.m3u/.m3u8/.pls/.xspf — Tracks werden aufgespürt)
 * und legt alles in data/library.json ab. Genres kommen aus den Tags;
 * fehlen sie, hilft die Ordnerstruktur (Musik/<Genre>/…).
 *
 * Inkrementell: unveränderte Dateien (mtime+size) werden nicht neu gelesen.
 * Der Server broadcastet Fortschritt als Socket-Event 'libraryScan'.
 */
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { EventEmitter } = require('events');

const AUDIO_EXT = new Set(['.mp3', '.flac', '.ogg', '.oga', '.m4a', '.aac', '.wav', '.opus', '.wma', '.aiff', '.aif']);
const PLIST_EXT = new Set(['.m3u', '.m3u8', '.pls', '.xspf']);

class MusicLibrary extends EventEmitter {
  constructor() {
    super();
    this.dbPath = path.join(__dirname, '..', 'data', 'library.json');
    this.db = { version: 3, scannedAt: 0, dirs: [], tracks: [], playlists: [], artistGenres: {} };
    this.scanning = false;
    this.load();
  }

  load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.dbPath, 'utf8'));
      // Schema normalisieren — fehlende Felder (z. B. artistGenres in \u00e4lteren DB-St\u00e4nden, Version 3) mit Leerwerten f\u00fcllen,
      // sonst crasht jede Genre-Abfrage mit "Cannot read properties of undefined (reading 'ABBA')".
      if (Array.isArray(j.tracks) && j.version === this.db.version) {
        this.db = {
          version: this.db.version,
          scannedAt: j.scannedAt || 0,
          dirs: (Array.isArray(j.dirs) ? j.dirs : []),
          tracks: j.tracks,
          playlists: (Array.isArray(j.playlists) ? j.playlists : []),
          artistGenres: (j.artistGenres && typeof j.artistGenres === 'object') ? j.artistGenres : {},
        };
      } else {
        console.log('📚 Bibliotheks-DB alt (Version ' + (j.version || '?') + ' ≠ ' + this.db.version + ') — nächster Scan baut sie neu auf');
      }
      console.log(`📚 Bibliothek geladen: ${this.db.tracks.length} Titel · ${this.db.playlists.length} Playlisten`);
    } catch (e) { /* erste Leihe */ }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      const tmp = this.dbPath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.db));
      fs.renameSync(tmp, this.dbPath);
    } catch (e) { console.warn('⚠️ Bibliothek nicht speicherbar:', e.message); }
  }

  /** Genre-Anreicherung: Spotify (primär) + MusicBrainz-Fallback (Provider wird vom Server gesetzt) */
  setGenreProvider(fn) { this.genreProvider = fn; }

  /** MusicBrainz-Genres (Interpreten-Tags, kein Schlüssel nötig, ~1 Anfrage/s) */
  async _mbGenres(name) {
    const url = 'https://musicbrainz.org/ws/2/artist?query=' + encodeURIComponent('artist:"' + name + '"') + '&limit=1&fmt=json';
    const fetchOnce = () => fetch(url, { headers: { 'User-Agent': 'LibreBeatbox/1.0 (https://github.com/Eguf72/librebeatbox)' } });
    let res = null;
    for (let attempt = 0, waits = [0, 1700, 3400]; attempt < 3; attempt++) {
      if (waits[attempt]) await new Promise((r) => setTimeout(r, waits[attempt]));
      res = await fetchOnce();
      if (res.status !== 503) break;                 // nur Burst-Grenze 503 wiederholen
    }
    if (!res.ok) throw new Error('MusicBrainz HTTP ' + res.status);
    const d = await res.json();
    const a = (d.artists || [])[0];
    return ((a && a.tags) || [])
      .sort((x, y) => (y.count || 0) - (x.count || 0))
      .slice(0, 3)
      .map((t) => t.name);
  }

  /** Für jeden Interpreten ohne Genres: Spotify-Suche → Fallback MusicBrainz, Abklingzeit bei 429 */
  async enrichArtistGenres() {
    if (this.enriching) { console.log('🎤 Genre-Anreicherung läuft bereits — übersprungen'); return; }
    if (!this.genreProvider) { console.warn('🎤 Genre-Anreicherung: kein Provider gesetzt (Spotify-Wiring fehlt!)'); return; }
    const list = this.artists.filter((a) => !(this.db.artistGenres[a.name] || []).length);
    if (!list.length) { console.log('🎤 Genre-Anreicherung: alle Interpreten haben Genres'); return; }
    this.enriching = true;
    let done = 0, ok = 0, misses = 0, fails = 0;
    console.log('🎤 Genre-Anreicherung gestartet: ' + list.length + ' Interpreten ohne Genres (Spotify → Fallback MusicBrainz …)');
    try {
      for (const a of list) {
        let g = null, quelle = '';
        // 1) Spotify — außer in der Abklingzeit-Sperre (Too many requests)
        if (this.genreProvider && Date.now() >= (this.spotifyCooldownUntil || 0)) {
          try {
            g = await this.genreProvider(a.name);
            if (g && g.length) quelle = 'Spotify';
          } catch (e) {
            if (e && e.__rate) {
              const ra = (e.retryAfter || 0) * 1000;
              const cd = Math.min((ra > 0 ? ra : 5 * 60 * 1000), 6 * 3600 * 1000);   // Spotify-Limit ernst nehmen (z. B. 84 144 s), max. 6 h
              this.spotifyCooldownUntil = Date.now() + cd;
              console.warn('🎤 Spotify: ' + String(e.message || e).slice(0, 100) + ' — Abklingzeit ' + Math.round(cd / 60000) + ' Minuten, MusicBrainz übernimmt');
            } else { fails++; if (fails <= 3) console.warn('🎤 Spotify «' + a.name + '» FEHLER:', String(e.message || e).slice(0, 120)); }
          }
        }
        // 2) MusicBrainz-Fallback
        if (!(g && g.length)) {
          try {
            g = await this._mbGenres(a.name);
            if (g && g.length) quelle = 'MusicBrainz';
          } catch (e2) {
            fails++;
            if (fails <= 3) console.warn('🎤 MusicBrainz «' + a.name + '» FEHLER:', String(e2.message || e2).slice(0, 100));
          }
        }
        if (g && g.length) {
          this.db.artistGenres[a.name] = g; ok++;
          if (ok <= 5) console.log('🎤 ' + a.name + ' → ' + g.slice(0, 3).join(', ') + ' (' + quelle + ')');
        } else { misses++; if (misses <= 3) console.warn('🎤 KEIN Genre gefunden: «' + a.name + '»'); }
        done++;
        this.emit('progress', { phase: 'genres', done, total: list.length, enriched: ok });
        await new Promise((r) => setTimeout(r, 1100));   // ~1 Anfrage/s (MusicBrainz-Freundlichkeit)
      }
      if (ok) this.save();
    } finally {
      this.enriching = false;
      console.log('🎤 Genre-Anreicherung fertig: ' + ok + ' Interpreten erfasst · ' + misses + ' ohne Genre · ' + fails + ' API-Fehler (von ' + list.length + ') · Genres im Index: ' + this.genres.length);
    }
    this.emit('progress', { phase: 'genresDone', artists: list.length, enriched: ok });
  }

  /** WIRKSAME Genres eines Titels: eigene Tags ∪ Genre der Interpreten */
  _effectiveGenres(t) {
  const key = (x) => String(x || '').toLowerCase();
  const disp = (x) => String(x || '');
  const base = (t.genres || []).map((g) => ({ k: key(g), d: disp(g) }));
  const ag = (this.db.artistGenres || {})[t.artist || ''];
  if (ag) for (const g of ag) { const k = key(g), d = disp(g); base.push({ k, d }); }
  return base;
  }

  get genres() {
    const m = new Map();
    for (const t of this.db.tracks) {
      for (const g of this._effectiveGenres(t)) { if (!m.has(g.k)) m.set(g.k, { k: g.k, d: g.d }); m.get(g.k).c = (m.get(g.k).c || 0) + 1; }
    }
    return [...m.values()]
      .map((v) => ({ name: v.d, count: v.c }))
      .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name, 'de'));
  }

  /** Startet den Scan (Hintergrund). Läuft schon einer → Abbruch + automatischer Neustart. */
  startScan(dirs) {
    // Doppelte Pfade raus (schluckt auch Duplikat-Übergaben aus Hooks)
    dirs = [...new Set(dirs || [])];
    if (this.scanning) {
      // laufenden Scan abbrechen — der neue startet automatisch nach dessen Ende
      this._abort = true;
      this._pendingDirs = dirs;
      console.log('📚 Laufender Scan wird abgebrochen — neuer Scan startet danach automatisch');
      return false;
    }
    this._abort = false;
    this._pendingDirs = null;
    this.scanning = true;
    const t0 = Date.now();
    console.log('📚 Bibliothek-Scan gestartet: ' + (dirs || []).join(', '));
    this._scan(dirs)
      .then((st) => {
        if (st && st.tracks != null) {
          console.log('📚 Bibliothek-Scan fertig: ' + st.tracks + ' Titel · ' + st.playlists + ' Playlisten · ' + st.genres + ' Genres in ' + Math.round((Date.now() - t0) / 1000) + ' s');
        }
      })
      .catch((e) => {
        if (e && e.__abort) { console.log('📚 Scan abgebrochen (neue Konfiguration übernommen)'); }
        else {
          console.error('📚 Bibliothek-Scan Fehler:', e.message);
          this.emit('progress', { phase: 'error', message: e.message });
        }
      })
      .finally(() => {
        this.scanning = false;
        if (this._pendingDirs && this._pendingDirs.length) {
          const d = this._pendingDirs;
          this._pendingDirs = null;
          setTimeout(() => this.startScan(d), 200);
        }
      });
    return true;
  }

  async _scan(dirs) {
    const emit = (st) => this.emit('progress', st);
    const ABORT = () => { const e = new Error('__abort__'); e.__abort = true; return e; };
    const t0 = Date.now();
    this.progress = { phase: 'start', done: 0, total: 0 };
    emit({ phase: 'start', dirs: dirs || this.db.dirs });

    // ── PIPELINE: Walk + Parse-Worker laufen parallel ────────────────
    // Ordner werden asynchron durchsucht; gefundene Titel sofort von
    // PARALLEL Readern geparsed. fs.promises + setImmediate halten das
    // Event-Loop bedienbar (Status/Suche antworten auch während des Scans).
    const TRACK_EXT = new Set(['.mp3', '.flac', '.ogg', '.oga', '.m4a', '.aac', '.wav', '.opus', '.wma', '.aiff', '.aif']);
    const PLIST_EXT = new Set(['.m3u', '.m3u8', '.pls', '.xspf']);
    const PARALLEL = Math.max(1, parseInt(process.env.LIB_SCAN_PARALLEL || '2', 10) || 2);

    const dirsList = (dirs && dirs.length) ? dirs : (this.db.dirs || []);
    const tracks = [];
    const plists = [];
    const queue = [];            // gefundene Titel — Parser holt hier ab
    let queueIdx = 0;
    let walkEnded = false;
    let dirCount = 0;
    let parsed = 0;
    let lastEmit = 0;

    const tick = (kind) => {
      const now = Date.now();
      if (now - lastEmit > 500) {
        lastEmit = now;
        this.progress = (kind === 'walk')
          ? { phase: 'walk', dirs: dirCount, files: queue.length, done: parsed }
          : { phase: 'parse', done: parsed, total: queue.length };
        emit(Object.assign({}, this.progress));
        console.log('📚 Bibliothek-Scan: Ordner ' + dirCount + ' · Tags gelesen ' + parsed + (walkEnded ? ' von ' + queue.length + ' Titeln' : ' · Suche läuft …'));
      }
    };

    const parseOne = async (f) => {
      const fb = this._fallbackMeta(path.dirname(f), dirsList);
      const track = {
        path: f, name: path.basename(f, path.extname(f)),
        artist: fb.artist, artists: ([fb.artist].filter(Boolean)), album: fb.album,
        genres: [], durationSec: 0, year: null, mtime: 0, size: 0, cover: null,
      };
      try {
        const st = await fs.promises.stat(f);
        track.mtime = st.mtimeMs; track.size = st.size;
        let meta = null;
        try {
          const mm = require('music-metadata');
          meta = await Promise.race([
            mm.parseFile(f, { duration: true }),   // Laufzeit LIEFERN — sonst bleibt durationSec=0 und die UI zeigt keine Länge
            new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout')), 20000)),
          ]);
        } catch (pe) { /* ohne Tags → Dateinamen-Fallback */ }
        const c = (meta && meta.common) || {};
        track.name = c.title || track.name;
        track.artist = (c.artists && c.artists[0]) || c.artist || fb.artist;
        const arr = (c.artists || []).filter(Boolean);
        track.artists = arr.length ? arr : ([track.artist].filter(Boolean));
        track.album = c.album || (fb.album && fb.album !== path.basename(f) && fb.album !== path.basename(f, path.extname(f)) ? fb.album : (fb.artist || ''));
        track.genres = this._normalizeGenres([].concat(c.genre || []), path.dirname(f), dirsList);
        track.year = c.year || null;
        track.durationSec = c.duration ? Math.round(c.duration) : 0;
        // Cover aus den Tags — EINE Datei je Album (Dedup), unter data/covers/
        const pics = (c.picture || []);
        if (pics.length) {
          try {
            const pic = pics[0];
            const ext = (pic.format && pic.format.includes('png')) ? '.png' : '.jpg';
            const fname = 'a' + crypto.createHash('md5').update([track.artist, track.album].join('|')).digest('hex').slice(0, 16) + ext;
            const fpath = path.join(__dirname, '..', 'data', 'covers', fname);
            if (!fs.existsSync(fpath)) {
              fs.mkdirSync(path.join(__dirname, '..', 'data', 'covers'), { recursive: true });
              fs.writeFileSync(fpath, pic.data);
            }
            track.cover = '/covers/' + fname;
          } catch (e2) { /* Cover optional */ }
        }
      } catch (e) { /* Fallback-Zeile bleibt */ }
      tracks.push(track);
    };

    const worker = async () => {
      for (;;) {
        if (this._abort) return;
        if (queueIdx < queue.length) {
          const f = queue[queueIdx++];
          await parseOne(f);
          parsed++;
          tick('parse');
          await new Promise((r) => setImmediate(r));
          continue;
        }
        if (walkEnded) return;
        await new Promise((r) => setImmediate(r));
      }
    };
    const workers = Array.from({ length: PARALLEL }, () => worker());   // Parser starten SOFORT — sie fressen, während der Walk liefert

    const walk = async (dir, depth) => {
      if (this._abort || depth > 8) return;
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
      catch (e) { return; }
      dirCount++;
      tick('walk');
      await new Promise((r) => setImmediate(r));   // Event-Loop atmen lassen (CIFS-Latenz)
      if (this._abort) return;
      for (const d of entries) {
        const nm = d.name;
        if (nm.startsWith('.') || nm.startsWith('._')) continue;    // versteckt + AppleDouble-Müll (CIFS)
        const full = path.join(dir, nm);
        if (d.isDirectory()) {
          if (nm.toLowerCase() === 'lost+found') continue;
          await walk(full, depth + 1);
        } else if (d.isFile()) {
          const ext = path.extname(nm).toLowerCase();
          if (TRACK_EXT.has(ext)) queue.push(full);
          else if (PLIST_EXT.has(ext)) plists.push(full);
        }
        if (this._abort) return;
      }
    };

    for (const d of dirsList) {
      if (this._abort) break;
      await walk(d, 0);
    }
    walkEnded = true;
    await Promise.all(workers);     // Parser arbeiten die Queue leer

    if (this._abort) {
      this.progress = { phase: 'aborted', done: parsed, total: parsed };
      this.emit('progress', { phase: 'aborted', parsed: parsed });
      throw ABORT();                  // DB NICHT überschreiben — alte Bibliothek bleibt
    }

    // Playlisten (Titel sind komplett → Auflösung auf bekannte Pfade)
    this.emit('progress', { phase: 'playlists', count: plists.length });
    const playlists = [];
    const knownPaths = tracks.map((t) => t.path);
    for (const pf of plists) {
      try {
        const resolved = this._readPlaylist(pf, knownPaths);
        if (resolved.length) {
          playlists.push({ name: path.basename(pf, path.extname(pf)), file: pf, tracks: resolved });
        }
      } catch (e) { /* defekte Playlist: auslassen */ }
    }

    tracks.sort((a, b) => a.path.localeCompare(b.path));
    this.db.dirs = dirsList;
    this.db.tracks = tracks;
    this.db.playlists = playlists;
    this.db.scannedAt = Date.now();
    this.save();

    const summary = {
      tracks: tracks.length, playlists: playlists.length, genres: this.genres.length,
      seconds: Math.round((Date.now() - t0) / 1000),
    };
    this.progress = { phase: 'done', done: tracks.length, total: tracks.length };
    this.emit('progress', Object.assign({ phase: 'done' }, summary));
    return summary;
  }

  _normalizeGenres(raw, fileDir, scanDirs) {
    const out = new Set();
    for (const g of [].concat(raw || [])) {
      String(g || '').split(/[;,/|]/).forEach((x) => {
        const s = x.trim();
        if (s.length > 1 && s.length < 40) out.add(s);
      });
    }
    return [...out];
  }

  /** Playlist-Datei lesen und Einträge auf bekannte Titelpfade auflösen */
  _readPlaylist(pf, knownPaths) {
    const ext = path.extname(pf).toLowerCase();
    const txt = fs.readFileSync(pf, 'utf8');
    const baseDir = path.dirname(pf);
    const lines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let entries = [];
    if (ext === '.pls') {
      entries = lines.filter((l) => /^File\d+=/i.test(l)).map((l) => l.slice(l.indexOf('=') + 1));
    } else if (ext === '.xspf') {
      entries = [...txt.matchAll(/<location>([^<]+)<\/location>/gi)].map((m) =>
        decodeURIComponent(m[1].replace(/^file:\/\//, '')));
    } else {
      entries = lines.filter((l) => !l.startsWith('#'));
    }
    const knownBase = new Map(knownPaths.map((f) => [path.basename(f).toLowerCase(), f]));
    const resolved = [];
    for (let e of entries) {
      if (/^(https?|rtsp):\/\//i.test(e)) continue;          // Streams hier außen vor
      let p = e.startsWith('file://') ? decodeURIComponent(e.replace(/^file:\/\//, '')) : e;
      if (!p.startsWith('/')) p = baseDir + '/' + p;
      p = path.normalize(p);
      if (fs.existsSync(p)) { resolved.push(p); continue; }
      const hit = knownBase.get(path.basename(p).toLowerCase());
      if (hit) resolved.push(hit);
    }
    return resolved;
  }

  /** Interpreten-Index: aus Tags, Fallback aus der Ordnerstruktur (Interpret/Album-Ebenen) */
  get artists() {
    const m = new Map();
    for (const t of this.db.tracks) {
      for (const a of (t.artists || [t.artist].filter(Boolean))) {
        m.set(a, (m.get(a) || 0) + 1);
      }
    }
    return [...m.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => libSortKey(a.name).localeCompare(libSortKey(b.name), 'de'));
  }

  get albums() {
    const m = new Map();
    for (const t of this.db.tracks) {
      if (!t.artist || !t.album) continue;
      const key = t.artist + ' — ' + t.album;
      const e = m.get(key);
      if (e) {
        e.count++;
        if (t.year && (!e.year || t.year < e.year)) e.year = t.year;   // frühestes Jahr der Titel ≈ Erscheinungsjahr
        if (t.cover && !e.cover) e.cover = t.cover;
      } else {
        m.set(key, { name: key, count: 1, cover: t.cover || null, artist: t.artist, album: t.album, year: t.year || null });
      }
    }
    return [...m.values()]
      .sort((a, b) => libSortKey(a.name).localeCompare(libSortKey(b.name), 'de'));
  }

  /** Alben EINES Interpreten (Interpreten → Alben → Titel) */
  artistAlbums(artist) {
    const needle = String(artist || '').toLowerCase();
    const my = this.db.tracks.filter((t) => (t.artists || [t.artist].filter(Boolean)).some((a) => String(a).toLowerCase() === needle));
    const m = new Map();
    for (const t of my) {
      if (!t.album) continue;
      const e = m.get(t.album);
      if (e) {
        e.count++;
        if (t.year && (!e.year || t.year < e.year)) e.year = t.year;
        if (t.cover && !e.cover) e.cover = t.cover;
      } else {
        m.set(t.album, { name: t.album, album: t.album, artist: t.artist, count: 1, year: t.year || null, cover: t.cover || null });
      }
    }
    return [...m.values()]
      .sort((a, b) => (a.year || 9e9) - (b.year || 9e9) || libSortKey(a.name).localeCompare(libSortKey(b.name), 'de'));
  }

  /** Jahrzehnte-Index: Erscheinungsjahr in 10er-Blöcken */
  get decades() {
    const m = new Map();
    for (const t of this.db.tracks) {
      if (!t.year) continue;
      const d = Math.floor(t.year / 10) * 10;
      const label = d + 'er';
      m.set(label, (m.get(label) || 0) + 1);
    }
    return [...m.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => (parseInt(b.name, 10) || 0) - (parseInt(a.name, 10) || 0));
  }

  /** Interpreten-Fallback aus der Ordnerstruktur: Musik/<Interpret>/<Album>/Titel */
  _fallbackMeta(fileDir, scanDirs) {
    const roots = scanDirs || this.db.dirs || [];
    for (const r of roots) {
      if (fileDir.startsWith(r + path.sep)) {
        const rest = fileDir.slice((r + path.sep).length).split(path.sep);
        return { artist: rest[0] || '', album: rest[1] || '' };
      }
    }
    return { artist: '', album: '' };
  }

  /** Abfragen */
  queryTracks({ genre, artist, album, year, decade, q, limit = 200, offset = 0 } = {}) {
    let list = this.db.tracks;
    if (genre) list = list.filter((t) => this._effectiveGenres(t).some((g) => g.k === String(genre).toLowerCase()));
    if (artist) list = list.filter((t) => (t.artists || [t.artist].filter(Boolean)).some((a) => a.toLowerCase() === String(artist).toLowerCase()));
    if (album) list = list.filter((t) => (t.album || '').toLowerCase() === String(album).toLowerCase());
    if (year || decade) {
      const d = decade ? parseInt(decade, 10) : null;
      list = list.filter((t) => {
        if (!t.year) return false;
        if (year && String(t.year) !== String(year)) return false;
        if (d && Math.floor(t.year / 10) * 10 !== d) return false;
        return true;
      });
    }
    if (q) {
      const s = String(q).toLowerCase();
      list = list.filter((t) =>
        // ALLE Attribute: Titel · Interpret · Album · Genres · Jahr · Dateiname/Pfad
        (t.name || '').toLowerCase().includes(s) ||
        (t.artist || '').toLowerCase().includes(s) ||
        (t.album || '').toLowerCase().includes(s) ||
        (t.year ? String(t.year) : '').includes(s) ||
        (t.genres || []).some((g) => g.toLowerCase().includes(s)) ||
        (t.path || '').toLowerCase().includes(s));
    }
    const total = list.length;
    return { total, tracks: list.slice(offset || 0, (offset || 0) + Math.min(limit, 500)) };
  }

  playlistByFile(file) { return this.db.playlists.find((p) => p.file === file); }
}

/** SORTKEY: grammatische Artikel am Anfang ignorieren („Die Toten Hosen" sortiert unter T,
//   „The Beatles" unter B …) + Umlaute/French-ACCENT neutralisieren (ä→a, é→e) */
function libSortKey(name) {
  let k = String(name || '').trim().toLowerCase();
  // Französische Anhang-Artikel OHNE Leerzeichen: „l’amour“ → „amour“ (auch mit Typografie-Apostel)
  const fr = k.match(/^l[\u2019'](.+)$/i);
  if (fr && fr[1].trim().length >= 2) k = fr[1].trim();
  const m = k.match(/^(?:the|der|die|das|des|den|dem|ein|eine|einem|einer|einen|a|an|l[\u2019']|le|la|les|el|los|las|il|lo|gli|un|una|uno|von(?:\s+dem)?|vom|de\s+la)\s+(.+)$/i);
  if (m && m[1].trim().length >= 2) k = m[1].trim();
  return k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u00df/g, 'ss');
}

module.exports = { MusicLibrary, musicLibrary: new MusicLibrary(), libSortKey };
