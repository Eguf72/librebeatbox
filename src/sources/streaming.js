/**
 * Spotify Source – OAuth2 (PKCE) + Web-API-Steuerung
 *
 * Login-Flow:
 *   1. Browser → GET /api/streaming/spotify/login
 *   2. Spotify-Accounts (Zustimmung) → Callback → Code + PKCE-Verifier → Tokens
 *   3. Tokens (Access + Refresh) landen in data/spotify-tokens.json
 *
 * Fähigkeiten:
 *   - Read: Profil, Playlists, Liked Tracks, Suche            (Free & Premium)
 *   - Playback-Steuerung (play/pause/next/…): braucht Spotify-PREMIUM
 *     – steuert das AKTIVE Spotify-Gerät (z. B. Handy/PC in der Spotify-App)
 *
 * .env:
 *   SPOTIFY_CLIENT_ID=…         (developer.spotify.com → Dashboard → App)
 *   SPOTIFY_REDIRECT_URI=http://<PI-IP>:3000/api/streaming/spotify/callback
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');

const ACCOUNT_BASE = 'https://accounts.spotify.com';
const API_BASE = 'https://api.spotify.com/v1';
const SCOPE = [
  'user-read-private',
  'user-read-email',
  'user-read-playback-state',
  'user-modify-playback-state',
  'user-read-currently-playing',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
  'streaming',
  'user-top-read',
  'user-read-recently-played',
  'user-read-playback-position',
].join(' ');

/** Track-Objekt (Spotify) → UI-Form (cover = Albbild für Duo/Grid-Ansichten) */
const _trackMap = (t) => ({
  uri: t.uri,
  name: t.name,
  artist: (t.artists && t.artists[0] && t.artists[0].name) || '',
  album: (t.album && t.album.name) || '',
  duration: Math.round((t.duration_ms || 0) / 1000),
  cover: (t.album && t.album.images && t.album.images[0] && t.album.images[0].url) || null,
});

