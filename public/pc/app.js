/* LibreBeatbox — PC-Weboberfläche (eigenständige Website, Maus/Monitor) */
'use strict';

const $ = (sel) => document.querySelector(sel);
const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

let cur = 'ueber';
let poll = null;

function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = String(msg || '').slice(0, 200);
  t.style.background = kind === 'err' ? '#7c2030' : '#23252c';
  t.classList.add('show');
  // Fehlertoasts BLEIBEN 20 s + letzter Fehler wird gespeichert
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.remove('show'), kind === 'err' ? 20000 : 3200);
  if (kind === 'err' && msg) { try { localStorage.setItem('lb.pcLastErr', String(msg).slice(0, 200) + ' · ' + new Date().toLocaleTimeString()); } catch (e) {} }
}

async function api(path, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort('timeout'), timeoutMs || (opts && opts.timeout) || 12000);
  try {
    const res = await fetch(path, Object.assign({ signal: ctrl.signal }, opts));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || ('HTTP ' + res.status));
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/* ── Sektionen ───────────────────────────────────────────── */

const SECTIONS = {
  ueber: { title: 'Übersicht', render: renderMain },
  wiedergabe: { title: 'Wiedergabe', render: renderPlayback },
  radio: { title: 'Radio', hint: 'Stationen aus RadioBrowser — tippen spielt auf der Box', render: renderRadio },
  musik: { title: 'Musik-Bibliothek', hint: 'Interpreten → Alben → Titel · Genres · Jahre · Playlists — tippen spielt auf der Box', render: renderMusik },
  spotify: { title: 'Spotify', render: renderSpotify },
  einstellungen: { title: 'Einstellungen', render: renderSettings },
  speicher: { title: 'Speicher & Bibliothek', render: renderStorage },
  netzwerk: { title: 'Netzwerk', render: renderNet },
  info: { title: 'Info & Update', render: renderInfo },
  gpio: { title: 'GPIO-Taster', hint: 'Taster verdrahten: GPIO-Pin ↔ GND (interne Pull-ups aktiv)', render: renderGpio },
  ha: { title: 'Home Assistant', hint: 'MQTT-Discovery als media_player', render: renderHa },
};

function show(sec) {
  cur = sec;
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.sec === sec));
  const s = SECTIONS[sec];
  $('#main').innerHTML = '<h1>' + esc(s.title) + '</h1><div class="sub">' + (s.hint || '') + '</div><div id="area">lädt…</div>';
  s.render();
  clearInterval(poll);
  if (sec === 'ueber' || sec === 'wiedergabe') poll = setInterval(s.render, 4000);
}

