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

  /** Genre-Anreicherung via Spotify-Interpreten-Genres (Provider wird vom Server gesetzt) */
  setGenreProvider(fn) { this.genreProvider = fn; }

  /** Für jeden Interpreten ohne Genres: per Provider nachschlagen (300 ms Abstand) */
  async enrichArtistGenres() {
    if (!this.genreProvider) return;
    const list = this.artists.filter((a) => !(this.db.artistGenres[a.name] || []).length);
    if (!list.length) return;
    let done = 0, ok = 0;
    for (const a of list) {
      try {
        const g = await this.genreProvider(a.name);
        if (g && g.length) { this.db.artistGenres[a.name] = g; ok++; }
      } catch (e) { /* Spotify nicht bereit — nächster Scan läuft erneut */ }
      done++;
      this.emit('progress', { phase: 'genres', done, total: list.length, enriched: ok });
      await new Promise((r) => setTimeout(r, 300));   // Frequenz-Bandbreite schonen
    }
    if (ok) { this.db.scannedAt = this.db.scannedAt; this.save(); }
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
    emit({ phase: 'start', dirs: dirs || this.db.dirs });
    this.progress = { phase: 'start', done: 0, total: 0 };
    let lastProgressEmit = 0;
    const throttledEmit = (st) => {
      const now = Date.now();
      if (now - lastProgressEmit > 500) { lastProgressEmit = now; emit(st); }
    };
    if (this._abort) throw ABORT();

    // 1) Dateien + Playlisten einsammeln (ASYNCHRON: yieldet zwischen Ebenen,
    //    damit der Server auch bei riesigen Bäumen bedienbar bleibt)
    const SKIP = ['/proc', '/sys', '/dev', '/boot', '/run', '/snap', '/opt/librebeatbox'];
    const files = [];
    const plists = [];
    let dirsWalked = 0, lastWalkEmit = 0;
    const walk = async (dir, depth) => {
      if (this._abort) throw ABORT();
      let entries;
      try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) { return; }
      await new Promise((r) => setImmediate(r));        // Event-Loop atmen lassen
      if (this._abort) throw ABORT();
      dirsWalked++;
      const subDirs = [];
      for (const d of entries) {
        if (d.name.startsWith('.')) continue;                 // versteckte Dateien/Ordner
        if (d.name.startsWith('._')) continue;                // AppleDouble-Müll (macOS, CIFS)
        const full = path.join(dir, d.name);
        if (d.isDirectory()) {
          if (SKIP.some((s) => full === s || full.startsWith(s + '/'))) continue;
          if (depth > 8) continue;
          subDirs.push(full);
        } else if (d.isFile()) {
          const ext = path.extname(d.name).toLowerCase();
          if (AUDIO_EXT.has(ext)) files.push(full);
          else if (PLIST_EXT.has(ext)) plists.push(full);
        }
      }
      if (Date.now() - lastWalkEmit > 3000) {
        lastWalkEmit = Date.now();
        this.progress = { phase: 'walk', done: dirsWalked, total: files.length };
        emit({ phase: 'walk', dirs: dirsWalked, files: files.length });
      }
      for (const s of subDirs) await walk(s, depth + 1);
    };
    for (const d of (dirs || [])) {
      if (this._abort) throw ABORT();
      try {
        if (fs.existsSync(d) && fs.statSync(d).isDirectory()) { await this._walkRoot(d, depth); }
      } catch (e) {
        if (e && e.__abort) throw e;   // Abbruch darf nicht geschluckt werden
      }
      if (this._abort) throw ABORT();
    }

    // 2) Metadaten lesen (inkrementell, 3 Reader parallel, 20 s Timeout je Datei)
    const total = files.length;
    emit({ phase: 'files', total });
    this.progress = { phase: 'parse', done: 0, total };
    let mm = null;
    try { mm = require('music-metadata'); }
    catch (e2) { console.warn('⚠️ music-metadata fehlt — Tags werden übersprungen (Genre via Ordnerstruktur)'); }
    const old = new Map(this.db.tracks.map((t) => [t.path, t]));
    const tracks = [];
    let done = 0, lastEmit = 0, lastJournal = 0;
    const parseOne = async (f) => {
      try {
        const st = await fs.promises.stat(f);
        const prev = old.get(f);
        if (prev && prev.mtime === st.mtimeMs && prev.size === st.size) {
          tracks.push(prev);
          return;
        }
        let meta = null;
        if (mm) {
          meta = await Promise.race([
            mm.parseFile(f, { duration: false }),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000)),
          ]);
        }
        const c = (meta && meta.common) || {};
        // Cover aus Tags — EINE Datei je Album (Dedup), abgelegt unter /covers/
        let cover = null;
        const pics = (c.picture || []);
        if (pics.length) {
          try {
            const pic = pics[0];
            const ext = (pic.format && pic.format.includes('png')) ? '.png' : '.jpg';
            const coverKey = [c.artists && c.artists[0], c.album].join('|');
            const fname = 'a' + require('crypto').createHash('md5').update(coverKey).digest('hex').slice(0, 16) + ext;
            const fpath = pathModule.join(__dirname, '..', '..', 'data', 'covers', fname);
            if (!fs.existsSync(fpath)) {
              fs.mkdirSync(path.dirname(fpath), { recursive: true });
              fs.writeFileSync(fpath, pic.data);
            }
            cover = '/covers/' + fname;
          } catch (e2) { /* cover optional */ }
        }
        const fb = this._fallbackMeta(path.dirname(f), dirs);   // Ordnerstruktur: Interpreten/Album-Fallback
        const artistsArr = [].concat(c.artists || []).filter(Boolean);
        const artistOut = artistsArr[0] || c.artist || fb.artist;
        const base = path.basename(f);                          // Album-Fallback nie den Dateinamen erfinden
        const albumOut = c.album || (fb.album && fb.album !== base && fb.album !== path.basename(f, path.extname(f)) ? fb.album : (fb.artist || ''));
        tracks.push({
          path: f,
          name: c.title || path.basename(f, path.extname(f)),
          artist: artistOut,
          artists: artistsArr.length ? artistsArr : ([artistOut].filter(Boolean)),
          album: albumOut,
          cover,
          genres: this._normalizeGenres([].concat(c.genre || []), path.dirname(f), dirs),
          durationSec: c.duration ? Math.round(c.duration) : 0,
          year: c.year || null,
          mtime: st.mtimeMs, size: st.size,
        });
      } catch (e) {
        const fb = this._fallbackMeta(path.dirname(f), dirs);
        tracks.push({
          path: f,
          name: path.basename(f, path.extname(f)),
          artist: fb.artist, artists: ([fb.artist].filter(Boolean)), album: fb.album,
          genres: [],                     // Genre ohne Tags nicht erfinden (Interpreten-Datenbank)
          durationSec: 0, year: null, mtime: 0, size: 0, cover: null,
        });
      }
      done++;
      this.progress = { phase: 'parse', done, total };
      const now = Date.now();
      if (now - lastEmit > 400) { lastEmit = now; emit({ phase: 'parse', done, total }); }
      if (done - lastJournal >= 250) { lastJournal = done; console.log(`📚 Bibliothek: ${done}/${total} Tags gelesen …`); }
    };
    const PARALLEL = Math.max(1, parseInt(process.env.LIB_SCAN_PARALLEL || '2', 10));
    let idx = 0;
    const worker = async () => {
      while (idx < files.length) {
        if (this._abort) throw ABORT();
        const f = files[idx++];
        await parseOne(f);
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    tracks.sort((a, b) => a.path.localeCompare(b.path));
    console.log(`📚 Bibliothek-Scan: speichere ${tracks.length} Tracks …`);

    // 3) Playlisten lesen
    emit({ phase: 'playlists', count: plists.length });
    const playlists = [];
    let known = tracks.map((t) => t.path);
    for (const pf of plists) {
      try {
        const resolved = this._readPlaylist(pf, known);
        if (resolved.length) {
          playlists.push({
            name: path.basename(pf, path.extname(pf)),
            file: pf,
            tracks: resolved,
          });
        }
      } catch (e) { /* defekte Playlist skip */ }
    }

    this.db.dirs = (dirs || this.db.dirs);
    this.db.tracks = tracks;
    this.db.playlists = playlists;
    this.db.scannedAt = Date.now();
    this.save();
    emit({
      phase: 'done',
      tracks: tracks.length,
      playlists: playlists.length,
      genres: this.genres.length,
      seconds: Math.round((Date.now() - (this.db.scannedAt - 0)) / 1000),
    });
  }

  /** Genres aus Tags; Fallback: erste Ebene unter dem Scan-Root (Musik/<Genre>/…) */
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
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }

  get albums() {
    const m = new Map();
    for (const t of this.db.tracks) {
      if (t.artist && t.album) m.set(t.artist + ' — ' + t.album, (m.get(t.artist + ' — ' + t.album) || 0) + 1);
    }
    return [...m.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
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

module.exports = { MusicLibrary, musicLibrary: new MusicLibrary() };