class StreamingSource extends EventEmitter {
  constructor(options) {
    super();
    this.id = 'spotify';
    this.name = 'Spotify';
    this.serviceType = options && options.serviceType || 'spotify';
    this.clientId = process.env.SPOTIFY_CLIENT_ID || '';
    this.redirectUri = process.env.SPOTIFY_REDIRECT_URI ||
      `http://127.0.0.1:${process.env.PORT || 3000}/api/streaming/spotify/callback`;
    this.clientSecret = process.env.SPOTIFY_CLIENT_SECRET || '';
    // Fallback: Zugangsdaten aus data/settings.json (überlebt Neuinstallationen!)
    try {
      const _sc = ((JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'settings.json'), 'utf8')) || {}).spotify) || {};
      if (!this.clientId && _sc.clientId) this.clientId = _sc.clientId;
      if (!this.clientSecret && _sc.clientSecret) this.clientSecret = _sc.clientSecret;
    } catch (e) {}

    this.tokens = null;      // {access_token, refresh_token, expires_at}
    this.user = null;        // {name, id, product, premium}
    this.pkce = null;        // aktiver Login {verifier, state}
    this.isConnected = false;
    this.pollTimer = null;
    this.currentStatus = null;

    this.tokenPath = path.join(__dirname, '..', '..', 'data', 'spotify-tokens.json');
    this._loadTokens();

    this.isPlaying = false;
    this.currentTrack = null;
  }

  /* ────────────────────────── Tokens ────────────────────────── */
  _loadTokens() {
    try {
      if (fs.existsSync(this.tokenPath)) {
        this.tokens = JSON.parse(fs.readFileSync(this.tokenPath, 'utf8'));
        this.isConnected = !!this.tokens;
        console.log(`🎧 Spotify-Tokens geladen (${this.isConnected ? 'verbunden' : 'leer'})`);
      }
    } catch (e) {
      console.warn('⚠️ Spotify-Tokens nicht lesbar:', e.message);
    }
  }

  _saveTokens() {
    try {
      const dir = path.dirname(this.tokenPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.tokenPath, JSON.stringify(this.tokens), 'utf8');
    } catch (e) {
      console.warn('⚠️ Spotify-Tokens nicht gespeichert:', e.message);
    }
  }

  /* ────────────────────────── OAuth (PKCE) ────────────────────────── */
  /** Login-URL (PKCE-Flow) – redirect_uri IMMER Loopback (127.0.0.1:PORT).
   *  Grund: Spotify erlaubt als Redirect-URIs nur https — AUSSER Loopback (http://127.0.0.1).
   *  Damit läuft der Login am Display automatisch zurück; am PC leert die callback-Seite
   *  → PC-Seite „Manuelle Vollendung" (Adresszeile einfügen) schließt dort ab. */
  /** Redirect für den AUFRUFENDEN Bildschirm-Kontext: PC → Box-IP:3000, Display → Loopback.
      Spotify erlaubt Loopback nur mit 127.0.0.1 — die BOX-IP-Norm macht der PC-Login vollautomatisch */
  redirectForHost(hostHeader) {
    try {
      let h = String(hostHeader || '').split(':')[0] || '';
      if (!h || h === 'localhost') {
        const ifs = require('os').networkInterfaces();
        outer: for (const k of Object.keys(ifs)) {
          for (const a of (ifs[k] || [])) {
            if (a.family === 'IPv4' && !a.internal) { h = a.address; break outer; }
          }
        }
      }
      if (!h) h = '127.0.0.1';
      return 'http://' + h + ':3000/api/streaming/spotify/callback';
    } catch (e) { return this.redirectUri; }
  }

  getLoginUrl(redirectOverride) {
    if (!this.clientId) return null;
    const verifier = crypto.randomBytes(48).toString('base64url');
    this.pkce = { verifier, state: crypto.randomBytes(12).toString('base64url'), redirectUri: redirectOverride || this.redirectUri };
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    // PKCE persistieren (überlebt Service-Restarts zwischen Login-Start und Callback)
    try {
      const d = path.join(__dirname, '..', '..', 'data');
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'spotify-pkce.json'), JSON.stringify(this.pkce), 'utf8');
    } catch (e) { /* best effort */ }
    const params = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      redirect_uri: this.pkce.redirectUri,   // exakt die aus dem Ursprung-Gerät (Token-Austausch muss dasselbe nutzen)
      state: this.pkce.state,
      scope: SCOPE,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    return `${ACCOUNT_BASE}/authorize?${params.toString()}`;
  }

  async _tokenRequest(params) {
    const res = await fetch(`${ACCOUNT_BASE}/api/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error_description || j.error || 'Spotify-Token-Fehler');
    this.tokens = {
      access_token: j.access_token,
      refresh_token: j.refresh_token || (this.tokens && this.tokens.refresh_token) || null,
      expires_at: Date.now() + ((j.expires_in || 3600) - 30) * 1000,
      scope: j.scope || '',
    };
    this._saveTokens();
    this.isConnected = true;
    return this.tokens;
  }

  /** Callback-Code → Tokens → Profil laden */
  async completeLogin(code, state) {
    // PKCE: Memory bevorzugt, sonst die persistierte Datei (Reboot/Restart-fest)
    let pkce = this.pkce;
    if (!pkce) {
      try {
        pkce = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'spotify-pkce.json'), 'utf8'));
      } catch (e) { pkce = null; }
    }
    if (!pkce) throw new Error('Keine laufende Anmeldung – im Spotify-Menü erneut „Verbinden“ antippen');
    if (String(state) !== String(pkce.state)) {
      throw new Error('CSRF/State-Mismatch (Login erneut starten)');
    }
    await this._tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: pkce.redirectUri || this.redirectUri,   // EXAKT die URI aus dem Authorize-Schritt
      client_id: this.clientId,
      code_verifier: pkce.verifier,
    });
    this.pkce = null;
    try { fs.unlinkSync(path.join(__dirname, '..', '..', 'data', 'spotify-pkce.json')); } catch (e) { /* egal */ }
    await this._loadMe();
    this._startPoll();
    return { user: this.user };
  }

  async _loadMe() {
    const me = await this._api('/me');
    const wasPremium = !!(this.user && this.user.premium);
    this.user = {
      name: me.display_name || me.id,
      id: me.id,
      product: me.product || 'unknown',
      premium: me.product === 'premium' || (me.product === 'unknown' && wasPremium),
    };
  }

  async _refreshAccessToken() {
    if (!this.tokens || !this.tokens.refresh_token) throw new Error('Kein Spotify-Refresh-Token');
    await this._tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: this.tokens.refresh_token,
      client_id: this.clientId,
    });
  }

  /* ────────────────────────── Web API ────────────────────────── */
  async _api(p, { method = 'GET', body, raw } = {}) {
    if (!this.tokens) throw new Error('Spotify nicht verbunden');
    if (Date.now() >= (this.tokens.expires_at || 0)) {
      await this._refreshAccessToken();
    }

        const auth = this.tokens ? ('Bearer ' + this.tokens.access_token) : null;
    let speakerMode = false;
    if (!auth) {
      const st = await this._maybeSpeakerToken();
      if (!st) throw new Error('Spotify nicht verbunden');
      speakerMode = true;
    }
    const res = await fetch(API_BASE + p, {
      method,
      headers: {
        Authorization: speakerMode ? ('Bearer ' + this._spk) : auth,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401) {          // Token frisch ziehen & 1x wiederholen (Speaker: neues golr-token)
      if (speakerMode) { this._spk = null; this._spkUntil = 0; }
      else await this._refreshAccessToken();
      return this._api(p, { method, body, raw });
    }
    if (res.status === 204) return { __status: 204 };
    if (res.status === 429) {
      // Rate-Limit sauber markieren (Retry-After honorieren kann der Aufrufer)
      const wait = parseInt(res.headers.get('retry-after') || '0', 10) || 0;
      const e = new Error('Too many requests (Spotify-Limit' + (wait ? ' · Retry-After ' + wait + 's' : '') + ')');
      e.__rate = true; e.retryAfter = wait;
      throw e;
    }
    if (res.status === 404) {
      // 404 = Endpunkt/Objekt nicht gefunden — mit PFAD + Antwortkörper sprechen (Feb-2026-Diagnose)
      const body = await res.text().catch(() => '');
      if (p.startsWith('/me/player')) throw new Error('Kein Spotify-Gerät verfügbar – Spotify-App öffnen oder spotifyd prüfen (systemctl status spotifyd)');
      throw new Error('404 für ' + p + (body ? ' · ' + body.slice(0, 160) : ''));
    }
    if (res.status === 403) {
      // 403 = Spotify verweigert: Scope fehlt ODER Free-Account. Echter Grund, nicht pauschal "Premium"
      const t = await res.json().catch(() => ({}));
      const why = (t.error && t.error.message) || '';
      const reason = (t.error && t.error.reason) || '';
      if (String(why + reason).toLowerCase().includes('scope')) {
        throw new Error('Spotify-Scope fehlt am Token – bitte Abmelden + erneut Verbinden (neuer Consent)' + (reason ? ` [${reason}]` : ''));
      }
      throw new Error((why || 'Spotify verweigert (403)') + (reason ? ` [${reason}]` : ''));
    }
    if (!res.ok) {
      const t = await res.json().catch(() => ({}));
      throw new Error((t.error && t.error.message) || `Spotify HTTP ${res.status}`);
    }
    const ct = res.headers.get('content-type') || '';
    return ct.includes('json') ? res.json() : {};
  }

  /* ───── Öffentliche Methoden (Bibliothek) ───── */
  async status() {
    let spk = await this._spkFromDiskSafe();
    try { const s2 = await this._maybeSpeakerToken(); if (s2) spk = s2; } catch (e) { /* golr aus */ }
    if (!spk) spk = await this._spkFromDiskSafe();
    const base = {
      connected: !!(this.tokens || spk),
      speakerPaired: !!spk,
      clientIdSet: !!(this.clientId || spk),   // Kopplung zählt als Verbindungsweg (EINFACH-WEG)
      user: this.user,
      premium: !!(this.user && this.user.premium),
      scopes: (this.tokens && this.tokens.scope) || '',
      redirectUri: this.redirectUri,
    };
    // Produktsignal unklar → echter Premium-Test über /me/player (Premium nötig)
    if (this.tokens && (!this.user || !this.user.product || this.user.product === 'unknown')) {
      try {
        const res = await this._api('/me/player');
        if (res && res.__status === 200) {
          // 200 mit Player-Daten = definitiv Premium (Player-Endpunkte sind Premium-Endpunkte)
          base.premium = true;
          base.premiumSource = 'player-probe';
          if (this.user) this.user.premium = true;
        } else {
          // 204 = kein aktiver Player — sagt nichts über den Tarif aus
          base.premiumSource = 'unbestimmbar (kein aktiver Player)';
        }
      } catch (e) {
        const m = String(e.message);
        if (m.indexOf('Premium') > -1 || m.indexOf('403') > -1) {
          base.premium = false;
          base.premiumSource = 'player-probe (kein Premium-Playback)';
          if (this.user) this.user.premium = false;
        } else {
          base.premiumSource = 'unbestimmbar (' + m.slice(0, 60) + ')';
        }
      }
    }
    return base;
  }

  async requireConn() {
    if (this.tokens) return;
    // SPEAKER-FASSUNG (go-librespot gepaart): Web-API läuft mit dem Token des Speakers —
    // keine Spotify-Anmeldeformulare nötig (der einfache Weg)
    const st = await this._maybeSpeakerToken();
    if (!st) throw new Error('Erst Spotify verbinden — Koppeln per Code reicht ✓');
    this._speakerMode = true;
  }

  /** Token ÜBER DEN SPEAKER (go-librespot /token): gepaart → Web-API ohne Anmeldeseite */
  /** Rueckfall-Helfer: letztgueltiges Speaker-Token von der Platte */
  async _spkFromDiskSafe() {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'speaker-token.json'), 'utf8'));
      if (j && j.token && Date.now() - (j.at || 0) < 50 * 60000) {
        this._spk = j.token;
        this._spkUntil = (j.at || 0) + 50 * 60000;
        return j.token;
      }
    } catch (e) { return null; }
    return null;
  }

  async _maybeSpeakerToken() {
    if (this._spk && Date.now() < (this._spkUntil || 0)) return this._spk;
    try {
      const r = await fetch('http://localhost:3680/token', { method: 'POST', signal: AbortSignal.timeout(5000) });
      if (r.status === 204) return null;
      if (!r.ok) return null;
      const j = await r.json().catch(() => null);
      if (!j || !j.token) return null;
      this._spk = j.token;
      this._spkUntil = Date.now() + 45 * 60000;
      return j.token;
    } catch (e) { return null; }
  }

  /** golr-INTERN-API: Kontextlisten (Alben/Playlists/Artist) OHNE Web-API-Budget */
  async golrContextTracks(uri, waitMs) {
    const enc = encodeURIComponent(uri);
    const get = async () => {
      try {
        const r = await fetch('http://localhost:3680/context/tracks?uri=' + enc, { signal: AbortSignal.timeout(6000) });
        if (r.status === 204 || !r.ok) return null;
        return await r.json();
      } catch (e) { return null; }
    };
    const t0 = Date.now();
    let d = await get();
    while (d && d.ready === false && Date.now() - t0 < (waitMs || 6000)) { await new Promise((r) => setTimeout(r, 700)); d = await get(); }
    if (d && (d.tracks || []).some((e) => e.track)) return d;   // auch TEILFassungen: die geladenen Titel sind nutzbar
    return (d && d.ready) ? d : null;
  }

  /** golr-BIBLIOTHEK: Playlists/Alben des GEPAAARTEN Kontos (interne API, kein OAuth noetig) */
  async golrLibrary(kind) {
    try {
      const r = await fetch('http://localhost:3680/library/' + kind, { signal: AbortSignal.timeout(8000) });
      if (r.status === 204 || !r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
  }

  /** golr-SUCHE (interne API, kein Budget) */
  async golrSearch(params) {
    const q = new URLSearchParams(params || {}).toString();
    try {
      const r = await fetch('http://localhost:3680/search/tracks?' + q, { signal: AbortSignal.timeout(8000) });
      if (r.status === 204 || !r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
  }

  async search(q, { type = 'track', limit = 30 } = {}) {
    await this.requireConn();
    // INTERNE SUCHE zuerst (golr pathfinder — KEIN Web-API-Budget, Feb-2026-immun):
    try {
      const g = await this.golrSearch({ q, limit: Math.min(10, Math.max(1, limit)) });
      if (g && (g.items || []).length) {
        return g.items.map((it) => ({
          uri: it.uri,
          name: it.name,
          artist: (it.artist_names || []).join(', '),
          album: it.album_name || '',
          cover: it.album_cover_url || null,
          duration: Math.round((it.duration || 0) / 1000),
          albumUri: it.album_uri || null,
        }));
      }
      if (g) return [];   // definitiv nichts gefunden — die Web-API bleibt aufgespart
    } catch (e) { /* weiter mit der Web-API */ }
    // ── Such-DROSSEL: schützt das enge Feb-2026-Suchbudget (429 = Tageslimit!) ──
    const now0 = Date.now();
    if ((this._searchCooldownUntil || 0) > now0) {
      const min0 = Math.max(1, Math.round(((this._searchCooldownUntil - now0) / 60000)));
      throw new Error('Spotify-Suche pausiert (Suchbudget) — wieder in ~' + min0 + ' min. Wiedergabe und «Liste abspielen» über Connect laufen weiter ✓');
    }
    const last0 = this._lastSearchAt || 0;
    if (last0 && now0 - last0 < 3500) await new Promise((r) => setTimeout(r, Math.min(3500 - (now0 - last0), 10000)));
    try {
      this._lastSearchAt = Date.now();
      // Spotify Feb-2026: /search limit max 10 (vorher 50)
      const data = await this._api(`/search?q=${encodeURIComponent(q)}&type=${type}&limit=${Math.min(10, Math.max(1, limit))}`);
      return (data.tracks && data.tracks.items || []).map((t) => ({
        uri: t.uri,
        name: t.name,
        artist: (t.artists && t.artists[0] && t.artists[0].name) || '',
        album: (t.album && t.album.name) || '',
        cover: (t.album && t.album.images && t.album.images[0] && t.album.images[0].url) || null,
        duration: Math.round((t.duration_ms || 0) / 1000),
      }));
    } catch (e0) {
      if (e0 && e0.__rate) {
        const sec0 = Math.min(Math.max(e0.retryAfter || 0, 300), 86400);
        this._searchCooldownUntil = Date.now() + sec0 * 1000;
        const min0 = Math.max(1, Math.round(sec0 / 60));
        throw new Error('Spotify-Suche pausiert (Suchbudget) — wieder in ~' + min0 + ' min. Wiedergabe und «Liste abspielen» über Connect laufen weiter ✓');
      }
      throw e0;
    }
  }

  /** CHARTS & AUTOMATISCHES: Spotify-eigene Chartlisten — STABILITY: bekannte Liste-IDs zuerst
   *  (die Top-50-Listen von Spotify sind stabil und öffentlich), Suche nur als Fallback */
  async chartPlaylistId(name) {
    await this.requireConn();
    const KNOWN = {
      'Top 50 - Global': '37i9dQZF1DXcBWIGoYBM5M',
      'Top 50 - Deutschland': '37i9dQZF1DX0XUsuxWHRQd',
      'Viral 50 - Global': '37i9dQZF1DX10zKzsJ2jva',
    };
    if (KNOWN[name]) return KNOWN[name];
    const data = await this._api(`/search?q=${encodeURIComponent(name)}&type=playlist&limit=10`);
    // Form-tolerieren: klassisch data.playlists.items, Feb-2026 ggf. data.items
    let items = [];
    try {
      items = (data.playlists && (data.playlists.items || data.playlists.results)) || data.items || [];
    } catch (e) { items = []; }
    const isOfficial = (p) => {
      const oid = (p && p.owner && String(p.owner.id || '').toLowerCase()) || '';
      const oname = (p && p.owner && String(p.owner.name || p.owner.display_name || '').toLowerCase()) || '';
      return oid === 'spotify' || oname === 'spotify';
    };
    const eqName = (s) => (String(s || '').toLowerCase().replace(/\s+/g, ' ').trim());
    const hit = items.find(isOfficial) || items.find((p) => eqName(p && p.name) === eqName(name)) || null;
    if (!hit) throw new Error('Chartliste "' + name + '" nicht gefunden (keine offizielle Spotify-Liste in der Suche)');
    return hit.id;
  }

  async chartTracks(name, limit = 50) {
    const id = await this.chartPlaylistId(name);
    const tracks = await this.playlistTracks(id);
    return { playlistId: id, name: name.replace(/ - /g, ' – '), tracks: tracks.slice(0, limit) };
  }

  /** Spotify-Empfehlungen nach Genres (Entdeckungen / Genre-Mix) — Feb-2026-tolerant */
  async recommendations(seedGenres, { limit = 25 } = {}) {
    await this.requireConn();
    const seeds = (seedGenres || []).filter(Boolean).slice(0, 4).map((g) => 'seed_genres=' + encodeURIComponent(g)).join('&');
    if (!seeds) throw new Error('Keine Genres für Empfehlungen');
    const data = await this._api(`/recommendations?${seeds}&limit=${Math.min(50, Math.max(1, limit))}`);
    return this._mapRecommendations(data);
  }

  /** Empfehlungen-Feb-2026-tolerant: tracks (klassisch) ODER items (umbenannt) lesen */
  _mapRecommendations(data) {
    const errs = [];
    for (const b of [data.tracks, data.items, data.recommendations]) {
      if (Array.isArray(b) && b.length) {
        const out = b.map((t) => {
          const tt = (t && (t.track || t.item)) || t;
          return (tt && tt.uri) ? _trackMap(tt) : null;
        }).filter(Boolean);
        if (out.length) return out;
      }
    }
    return [];
  }

  /** Album per Name+Artist suchen (Apple-RSS-Chart → Spotify-Titelliste) */
  async albumIdBySearch(name, artist) {
    await this.requireConn();
    const q = `${artist ? 'artist:"' + artist + '" ' : ''}album:"${name}"`;
    const data = await this._api(`/search?q=${encodeURIComponent(q)}&type=album&limit=5`);
    const items = (data.albums && data.albums.items) || [];
    const hit = items[0] || null;
    if (!hit) throw new Error('Album "' + name + '" nicht auf Spotify gefunden');
    return hit.id;
  }

  async myPlaylists() {
    await this.requireConn();
    const data = await this._api('/me/playlists?limit=50');
    return (data.items || []).map((p) => ({
      id: p.id,
      name: p.name,
      // Feb-2026: tracks → items umbenannt (Feld heisst jetzt items.total)
      tracks: (p.items && p.items.total) || (p.tracks && p.tracks.total) || 0,
      image: p.images && p.images[0] && p.images[0].url || null,
    }));
  }

  async playlistTracks(id) {
    await this.requireConn();
    // Feb-2026: Endpunkte wechseln — VIELE Varianten probieren (items/tracks/Bare-Objekt/Me-Form)
    // und die Fehler (mit Spotify-Antwortkörpern) in die DIAG schieben — damit die Form
    // aus der REALEN Antwort lesbar ist statt geraten
    this._lastPlaylistDiag = { id, errs: [] };
    let data = null;
    let lastErr = null;
    const tried = [];
    const eid = encodeURIComponent(id);
    for (const p of [
      `/playlists/${eid}/items?limit=100`,
      `/playlists/${eid}/tracks?limit=100`,
      `/playlists/${eid}`,
      `/playlist/${eid}/items?limit=100`,        // Feb-2026?: Singular-Form
      `/playlist/${eid}/tracks?limit=100`,       // Feb-2026?: Singular-Form
      `/playlist/${eid}`,                        // Feb-2026?: Singular-Bare
      `/me/playlists/${eid}/items?limit=100`,    // Me-Form (Feb-2026?)
    ]) {
      tried.push(p);
      try { data = await this._api(p); break; }
      catch (e) {
        lastErr = e;
        const diag = this._lastPlaylistDiag;
        if (diag && diag.errs) diag.errs.push({ p: p.slice(0, 80), msg: String(e.message).slice(0, 240) });
      }
    }
    if (!data) throw new Error('Playlist ' + id + ' nicht lesbar; versucht: ' + tried.join(' · ') + (lastErr ? ' — ' + lastErr.message : ''));
    const buckets = [data.items, data.tracks, Array.isArray(data) ? data : null];
    let rows = [];
    for (const b of buckets) {
      if (!Array.isArray(b)) continue;
      rows = b.map((v) => {
        const t = (v && (v.track || v.item)) || v;
        return (t && t.uri) ? _trackMap(t) : null;
      }).filter(Boolean);
      if (rows.length) break;
    }
    if (!rows.length) {
      // Gesammelte Endpoint-Fehler (mit Spotify-Antwortkörpern) nicht verlieren:
      const errs = (this._lastPlaylistDiag && this._lastPlaylistDiag.errs) || [];
      try {
        let spalt = [], nestedArr = null;
        const dig = (obj, pathD, depth, bag) => {
          if (!obj || typeof obj !== 'object' || depth > 4) return;
          if (Array.isArray(obj) && obj.length && obj[0] && (obj[0].uri || obj[0].item || obj[0].track)) {
            bag.push({ at: pathD, len: obj.length, head: JSON.stringify(obj).slice(0, 200) });
            return;
          }
          for (const k of Object.keys(obj)) dig(obj[k], pathD + '.' + k, depth + 1, bag);
        };
        const dig2 = (obj, pathD, depth) => {
          if (!obj || typeof obj !== 'object' || depth > 4 || nestedArr) return;
          if (Array.isArray(obj) && obj.length && obj[0] && (obj[0].uri || obj[0].item || obj[0].track)) { nestedArr = obj; return; }
          for (const k of Object.keys(obj)) dig2(obj[k], pathD + '.' + k, depth + 1);
        };
        dig(data, 'root', 0, spalt);
        dig2(data, 'root', 0);
        const nested = (nestedArr || []).map((v) => {
          const t = (v && (v.track || v.item)) || v;
          return (t && (t.uri || t.id || t.name)) ? _trackMap(t) : null;
        }).filter(Boolean);
        this._lastPlaylistDiag = { id, errs, keys: Object.keys(data), head: JSON.stringify(data).slice(0, 300), spalt, nested };
      } catch (e) {
        this._lastPlaylistDiag = { id, errs, head: 'diag-fehler: ' + String(e.message || e).slice(0, 100) };
      }
      console.warn(`[spotify] playlistTracks(${id}): leere Erkennung — Keys:`, JSON.stringify(Object.keys(data)), '· Kopf:', JSON.stringify(data).slice(0, 260));
    }
    return rows;
  }

  async myLiked(limit = 50) {
    await this.requireConn();
    // Spotify: /me/tracks akzeptiert nur limit 1..50 (100 → 'Invalid limit')
    const data = await this._api(`/me/tracks?limit=${Math.min(50, Math.max(1, limit))}`);
    return (data.items || []).filter((i) => i.track && i.track.uri).map((i) => ({
      ..._trackMap(i.track),
    }));
  }

  /* ───── Erweiterte Kategorien (Feb-2026-API) ───── */

  /** Zuletzt gespielt (needs user-read-recently-played) — dedupliziert, neueste zuerst */
  async recentlyPlayed(limit = 30) {
    await this.requireConn();
    const data = await this._api('/me/player/recently-played?limit=50');
    const seen = new Set();
    const out = [];
    for (const it of data.items || []) {
      const t = it.track;
      if (!t || !t.uri || seen.has(t.uri)) continue;
      seen.add(t.uri);
      out.push(_trackMap(t));
      if (out.length >= limit) break;
    }
    return out;
  }

  /** Meistgespielte (needs user-top-read) */
  async myTopTracks(limit = 30) {
    await this.requireConn();
    const data = await this._api(`/me/top/tracks?limit=${Math.min(50, Math.max(1, limit))}`);
    return (data.items || []).map(_trackMap);
  }

  /** Gespeicherte Alben — nach Künstlern (A–Z) sortiert, dann Jahr */
  async mySavedAlbums(limit = 50) {
    await this.requireConn();
    const data = await this._api(`/me/albums?limit=${Math.min(50, Math.max(1, limit))}`);
    return (data.items || []).map((v) => {
      const a = v.album || v.item || {};
      return {
        id: a.id,
        name: a.name || '',
        artist: (a.artists && a.artists[0] && a.artists[0].name) || '',
        year: String(a.release_date || '').slice(0, 4),
        uri: a.uri || ('spotify:album:' + a.id),
        cover: (a.images && a.images[0] && a.images[0].url) || null,
      };
    }).filter((a) => a.id).sort((x, y) =>
      x.artist.localeCompare(y.artist, 'de') ||
      x.year.localeCompare(y.year) ||
      x.name.localeCompare(y.name, 'de'));
  }

  /** Tracks eines Albums — Feb-2026: Formate variieren (items[].item / items[].track / tracks[]) + Diagnose */
  async albumTracks(id) {
    await this.requireConn();
    const eid = encodeURIComponent(id);
    let data = null;
    let lastErr = null;
    for (const p of [`/albums/${eid}/tracks?limit=50`, `/albums/${eid}/items?limit=50`]) {
      try { data = await this._api(p); break; }
      catch (e) { lastErr = e; }
    }
    if (!data) throw (lastErr || new Error('Album nicht abrufbar'));
    const buckets = [data.items, data.tracks, Array.isArray(data) ? data : null];
    let rows = [];
    for (const b of buckets) {
      if (!Array.isArray(b)) continue;
      rows = b.map((v) => {
        const t = (v && (v.track || v.item)) || v;
        return (t && t.uri) ? _trackMap(t) : null;
      }).filter(Boolean);
      if (rows.length) break;
    }    if (!rows.length) {
      try {
        console.warn(`[spotify] albumTracks(${id}): leere Erkennung — Rohdaten-Kopf:`,
          JSON.stringify(data).slice(0, 300));
      } catch (e) { /*egal*/ }
    }
    return rows;
  }

  /** Titel in die go-librespot-Connect-Warteschlange spulen (Box-intern, Port 3680) */
  async queueAdd(uri) {
    await this._goApi('/player/queue', { uri });
    return true;
  }

  /** Gespeicherte Hörbücher (Feb 2026: /me/audiobooks bleibt) */
  async myAudiobooks(limit = 50) {
    await this.requireConn();
    const data = await this._api(`/me/audiobooks?limit=${Math.min(50, Math.max(1, limit))}`);
    return (data.items || []).map((v) => {
      const a = v.audiobook || v.item || {};
      return {
        id: a.id,
        name: a.name || '',
        artist: ((a.authors || []).map((x) => x.name).join(', ')) ||
                ((a.narrators || []).map((x) => x.name).join(', ')) || '',
        album: (a.publisher || ''),
        uri: a.uri || ('spotify:audiobook:' + a.id),
        cover: (a.images && a.images[0] && a.images[0].url) || null,
      };
    }).filter((a) => a.id);
  }

  /** Gespeicherte Shows/Podcasts (viele Hörbücher liegen als Show-Typ in der Bibliothek) */
  async myShows(limit = 50) {
    await this.requireConn();
    const data = await this._api(`/me/shows?limit=${Math.min(50, Math.max(1, limit))}`);
    return (data.items || []).map((v) => {
      const a = v.show || v.item || {};
      return {
        id: a.id,
        name: a.name || '',
        artist: (a.publisher || ''),
        album: (a.publisher || ''),
        uri: a.uri || ('spotify:show:' + a.id),
        cover: (a.images && a.images[0] && a.images[0].url) || null,
      };
    }).filter((a) => a.id);
  }

  /** Kapitel eines Hörbuchs (spotify:chapter URIs → spielbar) — Format wie albumTracks tolerant */
  async audiobookChapters(id) {
    await this.requireConn();
    const eid = encodeURIComponent(id);
    let data = null;
    let lastErr = null;
    for (const p of [`/audiobooks/${eid}/chapters?limit=50`]) {
      try { data = await this._api(p); break; }
      catch (e) { lastErr = e; }
    }
    if (!data) {
      if (lastErr && String(lastErr.message).includes('404')) return [];
      throw (lastErr || new Error('Hörbuch nicht abrufbar'));
    }
    const buckets = [data.items, data.chapters, Array.isArray(data) ? data : null];
    let rows = [];
    for (const b of buckets) {
      if (!Array.isArray(b)) continue;
      rows = b.map((v) => {
        const t = (v && (v.chapter || v.item || v.track)) || v;
        return (t && t.uri) ? {
          uri: t.uri,
          name: t.name,
          artist: '',
          album: '',
          duration: Math.round((t.duration_ms || 0) / 1000),
        } : null;
      }).filter(Boolean);
      if (rows.length) break;
    }
    if (!rows.length) {
      try {
        console.warn(`[spotify] audiobookChapters(${id}): leere Erkennung — Rohdaten-Kopf:`,
          JSON.stringify(data).slice(0, 300));
      } catch (e) { /*egal*/ }
    }
    return rows;
  }

  /** Aktuelle Warteschlange (currently_playing + queue) — Feb-2026: golr /player/queue direkt (die Web-API-Formular fehlen) */
  async myQueue() {
    await this.requireConn();
    try { return await this._goApi('/player/queue', undefined, 6000); }
    catch (e) { /* Web-API-Fallback */ }
    const data = await this._api('/me/player/queue');
    return {
      current: (data.currently_playing && data.currently_playing.uri)
        ? _trackMap(data.currently_playing) : null,
      queue: (data.queue || []).map((t) => (t && t.uri) ? _trackMap(t) : null).filter(Boolean),
    };
  }

  /** Zufallswiedergabe (needs user-modify-playback-state) */
  async shuffle(on) {
    await this.requireConn();
    await this._ctrl(`/me/player/shuffle?state=${on ? 'true' : 'false'}`);
    return true;
  }

  /* ───── Playback-Steuerung (Premium + aktives Gerät) ───── */
  requirePremium() {
    if (!(this.user && this.user.premium)) {
      throw new Error('Playback-Steuerung braucht Spotify Premium');
    }
  }

  /**
   * Ziel-Gerät auflösen (Auto-Targeting):
   *   1. LibreBeatbox Speaker (spotifyd auf diesem Pi) — Vorrang
   *   2. das aktuell aktive Gerät
   *   3. das einzige verfügbare Gerät
   * → ohne Spotify-App-Berührung spielbar ("Kein aktives Gerät" verschwindet)
   */
  async _resolveTarget() {
    let list = [];
    try {
      const data = await this._api('/me/player/devices');
      list = (data && data.devices) || [];
    } catch (e) { return null; }
    if (!list.length) return null;
    const box = list.find((d) => (d.name || '').toLowerCase().includes('librebeatbox'));
    const active = list.find((d) => d.is_active);
    return box || active || (list.length === 1 ? list[0] : null);
  }

  async devices() {
    await this.requireConn();
    const data = await this._api('/me/player/devices');
    return (data.devices || []).map((d) => ({
      id: d.id, name: d.name, type: d.type, active: !!d.is_active, volume: d.volume_percent,
    }));
  }

  /** Zugangsdaten zur Laufzeit (Einstellungen → Spotify → Speicher) */
  applyCreds(clientId, clientSecret) {
    this.clientId = clientId || this.clientId;
    this.clientSecret = clientSecret || this.clientSecret;
    this.pkce = null;
    console.log('🎧 Spotify-Zugangsdaten aktualisiert (Einstellungen → Spotify)');
  }

  /** Genres eines Interpreten (Spotify-Such-Treffer, beste Übereinstimmung) */
  async artistGenres(name) {
    const d = await this._api('/search?q=' + encodeURIComponent(name) + '&type=artist&limit=1');
    const a = d.artists && d.artists.items && d.artists.items[0];
    return (a && a.genres) || [];
  }

  /** Transfer playback to device (null = aktives Gerät) */
  async transfer(deviceId) {
    await this.requireConn();
    // Kein lokales Premium-Gate: Spotify hat das product-Feld entfernt (Feb 2026) —
    // Spotify selbst antwortet 403/404, unsere Meldung reicht es 1:1 weiter.
    await this._api('/me/player', {
      method: 'PUT',
      body: { device_ids: [deviceId], play: false },
    });
    this._markProvenPremium();
    return true;
  }

  async current() {
    const data = await this._api('/me/player?additional_types=track');
    if (!data || !data.item) return null;
    return {
      isPlaying: data.is_playing,
      progressMs: data.progress_ms || 0,
      shuffle: !!data.shuffle_state,
      track: {
        name: data.item.name,
        artist: (data.item.artists && data.item.artists[0] && data.item.artists[0].name) || '',
        album: (data.item.album && data.item.album.name) || '',
        uri: data.item.uri,
        durationMs: data.item.duration_ms || 0,
      },
      device: data.device ? { id: data.device.id, name: data.device.name, type: data.device.type } : null,
    };
  }

  /** go-librespot (Box-Speaker) — lokale API :3680. Direkt auf der Box abspielen:
   *  keine Web-API-Geräteliste, keine offenen Spotify-Apps. */
  _goUrl(p) { return 'http://localhost:3680' + p; }   // dual-stack-sicher (go-librespot bindet 'localhost')
  async _goApi(p, body, ms) {
    const r = await fetch(this._goUrl(p), {
      method: body === undefined ? 'GET' : 'POST',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(ms || 6000),
    });
    if (!r.ok) throw new Error('go-librespot ' + r.status);
    if (r.status === 204) return {};
    return r.json().catch(() => ({}));
  }

  async play({ uri, playlistId, albumId, contextUri, deviceId, positionMs = 0 } = {}) {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Kontext-Playback (Album/Playlist direkt) hat Vorrang vor Einzel-URI
    const context = contextUri
      || (albumId ? `spotify:album:${albumId}` : null)
      || (playlistId ? `spotify:playlist:${playlistId}` : null);
    const urisBody = context
      ? { context_uri: context }
      : (() => {
        const b = { uris: [uri] };
        if (positionMs > 0) b.position_ms = positionMs; // position_ms:0 weglassen
        return b;
      })();

    // ── 1) BOX-SPEAKER DIREKT — Titel laufen IMMER auf der Box (Stufe 1) ──
    const golrBodies = [];
    if (context) { golrBodies.push({ context_uri: context }); golrBodies.push({ uri: context }); }
    golrBodies.push({ uri });
    // SITZUNGSÜBERNAHME: go-librespot nimmt Steuerknöpfe nur aus der aktiven Übernahme an —
    // ohne die Aktivierung ignoriert es Chart-/Quell-Wechsel (bis zum Neustart!)
    try { await this._goApi('/player/activate', {}, 4000); } catch (e) { /* ältere golr-Version: egal */ }
    for (const playBody of golrBodies) {
      try {
        await this._goApi('/player/play', playBody, 5000);
        this._markProvenPremium();
        this._pauseOthersIfPlaying();   // Spotify-semantisch: nur EINE Box spielt
        return true;
      } catch (e) { /* nächste Körperform */ }
    }
    /* Box-Speaker nicht erreichbar → Web-API-Kaskade (Stufe 2) */

    // Web-API braucht es nur noch für Ausgabe auf ANDERE Geräte
    await this.requireConn();

    /** Bewährte Muster beispotifyd/Connect-Geräten (Restriction violated umgehen):
     *  A: Direkt-Play mit device_id (Geräte-Sync-Zufall)
     *  B: Transfer + Pause (State clearen) + Play            ← GitHub-Workaround
     *  C: Track in die QUEUE + Play (leerer Body = Context "queue")
     */
    let lastErr = null;
    for (let attempt = 1; attempt <= 4; attempt++) {
      let target = null;
      if (deviceId) {
        target = { id: deviceId };
      } else {
        target = await this._resolveTarget();
        if (!target) {
          if (attempt === 4) {
            throw new Error('Kein Ausgabegerät: Spotify-Speaker-Dienst der Box nicht erreichbar (Einstellungen → Spotify, dort automatisch einrichten lassen) — oder Spotify-App am Handy/PC öffnen (dann erneut antippen).');
          }
          await sleep(600);
          continue;
        }
      }
      const q = `?device_id=${encodeURIComponent(target.id)}`;
      try {
        if (attempt <= 2) {
          if (attempt === 2) {
            // Muster B: State clearen
            try { await this._api('/me/player', { method: 'PUT', body: { device_ids: [target.id] } }); } catch (e2) { /* egal */ }
            await sleep(600);
            try { await this._api('/me/player/pause' + q, { method: 'PUT' }); } catch (e2) { /* egal */ }
            await sleep(600);
          }
          await this._api('/me/player/play' + q, { method: 'PUT', body: urisBody });
        } else {
          // Muster C: Queue (spotifyd-freundlich) — nur für Einzel-Tracks
          if (!uri) throw lastErr || new Error('Kontext-Playback fehlgeschlagen');
          await this._api(`/me/player/queue${q}&uri=${encodeURIComponent(uri)}`, { method: 'POST' });
          await sleep(300);
          await this._api('/me/player/play' + q, { method: 'PUT', body: {} });
        }
        this._markProvenPremium();
        return true;
      } catch (e) {
        lastErr = e;
        const m = String((e && e.message) || '');
        if (/premium/i.test(m)) throw e;   // Echter Tarif-Fehler → sofort melden
        if (attempt === 4) throw e;        // 4 Muster durch → Original-Fehler weiterreichen
        deviceId = null;                   // ab Runde 2 Ziel frisch auflösen
      }
    }
    throw lastErr || new Error('Play nicht möglich (unbekannt)');
  }

  /** Andere AKTIVE Connect-Geräte des Kontos anhalten — die eigene Box spielt, sonst niemand. */
  async _pauseOthersIfPlaying() {
    try {
      let ownId = null;
      try { ownId = (await this._goApi('/status', undefined, 4000)).device_id || null; } catch (e) {}
      const data = await this._api('/me/player/devices');
      const others = (data.devices || []).filter((d) => d.is_active && d.id !== ownId);
      for (const d of others) {
        try {
          await this._api('/me/player/pause?device_id=' + encodeURIComponent(d.id), { method: 'PUT' });
          console.log('⏸️ Anderes Spotify-Gerät pausiert: ' + (d.name || d.id));
        } catch (e) { /* Gerät evtl. schon weg */ }
      }
    } catch (e) { /* Web-API nicht verbunden — egal, lokale Wiedergabe läuft */ }
  }

  /** Playback lief wirklich → Premium ist bewiesen (Spotify ließ product:'unknown' unklar) */
  _markProvenPremium() {
    if (this.user && !this.user.premium) {
      this.user.premium = true;
      this.user.product = 'premium';
      this.emit('spotifyState', { connected: true, premium: true, user: this.user, current: this.currentStatus });
    }
  }

  /** Steuerbefehl → wirft bei 404 (kein aktives Gerät) einmalig mit Auto-Ziel nachgeschickt */
  async _ctrl(p, { method = 'PUT' } = {}) {
    // 1) Box-Speaker lokal (go-librespot) — Steuerung ohne Web-API
    // Feb-2026-robust: die golr-Sprungendpunkte werden ERKANNT (next/skip_next …) statt geraten
    const golrTry = async (candidates) => {
      for (const cand of candidates) {
        const path2 = (typeof cand === 'string') ? cand : cand.path;
        try { await this._goApi(path2, body !== undefined ? body : {}, 4000); return true; } catch (e) { /* nächste Form */ }
      }
      return false;
    };
    if (p === '/me/player/pause')    { try { await this._goApi('/player/pause', null, 5000); return true; } catch (e) {} }
    if (p === '/me/player/play')     {
      try { await this._goApi('/player/resume', null, 4000); return true; } catch (e) {}
      try { await this._goApi('/player/play', body !== undefined ? body : {}, 4000); return true; } catch (e) {}
    }
    if (p === '/me/player/next')     {
      try { await this._goApi('/player/activate', {}, 4000); } catch (e) {}
      if (await golrTry(['/player/next', '/player/skip_next', '/player/skipNext'])) return true;
    }
    if (p === '/me/player/previous') {
      try { await this._goApi('/player/activate', {}, 4000); } catch (e) {}
      if (await golrTry(['/player/prev', '/player/skip_prev', '/player/skipPrev', '/player/previous'])) return true;
    }
    if (p.startsWith('/me/player/seek')) {
      const msn = Math.round(parseInt(p.split('position_ms=')[1], 10) || 0);
      try { await this._goApi('/player/seek', { position: msn }, 5000); return true; } catch (e) {}
    }
    await this.requireConn();
    try {
      await this._api(p, { method });
      return true;
    } catch (e) {
      if (String(e.message).indexOf('Kein aktives Gerät') === -1) throw e;
      const target = await this._resolveTarget();
      if (!target) throw e;
      const sep = p.indexOf('?') > -1 ? '&' : '?';
      await this._api(p + sep + 'device_id=' + encodeURIComponent(target.id), { method });
      return true;
    }
  }

  async pause() { await this._ctrl('/me/player/pause'); return true; }
  async resume() { await this._ctrl('/me/player/play'); return true; }
  async next() { await this._ctrl('/me/player/next', { method: 'POST' }); return true; }
  async previous() { await this._ctrl('/me/player/previous', { method: 'POST' }); return true; }
  async seek(ms) { await this._ctrl(`/me/player/seek?position_ms=${Math.round(ms)}`); return true; }
  async volume(v) {
    const pct = Math.round(Math.max(0, Math.min(100, v)));
    try { await this._goApi('/player/volume', { volume: pct }, 5000); return true; } catch (e) { /* lokal nicht da */ }
    await this._ctrl(`/me/player/volume?volume_percent=${pct}`);
    return true;
  }

  /* ────────────────────────── Live-Infos ────────────────────────── */
  /** Pollt den Playback-State und sendet on-change 'spotifyState'-Events */
  _startPoll() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (!this.tokens) return;
    this.pollTimer = setInterval(async () => {
      try {
        if (!this.tokens) return;
        let cur = null;
        try { cur = await this.current(); } catch (e) { cur = null; }
        const prev = this.currentStatus;
        const changed = !prev || (cur &&
          (cur.isPlaying !== prev.isPlaying ||
           (cur.track && cur.track.name) !== (prev.track && prev.track.name) ||
           (cur.device && cur.device.id) !== (prev.device && prev.device.id) ||
           Math.abs((cur.progressMs || 0) - (prev.progressMs || 0)) > 4000));
        this.currentStatus = cur;
        if (changed) {
          this.emit('spotifyState', {
            connected: true,
            premium: !!(this.user && this.user.premium),
            user: this.user,
            current: cur,
          });
        }
      } catch (e) { /* still – Token-Refresh regelt sich selbst */ }
    }, 5000);
  }

  /* ────────────────────────── Source-Interface ────────────────────────── */
  /** Kompatibilität zum SourcesManager: Optionales Client-Arg */
  async initialize(client) {
    if (client) this.client = client;
    this.isConnected = !!this.tokens;
    if (this.tokens && this.clientId) {
      try { await this._loadMe(); } catch (e) { /* Token evtl. abgelaufen – Poll regelt */ }
      this._startPoll();
    }
    console.log(`🎧 ${this.name} initialisiert (verbunden: ${this.isConnected})`);
    return true;
  }

  /** Alt-API: URI abspielen (SourcesManager.playFromSpotify) */
  async playTrack(trackUri) {
    return this.play({ uri: trackUri });
  }

  async connect(client) {
    await this.initialize(client);
    return this;
  }

  async disconnect() {
    this.isConnected = false;
    if (this.pollTimer) { clearInterval(this.pollTimer); this.pollTimer = null; }
    this.tokens = null;
    this.user = null;
    this.currentStatus = null;
    try {
      if (fs.existsSync(this.tokenPath)) fs.unlinkSync(this.tokenPath);
    } catch (e) {
      console.warn('⚠️ Spotify-Tokens nicht gelöscht:', e.message);
    }
    return true;
  }

  getCurrentTrack() {
    return this.currentTrack;
  }
}

module.exports = StreamingSource;