/* ── Übersicht ── */
async function renderMain() {
  const src = await api('/api/sources/status').catch(() => null);
  const lib = await api('/api/library/status').catch(() => null);
  const ver = await api('/api/config/version', {}, 15000).catch(() => null);
  const playing = src && src.isPlaying;
  // ═══ VOLLFLÄCHIGER PLAYER (wie 2.Player-UI): Cover | Titel-Info | UV-Meter · Steuerung · Queue ═══
  $('#area').innerHTML = `
    <div class="dp">
      <div class="dp-top">
        <div class="dp-cover">♪<img id="pp-cover-img" class="hidden" alt=""></div>
        <div class="dp-info">
          <div class="pp-src"><span class="state" id="pp-state">—</span></div>
          <div class="pp-title" id="pp-title"><span class="lb-marquee">—</span></div>
          <div class="pp-artist" id="pp-artist">&nbsp;</div>
          <div class="pp-kv" id="pp-kv"></div>
        </div>
        <div class="dp-meterwrap"><canvas id="pp-meter"></canvas></div>
      </div>
      <div class="pp-transport">
        <button id="pp-prev" title="Zurück"><svg viewBox="0 0 24 24"><path d="M6 6h2v12H6zm3.5 6l8.5-6v12z"/></svg></button>
        <button id="pp-play" class="pp-main" title="Wiedergabe/Pause"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></button>
        <button id="pp-stop" title="Stopp"><svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10"></rect></svg></button>
        <button id="pp-next" title="Weiter"><svg viewBox="0 0 24 24"><path d="M16 6h2v12h-2zM9 12l8.5-6v12z"/></svg></button>
        <span id="pp-elapsed" class="pp-time">00:00</span>
        <div class="pp-bar"><div id="pp-bar-fill"></div></div>
        <span id="pp-remain" class="pp-time">--:--</span>
        <div class="pp-vol">🔊 <input type="range" id="pp-vol" min="0" max="100" value="75"></div>
      </div>
      <div class="pp-queue" id="pp-queue"></div>
    </div>
    <div class="grid3 mt">
      <div class="card"><h3>Quellen</h3><div class="kv" id="kv-src"></div></div>
      <div class="card"><h3>Bibliothek</h3><div class="kv" id="kv-lib"></div></div>
      <div class="card"><h3>Stand</h3><div class="kv" id="kv-ver"></div></div>
    </div>`;
  $('#pp-play').onclick = () => api(playing ? '/api/sources/pause' : '/api/sources/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(() => renderMain()).catch((e) => toast(e.message, 'err'));
  $('#pp-next').onclick = () => ppStep(1, true);
  $('#pp-prev').onclick = () => ppStep(-1, true);
  $('#pp-stop').onclick = () => api('/api/sources/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(() => renderMain()).catch((e) => toast(e.message, 'err'));
  const vol = $('#pp-vol');
  if (vol) vol.onchange = () => api('/api/streaming/volume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level: +vol.value }) }).catch((e) => toast(e.message, 'err'));
  kvPaint('kv-src', src ? [
    ['Aktiv', (src.activeSource || '—').toUpperCase()],
    ['Zustand', playing ? 'Wiedergabe' : 'Pause/Stopp'],
    ['Verbindung', src.connected ? 'verbunden ✓' : 'getrennt'],
  ] : [['Status', 'keine Verbindung']]);
  kvPaint('kv-lib', lib ? [['Titel', lib.tracks], ['Playlisten', lib.playlists], ['Genres', lib.genres], ['Stand', (lib.scanning ? 'Scan läuft' : 'bereit')]] : [['Status', '—']]);
  kvPaint('kv-ver', ver ? [['Version', ver.versionFull || ver.version || '—'], ['Build', ver.build || '—'], ['Neue Version', ver.updateAvailable ? 'verfügbar ✓ — Badge oben rechts' : 'keine']] : [['Status', '—']]);
  if (src && src.currentTrack) {
    // Titel/Zustand sofort an den Panel-Painter (playerPoll übernimmt ab dem nächsten Zyklus)
    window.__ppCt = src.currentTrack;
  }
  pcPlayerInit();
  playerPoll();
}

/* ── Wiedergabe (Steuerung + Quelle) ── */
async function renderPlayback() {
  const src = await api('/api/sources/status').catch(() => null);
  const sp = await api('/api/streaming').catch(() => null);
  const active = src ? (src.activeSource || '') : '';
  const ct = (src && src.currentTrack) || null;
  const nowTitle = (ct && (ct.title || ct.name)) || '—';
  const nowArtist = (ct && (ct.artist || (ct.artist_names || []).join(', '))) || '';
  $('#area').innerHTML = `
    <div class="card"><h3>Gerade läuft (Quelle: ${esc(active || '—')})</h3>
      <div class="np">
        ${((ct && (ct.cover || null)) ? `<img id="np-cover" class="cover" src="${esc(ct.cover)}" alt="">
          ` : `<img id="np-cover" class="cover" style="opacity:.25" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="">
          `)}
        <div class="meta" style="flex:1">
          <div class="t" id="np-title">${esc(nowTitle)}</div>
          <div class="a" id="np-artist">${esc(nowArtist)}</div>
          <span class="state ${src && src.isPlaying ? 'playing' : ''}">${src && src.isPlaying ? 'läuft' : 'pausiert/stopp'} ${(ct && (ct.format || '')) ? '· ' + esc(ct.format.toUpperCase()) : ''}</span>
        </div>
      </div>
    </div>
    <div class="card"><h3>Steuerung</h3>
      <div class="btns">
        <button id="btn-play">▶ Wiedergabe</button>
        <button id="btn-pause">⏸ Pause</button>
        <button id="btn-stop">■ Stop</button>
        <button id="btn-next">⏭ Weiter</button>
        <button id="btn-prev">⏮ Zurück</button>
      </div>
      <div class="vol" style="margin-top:12px"><span style="min-width:80px">Lautstärke</span>
        <input type="range" id="volume" min="0" max="100" value="${(src && src.volume) != null ? src.volume : 75}"><span id="volread">${(src && src.volume) != null ? src.volume : 75} %</span></div>
    </div>
    <div class="card"><h3>Quellen</h3><div class="kv" id="kv-q"></div></div>
    <div class="card"><h3>Spotify-Konto</h3><div class="kv" id="kv-sp"></div></div>`;
  const P = (p, b) => () => api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: b || '{}' }).then(() => renderPlayback()).catch((e) => toast(e.message, 'err'));
  $('#btn-play').onclick = P('/api/sources/play');
  $('#btn-pause').onclick = P('/api/sources/pause');
  $('#btn-stop').onclick = P('/api/sources/stop');
  $('#btn-next').onclick = P('/api/streaming/next');
  $('#btn-prev').onclick = P('/api/streaming/previous');
  const vol = $('#volume');
  vol.oninput = () => { $('#volread').textContent = vol.value + ' %'; };
  vol.onchange = () => api('/api/streaming/volume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level: +vol.value }) }).catch((e) => toast(e.message, 'err'));
  if (src) {
    $('#kv-q').innerHTML = (src.sources || []).map((s) => `<span class="k">${esc(s.name || s.id)}</span><span>${esc(s.status || '')}</span>`).join('');
  }
  if (sp) {
    $('#kv-sp').innerHTML = `<span class="k">Konto</span><span>${esc((sp.connected && sp.user && sp.user.name) || 'nicht verbunden')}</span>
      <span class="k">Premium</span><span>${sp.premium ? 'ja ✓' : 'unbestätigt'}</span>`;
  }
}

/* ── Musik-Bibliothek: Kategorien · Interpreten/Alben/Titel · Genres · Jahre · Playlists ── */
let musikCat = 'kategorien';

async function musikPlay(path, titel, artist, album, cover, durMs, queue) {
  try {
    const body = { path, title: titel, artist, album, cover, durationMs: durMs || 0 };
    if (queue && queue.length) { body.queue = queue.filter((x) => x && x.path); body.queueIndex = queue.findIndex((x) => x && x.path === path); }
    await api('/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, 20000);
    toast('▶ ' + (titel || 'Titel') + ' — läuft auf der Box');
  } catch (e) { toast(e.message, 'err'); }
}

function musikRows(items, onClick, rightLabel) {
  const list = $('#musik-list');
  list.innerHTML = items.length
    ? items.map((x) => `
      <div class="li" style="cursor:pointer">
        <div><b>${esc(x._titel)}</b><div class="muted">${esc(x._unter || '')}</div></div>
        <div class="btns">${x._play ? '<button class="primary">▶</button>' : '<button>▸</button>'}</div>
      </div>`).join('')
    : '<div class="muted">Nichts gefunden.</div>';
  // GANZE ZEILE klickbar — die Knöpfe sind nur Anzeige
  const lis = list.querySelectorAll('.li');
  lis.forEach((li, i) => {
    const x = items[i];
    li.addEventListener('click', () => {
      if (x._play) {
        pcFeedQueue(items);          // ganze Liste → Wiedergabeliste des Player-Panels
        pcIdx = i;
        ppPlayStart = Date.now(); ppPlaying = true; ppPaintQueue();
        musikPlay(x._play, x._titel, x._artist, x._album, x._cover, x._dur, pcQueue);   // + Serverschlangewarte
      }
      else onClick(x._key);                                                                // Kategorienzeile: öffnet die nächste Ebene
    });
  });
}

async function renderMusik() {
  $('#area').innerHTML = `
    <div class="card"><h3>Kategorien</h3>
      <div class="btns">
        <button data-mcat="kategorien">Kategorien</button>
        <button data-mcat="artists">Interpreten</button>
        <button data-mcat="albums">Alben</button>
        <button data-mcat="genres">Genres</button>
        <button data-mcat="decades">Jahre</button>
        <button data-mcat="playlists">Playlists</button>
        <button data-mcat="all">Bibliothek</button>
      </div>
      <div class="row" style="margin-top:10px">
        <input type="text" id="m-q" placeholder="Suche in Titeln/Interpreten/Alben …" style="flex:1">
        <button class="primary" id="m-go">Suchen</button>
      </div>
    </div>
    <div class="card"><h3 id="musik-h3">—</h3><div class="list" id="musik-list"></div></div>`;
  document.querySelectorAll('[data-mcat]').forEach((b) => b.addEventListener('click', () => { musikCat = b.dataset.mcat; renderMusik(); }));
  $('#m-go').onclick = async () => {
    const q = $('#m-q').value.trim();
    if (!q) return;
    musikCat = 'suche';
    await renderMusikList('Suche: ' + q, 'suche', q);
  };
  await renderMusikList(catLabel(musikCat), musikCat);
}

async function renderMusikList(titel, cat, arg) {
  const h = $('#musik-h3');
  if (h) h.textContent = titel || catLabel();
  const list = $('#musik-list');
  if (!list) return;
  list.innerHTML = '<div class="muted">Lade …</div>';

  if (cat === 'kategorien' || (!cat && musikCat === 'kategorien')) {
    const stats = await api('/api/library/status', {}, 10000).catch(() => ({ tracks: 0 }));
    musikRows([
      { _titel: 'Interpreten', _unter: 'nach Interpreten stöbern', _key: 'artists', _oeff: '▸' },
      { _titel: 'Alben', _unter: 'alle Alben', _key: 'albums', _oeff: '▸' },
      { _titel: 'Genres', _unter: 'Genres aus Tags + Spotify', _key: 'genres', _oeff: '▸' },
      { _titel: 'Jahre', _unter: 'Jahrzehnte', _key: 'decades', _oeff: '▸' },
      { _titel: 'Playlists', _unter: '.m3u/.pls/.xspf', _key: 'playlists', _oeff: '▸' },
      { _titel: 'Bibliothek', _unter: (stats.tracks || 0) + ' Titel · ' + (stats.genres || 0) + ' Genres', _key: 'all', _oeff: '▸' },
    ], (k) => { musikCat = k; renderMusikList(catLabel(k), k); });
    return;
  }

  let rows = [];
  if (cat === 'artists') {
    const d = await api('/api/library/artists', {}, 12000).catch(() => null);
    rows = (d && d.artists || []).slice(0, 300).map((a) => ({ _titel: a.name, _unter: a.count + ' Titel', _key: a.name, _oeff: 'Alben ▸' }));
    musikRows(rows, (name) => {
      renderMusikList('Alben: ' + name, 'artist-albums', name);
    });
  } else if (cat === 'artist-albums') {
    const d = await api('/api/library/albums', {}, 12000).catch(() => null);
    const mine = (d && d.albums || []).filter((a) => (a.artist || '').toLowerCase() === String(arg).toLowerCase());
    rows = mine.map((a) => ({ _titel: a.album, _unter: a.artist + (a.year ? ' · ' + a.year : '') + ' · ' + a.count + ' Titel', _key: a.artist + ' — ' + a.album, _oeff: 'Titel ▸' }));
    musikRows(rows, (key) => {
      const parts = key.split(' — ');
      renderMusikList('Album: ' + parts[1], 'tracks', 'artist=' + encodeURIComponent(parts[0]) + '&album=' + encodeURIComponent(parts[1]));
    });
  } else if (cat === 'tracks' || cat === 'artist-albums-tracks') {
    const d = await api('/api/library/tracks?' + arg + '&limit=500', {}, 12000).catch(() => null);
    forListTracks(d, titel);
  } else if (cat === 'albums') {
    const d = await api('/api/library/albums', {}, 12000).catch(() => null);
    rows = (d && d.albums || []).slice(0, 400).map((a) => ({ _titel: a.album, _unter: a.artist + (a.year ? ' · ' + a.year : ''), _key: a.artist + ' — ' + a.album, _oeff: 'Titel ▸' }));
    musikRows(rows, (key) => {
      const parts = key.split(' — ');
      renderMusikList('Album: ' + parts[1], 'tracks', 'artist=' + encodeURIComponent(parts[0]) + '&album=' + encodeURIComponent(parts[1]));
    });
  } else if (cat === 'genres') {
    const d = await api('/api/library/genres', {}, 12000).catch(() => null);
    rows = (d && d.genres || []).map((g) => ({ _titel: g.name, _unter: g.count + ' Titel', _key: g.name, _oeff: 'Titel ▸' }));
    musikRows(rows, (name) => renderMusikList('Genre: ' + name, 'tracks', 'genre=' + encodeURIComponent(name)));
  } else if (cat === 'decades') {
    const d = await api('/api/library/decades', {}, 12000).catch(() => null);
    const dec = (d && d.decades || []).map((x) => ({ _titel: x.name, _unter: x.count + ' Titel', _key: parseInt(x.name, 10), _oeff: 'Titel ▸' }));
    musikRows(dec, (dnum) => renderMusikList(dnum + 'er', 'tracks', 'decade=' + dnum));
  } else if (cat === 'playlists') {
    const d = await api('/api/library/playlists', {}, 12000).catch(() => null);
    rows = (d && d.playlists || []).map((pl) => ({ _titel: pl.name, _unter: pl.count + ' Titel', _key: pl.file, _oeff: 'Titel ▸' }));
    musikRows(rows, (file) => renderMusikList('Playlist: ' + file, 'plist', file));
  } else if (cat === 'plist') {
    const d = await api('/api/library/playlist?file=' + encodeURIComponent(arg), {}, 20000).catch(() => null);
    forListTracks({ tracks: (d && d.tracks) || [] }, titel);
  } else if (cat === 'suche') {
    const d = await api('/api/library/search?q=' + encodeURIComponent(arg) + '&limit=300', {}, 15000).catch(() => null);
    forListTracks(d, titel);
  } else {
    const d = await api('/api/library/tracks?limit=500', {}, 12000).catch(() => null);
    forListTracks(d, 'Bibliothek');
  }
}

async function forListTracks(d, titel) {
  const tracks = (d && d.tracks) || [];
  $$2('#musik-h3').textContent = (titel || '') + ' · ' + (d && d.total ? d.total + ' Titel' : tracks.length) + (tracks.length ? ' — ▶ spielt den Titel' : '');
  const rows = tracks.map((t) => ({
    _titel: t.name || t.title || t.path.split('/').pop(),
    _unter: (t.artist || '') + (t.album ? ' · ' + t.album : '') + (t.year ? ' · ' + t.year : ''),
    _play: t.path, _key: t.path, _artist: t.artist, _album: t.album, _cover: t.cover, _dur: (t.durationSec || 0) * 1000,
  }));
  const list = $('#musik-list');
  list.innerHTML = rows.length
    ? rows.map((x) => `
      <div class="li" style="cursor:pointer">
        <div><b>${escSafe(x._titel)}</b><div class="muted">${escSafe(x._unter)}</div></div>
        <button class="primary" data-tplay="${escSafe(x._play)}" data-tname="${escSafe(x._titel)}">▶</button>
      </div>`).join('')
    : '<div class="muted">Nichts gefunden.</div>';
  // Wiedergabeliste des PLAYER-PANELS mit dieser Liste füttern + Zeilen/▶-Knöpfe spielen
  pcFeedQueue(rows);
  list.querySelectorAll('.li').forEach((li, i) => {
    li.addEventListener('click', () => {
      if (!rows[i]) return;
      pcIdx = i; ppPlayStart = Date.now(); ppPlaying = true; ppPaintQueue();
      musikPlay(rows[i]._play, rows[i]._titel, rows[i]._artist, rows[i]._album, rows[i]._cover, rows[i]._dur);
    });
  });
  list.querySelectorAll('[data-tplay]').forEach((b, i) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!rows[i]) return;
    pcIdx = i; ppPlayStart = Date.now(); ppPlaying = true; ppPaintQueue();
    musikPlay(b.dataset.tplay, b.dataset.tname, b.dataset.tartist || '', b.dataset.talbum || '', null, b.dataset.tdur || 0);
  }));
}

