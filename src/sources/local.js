/**
 * Local Media Source
 * Handles file system scanning and playback from local storage or network shares
 */

const fs = require('fs');
const pathModule = require('path');
const path = pathModule;
const EventEmitter = require('events');
const Chokidar = require('chokidar');

// Optional decoder modules (available on some platforms only)
// Playback falls back to fs streaming if these are unavailable
let flacjs = null;
let mpg123Player = null;
try {
  flacjs = require('flacjs');
} catch (e) {
  console.warn('⚠️ flacjs nicht verfügbar - FLAC-Dekodierung über System-Decoder');
}
try {
  mpg123Player = require('mpg123-player');
} catch (e) {
  console.warn('⚠️ mpg123-player nicht verfügbar - MP3-Wiedergabe über System-Decoder');
}

class LocalSource extends EventEmitter {
  constructor(options) {
    super();
    this.id = 'local';
    this.name = 'Local Media';
    this.paths = [];
    this.chapters = {};
    this.currentTrackPath = null;
    this.isPlaying = false;
    this.scanInterval = 60000; // Rescan every 60 seconds
    this.chokidar = null;

    // ── Musik-Ordner: BOOTFEST aus data/music-dir.json (vom Ordner-Pick) ──
    // Die Datei gewinnt VOR allen options/Env-Defaults (Nutzerwill).
    try {
      const cfg = JSON.parse(fs.readFileSync(pathModule.join(__dirname, '..', '..', 'data', 'music-dir.json'), 'utf8'));
      if (cfg.path) {
        this.paths = [cfg.path];
        console.log('📂 Musik-Ordner (Bibliothek-Config, bootfest): ' + cfg.path);
        return;
      }
    } catch (e) { /* keine Config — normale Bootstrap-Kette */ }

    if (options && options.paths) {
      this.paths = options.paths.filter(p => p);
    } else {
      this.scanDefaultPaths();
    }
  }

  scanDefaultPaths() {

    // ── Musik-Ordner: BOOTFEST aus der Bibliothek-Config (data/music-dir.json) ──
    // Unabhängig von .env/systemd/Mount-Race: Der Ordner-Pick schreibt die Datei,
    // der Scanner liest sie — auch wenn der Mount beim Boot noch nicht da ist
    // (er "lebt auf", sobald systemd ihn einhängt).
    try {
      const cfg = JSON.parse(fs.readFileSync(pathModule.join(__dirname, '..', '..', 'data', 'music-dir.json'), 'utf8'));
      if (cfg.path) {
        this.paths = [cfg.path];
        console.log('📂 Musik-Ordner (Bibliothek-Config): ' + cfg.path);
        return;
      }
    } catch (e) { /* keine Config vorhanden */

    }
    // Fallback: MUSIC_DIR aus dem Umgebungswert (einmalig in die Config migrieren)
    const custom = (process.env.MUSIC_DIR || '').trim();
    if (custom) {
      this.paths = [custom];
      try { fs.writeFileSync(pathModule.join(__dirname, '..', '..', 'data', 'music-dir.json'), JSON.stringify({ path: custom, updatedAt: Date.now() }), 'utf8'); } catch (e) {}
      console.log('📂 Musik-Ordner (MUSIC_DIR, nach Bibliothek-Config migriert): ' + custom);
      return;
    }

    const defaultPaths = [
      '/media/pi',                  // Pi: USB mount
      '/media',                     // Pi: common USB mount (may not exist)
      '/mnt/media/',                // Pi: alternative mount point
      '/music',                     // Pi: generic music folder
      process.env.HOME ? require('path').join(process.env.HOME, 'Music') : null,  // User music folder
      process.env.MUSIC_DIR         // Custom env var
    ];

    const validPaths = [];
    
    defaultPaths.forEach(p => {
      if (p) {
        try {
          const exists = fs.existsSync(p);
          if (exists) {
            validPaths.push(p);
          }
        } catch (e) {
          // Skip inaccessible paths silently
        }
      }
    });
    
    this.paths = validPaths;
    console.log(`📂 Local sources scanned: ${validPaths.length} paths -> ${validPaths.join(', ') || 'keine gefunden'}`);
  }