function catLabel(k) {
  k = k || musikCat;
  return ({ kategorien: 'Kategorien', artists: 'Interpreten', albums: 'Alben',
    genres: 'Genres', decades: 'Jahre', playlists: 'Playlists', all: 'Bibliothek',
    'artist-albums': 'Alben', tracks: 'Titel', plist: 'Playlist', suche: 'Suche' })[k] || 'Musik-Bibliothek';
}
function escSafe(x) { return String(x == null ? '' : x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function $$2(sel) { return document.querySelector(sel); }

/* ── Radio: Stationen (Suche über Name/Genre) + play + GEMEINSAME Favoriten ── */
async function renderRadio() {
  let favs = [];
  let currentStations = [];

  async function refreshFavs() {
    try { favs = (await api('/api/radio/favs', {}, 12000)).favs || []; } catch (e) { favs = []; }
    const el = $('#kv-favs');
    if (el) el.innerHTML = favs.length
      ? favs.map((f) => `
        <div class="li" style="display:flex; align-items:center; justify-content:space-between; gap:12px; border:1px solid var(--line); border-radius:8px; padding:8px 12px; margin-bottom:8px">
          <div><b>${esc(f.name)}</b><div class="muted">${esc(String(f.tags || f.tag || '').split(',').slice(0, 2).join(' · '))}</div></div>
          <button class="warn" data-favgone="${esc(f.id)}" style="padding:4px 12px">Entfernen</button>
        </div>`).join('')
      : '<div class="muted">Noch keine Favoriten — ☆ in den Suchergebnissen.</div>';
    document.querySelectorAll('[data-favgone]').forEach((b) => b.addEventListener('click', async () => {
      try { await api('/api/radio/favs/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.dataset.favgone }) }); renderRadio(); }
      catch (e) { toast(e.message, 'err'); }
    }));
  }

  async function favToggle(st) {
    const isFavv = favs.some((f) => String(f.id) === String(st.id));
    const url = isFavv ? '/api/radio/favs/remove' : '/api/radio/favs/add';
    const body = isFavv ? { id: st.id } : st;
    try { const d = await api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); favs = d.favs || []; radioList(currentStations); }
    catch (e) { toast(e.message, 'err'); }
  }

  function radioList(stations) {
    const favIds = new Set(favs.map((f) => String(f.id)));
    $('#r-count').textContent = stations.length + ' Stationen';
    $('#r-list').innerHTML = stations.length
      ? stations.map((x) => `
        <div class="li" data-rplay="${esc(x.id)}" data-rname="${esc(x.name || '')}">
          <div><b>${esc(x.name || 'Station')}</b><div class="muted">${esc(String(x.tags || x.tag || '').split(',').slice(0, 2).join(' · '))}${x.bitrate ? ' · ' + esc(x.bitrate) + ' kbps' : ''}</div></div>
          <div class="btns">
            <button data-rfav="${esc(x.id)}" title="Favorit">${favIds.has(String(x.id)) ? '★' : '☆'}</button>
            <button>▸ Spielen</button>
          </div>
        </div>`).join('')
      : '<div class="muted">Keine Stationen.</div>';
    $('#r-list').querySelectorAll('.li').forEach((li) => {
      li.querySelector('[data-rfav]').addEventListener('click', (e) => {
        e.stopPropagation();
        const st = stations.find((x) => String(x.id) === String(e.target.closest('[data-rfav]').dataset.rfav));
        if (st) favToggle(st);
      });
      li.addEventListener('click', async () => {
        try {
          await api('/api/radio/play/' + encodeURIComponent(li.dataset.rplay), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          toast('Radio: ' + (li.dataset.rname || 'Station') + ' — läuft auf der Box');
        } catch (e) { toast(e.message, 'err'); }
      });
    });
  }

  $('#area').innerHTML = `
    <div class="card"><h3>Favoriten (Display + PC teilen diese Liste)</h3>
      <div class="kv" id="kv-favs"></div>
    </div>
    <div class="card"><h3>Radio suchen</h3>
      <div class="row">
        <input type="text" id="r-q" placeholder="Name …" style="min-width:180px">
        <input type="text" id="r-tag" placeholder="Genre (z. B. jazz, pop …)" style="min-width:170px">
        <button class="primary" id="r-search">Suchen</button>
        <button id="r-fetch">Top-Stationen holen</button>
        <span class="badge" id="r-count"></span>
      </div>
      <div class="list" id="r-list"><div class="muted">Suche oder „Top-Stationen holen“ …</div></div>
    </div>`;
  $('#r-search').onclick = () => radioSearch();
  $('#r-fetch').onclick = async () => {
    $('#r-count').textContent = 'hole …';
    try { const d = await api('/api/radio/fetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, 45000); currentStations = d.stations || []; radioList(currentStations); }
    catch (e) { toast(e.message, 'err'); $('#r-count').textContent = ''; }
  };
  await refreshFavs();
  await radioSearch();
}

async function radioSearch() {
  const q = $('#r-q').value.trim(), tag = $('#r-tag').value.trim();
  if (!q && !tag) {
    const src = await api('/api/radio/stations', {}, 12000).catch(() => null);
    currentStations = (src && src.stations) || [];
    radioList(currentStations);
    return;
  }
  $('#r-count').textContent = 'suche …';
  try {
    const d = await api('/api/radio/search?q=' + encodeURIComponent(q) + '&tag=' + encodeURIComponent(tag) + '&limit=80', {}, 30000);
    currentStations = d.stations || [];
    radioList(currentStations);
  } catch (e) { toast(e.message, 'err'); $('#r-count').textContent = ''; }
}

/* ── GPIO: Taster-Belegung lesen/schreiben (gleiches API wie das Display) ── */
async function renderGpio() {
  let d = null;
  try { d = await api('/api/gpio/config', {}, 10000); } catch (e) { $('#area').innerHTML = '<div class="card"><div class="muted">GPIO-Dienst: ' + esc(e.message || e) + '</div></div>'; return; }
  const rows = (d.buttons || []).map((b, i) => `
    <div class="row">
      <label>GPIO ${esc(b.pin != null ? b.pin : '—')}</label>
      <select data-gpio-act="${i}">${(d.actions || []).map(([id, label]) => `<option value="${esc(id)}" ${b.action === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>
    </div>`).join('');
  $('#area').innerHTML = `
    <div class="card"><h3>Taster-Belegung</h3>
      <div id="gpio-rows">${rows}</div>
      <div class="btns" style="margin-top:12px"><button class="primary" id="gpio-save">Speichern</button></div>
      <p class="muted" style="margin-top:8px">Änderungen übernimmt der GPIO-Dienst automatisch (≤ 2 s).</p>
    </div>`;
  $('#gpio-save').onclick = async () => {
    try {
      const buttons = (d.buttons || []).map((b, i) => {
        const sel = $(`[data-gpio-act="${i}"]`);
        return Object.assign({}, b, { action: sel ? sel.value : b.action });
      });
      await api('/api/gpio/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ buttons }) });
      toast('GPIO-Belegung gespeichert ✓');
      renderGpio();
    } catch (e) { toast(e.message, 'err'); }
  };
}

/* ── Home Assistant: Status-Karte ── */
async function renderHa() {
  $('#area').innerHTML = '<div class="card"><h3>Home Assistant</h3><div class="kv" id="kv-ha">Lade…</div></div>';
  try {
    const d = await api('/api/ha', {}, 10000);
    kvPaint('kv-ha', [['Verbunden', d.connected ? 'ja ✓' : 'nein'], ['Hinweis', d.note || (d.entityId ? 'Entity: ' + d.entityId : '')]]);
  } catch (e) { kvPaint('kv-ha', [['Status', 'nicht verfügbar']]); }
}

/* ── Spotify: Zugangsdaten + Login am Display + manuelle Vollendung ── */
async function renderSpotify() {
  const cred = await api('/api/config/spotify-creds').catch(() => null);
  const sp = await api('/api/streaming').catch(() => null);
  $('#area').innerHTML = `
    <div class="card"><h3>Charts &amp; Automatik</h3><div class="row"><button id="charts-back">↶ Zurück zu Spotify-Kategorien</button></div>
      <div class="btns" style="flex-wrap:wrap; gap:8px">
        <button data-chart="songs-week-de">Singles DE (Top 20)</button>
        <button data-chart="songs-week-global">Singles Global (Top 20)</button>
        <button data-chart="songs50-de">Chart-Singles DE (Top 50)</button>
        <button data-playlist2="spotify:playlist:37i9dQZF1DX0XUsuxWHRQd" data-playlistname="► Top 50 – Deutschland (Feb-2026: nur Abspielen)">► Top 50 – DE</button>
        <button data-playlist2="spotify:playlist:37i9dQZF1DX10zKzsJ2jva" data-playlistname="► Viral 50 – Global (Feb-2026: nur Abspielen)">► Viral 50 – Global</button>
        <button data-chart="albweek-de">Album-Chart DE</button>
        <button data-chart="albweek-global">Album-Chart Global</button>
        <button data-chart="discover">Entdeckungen</button>
      </div>
      <div id="genre-chips" class="btns" style="margin-top:10px; flex-wrap:wrap; gap:8px">
        ${['pop', 'rock', 'schlager', 'hip-hop', 'techno', 'oldies', 'jazz', 'metal', 'dance'].map((g) => '<button data-genremix="' + g + '">' + g[0].toUpperCase() + g.slice(1) + '-Mix</button>').join('')}
      </div>
      <div id="hist-row" class="btns" style="margin-top:10px; gap:8px">
        <span class="muted">Jahres-Charts (Historie, DE):</span>
        <input id="hist-year" type="number" min="1955" max="2026" step="1" value="2000" style="max-width:110px" />
        <button id="hist-load">Laden</button>
      </div>
      <div class="muted" id="charts-stand" style="margin-top:8px">Stand: …</div>
      <div class="list" id="charts-list"><div class="muted">Chart wählen — Titel antippen spielt über die Box.</div></div>
    </div>
    <div class="card"><h3>Konto</h3><div class="kv" id="kv-c"></div>
      <div class="row" style="margin-top:12px">
        <button id="btn-login" class="primary">Mit Spotify verbinden (am Netzwerk-Player)</button>
        <span class="muted">Der Rückweg (127.0.0.1:3000) gehört am Display — von hier aus bleibt er leer.</span>
      </div>
    </div>
    <div class="card"><h3>Login ohne Tastatur am Display — über diesen PC (4 Schritte)</h3>
      <ol style="font-size:13.5px; line-height:1.7; padding-left:18px">
        <li>Oben „Mit Spotify verbinden" antippen → die Spotify-Login-Seite öffnet sich <b>hier im PC-Browser</b>.</li>
        <li>E-Mail + Passwort einloggen → „Stimme zu". Danach erscheint eine <b>callback-URL, die am PC ins Leere läuft</b> — normal.</li>
        <li>Die <b>komplette Adresszeile kopieren</b> (http://127.0.0.1:3000/api/streaming/spotify/callback?code=…&state=…).</li>
        <li>Unten „Manuelle Vollendung" einfügen → „Vollenden" → verbunden ✓</li>
      </ol>
    </div>
    <div class="card"><h3>Spotify-Speaker der Box — Kopplung per Code</h3>
      <div class="kv" id="kv-spd"></div>
      <div class="row">
        <label style="min-width:110px">Geräte-Name</label><input type="text" id="connect-name">
        <label style="min-width:70px">Bitrate</label>
        <select id="connect-bitrate">
          <option value="auto">Auto</option><option value="96">96 kbps</option>
          <option value="160">160 kbps</option><option value="320">320 kbps</option>
        </select>
        <button id="btn-connect-settings" class="primary">Übernehmen</button>
      </div>
      <div class="row" style="align-items:center">
        <span style="font-size:26px; font-weight:800; letter-spacing:3px" id="connect-code">—</span>
        <a id="connect-open" href="https://www.spotify.com/pair/" target="_blank"><button class="primary">Bestätigung öffnen (Code ist meist enthalten)</button></a>
        <button id="btn-connect-restart">Neuen Code erzeugen</button>
      </div>
      <p class="muted" id="connect-hint">E-Mail/PC: spotify.com/pair öffnen, CODE eingeben — EINMALIG. Danach läuft die Box dauerhaft als «LibreBeatbox Speaker» (HiFiBerry), ganz ohne offene Apps.</p>
      <div class="kv" id="kv-dev" style="margin-top:10px"></div>
      <p class="muted" id="bind-hint">Sichtbare Geräte: Spotify-App einmal öffnen → Geräte → «LibreBeatbox Speaker» antippen → danach ist sie dauerhaft gebunden.</p>
    </div>
    <div class="card"><h3>Zugangsdaten</h3>
      <div class="row"><label>Client-ID</label><input type="text" id="cred-id" placeholder="Client-ID"></div>
      <div class="row"><label>Client-Secret</label><input type="password" id="cred-secret" placeholder="Client-Secret"></div>
      <button id="cred-save" class="primary">Speichern</button>
      <p class="muted" style="margin-top:8px">Quelle: ${(cred && cred.source) || 'none'} · ID ${(cred && cred.masked) || '—'} · Secret ${(cred && cred.secretSet) ? 'gesetzt ✓' : 'fehlt'}</p>
      <p class="muted"><b>Redirect-URIs im Spotify-Dashboard (Einstellungen der App):</b>
      http://127.0.0.1:3000/api/streaming/spotify/callback — das genügt (Loopback ist Spotify erlaubt; der Port darf variieren).
      Für einen VOLL-AUTOMATISCHEN Login vom PC optional: SSH-Tunnel aufsetzen
      (ssh -N -L 3000:127.0.0.1:3000 oliver@${location.hostname}) — dann kommt der Rückweg auch am PC direkt an.</p>
    </div>
    <div class="card"><h3>Manuelle Vollendung (falls der Callback woanders landet)</h3>
      <div class="row"><input type="text" id="manual-url" style="flex:1" placeholder="Vollständige callback-URL (code=…&state=…) einfügen"></div>
      <button id="manual-go">Vollenden</button>
      <p class="muted" style="margin-top:6px">Nach dem Spotify-„Stimme zu" erscheint eine callback-URL — diese hier einfügen.</p>
    </div>`;
  kvPaint('kv-c', [
    ['Verbunden', (sp && sp.connected) ? ((sp.user && sp.user.name) || 'ja') : 'nein'],
    ['Premium', (sp && sp.premium) ? 'ja ✓' : 'unbestätigt'],
    ['Gerät', (cred && cred.set) ? 'Zugangsdaten vorhanden' : 'keine'],
  ]);
  // ── CHARTS & AUTOMATIK-Verkabelung ──
  const clist = $('#charts-list');
  const cstand = $('#charts-stand');
  let chartItems = [];   // die gemappte Chartliste für „▶ ALLES“
  const paintChartTracks = (tracks, d) => {
    const all0 = (tracks || []);
    chartItems = all0.filter((t) => t && t.uri);                   // Spotify-abspielbar (ALLES-Knopf wie gewohnt)
    const locals0 = all0.filter((t) => t && !t.uri && t.path);     // lokal abspielbar (NAS-Treffer)
    if (cstand) cstand.textContent = 'Stand: ' + (d && d.stand ? String(d.stand).slice(0, 16).replace('T', ' ') : '?');
    clist.innerHTML = (chartItems.length ? '<div class="btns" style="margin-bottom:8px"><button class="primary" id="chart-playall">▶ ALLES abspielen (' + chartItems.length + ' Titel)</button></div>'
      : locals0.length ? '<div class="btns" style="margin-bottom:8px"><button class="primary" id="chart-playall">▶ ALLES abspielen (' + locals0.length + ' Titel · lokal)</button></div>' : '')
      + (all0.length
      ? all0.map((t) => `<div class="li" data-lnm="${esc(t.name)}" data-lar="${esc(t.artist || '')}" ${t.uri ? 'data-uris="' + esc(t.uri) + '"' : (t.path ? 'data-lpath="' + esc(t.path) + '" data-lal="' + esc(t.album || '') + '" data-lcv="' + esc(t.cover || '') + '" data-ldur="' + (t.duration || 0) + '"' : '')} style="cursor:pointer"><div><b>${esc(t.name)}</b><div class="muted">${esc(t.artist || '')}${t.album ? ' · ' + esc(t.album) : ''}</div></div><span class="badge">${t.uri ? 'Spotify' : (t.path ? 'lokal' : 'bald wieder')}</span></div>`).join('')
      : '<div class="muted">Keine Titel.</div>');
    clist.querySelectorAll('.li').forEach((li) => li.addEventListener('click', () => {
      if (li.dataset.uris) {
        api('/api/streaming/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: li.dataset.uris, queue: chartItems.map((x) => (x.uri ? { uri: x.uri, title: x.name, durationMs: (x.duration || 0) * 1000 } : { path: x.path, title: x.name, durationMs: (x.duration || 0) * 1000 })), queueIndex: 0 }) }, 25000).then(() => toast('▶ ' + (li.dataset.lnm || '') + ' — auf der Box')).catch((e) => toast(e.message, 'err'));
      } else if (li.dataset.lpath) {
        const ls0 = all0.filter((x) => !x.uri && x.path);
        api('/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: li.dataset.lpath, title: li.dataset.lnm, artist: li.dataset.lar, album: li.dataset.lal, cover: li.dataset.lcv || null, durationMs: (parseFloat(li.dataset.ldur) || 0) * 1000, queue: ls0.map((x) => ({ path: x.path, title: x.name, artist: x.artist || '', album: x.album || '', durationMs: (x.duration || 0) * 1000 })), queueIndex: Math.max(0, ls0.findIndex((x) => x.name === li.dataset.lnm)) }) }, 20000).then(() => toast('▶ ' + li.dataset.lnm + ' — auf der Box (lokal)')).catch((e) => toast(e.message, 'err'));
      } else {
        const nm1 = li.dataset.lnm || '', ar1 = li.dataset.lar || '';
        toast('Suche „' + nm1 + '“ …');
        api('/api/streaming/charts/play-by-name?name=' + encodeURIComponent(nm1) + '&artist=' + encodeURIComponent(ar1), {}, 30000).then((r) => {
          toast((r.provider === 'local' ? '▶ lokal: ' : '▶ Spotify: ') + (r.name || nm1) + ' — auf der Box');
          setTimeout(playerPoll, 800);
        }).catch((e) => toast(e.message, 'err'));
      }
    }));
    const pa = clist.querySelector('#chart-playall');
    if (pa) pa.addEventListener('click', async () => {
      try {
        const useSpotify = chartItems.length > 0;
        const first = useSpotify ? chartItems[0] : locals0[0];
        if (useSpotify) {
          await api('/api/streaming/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: first.uri, name: first.name }) });
          await api('/api/streaming/queue-set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ queue: chartItems.map((x) => ({ uri: x.uri, title: x.name, artist: x.artist, album: x.album, durationMs: (x.duration || 0) * 1000 })), queueIndex: 0 }) }).catch(() => {});
          toast('▶ ' + (first.name || 'Liste') + ' — ' + (chartItems.length - 1) + ' weitere in der Warteschlange', 'ok');
        } else {
          await api('/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: first.path, title: first.name, artist: first.artist || '', album: first.album || '', cover: first.cover || null, queue: locals0.map((x) => ({ path: x.path, title: x.name, artist: x.artist || '', album: x.album || '', durationMs: (x.duration || 0) * 1000 })), queueIndex: 0 }) }, 20000);
          toast('▶ ' + (first.name || 'Liste') + ' — ' + (locals0.length - 1) + ' weitere (lokal)', 'ok');
        }
        setTimeout(() => {
          show('ueber');   // Sprung zum VOLLFLÄCHIGEN Player im Dashboard (Wunsch)
          setTimeout(playerPoll, 600);
        }, 450);
      } catch (e) { toast(e.message, 'err'); }
    });
  };
  const openAlbumChart = (country) => {
    clist.innerHTML = '<div class="muted">Lade Album-Chart …</div>';
    if (cstand) cstand.textContent = 'Stand: …';
    api('/api/streaming/charts-albums-week?country=' + encodeURIComponent(country), {}, 20000).then((d) => {
      if (cstand) cstand.textContent = 'Stand: ' + (d.stand ? String(d.stand).slice(0, 16).replace('T', ' ') : '?');
      clist.innerHTML = (d.albums || []).length
        ? (d.albums || []).map((a) => `<div class="li"><div><b>${a.pos}. ${esc(a.name)}</b><div class="muted">${esc(a.artist)}</div></div><button data-alm="${esc(a.name)}" data-ara="${esc(a.artist)}">▾ Titel</button></div>`).join('')
        : '<div class="muted">Keine Alben.</div>';
      clist.querySelectorAll('[data-alm]').forEach((b) => b.addEventListener('click', () => {
        clist.innerHTML = '<div class="muted">Suchealbum auf Spotify …</div>';
        api('/api/streaming/charts/album-tracks?name=' + encodeURIComponent(b.dataset.alm) + '&artist=' + encodeURIComponent(b.dataset.ara), {}, 25000)
          .then((t) => { paintChartTracks(t.tracks, { stand: d.stand }); })
          .catch((e) => { clist.innerHTML = '<div class="muted">' + escSafe(String(e.message).slice(0, 80)) + '</div>'; });
      }));
    }).catch((e) => { clist.innerHTML = '<div class="muted">' + escSafe(String(e.message).slice(0, 80)) + '</div>'; });
  };
  const CHARTS_PATH = {
    discover: '/api/streaming/charts/discover',
  };
  const openSongsWeek = (country, limit) => {
    if (!clist) return;
    clist.innerHTML = '<div class="muted">Lade Weekly-Singles …</div>';
    api('/api/streaming/charts-songs-week?country=' + encodeURIComponent(country) + (limit ? '&limit=' + limit : ''), {}, 45000).then((d) => paintChartTracks(d.tracks, d)).catch((e) => { if (clist) clist.innerHTML = '<div class="muted">' + escSafe(String(e.message).slice(0, 80)) + '</div>'; });
  };
  document.querySelectorAll('[data-playlist2]').forEach((b) => b.addEventListener('click', () => {
    api('/api/streaming/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: b.dataset.playlist2, name: b.dataset.playlistname }) }).then(() => { if (cstand) cstand.textContent = 'Feb-2026: fremde Chartlisten-Titellisten nicht lesbar — Connect spielt die Liste ✓'; if (clist) clist.innerHTML = ''; setTimeout(playerPoll, 800); }).catch((e) => toast(e.message, 'err'));
  }));
  $('#charts-back').onclick = () => show('spotify');
  document.querySelectorAll('[data-chart]').forEach((b) => b.addEventListener('click', () => {
    const v = b.dataset.chart;
    if (v === 'albweek-de') return openAlbumChart('de');
    if (v === 'albweek-global') return openAlbumChart('global');
    if (v === 'songs-week-de') return openSongsWeek('de');
    if (v === 'songs-week-global') return openSongsWeek('global');
    if (v === 'songs50-de') return openSongsWeek('de', 50);
    if (v === 'songs50-global') return openSongsWeek('global', 50);
    if (!clist) return;
    clist.innerHTML = '<div class="muted">Lade …</div>';
    api(CHARTS_PATH[v] || '', {}, 25000).then((d) => {
      // Feb-2026: fremde Chartlisten haben keine lesbare Titelliste — Connect spielt die Liste:
      if (d.playlistId) {
        if (cstand) cstand.textContent = '';
        clist.innerHTML = '<div class="muted">Die Titelliste fremder Chartlisten kann Feb-2026 nicht gelesen werden — <b>»Liste abspielen«: Spotify-Playlist «' + esc(d.listName || '') + '» läuft über Connect</b></div>';
        api('/api/streaming/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: 'spotify:playlist:' + d.playlistId }) }).then(() => setTimeout(playerPoll, 800)).catch((e2) => toast(e2.message, 'err'));
        return;
      }
      paintChartTracks(d.tracks, d);
    }).catch((e) => { if (clist) clist.innerHTML = '<div class="muted">' + escSafe(String(e.message).slice(0, 80)) + '</div>'; });
  }));
  $('#hist-load').onclick = async () => {
    const y0 = parseInt(($('#hist-year').value || '').trim(), 10);
    if (!y0 || y0 < 1950 || y0 > 2026) { toast('Jahr 1950–2026 angeben', 'err'); return; }
    clist.innerHTML = '<div class="muted">Lade Jahres-Charts ' + y0 + ' …</div>';
    try {
      const d = await api('/api/streaming/charts/history/' + y0, {}, 30000);
      if (cstand) cstand.textContent = 'Historie · ' + (d.title || ('Jahres-Charts ' + y0));
      paintChartTracks(d.tracks, d);
    } catch (e) { clist.innerHTML = '<div class="muted">' + escSafe(String(e.message || e).slice(0, 80)) + '</div>'; }
  };

  document.querySelectorAll('[data-genremix]').forEach((b) => b.addEventListener('click', () => {
    if (!clist) return;
    clist.innerHTML = '<div class="muted">Stelle ' + esc(b.dataset.genremix) + '-Mix zusammen …</div>';
    api('/api/streaming/charts/genre-auto/' + encodeURIComponent(b.dataset.genremix), {}, 25000).then((d) => paintChartTracks(d.tracks, d)).catch((e) => { if (clist) clist.innerHTML = '<div class="muted">' + escSafe(String(e.message).slice(0, 80)) + '</div>'; });
  }));

  $('#btn-login').onclick = async () => {
    window.location.href = '/api/streaming/spotify/login';
  };
  $('#cred-save').onclick = async () => {
    try {
      await api('/api/config/spotify-creds', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: $('#cred-id').value.trim(), clientSecret: $('#cred-secret').value.trim() }) });
      toast('Gespeichert ✓');
      renderSpotify();
    } catch (e) { toast(e.message, 'err'); }
  };
  api('/api/streaming/devices', {}, 15000).then((d) => {
    kvPaint('kv-dev', (d.devices || []).length
      ? d.devices.map((x) => [x.name, (x.isBox ? '🔊 Box-Gerät' : x.type) + (x.active ? ' · aktiv' : '')])
      : [['Geräte', 'keine sichtbar']]);
    const bh = $('#bind-hint');
    if (bh) { bh.textContent = d.hint || '✓ Box-Gerät gebunden — Titel laufen über die Box, auch ohne andere Apps.'; bh.className = 'muted'; }
  }).catch(() => {});
  api('/api/config/connect-status', {}, 12000).then((d) => {
    kvPaint('kv-spd', [['Dienst', d.service ? 'läuft ✓' : 'NICHT INSTALLIERT'], ['Kopplung', d.bound ? ('gebunden ✓ ' + (d.user || '')) : (d.needsNewCode ? 'Code abgelaufen' : 'warte auf Code-Eingabe')], ['Speaker-API', d.apiReachable ? ('erreichbar ✓' + (d.playbackReady ? ' · spiele-bereit' : '')) : 'NICHT erreichbar']]);
    $('#connect-code').textContent = d.code || (d.bound ? 'gekoppelt' : '—');
    api('/api/config/connect-settings', {}, 8000).then((cs) => {
      const cn = $('#connect-name'); if (cn && !cn.value) cn.value = cs.name || '';
      const cb = $('#connect-bitrate'); if (cb) cb.value = cs.bitrate || 'auto';
    }).catch(() => {});
    const csBtn = $('#btn-connect-settings');
    if (csBtn) csBtn.onclick = async () => {
      try {
        await api('/api/config/connect-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('#connect-name').value.trim(), bitrate: $('#connect-bitrate').value }) }, 20000);
        toast('Name/Bitrate übernommen ✓ (Dienst neu gestartet)');
      } catch (err) { toast(err.message, 'err'); }
    };
    $('#btn-connect-restart').classList.toggle('hidden', !!d.bound || !!d.needsInstaller);
    const openA = $('#connect-open');
    if (d.approvalUrl) { $('#connect-open').setAttribute('href', d.approvalUrl); $('#connect-open').classList.remove('hidden'); } else { $('#connect-open').classList.add('hidden'); }
    const hint = $('#connect-hint');
    if (hint) {
      if (d.needsInstaller) {
        $('#connect-code').textContent = 'auto';
        hint.innerHTML = '<button class="primary" id="btn-connect-install" style="padding:12px 18px">⚙ Spotify-Speaker automatisch einrichten</button><p class="muted" style="margin-top:8px">Die Box erledigt das selbst (kurzer Neustart) — danach steht hier der Kopplungscode.</p>';
        const ib = document.getElementById('btn-connect-install');
        if (ib) ib.onclick = async () => {
          ib.disabled = true; ib.textContent = 'installiere — Box startet kurz neu …';
          await api('/api/config/connect-install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }).catch((err) => toast(err.message, 'err'));
          let n = 0;
          const t = setInterval(() => {
            n++;
            api('/api/config/connect-status', {}, 10000).then((d2) => {
              if (d2.service) { clearInterval(t); renderSpotify(); toast('Spotify-Connect installiert ✓'); }
              else if (n > 30) { clearInterval(t); ib.disabled = false; ib.textContent = '⚙ Spotify-Speaker automatisch einrichten'; }
            }).catch(() => {});
          }, 5000);
        };
      } else if (d.serviceDead) {
        hint.innerHTML = '<b style="color:#c33">Dienst startet nicht</b> — Startgrund (Journal):<br><code style="display:block; white-space:pre-wrap; font-size:12px">' + esc(String(d.connectLog || '')) + '</code>';
      } else {
        hint.innerHTML = d.hint || '';
      }
    }
  }).catch(() => {});
  $('#btn-connect-restart').onclick = async () => {
    try { await api('/api/config/connect-restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Neuer Code …'); renderSpotify(); }
    catch (e) { toast(e.message, 'err'); }
  };
  $('#manual-go').onclick = async () => {
    const url = $('#manual-url').value.trim();
    const q = url.split('?')[1] || '';
    if (!q) { toast('Bitte die callback-URL mit code=…&state=… einfügen', 'err'); return; }
    try {
      await api('/api/streaming/spotify/manual?' + q);
      toast('Spotify verbunden ✓');
      renderSpotify();
    } catch (e) { toast(e.message, 'err'); }
  };
}

/* ── Einstellungen: Standby/Display/OSK/Audio/Power ── */
async function renderSettings() {
  const ui = await api('/api/config/ui').catch(() => null);
  const sys = await api('/api/config/system').catch(() => null);
  const u = (ui && ui.ui) || {};
  $('#area').innerHTML = `
    <div class="card"><h3>Anzeige &amp; Standby (Netzwerk-Player)</h3>
      <div class="row"><label>Display dunkel nach</label>
        <select id="sel-display-off">${opts([[0, 'aus'], [5, '5 min'], [10, '10 min'], [30, '30 min'], [60, '60 min']], u.displayOffMin || 0)}</select></div>
      <div class="row"><label>Standby (Display aus + Pause) nach</label>
        <select id="sel-standby">${opts([[0, 'aus'], [5, '5 min'], [15, '15 min'], [30, '30 min'], [60, '60 min']], u.standbyMin || 0)}</select></div>
      <div class="row"><label>Player-Ansicht</label>
        <select id="sel-playerui">${opts([['cover', 'Cover'], ['meter', 'Cover + UV-Meter']], u.playerUi || 'cover')}</select></div>
      <div class="row"><label>Bildschirm-Tastatur</label>
        <select id="sel-osk">${opts([['auto', 'An (Berührung)'], ['immer', 'Immer'], ['off', 'Aus']], (u.osk || 'auto'))}</select></div>
      <p class="muted">Wirkt nur, wenn keine Musik läuft — der Aufwach-Tipp geht nicht in die Oberfläche.</p>
      <div class="row" style="margin-top:8px"><button id="btn-test-kbd">Tastatur jetzt testweise zeigen/verstecken</button></div>
    </div>
    <div class="card"><h3>Rechner</h3><div class="kv" id="kv-sys"></div></div>
    <div class="card"><h3>Gerät steuern</h3>
      <div class="btns"><button id="btn-reboot" class="warn">Neu starten</button><button id="btn-shutdown" class="danger">Herunterfahren</button></div>
    </div>`;
  kvPaint('kv-sys', sysRows(sys));
  const selSend = (k) => (e) => api('/api/config/ui', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [k]: e.target.value === 'auto' ? 'auto' : (isNaN(+e.target.value) ? e.target.value : +e.target.value) }) }).then(() => toast('Gespeichert ✓')).catch((er) => toast(er.message, 'err'));
  $('#sel-display-off').onchange = selSend('displayOffMin');
  $('#sel-standby').onchange = selSend('standbyMin');
  $('#sel-playerui').onchange = selSend('playerUi');
  $('#sel-osk').onchange = selSend('osk');
  $('#btn-test-kbd').onclick = () => api('/api/config/osk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }) }).then((r) => { toast(r.hint || 'Tastatur gestartet — Display ansehen', r.hint ? 'err' : ''); if (r.hint === '') setTimeout(() => api('/api/config/osk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: false }) }), 6000); }).catch((e) => toast(e.message, 'err'));
  $('#btn-reboot').onclick = () => confirm('Neu starten?') && api('/api/config/system-power', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reboot' }) }).then(() => toast('Neustart läuft — die Seite kommt wieder')).catch((e) => toast(e.message, 'err'));
  $('#btn-shutdown').onclick = () => confirm('Herunterfahren?') && api('/api/config/system-power', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'shutdown' }) }).then(() => toast('Fährt herunter — Strom danach abziehen/vom Netz lassen')).catch((e) => toast(e.message, 'err'));
}

const opts = (pairs, val) => pairs.map(([v, l]) => `<option value="${v}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('');
function kvPaint(id, rows) { const el = $('#' + id); if (el) el.innerHTML = rows.map(([k, v]) => `<span class="k">${esc(k)}</span><span>${esc(v)}</span>`).join(''); }
function sysRows(s) {
  if (!s) return [['Status', 'nicht verfügbar']];
  return [['Modell', s.model || '—'], ['Betriebssystem', s.osName || '—'], ['CPU', (s.cpu || '—') + (s.cpuCores ? ' · ' + s.cpuCores + ' Kerne' : '')],
    ['CPU-Auslastung', s.cpuUsage != null ? s.cpuUsage + ' %' : '—'], ['Ram', (s.memTotalGB || '—') + ' GB · frei ' + (s.memFreeGB || '—') + ' GB'],
    ['Temperatur', s.cpuTemp != null ? s.cpuTemp + ' °C' : '—'], ['Laufzeit', s.uptime || '—'],
    ['Speicher', s.diskTotalGB != null ? (s.diskTotalGB - s.diskFreeGB) + ' / ' + s.diskTotalGB + ' GB' : '—']];
}

/* ── Speicher: Mount + Ordner + Scan ── */
async function renderStorage() {
  const st = await api('/api/config/storage').catch(() => null);
  $('#area').innerHTML = `
    <div class="card"><h3>Status</h3><div class="kv" id="kv-st"></div></div>
    <div class="card"><h3>Netzwerk-Ordner verbinden (SMB)</h3>
      <div class="row"><label>Server-IP</label><input type="text" id="st-server" placeholder="192.168.2.101"></div>
      <div class="row"><label>Freigabe</label><input type="text" id="st-share" placeholder="medien"></div>
      <div class="row"><label>Mountpunkt</label><input type="text" id="st-mp" placeholder="/media/pi/musik"></div>
      <div class="btns"><button id="st-mounted" class="primary">Verbinden</button><button id="st-unmounted" class="danger">Trennen</button><button id="st-scan" class="warn">WLAN? — im Netzwerk suchen</button></div>
      <p class="muted">Freigabe-Liste: nach dem Eintragen des Servers automatisch geladen.</p>
      <div class="list" id="st-dl"></div>
    </div>
    <div class="card"><h3>Bibliothek</h3>
      <div class="btns"><button id="btn-scan" class="primary">Bibliothek scannen</button></div>
      <p class="muted" id="scan-status">—</p>
    </div>
    <div class="card"><h3>Musik-Ordner wählen (aus dem Mount)</h3>
      <div class="btns"><button id="st-browse">Ordner-Browser öffnen (Standard-Musikordner)</button></div>
      <div class="list" id="browse"></div>
    </div>`;
  kvPaint('kv-st', st ? [
    ['Musik-Ordner', st.musicDir || '—'],
    ['Mounts', (st.mounts || []).map((m) => m.target || m.mountpoint || '?').join(', ') || 'keine'],
  ] : [['Status', 'unavailable']]);

  $('#st-mounted').onclick = async () => {
    const body = { type: 'smb', server: $('#st-server').value.trim(), share: $('#st-share').value.trim(), mountpoint: $('#st-mp').value.trim() || '/media/pi/musik' };
    try {
      const d = await api('/api/config/storage/browse?path=' + encodeURIComponent(body.share ? ('/media/pi/' + body.share) : '/'), {}, 8000).catch(() => null);
      await api('/api/config/storage/mount', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      toast('Mount läuft — kann ~1 Minute dauern');
      setTimeout(() => renderStorage(), 3000);
    } catch (e) { toast(e.message, 'err'); }
  };
  $('#st-unmounted').onclick = async () => {
    try { await api('/api/config/storage/unmount', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mountpoint: $('#st-mp').value.trim() || '/media/pi/musik' }) }); toast('Trennung angestoßen'); setTimeout(() => renderStorage(), 2000); }
    catch (e) { toast(e.message, 'err'); }
  };
  $('#st-scan').onclick = async () => {
    try {
      const d = await api('/api/config/storage/discover', {}, 36000);
      const rows = (d.found || []).map((f) => `<div class="li"><div><b>${esc(f.host || f.ip)}</b><div class="muted">${esc((f.types || []).join('/'))}</div></div><button data-use='${esc(JSON.stringify({ host: f.host || f.ip, type: (f.types || [])[0] || 'SMB', name: f.name || '' }))}'>Übernehmen</button></div>`).join('');
      $('#st-dl').innerHTML = rows || '<div class="muted">Keine Server gefunden</div>';
      $('#st-dl').querySelectorAll('button[data-use]').forEach((b) => b.onclick = () => {
        const d = JSON.parse(b.dataset.use);
        $('#st-server').value = d.host; if (d.type === 'NFS') toast('NFS: Typ im Feld umstellen', 'err');
      });
    } catch (e) { toast(e.message, 'err'); }
  };
  $('#btn-scan').onclick = async () => {
    try {
      await api('/api/library/scan', { method: 'POST' });
      toast('Scan gestartet');
      const t = setInterval(async () => {
        const s = await api('/api/library/status').catch(() => null);
        if (!s) return;
        $('#scan-status').textContent = s.scanning ? ('läuft: ' + JSON.stringify(s.progress)) : ('fertig: ' + s.tracks + ' Titel · ' + s.genres + ' Genres');
        if (!s.scanning) clearInterval(t);
      }, 1500);
    } catch (e) { toast(e.message, 'err'); }
  };
  $('#st-browse').onclick = async () => {
    try {
      const d = await api('/api/config/storage/browse?path=/media/pi/musik/musik', {}, 9000);
      const dirs = (d.folders || []).map((f) => `<div class="li"><div>${esc(f.dir || (f.name || f))}</div><button data-b="${esc((f.dir || (f.name || f)))}">Wählen</button></div>`).join('');
      $('#browse').innerHTML = dirs || '<div class="muted">Keine Unterordner (erst Mount verbinden)</div>';
      $('#browse').querySelectorAll('button[data-b]').forEach((b) => b.onclick = async () => {
        try { await api('/api/config/storage/music-dir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: b.dataset.b }) }); toast('Musik-Ordner gespeichert ✓ — jetzt Bibliothek scannen'); renderStorage(); }
        catch (e) { toast(e.message, 'err'); }
      });
    } catch (e) { toast(e.message, 'err'); }
  };
}

/* ── Netzwerk ── */
async function renderNet() {
  const n = await api('/api/config/network').catch(() => null);
  $('#area').innerHTML = `
    <div class="card"><h3>Zustand</h3><div class="kv" id="kv-net"></div></div>
    <div class="card"><h3>WLAN-Zugang ändern</h3>
      <div class="row"><button id="btn-wscan" class="primary">WLAN suchen</button><span class="badge" id="w-status"></span></div>
      <div class="list" id="w-list"></div>
      <div class="row hidden" id="w-conn"><label id="w-ssid"></label><input type="password" id="w-psk" placeholder="Passwort (offen: leer)"><button id="btn-wconn" class="primary">Verbinden</button></div>
    </div>`;
  if (n) {
    const rows = [['Hostname', n.hostname || '—']];
    (n.interfaces || []).filter((i) => i.addresses && i.addresses.length).forEach((i) => rows.push([i.type + ' (' + i.name + ')', i.addresses.join(', ')]));
    if (n.wifi && n.wifi.ssid) rows.push(['WLAN', n.wifi.ssid + ' · ' + (n.wifi.signalDbm || '') + ' dBm']);
    kvPaint('kv-net', rows);
  }
  $('#btn-wscan').onclick = async () => {
    $('#w-status').textContent = 'scanne…';
    try {
      const d = await api('/api/config/wifi', {}, 30000);
      $('#w-list').innerHTML = (d.networks || []).map((x) => `<div class="li"><div><b>${esc(x.ssid)}</b><div class="muted">${x.open ? 'offen' : 'verschlüsselt'} · ${x.signal} dBm</div></div><button data-w="${esc(x.ssid)}" data-o="${x.open ? 1 : 0}">Wählen</button></div>`).join('') || '<div class="muted">Keine Netze</div>';
      $('#w-status').textContent = (d.networks || []).length + ' Netze';
      $('#w-list').querySelectorAll('button[data-w]').forEach((b) => b.onclick = () => {
        $('#w-conn').classList.remove('hidden');
        $('#w-ssid').textContent = b.dataset.w;
        window.__wifi = b.dataset.w;
      });
    } catch (e) { toast(e.message, 'err'); $('#w-status').textContent = ''; }
  };
  $('#btn-wconn').onclick = async () => {
    try {
      await api('/api/config/wifi', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ssid: window.__wifi, psk: $('#w-psk').value }) });
      toast('Übernommen — Verbindung wechselt (wenige Sekunden)');
    } catch (e) { toast(e.message, 'err'); }
  };
}

/* ── Info & Update ── */
async function renderInfo() {
  const ver = await api('/api/config/version', {}, 15000).catch(() => null);
  const cfg = await api('/api/config').catch(() => null);
  $('#area').innerHTML = `
    <div class="card"><h3>Version</h3><div class="kv" id="kv-v"></div>
      <div class="row" style="margin-top:12px"><button id="btn-update" class="primary">Jetzt updaten</button><span class="badge" id="upstate"></span></div>
    </div>
    <div class="card"><h3>App</h3><div class="kv" id="kv-a"></div></div>
    <div class="card"><h3>Nützliche Adressen</h3><div class="kv">
      <span class="k">Netzwerk-Player (Display)</span><span>http://${location.hostname}:3000</span>
      <span class="k">Steuerung (diese Seite)</span><span>http://${location.hostname}:${location.port}</span>
    </div></div>`;
  kvPaint('kv-v', ver ? [['Version', ver.version], ['Stand (Build)', ver.build || '—'], ['Neuester Stand', ver.remote || '—'], ['Neue Version', ver.updateAvailable ? 'verfügbar ✓' : 'keine']] : [['Status', '—']]);
  $('#upstate').textContent = ver && ver.updateAvailable ? 'Update verfügbar' : 'aktuell';
  $('#upstate').className = 'badge ' + (ver && ver.updateAvailable ? 'ok' : 'ok');
  const btn = $('#btn-update');
  btn.disabled = !(ver && ver.updateAvailable);
  btn.onclick = () => {
    const st = $('#upstate');
    if (st) st.textContent = 'läuft — Box zieht Code und startet neu …';
    api('/api/config/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }).then(() => {
      //.poll: bis der Dienstrain wieder antwortet (Neustart-Delle), dann Status schließen
      let tries = 0;
      const t = setInterval(() => {
        tries++;
        api('/api/config/version', {}, 6000).then((v) => {
          clearInterval(t);
          if (st) st.textContent = 'abgeschlossen ✓';
          toast('Update abgeschlossen ✓ — ' + (v.build || '') + (v.updateAvailable ? ' (weitere Version verfügbar)' : ' (aktuell)'));
          renderInfo();
        }).catch(() => { if (tries >= 12) { clearInterval(t); if (st) st.textContent = 'Kein Kontakt — Box neu laden?'; } });
      }, 3000);
    }).catch((e) => toast(e.message, 'err'));
  };
  kvPaint('kv-a', [['Anwendung', (cfg && cfg.app && cfg.app.name) || 'LibreBeatbox'], ['Plattform', (cfg && cfg.app && cfg.app.platform) || '—'], ['Node', (cfg && cfg.server && cfg.server.nodeVersion) || '—']]);
}

/* ── Stand-Anzeige in der Sidebar (welcher Build lebt) ── */
api('/api/config/version', {}, 15000).then((v) => {
  const el = $('#pc-build');
  if (el) el.textContent = 'Stand: ' + (v.build || '?') + (v.updateAvailable ? ' · Update bereit' : '');
}).catch(() => {});

/* ── Gesundheit in der Sidebar ── */
setInterval(() => {
  api('/api/health', {}, 4000).then(() => { $('#healthDot').style.background = '#1c9b57'; }).catch(() => { $('#healthDot').style.background = '#d3374b'; });
}, 5000);

document.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => show(b.dataset.sec)));
show('ueber');

/* ══════════ PLAYER-PANEL (rechts / unten gedockt) — wie 2.Player-UI am Display ══════════ */
let pcQueue = null;        // letzte gespielte Liste (lokale Titel) — ⏭/⏮ arbeiten hier
let pcIdx = -1;
let ppPlayStart = 0;
let ppPlaying = false;
let ppMeter = null;
const ppCoverAsked = new Set();
let ppPollTimer = null;

function ppTimer() {
  const el = $('#pp-elapsed'), rem = $('#pp-remain'), bar = $('#pp-bar-fill');
  if (!el) return;
  const ct = window.__ppCt || null;
  const dur = (ct && ct.durationMs) || 0;
  const running = ppPlaying && ppPlayStart;
  const posMs = running ? Math.max(0, Date.now() - ppPlayStart) : 0;
  const sec = (ms) => { const s2 = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s2 / 3600); return (h ? h + ':' : '') + String(Math.floor((s2 % 3600) / 60)).padStart(2, '0') + ':' + String(s2 % 60).padStart(2, '0'); };
  el.textContent = sec(posMs);
  if (bar) bar.style.width = (dur > 0 ? Math.min(100, (posMs / dur) * 100) : 0).toFixed(1) + '%';
  if (rem) rem.textContent = dur > 0 ? '-' + sec(Math.max(0, dur - posMs)) : ((ct && ct.source === 'radio') ? '∞' : '--:--');
}
setInterval(ppTimer, 500);

function ppPaintQueue() {
  const q = $('#pp-queue');
  if (!q) return;
  if (!pcQueue || !pcQueue.length) { q.innerHTML = '<div class="muted">Wiedergabeliste: tippe Titel in der Musik-Bibliothek — sie landen hier.</div>'; return; }
  q.innerHTML = pcQueue.map((it, i) =>
    '<div class="liq' + (i === pcIdx ? ' now' : '') + '"><div>' + esc(i + 1 + '. ' + (it && (it.title || it.name) || '—')) + '</div><button data-qplay="' + i + '">▶</button></div>').join('');
  q.querySelectorAll('[data-qplay]').forEach((b) => b.addEventListener('click', () => ppPlayIndex(parseInt(b.dataset.qplay, 10))));
}

function ppPlayIndex(i) {
  if (!pcQueue || !pcQueue[i]) return;
  pcIdx = i;
  const it = pcQueue[i];
  api('/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: it.path, title: it.title || it.name, artist: it.artist, album: it.album, cover: it.cover || null, durationMs: it.durationMs || 0,
      queue: pcQueue.map((x2) => ({ path: x2.path, title: x2.title || x2.name, artist: x2.artist, album: x2.album, cover: x2.cover || null, durationMs: x2.durationMs || 0, format: x2.format })), queueIndex: i }) }, 20000)
    .then(() => { ppPlayStart = Date.now(); ppPlaying = true; setTimeout(playerPoll, 500); ppPaintQueue(); })
    .catch((e) => toast(e.message, 'err'));
}