  /**
   * Recursively scan a directory for audio files
   * @param {string} dirPath - Directory to scan
   * @returns {Promise<Array>} Found tracks with metadata
   */
  async scan(dirPath) {
    try {
      const tracks = [];
      
      // Resolve to absolute path (dirPath param, path module for resolution)
      const resolvedPath = pathModule.resolve(dirPath);
      
      if (!fs.existsSync(resolvedPath)) {
        console.log(`⚠️ Path does not exist: ${resolvedPath}`);
        return [];
      }

      const extensions = ['.mp3', '.flac', '.ogg', '.wav', '.m4a'];
      const skipDirs = new Set(['node_modules', '.git', 'lost+found', '$RECYCLE.BIN', 'System Volume Information']);
      
      const scanRecursive = async (dir) => {
        let entries;
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (e) {
          return; // Permission denied etc. - skip silently
        }

        // Yield zwischen Ordnern — blockiert kein Event-Loop (NAS-Mount-Sicherheit)
        await new Promise((r) => setImmediate(r));

        for (const file of entries) {
          if (file.name.startsWith('.')) continue;              // versteckte Dateien
          if (file.name.startsWith('._')) continue;             // AppleDouble-Müll
          const filePath = pathModule.join(dir, file.name);

          if (file.isDirectory()) {
            // Skip hidden directories and system folders
            if (!file.name.startsWith('.') && !skipDirs.has(file.name)) {
              await scanRecursive(filePath);
            }
          } else if (extensions.includes(pathModule.extname(file.name).toLowerCase())) {
            tracks.push({
              title: file.name.replace(/\.[^/.]+$/, ''),
              artist: '', // Extracted later via music-metadata if needed
              album: '',
              cover: null,
              path: filePath,
              filename: file.name
            });
          }
        }
      };

      await scanRecursive(resolvedPath);

      console.log(`📂 Scan abgeschlossen: ${tracks.length} Tracks in ${resolvedPath}`);
      this.emit('scan', { path: resolvedPath, count: tracks.length });
      return tracks;

    } catch (error) {
      console.error('Local source scan error:', error.message);
      return [];
    }
  }