async function playerPoll() {
  const src = await api('/api/sources/status').catch(() => null);
  if (!src) return;
  const ct = src.currentTrack || null;
  window.__ppCt = ct;
  const playing = !!src.isPlaying;
  const img = $('#pp-cover-img');
  if (img) {
    if (ct && ct.cover) { img.src = ct.cover; img.classList.remove('hidden'); } else { img.classList.add('hidden'); }
  }
  const st = $('#pp-state');
  if (st) {
    st.textContent = ((src.activeSource || '—').toUpperCase()) + (playing ? ' · läuft' : ' · bereit');
    st.className = 'state' + (playing ? ' playing' : '');
  }
  const title = $('#pp-title');
  const txt = (ct && ct.title) || '—';
  if (title && title.dataset.txt !== txt) {
    title.dataset.txt = txt;
    title.innerHTML = '<span class="lb-marquee">' + escSafe(txt) + '</span>';
    requestAnimationFrame(() => {
      try {
        const span = title.firstChild;
        const long = txt.length > 24 || (span && span.scrollWidth > title.clientWidth + 6);
        if (long) { span.textContent = (txt + ' \u00A0\u00A0\u00A0\u00A0\u00A0\u00A0·\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0 ') + (txt + ' \u00A0\u00A0\u00A0\u00A0\u00A0\u00A0·\u00A0\u00A0\u00A0\u00A0\u00A0\u00A0 '); title.classList.add('mq'); span.style.animationDuration = Math.max(10, Math.round(txt.length * 0.45)) + 's'; }
        else { title.classList.remove('mq'); }
      } catch (e) {}
    });
  }
  const artistEl = $('#pp-artist');
  if (artistEl) artistEl.textContent = (ct && ct.artist) || '';
  const kv = $('#pp-kv');
  if (kv) {
    kv.innerHTML = [
      ['Album', (ct && ct.album) || '–'],
      ['Länge', (ct && ct.durationMs) ? Math.round(ct.durationMs / 1000) + ' s' : ((ct && ct.source === 'radio') ? 'Live' : '–')],
      ['Codec', (ct && ct.format) ? String(ct.format).toUpperCase() : ((ct && ct.source === 'spotify') ? 'OGG' : ((ct && ct.source === 'radio') ? 'STREAM' : '–'))],
    ].map(([k, v]) => '<span class="k">' + esc(k) + '</span><span>' + esc(v) + '</span>').join('');
  }
  // COVER-NACHSCHLAGE (Feb-2026: golr-Metadaten liefern teils kein Cover):
  const cvimg = $('#pp-cover-img');
  if (cvimg && ct && ct.source === 'spotify' && ct.title && !ct.cover && !ppCoverAsked.has((ct.title + '|' + ct.artist).toLowerCase())) {
    const kk = (ct.title + '|' + ct.artist).toLowerCase();
    ppCoverAsked.add(kk);
    api('/api/streaming/charts/cover-lookup?name=' + encodeURIComponent(ct.title) + '&artist=' + encodeURIComponent(ct.artist || ''), {}, 12000).then((r2) => {
      if (r2.cover) { const im2 = $('#pp-cover-img'); if (im2) { im2.src = r2.cover; im2.classList.remove('hidden'); } if (window.__ppCt === ct || (window.__ppCt && window.__ppCt.title === ct.title)) { window.__ppCt.cover = r2.cover; } }
    }).catch(() => {});
  }
  const play = $('#pp-play');
  if (play) play.innerHTML = playing
    ? '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
  ppPlaying = playing;
  if (window.__pcMeter) window.__pcMeter.setActive(playing);
  ppQueuePaint(src);
}

function ppToggle() {
  api(ppPlaying ? '/api/sources/pause' : '/api/sources/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(() => setTimeout(playerPoll, 400)).catch((e) => toast(e.message, 'err'));
  ppPlaying = !ppPlaying;
}

/** WARTESCHLANGESCHUTZ: lokal =Serverschlangewarte · spotify =Connect-Liste (go-librespot) */
/** Weiter/Zurück: erst die SERVER-Warteschlange (lokal), bei 'done' Fallback auf Spotify-Steuerung */
async function ppStep(dir, repaint) {
  try {
    const r = await api('/api/sources/queue/' + (dir > 0 ? 'next' : 'previous'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }, 8000);
    if (r && r.done) throw new Error('queue-leer');
    if (repaint) renderMain(); else setTimeout(playerPoll, 500);
  } catch (e) {
    await api('/api/streaming/' + (dir > 0 ? 'next' : 'previous'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    if (repaint) renderMain(); else setTimeout(playerPoll, 600);
  }
}

async function ppQueuePaint(src) {
  const q = $('#pp-queue');
  if (!q) return;
  const active = (src && src.activeSource) || '';
  const serverQueue = (src && src.queue || []).filter((t) => t && (t.path || t.uri));
  const sQi = Number.isInteger(src && src.queueIndex) ? src.queueIndex : -1;
  if (serverQueue.length) {
    // SERVER-Warteschlange ist die Wahrheit (Chartlisten/Alben/lokale Listen — jede UI abspielt hier rein)
    q.innerHTML = serverQueue.map((t, i) =>
      '<div class="liq' + (i === sQi ? ' now' : '') + '"><div>' + esc(i + 1 + '. ' + (t.title || t.name || t.uri)) + '</div><button data-qset="' + i + '">▶</button></div>').join('');
    q.querySelectorAll('[data-qset]').forEach((b) => b.addEventListener('click', () => {
      const i = parseInt(b.dataset.qset, 10);
      const it = serverQueue[i];
      if (!it) return;
      api(it.uri ? '/api/streaming/play' : '/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(it.uri ? { uri: it.uri, queue: serverQueue, queueIndex: i } : { path: it.path, title: it.title || it.name, queue: serverQueue, queueIndex: i }) }, 20000)
        .then(() => setTimeout(playerPoll, 500)).catch((e2) => toast(e2.message, 'err'));
    }));
    return;
  }
  if (active === 'spotify') {
    try {
      const d = await api('/api/streaming/queue', {}, 8000);
      const qq = d.queue || {}, cur = qq.track;
      q.innerHTML = ((qq.next_tracks || []).length || cur)
        ? ((cur ? '<div class="liq now"><div>' + escSafe(cur.name || cur.uri) + '</div><span class="muted">läuft</span></div>' : '')
          + (qq.next_tracks || []).map((it) => '<div class="liq"><div>' + escSafe((it.track && it.track.name) || it.uri) + '</div><span class="muted">' + escSafe(((it.track && it.track.artist_names) || []).join(', ')) + '</span></div>').join(''))
        : '<div class="muted">Leer.</div>';
    } catch (e) { q.innerHTML = '<div class="muted">' + escSafe(String(e.message).slice(0, 50)) + '</div>'; }
    return;
  }
  const sq = (src && src.queue || []).filter((t) => t && t.path);
  const qi = Number.isInteger(src && src.queueIndex) ? src.queueIndex : -1;
  if (!sq.length) {
    if (!pcQueue || !pcQueue.length) { q.innerHTML = '<div class="muted">Warteschlange: tippe Titel in der Musik-Bibliothek — sie landen hier.</div>'; return; }
    q.innerHTML = pcQueue.map((it, i) =>
      '<div class="liq' + (i === pcIdx ? ' now' : '') + '"><div>' + escSafe(i + 1 + '. ' + (it && (it.title || it.name) || '—')) + '</div><button data-qplay="' + i + '">▶</button></div>').join('');
    q.querySelectorAll('[data-qplay]').forEach((b) => b.addEventListener('click', () => ppPlayIndex(parseInt(b.dataset.qplay, 10))));
    return;
  }
  q.innerHTML = sq.map((t, i) =>
    '<div class="liq' + (i === qi ? ' now' : '') + '"><div>' + escSafe(i + 1 + '. ' + (t.title || t.path)) + '</div><button data-qset="' + i + '">▶</button></div>').join('');
  q.querySelectorAll('[data-qset]').forEach((b) => b.addEventListener('click', () => {
    const i = parseInt(b.dataset.qset, 10);
    const it = (src.queue || [])[i];
    if (!it) return;
    api('/api/local/play-file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: it.path, queueIndex: i }) }, 20000)
      .then(() => setTimeout(playerPoll, 500)).catch((e) => toast(e.message, 'err'));
  }));
}

function pcPlayerInit() {
  // Das Panel wird per Dashboard-Render frisch gebaut → Knoten + Meter JEDEN Durchgang neu binden
  if (window.MeterCarousel && $('#pp-meter')) {
    try {
      ppMeter = new window.MeterCarousel($('#pp-meter'), {});
      if (ppMeter.mode && ppMeter.mode.key !== 'needle') ppMeter.setMode(0, false);   // Digital-Nadel
      ppMeter.setActive(ppPlaying);
    } catch (e) {}
  }
  if (!$('#pp-play')) return;   // andere Rundsicht — kein Player im DOM
  $('#pp-play').onclick = ppToggle;
  $('#pp-stop').onclick = () => api('/api/sources/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(() => { ppPlayStart = 0; setTimeout(playerPoll, 400); }).catch((e) => toast(e.message, 'err'));
  $('#pp-next').onclick = () => ppStep(1, false);
  $('#pp-prev').onclick = () => ppStep(-1, false);
  const vol = $('#pp-vol');
  if (vol) {
    vol.oninput = () => { const r = $('#pp-volread'); if (r) r.textContent = vol.value + ' %'; };
    vol.onchange = () => api('/api/streaming/volume', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ level: +vol.value }) }).catch((e) => toast(e.message, 'err'));
  }
  ppPaintQueue();
  playerPoll();
  if (!ppPollTimer) ppPollTimer = setInterval(playerPoll, 1500);   // EIN Poll-Timer für alle Rundsichten
}

function pcFeedQueue(items) {   // aktuelle Musik-Liste zur Wiedergabeliste machen
  pcQueue = (items || []).map((x) => ({ path: x._play, title: x._titel, artist: x._artist || '', album: x._album || '', cover: x._cover || null, durationMs: (x._dur || 0) * 1000 }));
  pcIdx = -1;
  ppPaintQueue();
}

show('ueber');
// BOOT-SPLASH (PC) ausblenden sobald die erste Ansicht steht:
const pcSplash = document.getElementById('boot-splash');
if (pcSplash) { pcSplash.classList.add('gone'); setTimeout(() => pcSplash.remove(), 500); }