  async getDirContents(dirPath) {
    try {
      // Read the directory directly (non-recursive) so folders stay visible
      const resolved = pathModule.resolve(dirPath);
      const result = {
        path: dirPath,
        tracks: [],
        folders: []
      };

      if (!fs.existsSync(resolved)) {
        return result;
      }

      const entries = await fs.promises.readdir(resolved, { withFileTypes: true });
      const audioExt = ['.mp3', '.flac', '.ogg', '.wav', '.m4a'];

      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;

        const entryPath = pathModule.join(resolved, entry.name);

        if (entry.isDirectory()) {
          result.folders.push({ name: entry.name, path: entryPath });
        } else if (audioExt.includes(pathModule.extname(entry.name).toLowerCase())) {
          result.tracks.push({
            title: entry.name.replace(/\.[^/.]+$/, ''),
            artist: '',
            album: '',
            cover: null,
            path: entryPath,
            filename: entry.name,
            type: pathModule.extname(entry.name).slice(1)
          });
        }
      }

      return result;
    } catch (error) {
      console.error('Error getting directory contents:', error.message);
      return { tracks: [], folders: [] };
    }
  }

  startScan() {
    // Never watch root/unix system directories - they crash the FS watcher
    const systemIgnores = [
      '**/node_modules/**', '**/.git/**',
      '/dev/**', '/proc/**', '/sys/**',
      '**/.Trash/**', '**/lost+found/**'
    ];

    // Netzwerk-Mounts NICHT watchen (chokidar über cifs/nfs = Dauerlast auf Pi 3);
    // die Bibliothek (Einstellungen → Speicher) indiziert Netzwerk-Ordner stattdessen.
    let netMounts = new Set();
    try {
      fs.readFileSync('/proc/mounts', 'utf8').split('\n').forEach((l) => {
        const p = l.split(' ');
        if (/\bcifs\b|\bnfs\d?\b|\bsmbfs\b|\bfuse\./.test(l) && p[1]) netMounts.add(p[1]);
      });
    } catch (e) { /* Nicht-Linux */ }

    const watchPaths = this.paths.filter((p) =>
      p && !['/dev', '/proc', '/sys', '/'].includes(p)
      && ![...netMounts].some((m) => p === m || p.startsWith(m + '/'))
    );

    if (watchPaths.length === 0) {
      console.log('📂 Keine beobachtbaren Musik-Ordner - Dateiwatching deaktiviert');
      return;
    }

    if (!this.chokidar) {
      this.chokidar = Chokidar.watch(watchPaths, {
        persistent: true,
        ignoreInitial: true,
        depth: 6,
        ignored: systemIgnores
      });

      // CRITICAL: error handler prevents server crash on EBADF etc.
      this.chokidar.on('error', (err) => {
        console.warn('⚠️ Filewatcher Fehler (nicht kritisch):', err.message || err);
      });

      this.chokidar.on('add', (p) => {
        this.emit('fileAdded', p);
        console.log(`🎵 File added to queue: ${p}`);
      });

      this.chokidar.on('change', (p) => {
        this.emit('fileChanged', p);
      });

      this.chokidar.on('unlink', (p) => {
        this.emit('fileRemoved', p);
        console.log(`🗑️ File removed from queue: ${p}`);
      });
    }
  }

  stopScan() {
    if (this.chokidar) {
      this.chokidar.close();
      this.chokidar = null;
    }
  }

  /**
   * Initialize the local source
   * Filewatching (chokidar) ist STANDARDMÄSSIG AUS: die Musik-Bibliothek
   * (Einstellungen → Speicher → „Bibliothek scannen") ist der Index —
   * ein Dauer-Watch über USB/NAS-Mounts erzeugt auf Pi 3 nur CPU-Last.
   * Für Live-Adds optional: FILEWATCH=1 in der .env.
   */
  async initialize() {
    console.log('📂 Local Media Source initialisiert');
    if ((process.env.FILEWATCH || '') === '1') {
      try {
        this.startScan();
      } catch (e) {
        console.warn('⚠️ Dateisystem-Watching nicht möglich:', e.message);
      }
    } else {
      console.log('📂 Filewatching aus (Bibliothek ist der Index) — FILEWATCH=1 schaltet es ein');
    }
    return true;
  }

  /**
   * Select the system audio player available on this platform
   * Raspberry Pi: mpg123 (MP3), ffplay (FLAC/OGG/WAV), aplay (WAV)
   * macOS (Dev):  afplay
   */
  _resolvePlayer(filePath, gainDb) {
    const ext = path.extname(filePath).toLowerCase();
    const isLinux = process.platform === 'linux';

    if (isLinux) {
      // ALSA DIREKT: ffmpeg -f alsa greift real nach ALSA default (dmix) —
      // ffplay lief via SDL-Audio und blieb auf dem Box-Stapel STUMM (Beweis: Radio spielte, kein Ton)
      const alsargs = ['-f', 'alsa', '-ar', '44100', '-ac', '2', 'default'];
      // Lautstärke-Ausgleich: bei bekanntem LUFS-Unterschied alles durch ffmpeg mit
      // Volume-Filter leiten (entschlüsselt mp3/m4a/flac und passt den Pegel an)
      if (typeof gainDb === 'number' && isFinite(gainDb) && gainDb !== 0) {
        return { cmd: 'ffmpeg', args: ['-loglevel', 'error', '-i', filePath, '-af', 'volume=' + gainDb.toFixed(2) + 'dB', '-ac', '2', '-ar', '44100', '-f', 'alsa', 'default'], gainDb };
      }
      if (ext === '.mp3') return { cmd: 'mpg123', args: ['-a', 'default', filePath] };
      if (ext === '.wav') return { cmd: 'aplay', args: ['-q', '-D', 'default', filePath] };
      return { cmd: 'ffmpeg', args: ['-loglevel', 'error', '-i', filePath, ...alsargs] };
    }
    // macOS fallback for development (kein Pegel-Aufwert dort)
    return { cmd: 'afplay', args: [filePath] };
  }

  /**
   * Play a local track by spawning the system audio player.
   * On Raspberry Pi output goes through ALSA -> HiFiBerry DAC+.
   */
  async play(track) {
    const filePath = typeof track === 'string' ? track : (track && (track.path || track.filename));
    
    if (!filePath || !fs.existsSync(filePath)) {
      console.warn(`⚠️ Datei nicht gefunden: ${filePath}`);
      return false;
    }

    // VORHERIGE Wiedergabe SANFT beenden (SIGTERM → der Player detachet sauber von
    // ALSA/dmix). SIGKILL hinterlässt Stale-IPC — der NÄCHSTE Player kriegt dann
    // 'unable to open slave' (Journal-Beweis: Play#1 kam, Play#2 starb beim Andocken).
    const { killOrphanedPlayers } = require('../audio-janitor');
    killOrphanedPlayers();                       // Waisen-Hänger (dmix-Master-Blockierer) zuerst weg
    if (this.playerProcess) {
      this.isPlaying = false;                                  // exit-Handler des alten Prozesses stilllegen
      const prev = this.playerProcess;
      await new Promise((done) => {
        const to = setTimeout(() => { try { prev.kill('SIGKILL'); } catch (e) {} setTimeout(done, 50); }, 400);
        prev.once('exit', () => { clearTimeout(to); done(); });
        try { prev.kill('SIGTERM'); } catch (e) { clearTimeout(to); done(); }
      });
      this.playerProcess = null;
      this.emit('playbackStopped');
    } else {
      this.stop();
    }

    // LAUTSTÄRKE-AUSGLEICH: gespeicherten LUFS-Gewinn des Titels verwenden (falls gemessen)
    const gainRaw = (track && typeof track === 'object') ? track.gainDb : null;
    const gainDb = (typeof gainRaw === 'number' && isFinite(gainRaw)) ? gainRaw : null;
    const { cmd, args } = this._resolvePlayer(filePath, gainDb);
    if (gainDb != null && gainDb !== 0) console.log('🎚️ Pegel-Angleich: ' + (gainDb > 0 ? '+' : '') + gainDb.toFixed(1) + ' dB (' + path.basename(filePath) + ')');

    try {
      const { spawn } = require('child_process');
      this.playerProcess = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      // stderr JOURNALIN: Player-Fehler (z. B. 'Device or resource busy' bei ALSA-Konkurrenz)
      // müssen im Journalctl sichtbar sein statt still verworfen zu werden
      const p = this.playerProcess;
      const errChunks = [];
      const t0 = Date.now();
      p.stderr.on('data', (d) => { if (errChunks.length < 12) errChunks.push(String(d).slice(0, 200)); });
      
      this.currentTrackPath = filePath;
      this.currentTrack = {
        title: path.basename(filePath).replace(/\.[^/.]+$/, ''),
        path: filePath,
        filename: path.basename(filePath),
        format: path.extname(filePath).slice(1),
        startedAt: new Date().toISOString()
      };
      // VORENREICHERUNG: Routen-Metadaten (Titel/Interpret/Album/Cover) BEFORE the playbackStarted emit
      if (track && typeof track === 'object') {
        ['title', 'artist', 'album', 'cover', 'durationMs', 'format', 'gainDb'].forEach((k) => {
          if (track[k] != null && track[k] !== '' && !(k === 'cover' && !track[k]) && (k !== 'gainDb' || typeof track[k] === 'number')) this.currentTrack[k] = track[k];
        });
      }
      this.isPlaying = true;
      
      console.log(`▶️ Wiedergabe: ${this.currentTrack.title} (${cmd})`);
      this.emit('playbackStarted', this.currentTrack);
      
      this.playerProcess.on('exit', (code) => {
        const ranMs = Date.now() - t0;
        if (this.isPlaying) {
          this.isPlaying = false;
          const quick = ranMs < 4000;
          const errText = errChunks.join('').trim();
          if (quick) {
            console.warn(`⚠️ Player (${cmd}) starb nach ${ranMs} ms — Code ${code}` +
              (errText ? ` · stderr: ${errText.split('\n').slice(0, 4).join(' | ').slice(0, 400)}` : ' · ohne stderr'));
            if (/busy|locked|resource/i.test(errText)) console.warn('🔴 ALSA-Gerät belegt — scripts/audio-share.sh (dmix) ausführen, damit Spotify-Speaker + lokal/Radio teilen.');
            if (/ENONET|Unknown error 524/i.test(errText)) console.warn('🔴 HDMI-Audio ohne angeschlossenen Bildschirm (-ENONET) — Wiedergabe unmöglich, bis ein Display/Ton-Ziel vorhanden ist.');
          }
          this.emit('playbackFinished', { code, file: filePath, deadMs: quick ? ranMs : 0, reason: quick && errText ? errText.split('\n')[0].slice(0, 140) : '' });
          const Jan = require('../audio-janitor');
          Jan.recordDeath({ kind: 'local', cmd, code, ranMs, stderr: errText.slice(0, 600), file: filePath });
        }
      });
      
      return true;
      
    } catch (error) {
      console.error(`❌ Wiedergabe fehlgeschlagen (${cmd}):`, error.message);
      return false;
    }
  }

  /**
   * Pause playback (SIGSTOP on player process)
   */
  pause() {
    if (this.playerProcess && this.isPlaying) {
      try {
        this.playerProcess.kill('SIGSTOP');
        this.isPlaying = false;
        this.emit('playbackPaused');
        console.log('⏸️ Wiedergabe pausiert');
        return true;
      } catch (e) {
        console.warn('⚠️ Pause fehlgeschlagen:', e.message);
        return false;
      }
    }
    return false;
  }

  /**
   * Resume playback (SIGCONT on player process)
   */
  resume() {
    if (this.playerProcess && !this.isPlaying) {
      try {
        this.playerProcess.kill('SIGCONT');
        this.isPlaying = true;
        this.emit('playbackResumed');
        console.log('▶️ Wiedergabe fortgesetzt');
        return true;
      } catch (e) {
        console.warn('⚠️ Resume fehlgeschlagen:', e.message);
        return false;
      }
    }
    return false;
  }

  /**
   * Stop playback and kill the player process
   */
  stop() {
    if (this.playerProcess) {
      try {
        this.playerProcess.kill('SIGKILL');
      } catch (e) { /* process may already be gone */ }
      this.playerProcess = null;
    }
    this.isPlaying = false;
    this.currentTrack = null;   // STOPY-REINIGUNG: ohne dies bliebe der letzte Titel in
                                // /api/sources/current-track stehen → Player-Leiste im
                                // Hauptmenü trotz STOPPING (nur PAUSIERT soll sie halten)
    this.emit('playbackStopped');
    return true;
  }

  /**
   * Seek is not supported by the spawned player - restart at offset (ffplay only)
   */
  async seek(seconds) {
    if (this.currentTrack) {
      return this.play({ path: this.currentTrack.path, offset: seconds });
    }
    return false;
  }

  /**
   * Get info about the currently playing track
   */
  getTrackInfo() {
    return this.currentTrack;
  }
}

module.exports = LocalSource;
