/* ═══ LibreBeatbox PC-Oberfläche — Revision 2 (B-Kopf + B-Baum + C-Inhalt) ═══
   Alle Endpunkte wie bisher — nur das Haus drumerum ist neu. */

/* ───────── Helfer ───────── */
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmtT(sec) { sec = Math.max(0, Math.round(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg; t.className = kind || ''; t.style.display = 'block';
  clearTimeout(toast._h); toast._h = setTimeout(() => { t.style.display = 'none'; }, 5200);
}
async function api(path, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || (opts && opts.timeout) || 12000);
  try {
    const res = await fetch(path, Object.assign({ signal: ctrl.signal }, opts));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || ('HTTP ' + res.status));
    if (data && data.status === 'error') throw new Error(data.message || 'Fehler');
    return data;
  } finally { clearTimeout(timer); }
}
const POST = (path, body, timeoutMs) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }, timeoutMs);

/* COVER: /covers/-Proxy des PC-Servers, wenn der Pfad relativ ist */
function coverURL(c) {
  if (!c) return '';
  if (String(c).startsWith('/covers/')) return c;
  return c;
}

/* ───────── Zustand ───────── */
const state = {
  view: 'start',
  setCat: 'anzeige',
  libMode: 'artists',
  libFilter: null,      // Drill-Down {kind:'artist'|'album'|'genre'|'decade', val}
  cur: null,            // /api/sources/status
  queue: [],
  chartSel: 'week-de',
  histYear: null,
  libCache: {},
  posStart: 0,          // Position-Schätzung
};

/* ───────── Navigations-Schalter ───────── */
function show(v, mode, filter) {
  state.view = v;
  if (mode) state.libMode = mode;
  state.libFilter = filter || null;
  $$('.view').forEach((x) => x.classList.add('hidden'));
  const el = $('#v-' + v);
  if (el) el.classList.remove('hidden');
  $$('#tree .i').forEach((n) => n.classList.toggle('on', (n.dataset.v === v) && (!v || v !== 'lib' || !mode || n.dataset.mode === mode)));
  if (v === 'start') paintStart();
  if (v === 'lib') paintLib();
  if (v === 'charts') paintCharts();
  if (v === 'hist') paintHist();
  if (v === 'radio') paintRadio();
  if (v === 'queue') paintQueue();
  if (v === 'set') paintSet();
}

$$('#tree .i').forEach((n) => n.addEventListener('click', () => show(n.dataset.v, n.dataset.mode)));
$$('[data-open]').forEach((n) => n.addEventListener('click', (e) => {
  e.stopPropagation();
  show(n.dataset.open, n.dataset.vLib, (n.dataset.vLib ? n.dataset.vLib || state.libMode : null));
  if (n.dataset.vLib) setTimeout(() => { const tab = $('.chip[data-libtab="' + n.dataset.vLib + '"]'); if (tab) tab.fire && tab.fire(); }, 30);
}));
$$('.tile[data-libtab]').forEach(() => {});
$$('.chip[data-libtab]').forEach((c) => c.addEventListener('click', () => { state.libMode = c.dataset.libtab; state.libFilter = null; paintLib(true); }));
$$('.src b').forEach((b) => b.addEventListener('click', () => {
  const map = { 'src-local': ['lib', 'artists'], 'src-spotify': ['charts'], 'src-radio': ['radio'] };
  const m = map[b.id];
  if (m) show(m[0], m[1]);
  $$('.src b').forEach((x) => x.classList.toggle('on', x === b));
}));

/* ───────── Status-Umfrage: das Herz ───────── */
let pollBusy = false;
async function playerPoll() {
  if (pollBusy) return;
  pollBusy = true;
  try {
    const d = await api('/api/sources/status', {}, 8000);
    state.cur = d;
    state.queue = Array.isArray(d.queue) ? d.queue : [];
    const ct = d.currentTrack || {};
    // Fortschritt: Server-Werte zuerst, sonst clientseitige Schätzung
    const durMs = (ct.durationMs || (ct.duration || 0) * 1000) || 0;
    let posMs = (d.positionMs != null) ? d.positionMs : (ct.positionMs != null) ? ct.positionMs : null;
    if (posMs == null) {
      // KEINE Serverposition (Radio/Livestream): Zeit SEIT Spielbeginn zählen —
      // posStart ist der EPOCH-Anker, nie die rohe Absolutzeit (sonst: 29 Mrd. Minuten)
      if (d.isPlaying) { if (!state.posStart) state.posStart = Date.now(); posMs = Date.now() - state.posStart; }
      else state.posStart = 0;
    } else state.posStart = Date.now() - posMs;
    // Band
    $('#bar-t').textContent = ct.title || 'Kein Titel';
    $('#bar-a').textContent = [ct.artist, ct.album].filter(Boolean).join(' · ') || '—';
    const cimg = $('#bar-cov');
    if (ct.cover) { cimg.src = coverURL(ct.cover); cimg.classList.remove('hidden'); } else cimg.classList.add('hidden');
    $('#btn-play').textContent = d.isPlaying ? '⏸' : '▶';
    $('#tl-pos').textContent = fmtT((posMs || 0) / 1000);
    $('#tl-dur').textContent = fmtT(durMs / 1000);
    $('#tl-fill').style.width = durMs ? Math.min(100, (posMs / durMs) * 100) + '%' : '0%';
    // Quelle
    const src = (d.activeSource || '').toLowerCase();
    const srcName = src === 'spotify' ? 'Spotify-Connect' : src === 'radio' ? 'Radio' : src ? 'Lokal' : '—';
    $('#src-pill').textContent = srcName;
    // Lautstärke
    if (d.volume != null) {
      $('#vol-fill').style.width = d.volume + '%';
      $('#vol-t').textContent = d.volume;
    } else { $('#vol-t').textContent = '—'; }
    // Held (Start-Ansicht)
    if (state.view === 'start') {
      const hi = $('#hero-img');
      if (ct.cover) { hi.src = coverURL(ct.cover); hi.classList.remove('hidden'); } else hi.classList.add('hidden');
      $('#hero-t').textContent = ct.title || 'Nichts läuft';
      $('#hero-a').textContent = [ct.artist, ct.album].filter(Boolean).join(' · ') || 'Auswählen und starten — alles läuft auf der Box';
      $('#hero-src').textContent = 'Lauf — ' + srcName;
      $('#ring-p').textContent = durMs ? Math.round((posMs / durMs) * 100) + '%' : (d.isPlaying ? 'LIVE' : '0%');
      $('.ring .c').style.background = durMs
        ? 'conic-gradient(var(--acc2) 0 ' + (posMs / durMs) * 100 + '%,#3a3f49 0)'
        : (d.isPlaying ? 'conic-gradient(var(--grn) 0 100%,#123a26 0)' : 'conic-gradient(var(--acc2) 0 0%,#3a3f49 0%)');
      $('#hero-play').textContent = d.isPlaying ? '⏸ Pause' : '▶ Start';
      $('#tm-pos').textContent = fmtT((posMs || 0) / 1000);
      $('#tm-dur').textContent = fmtT(durMs / 1000);
      $('#tm-q').textContent = 'Warteschlange: ' + state.queue.length;
    }
    // Warteschlangenzähler + -ansicht
    $('#q-cnt').textContent = state.queue.length;
    $('#tile-q').textContent = state.queue.length + ' Titel';
    if (state.view === 'queue') paintQueue(true);
    // Verbindung (die gelungene Status-Antwort selbst ist der Gesundheitsbeweis)
    $('#conn-dot').classList.add('ok');
    $('#conn-tx').textContent = 'Box verbunden';
  } catch (e) {
    $('#conn-dot').classList.remove('ok');
    $('#conn-tx').textContent = 'Box unerreichbar';
  } finally { pollBusy = false; }
}
setInterval(playerPoll, 2200);

/* ───────── Transport ───────── */
async function togglePlay() {
  const d = state.cur;
  const src = ((d && d.activeSource) || '').toLowerCase();
  const on = !!(d && d.isPlaying);
  try {
    // RADIO: ⏸ = echtes Stopp (der Freeze-Weg hinterlässt Titel/Leiste und lässt
    // Restart-Wünsche im Leeren) — ▶ startet danach den LETZEN Sender (manager-Restart)
    if (src === 'radio' && on) await POST('/api/sources/stop');
    else await POST(on ? '/api/sources/pause' : '/api/sources/play');
    setTimeout(playerPoll, 350);
  } catch (e) { toast(e.message, 'err'); }
}
$('#btn-play').addEventListener('click', togglePlay);
$('#hero-play').addEventListener('click', togglePlay);
$('#hero-queue').addEventListener('click', async () => { try { await POST('/api/sources/stop'); setTimeout(playerPoll, 400); } catch (e) { toast(e.message, 'err'); } });

async function skip(dir) {
  const src = ((state.cur && state.cur.activeSource) || '').toLowerCase();
  try {
    if (src === 'spotify') { await POST('/api/streaming/' + (dir > 0 ? 'next' : 'previous')); }
    else { await POST('/api/sources/queue/' + (dir > 0 ? 'next' : 'previous')); }
    setTimeout(playerPoll, 500);
  } catch (e) { toast(e.message, 'err'); }
}
$('#btn-next').addEventListener('click', () => skip(1));
$('#btn-prev').addEventListener('click', () => skip(-1));
$('#bar-click').addEventListener('click', () => show('start'));

/* Zeitschiene: Antip = 0 setzen (nur Spotify kann Suchen — lokal startet neu) */
$('#tl-ln').addEventListener('click', async (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const pct = (e.clientX - r.left) / r.width;
  const dur = (state.cur && state.cur.currentTrack && (state.cur.currentTrack.durationMs || (state.cur.currentTrack.duration || 0) * 1000)) || 0;
  if (!dur) return;
  const src = ((state.cur && state.cur.activeSource) || '').toLowerCase();
  if (src !== 'spotify') { toast('Spulen gilt für Spotify — lokal startet der Titel neu.', 'err'); return; }
  try { await POST('/api/streaming/seek', { positionMs: Math.round(pct * dur) }); setTimeout(playerPoll, 400); } catch (e2) { toast(e2.message, 'err'); }
});

/* Lautstärke (Spotify-Zielle) */
$('#vol').addEventListener('click', async (e) => {
  const r = e.currentTarget.getBoundingClientRect();
  const v = Math.max(0, Math.min(100, Math.round(((e.clientX - r.left) / r.width) * 100)));
  try { await POST('/api/streaming/volume', { volume: v }, 8000); setTimeout(playerPoll, 400); }
  catch (err) { toast(err.message, 'err'); }
});

/* ───────── Titel-Spieler (Zeilen-Klick überall) ───────── */
function qEntry(x) {
  return x.uri ? { uri: x.uri, title: x.title || x.name || '', artist: x.artist || '', album: x.album || '', durationMs: (x.durationMs || (x.duration || 0) * 1000) || 0 }
    : { path: x.path, title: x.title || x.name || '', artist: x.artist || '', album: x.album || '', cover: x.cover || null, durationMs: (x.durationMs || (x.duration || 0) * 1000) || 0 };
}
async function playRow(it, list, idx) {
  try {
    state.posStart = 0;
    if (it.uri) {
      await POST('/api/streaming/play', { uri: it.uri, name: it.title || it.name, queue: (list || []).map(qEntry), queueIndex: idx == null ? (list || []).indexOf(it) : idx }, 25000);
    } else if (it.path) {
      await POST('/api/local/play-file', {
        path: it.path, title: it.title || it.name, artist: it.artist || '', album: it.album || '', cover: it.cover || null,
        durationMs: (it.durationMs || (it.duration || 0) * 1000) || 0,
        queue: (list || []).map(qEntry), queueIndex: idx == null ? (list || []).indexOf(it) : idx,
      }, 20000);
    } else {
      const r = await api('/api/streaming/play-by-name?name=' + encodeURIComponent(it.title || it.name || '') + '&artist=' + encodeURIComponent(it.artist || ''), {}, 30000);
      toast((r.provider === 'local' ? '▶ lokal: ' : '▶ Spotify: ') + (r.name || it.name || ''), 'ok');
    }
    setTimeout(playerPoll, 700);
  } catch (e) { toast(e.message || 'startet nicht', 'err'); }
}

/* ───────── Tabelle-Baustein ───────── */
function paintTable(host, rows, opts) {
  opts = opts || {};
  const thumb = !!opts.thumb;
  const cols = (thumb ? 'cover|' : '') + (opts.cols || '#|Titel|Interpret · Quelle|Status');
  if (!rows || !rows.length) { host.innerHTML = '<div class="muted" style="padding:16px">' + (opts.empty || '—') + '</div>'; return; }
  const parts = cols.split('|');
  let h = '<div class="thead" style="grid-template-columns:44px ' + (thumb ? '38px ' : '') + '1fr 240px 90px">' + parts.map((c, i) => '<span' + (i === parts.length - 1 ? ' style="text-align:right"' : (thumb && i === 0 ? ' style="width:38px"' : '')) + '>' + (thumb && i === 0 ? '' : esc(c)) + '</span>').join('') + '</div><div class="tbl">';
  rows.forEach((it, i) => {
    const cov = thumb ? ('<div class="co">' + (it.cov ? '<img src="' + esc(coverURL(it.cov)) + '" alt="" loading="lazy">' : '<div class="co-ph">♪</div>') + '</div>') : '';
    const badge = it.uri ? '<span class="badge">Spotify</span>' : it.path ? '<span class="badge g">lokal ✓</span>' : (it.nobadge ? '' : '<span class="badge y">Nachfahre ▸</span>');
    h += '<div class="tr" data-i="' + i + '"' + (thumb ? ' style="grid-template-columns:44px 38px 1fr 240px 90px"' : '') + '>'
      + '<div class="p">' + esc(it.pos != null ? it.pos : (it.num || String(i + 1).padStart(2, '0'))) + '</div>'
      + (thumb ? cov : '')
      + '<div class="nm"><b>' + esc(it.title || it.name || '') + (it.sub ? ' ' + it.sub : '') + '</b>' + (it.subline ? '<span>' + esc(it.subline) + '</span>' : '') + '</div>'
      + '<div class="a">' + esc([it.artist, it.album].filter(Boolean).join(' · ') || opts.anull || '') + '</div>'
      + '<div class="l">' + (it.extra || '') + (badge || (it.len ? esc(it.len) : it.lenText ? esc(it.lenText) : '')) + (it.len && badge ? ' ' + esc(it.len) : '') + '</div>'
      + '</div>';
  });
  host.innerHTML = h + '</div>';
  host._rows = rows;
  host.querySelectorAll('.tr').forEach((tr) => tr.addEventListener('click', () => {
    const i = parseInt(tr.dataset.i, 10);
    const rows2 = host._rows;
    const it = rows2[i];
    if (it._nav) { it._nav(); return; }
    playRow(it, rows2, i);
  }));
}

/* ───────── START ───────── */
function paintStart() {
  if (!state.quickYears) {
    const y = [];
    for (const yy of [2026, 2005, 2000, 1995, 1990, 1985, 1980, 1975]) y.push(yy);
    $('#quick-years').innerHTML = y.map((yy) => '<div class="yr" data-y="' + yy + '"><b>' + yy + '</b><span>Jahres-Chart</span></div>').join('');
    $('#quick-years').querySelectorAll('.yr').forEach((el) => el.addEventListener('click', () => { state.histYear = parseInt(el.dataset.y, 10); show('hist'); loadHistYear(state.histYear); }));
    state.quickYears = true;
  }
}

/* ───────── BIBLIOTHEK (Modes + Drill-Down, mit Covern) ───────── */
const LIBTABS = [['artists', 'Interpreten'], ['albums', 'Alben'], ['genres', 'Genres'], ['decades', 'Jahrzehnte'], ['playlists', 'Playlists']];

function paintLib(refresh) {
  $$('.chip[data-libtab]').forEach((c) => c.classList.toggle('on', c.dataset.libtab === state.libMode));
  // Alten Drill-Zurück-Knopf räumen (er lebt in der statischen Reiterzeile)
  $$('#v-lib .drill-back').forEach((x) => x.remove());
  if (state.libFilter) return paintLibDrill(state.libFilter);
  const list = $('#lib-list');
  if (!list) return;
  const cacheKey = state.libMode;
  if (!refresh && state.libCache[cacheKey]) { renderLibLevel(state.libMode, state.libCache[cacheKey]); return; }
  list.outerHTML = '<div class="gridlist" id="lib-list"><div class="muted" style="grid-column:1/-1;padding:8px">Lade …</div></div>';
  const route = state.libMode === 'artists' ? '/api/library/artists'
    : state.libMode === 'albums' ? '/api/library/albums'
    : state.libMode === 'genres' ? '/api/library/genres'
    : state.libMode === 'decades' ? '/api/library/decades'
    : '/api/library/playlists';
  api(route, {}, 15000).then((d) => {
    state.libCache[cacheKey] = d;
    if (state.libMode === (state.setLibMode || state.libMode)) renderLibLevel(state.libMode, d);
    else renderLibLevel(state.libMode, d);
  }).catch((e) => {
    const l2 = $('#lib-list');
    if (l2) l2.innerHTML = '<div class="muted" style="grid-column:1/-1;padding:8px">' + esc(e.message) + '</div>';
  });
}

function libTile(imgHtml, line1, line2, onclick) {
  const div = document.createElement('div');
  div.className = 'gitem';
  div.innerHTML = imgHtml + '<div class="gt"><b>' + esc(line1) + '</b>' + (line2 ? '<span>' + esc(line2) + '</span>' : '') + '</div>';
  div.addEventListener('click', onclick);
  return div;
}

function renderLibLevel(mode, d) {
  const list = $('#lib-list');
  if (!list) return;
  if (mode === 'albums') {
    const als = (d.albums || []).filter((a) => a && a.name);
    list.outerHTML = '<div class="gridlist" id="lib-list"></div>';
    const el = $('#lib-list');
    als.forEach((a) => {
      const img = a.cover ? '<img class="gco" src="' + esc(coverURL(a.cover)) + '" alt="" loading="lazy">' : '<div class="gco gph">♪</div>';
      el.appendChild(libTile(img, a.name, (a.year ? a.year + ' · ' : '') + (a.count ? a.count + ' Titel' : ''), () => { state.libFilter = { kind: 'album', val: a.album || a.name }; paintLib(true); }));
    });
    if (!als.length) el.innerHTML = '<div class="muted" style="grid-column:1/-1;padding:8px">Keine Alben.</div>';
    return;
  }
  if (mode === 'artists') {
    const its = (d.artists || []);
    list.outerHTML = '<div class="gridlist" id="lib-list"></div>';
    const el = $('#lib-list');
    its.forEach((a) => {
      const ini = (a.name || '?').trim().split(/[\s·-]+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();
      el.appendChild(libTile('<div class="gco gph">' + esc(ini) + '</div>', a.name, (a.count ? a.count + ' Titel' : ''), () => { state.libFilter = { kind: 'artist', val: a.name }; paintLib(true); }));
    });
    if (!its.length) el.innerHTML = '<div class="muted" style="grid-column:1/-1;padding:8px">Keine Interpreten.</div>';
    return;
  }
  if (mode === 'genres') {
    const gs = (d.genres || []).map((g) => typeof g === 'string' ? g : (g.name || g.k || g.genre));
    list.outerHTML = '<div class="gridlist" id="lib-list"></div>';
    const el = $('#lib-list');
    (gs || []).forEach((g) => {
      el.appendChild(libTile('<div class="gco gph">🎵</div>', String(g)[0].toUpperCase() + String(g).slice(1), 'nach Klangfarbe', () => { state.libFilter = { kind: 'genre', val: g }; paintLib(true); }));
    });
    if (!gs.length) el.innerHTML = '<div class="muted" style="grid-column:1/-1;padding:8px">Keine Genres.</div>';
    return;
  }
  if (mode === 'decades') {
    // Route liefert {name:'1980er', count} — Zahl robust herausziehen (früher: NaN → 'NaNer')
    const ds = (d.decades || []).map((x) => {
      const name0 = (typeof x === 'object' && x) ? String(x.name || (x.decade !== undefined ? x.decade + 'er' : '')) : String(x || '');
      const v0 = parseInt(name0, 10) || (typeof x === 'object' && x ? parseInt(String(x.decade || ''), 10) || 0 : 0);
      return v0 ? { v: v0, count: (typeof x === 'object' && x ? x.count : null) || null } : null;
    }).filter(Boolean);
    list.outerHTML = '<div class="gridlist" id="lib-list"></div>';
    const el = $('#lib-list');
    ds.forEach((r0) => {
      el.appendChild(libTile('<div class="gco gph">⏱</div>', r0.v + 'er', r0.count ? r0.count + ' Titel' : 'Jahresgruppe', () => { state.libFilter = { kind: 'decade', val: r0.v }; paintLib(true); }));
    });
    if (!ds.length) el.innerHTML = '<div class="muted" style="grid-column:1/-1;padding:8px">Keine Jahrzehnte.</div>';
    return;
  }
  if (mode === 'playlists') {
    const pl = (d.playlists || []);
    list.outerHTML = '<div class="gridlist" id="lib-list"></div>';
    const el = $('#lib-list');
    pl.forEach((p) => {
      el.appendChild(libTile('<div class="gco gph">❤️</div>', p.name || p.file, (p.count || 0) + ' Titel', () => loadLibPlaylist(p)));
    });
    if (!pl.length) el.innerHTML = '<div class="muted" style="grid-column:1/-1;padding:8px">Keine Playlists gespeichert.</div>';
    // ── GENRE-WELLE (von hierher umgezogen — gehört zur LOKALEN Musik) ──
    el.insertAdjacentHTML('afterend',
      '<div class="hd" style="margin-top:22px;margin-bottom:8px"><b>Genre-Welle</b><span>automatisch aus deiner Sammlung · lokal</span></div>'
      + '<div class="chipsRow" id="mix-chips">' + GENRES.map((g) => '<div class="chip" data-mg="' + g + '">' + g[0].toUpperCase() + g.slice(1) + '-Mix</div>').join('') + '</div>'
      + '<div class="tblwrap" id="mix-body" style="padding-bottom:10px"><div class="muted" style="padding:6px 16px 16px">Chip antippen → der Mix baut sich live aus deiner Sammlung.</div></div>');
    $('#mix-chips').querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => loadGenreMix(c.dataset.mg)));
    return;
  }
}

function paintLibDrill(f) {
  // Drill-Liste erscheint als Tabelle mit Cover-Spalte; Zurück-Knopf in die Reiterzeile
  const list = $('#lib-list');
  if (!list) return;
  list.outerHTML = '<div class="tblwrap" id="lib-list"><div class="muted" style="padding:14px">Lade …</div></div>';
  const chipsRow = $('#v-lib .chipsRow');
  if (chipsRow) {
    let bk = chipsRow.querySelector('.drill-back');
    if (!bk) { bk = document.createElement('div'); bk.className = 'chip drill-back'; bk.addEventListener('click', () => { state.libFilter = null; paintLib(true); }); chipsRow.appendChild(bk); }
    bk.textContent = '← Zurück zu ' + (LIBTABS.find((x) => x[0] === state.libMode) || ['', 'Bibliothek'])[1];
  }
  const arg = f.kind === 'artist' ? 'artist=' + encodeURIComponent(f.val)
    : f.kind === 'album' ? 'album=' + encodeURIComponent(f.val)
    : f.kind === 'genre' ? 'genre=' + encodeURIComponent(f.val)
    : 'decade=' + encodeURIComponent(f.val);
  api('/api/library/tracks?' + arg + '&limit=500', {}, 15000).then((d) => {
    const host = $('#lib-list');
    if (!host) return;
    if (state.libFilter && state.libFilter.val !== f.val) return;   // inzwischen weitergedreht
    const tr = (d.tracks || []).map((t) => ({
      cov: t.cover || null, title: t.name || t.title, artist: t.artist, album: t.album,
      path: t.path, cover: t.cover, len: t.durationSec ? fmtT(t.durationSec) : (t.duration ? fmtT(t.duration) : ''), durationSec: t.durationSec || t.duration,
    }));
    paintTable(host, tr, { cols: '#|Titel|Interpret · Album|Zeit', thumb: true, empty: 'Keine Titel.' });
  }).catch((e) => { const h = $('#lib-list'); if (h) h.innerHTML = '<div class="muted" style="padding:14px">' + esc(e.message) + '</div>'; });
}

async function loadLibPlaylist(p) {
  try {
    const d = await api('/api/library/playlist?file=' + encodeURIComponent(p.file || p.name), {}, 12000);
    state.posStart = 0;
    const tr = (d.tracks || []).map((t) => ({ path: t.path, title: t.name || t.title, artist: t.artist, album: t.album, cover: t.cover, uri: t.uri }));
    if (!tr.length) { toast('Leere Playlist', 'err'); return; }
    if (tr[0].uri) await POST('/api/streaming/play', { uri: tr[0].uri, name: tr[0].title, queue: tr.map(qEntry), queueIndex: 0 }, 25000);
    else await POST('/api/local/play-file', { path: tr[0].path, title: tr[0].title, artist: tr[0].artist || '', album: tr[0].album || '', cover: tr[0].cover || null, queue: tr.map(qEntry), queueIndex: 0 }, 20000);
    toast('▶ ' + (p.name || 'Playlist') + ' — ' + (tr.length - 1) + ' weitere in der Warteschlange', 'ok');
    setTimeout(playerPoll, 700);
  } catch (e) { toast(e.message, 'err'); }
}
$('#lib-scan').addEventListener('click', async () => { try { await POST('/api/library/scan'); toast('Scan läuft — die Liste füllt sich von selbst', 'ok'); } catch (e) { toast(e.message, 'err'); } });

async function loadGenreMix(g) {
  const host = $('#mix-body');
  if (!host) return;
  host.innerHTML = '<div class="muted" style="padding:6px 16px 16px">Stelle ' + esc(g) + '-Mix zusammen …</div>';
  try {
    const d = await api('/api/streaming/charts/genre-auto/' + encodeURIComponent(g), {}, 25000);
    const rows = (d.tracks || []).map((t) => ({ pos: t.pos, title: t.name || t.title, artist: t.artist, album: t.album || '', uri: t.uri, path: t.path, cover: t.cover || null, duration: t.duration, len: t.duration ? fmtT(t.duration) : '' }));
    const loc0 = rows.filter((t) => t.path);
    host.innerHTML = '<div class="chipsRow">' + (loc0.length ? '<div class="chip g" data-all="local">▶ Mix abspielen (' + loc0.length + ' · lokal)</div>' : '') + '<span class="muted" style="align-self:center">' + esc(d.title || g + '-Mix') + '</span></div><div id="mix-list"></div>';
    paintTable($('#mix-list'), rows, { cols: '#|Titel|Interpret|Status', empty: 'Keine Titel.' });
    const allChip = host.querySelector('[data-all]');
    if (allChip) allChip.addEventListener('click', async () => {
      try {
        state.posStart = 0;
        await POST('/api/local/play-file', { path: loc0[0].path, title: loc0[0].title, queue: loc0.map(qEntry), queueIndex: 0 }, 20000);
        toast('▶ ' + loc0[0].title + ' — ' + (loc0.length - 1) + ' weitere (lokal)', 'ok');
        setTimeout(playerPoll, 700);
      } catch (e) { toast(e.message, 'err'); }
    });
  } catch (e) { host.innerHTML = '<div class="muted" style="padding:6px 16px 16px">' + esc(e.message) + '</div>'; }
}

/* ───────── CHARTS & AUTOMATIK ───────── */
const KNOWN_PL = {
  'top50-de': { uri: 'spotify:playlist:37i9dQZF1DX0XUsuxWHRQd', label: 'Top 50 – Deutschland' },
  'viral50-global': { uri: 'spotify:playlist:37i9dQZF1DX10zKzsJ2jva', label: 'Viral 50 – Global' },
};
const GENRES = ['pop', 'rock', 'schlager', 'hip-hop', 'techno', 'oldies', 'jazz', 'metal', 'dance'];

async function openAlbumTracks(a) {
  const tdiv = $('#alb-tracks');
  if (!tdiv) return;
  tdiv.innerHTML = '<div class="muted" style="padding:8px 16px">Suche „' + esc(a.name) + '“ …</div>';
  try {
    const t = await api('/api/streaming/charts/album-tracks?name=' + encodeURIComponent(a.name) + '&artist=' + encodeURIComponent(a.artist || ''), {}, 30000);
    if (t.contextUri) tdiv.insertAdjacentHTML("afterbegin", '<div class="chipsRow"><div class="chip g" data-albplay="' + esc(t.contextUri) + '">▶ Album abspielen (läuft im Ganzen)</div><div class="chip" data-albplaystop="1">⏹</div></div>');
    paintTable(tdiv, (t.tracks || []).map((r) => ({ cov: r.cover || null, title: r.name || r.title, artist: r.artist, album: r.album || '', uri: r.uri, path: r.path, duration: r.duration, len: r.duration ? fmtT(r.duration) : '' })), { cols: '#|Titel|Interpret | Status', thumb: true, empty: 'Keine Treffer (Suchbudget?)' });
    if (t.contextUri && !tdiv.querySelector('[data-albplay]')) tdiv.insertAdjacentHTML('afterbegin', '<div class="chipsRow"><div class="chip g" data-albplay="' + esc(t.contextUri) + '">▶ Album abspielen (läuft im Ganzen)</div></div>');
  } catch (e) { tdiv.innerHTML = '<div class="muted" style="padding:8px 16px">' + esc(e.message) + '</div>'; }
  try {
    const bx = tdiv.querySelector('[data-albplay]');
    if (bx) bx.addEventListener('click', async () => {
      try { state.posStart = 0; await api('/api/streaming/play', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contextUri: bx.dataset.albplay, positionMs: 0 }) }, 20000); toast('▶ Album läuft im Ganzen (Kontext-Wiedergabe)', 'ok'); setTimeout(playerPoll, 900); }
      catch (er) { toast(er.message, 'err'); }
    });
  } catch (e2) { /* egal */ }
}
function paintCharts() {
  const chips = $('#chart-chips');
  if (state.chartSel.startsWith('genre:')) state.chartSel = 'week-de';   // Genre-Mixe ab jetzt: Bibliothek → Playlisten
  if (!chips.dataset.built) {
    chips.innerHTML = [['week-de', 'Weekly Singles DE'], ['week-global', 'Weekly Global'], ['pl-top50', '▶ Top 50 – DE'], ['pl-viral', '▶ Viral 50 – Global'], ['albweek', 'Album-Chart DE']]
      .map(([k, l]) => '<div class="chip" data-ck="' + k + '">' + l + '</div>').join('');
    chips.dataset.built = '1';
    chips.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => { state.chartSel = c.dataset.ck; paintCharts(); }));
  }
  chips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c.dataset.ck === state.chartSel));
  const body = $('#chart-body');
  const sel = state.chartSel;
  if (sel === 'pl-top50' || sel === 'pl-viral') {
    const k = sel === 'pl-top50' ? 'top50-de' : 'viral50-global';
    body.innerHTML = '<div class="pad"><div class="hd" style="margin-top:0"><b>' + esc(KNOWN_PL[k].label) + '</b><span>Feb-2026: die Titelliste fremder Listen ist nicht lesbar — ▶ spielt über Connect</span></div><div class="chip g" id="pl-play" style="display:inline-block">▶ Liste abspielen (Connect)</div></div>';
    $('#pl-play').addEventListener('click', async () => {
      try { await POST('/api/streaming/play', { uri: KNOWN_PL[k].uri, name: KNOWN_PL[k].label }); toast('🎵 ' + KNOWN_PL[k].label + ' läuft über Connect', 'ok'); setTimeout(playerPoll, 800); } catch (e) { toast(e.message, 'err'); }
    });
    return;
  }
  body.innerHTML = '<div class="muted" style="padding:16px">Lade …</div>';
  const route = sel === 'week-de' ? '/api/streaming/charts-songs-week?country=de'
    : sel === 'week-global' ? '/api/streaming/charts-songs-week?country=global'
    : sel === 'albweek' ? '/api/streaming/charts-albums-week?country=de'
    : null;
  api(route, {}, 60000).then((d) => {
    if (sel === 'albweek') {
      const als = d.albums || [];
      if (!als.length) { body.innerHTML = '<div class="muted" style="padding:16px">Keine Alben.</div>'; return; }
      body.innerHTML = '<div class="chipsRow"><span class="muted" style="align-self:center">' + esc(d.title || 'Album-Chart') + ' · Zeielen-Klick = Titelliste laden</span></div><div class="tblwrap"><div id="alb-list"></div></div><div class="tblwrap" id="alb-tracks"></div>';
      const arows = als.map((a, i) => ({
        pos: a.pos || i + 1, num: String(a.pos || i + 1).padStart(2, '0'), cov: a.cover || null,
        title: a.name, artist: a.artist, nobadge: true, lenText: (a.count ? a.count + ' Titel' : ''),
        extra: '<button class="chip" data-alm="' + i + '" title="Titel laden">▾ Titel</button>',
        _nav: () => openAlbumTracks(a),
      }));
      const listHost = $('#alb-list');
      paintTable(listHost, arows, { cols: '#|Album|Interpret|Aktion', thumb: true, empty: 'Keine Alben.' });
      listHost.querySelectorAll('[data-alm]').forEach((b) => b.addEventListener('click', async (e) => {
        e.stopPropagation();
        await openAlbumTracks(als[parseInt(b.dataset.alm, 10)]);
      }));
      return;
    }
    const rows = (d.tracks || []).map((t) => ({
      pos: t.pos || t.chartPos, title: t.name || t.title, artist: t.artist, album: t.album || '', uri: t.uri, path: t.path,
      duration: t.duration, cover: t.cover, len: t.duration ? fmtT(t.duration) : '', num: t.pos ? String((t.pos)).padStart(2, '0') : undefined, cov: t.cover || null,
    }));
    const rowsAll = rows;
    const uriIt = rowsAll.filter((t) => t.uri);
    const locIt = rowsAll.filter((t) => !t.uri && t.path);
    let ah = '<div class="chipsRow">';
    if (uriIt.length) ah += '<div class="chip g" data-all="spotify">▶ ALLES abspielen (' + uriIt.length + ' Titel)</div>';
    else if (locIt.length) ah += '<div class="chip g" data-all="local">▶ ALLES abspielen (' + locIt.length + ' · lokal)</div>';
    ah += (d.title ? '<span class="muted" style="align-self:center">' + esc(d.title) + '</span>' : '') + '</div>';
    body.innerHTML = ah + '<div class="tblwrap"><div id="chart-list"></div></div>';
    const listHost = $('#chart-list');
    paintTable(listHost, rows, { cols: '#|Titel|Interpret · Quelle|Status', thumb: true, empty: 'Keine Titel.' });
    const allChip = body.querySelector('[data-all]');
    if (allChip) allChip.addEventListener('click', async () => {
      try {
        state.posStart = 0;
        if (allChip.dataset.all === 'spotify') {
          await POST('/api/streaming/play', { uri: uriIt[0].uri, name: uriIt[0].title || uriIt[0].name, queue: uriIt.map(qEntry), queueIndex: 0 }, 25000);
          toast('▶ ' + uriIt[0].title + ' — ' + (uriIt.length - 1) + ' weitere in der Warteschlange', 'ok');
        } else {
          await POST('/api/local/play-file', { path: locIt[0].path, title: locIt[0].title || locIt[0].name, queue: locIt.map(qEntry), queueIndex: 0 }, 20000);
          toast('▶ ' + locIt[0].title + ' — ' + (locIt.length - 1) + ' weitere (lokal)', 'ok');
        }
        setTimeout(playerPoll, 700);
      } catch (e) { toast(e.message, 'err'); }
    });
  }).catch((e) => { body.innerHTML = '<div class="muted" style="padding:16px">❌ ' + esc(e.message) + '</div>'; });
}

/* ───────── HISTORIE ───────── */
function paintHist() {
  if (!state.histBuilt) {
    const y = [];
    for (let i = 2026; i >= 1955; i--) y.push(i);
    $('#hist-years').innerHTML = y.map((i) => '<div class="yr" data-y="' + i + '"><b>' + i + '</b><span>Jahres-Chart</span></div>').join('');
    $('#hist-years').querySelectorAll('.yr').forEach((el) => el.addEventListener('click', () => {
      $$('#hist-years .yr').forEach((x) => x.classList.remove('on'));
      el.classList.add('on');
      loadHistYear(parseInt(el.dataset.y, 10));
    }));
    state.histBuilt = true;
  }
}
function loadHistYear(year) {
  state.histYear = year;
  const body = $('#hist-body');
  body.innerHTML = '<div class="muted" style="padding:4px 16px 16px">Lade Jahres-Chart ' + year + ' …</div>';
  api('/api/streaming/charts/history/' + year, {}, 40000).then((d) => {
    const rows = (d.tracks || []).map((t) => ({
      pos: t.pos, title: t.name || t.title, artist: t.artist, album: t.album || '', uri: t.uri, path: t.path,
      duration: t.duration, len: t.duration ? fmtT(t.duration) : '',
    }));
    const locIt = rows.filter((t) => t.path);
    body.innerHTML = '<div class="chipsRow">'
      + (locIt.length ? '<div class="chip g" data-all="local">▶ ALLES abspielen (' + locIt.length + ' lokal)</div>' : '')
      + '<span class="muted" style="align-self:center">' + esc(d.title || ('Jahres-Charts ' + year)) + '</span></div>'
      + '<div id="hist-list"></div>';
    paintTable($('#hist-list'), rows, { cols: '#|Titel|Interpret|Status', empty: 'Keine Einträge für dieses Jahr' });
    const allChip = body.querySelector('[data-all]');
    if (allChip) allChip.addEventListener('click', async () => {
      try { state.posStart = 0; await POST('/api/local/play-file', { path: locIt[0].path, title: locIt[0].title, queue: locIt.map(qEntry), queueIndex: 0 }, 20000); toast('▶ ' + locIt[0].title + ' — ' + (locIt.length - 1) + ' weitere (lokal)', 'ok'); setTimeout(playerPoll, 700); }
      catch (e) { toast(e.message, 'err'); }
    });
  }).catch((e) => { body.innerHTML = '<div class="muted" style="padding:4px 16px 16px">❌ ' + esc(e.message) + '</div>'; });
}

/* ───────── RADIO ───────── */
const RADIO_GENRES = ['pop', 'rock', 'schlager', 'jazz', 'oldies', 'dance', 'techno', 'klassik', 'news'];
function paintRadio() {
  const body = $('#radio-body');
  if (!body) return;
  const cat = state.radioCat || 'fav';
  body.innerHTML = '<div class="chipsRow" id="radio-chips"></div>'
    + '<div class="chipsRow"><input type="text" id="radio-q" placeholder="Sender suchen (Name oder Stichwort …)" style="flex:1;min-width:230px" value="' + esc(state.radioQuery || '') + '"><button class="primary" id="radio-go">🔎 Suchen</button></div>'
    + '<div class="tblwrap"><div id="radio-list"><div class="muted" style="padding:16px">Lade …</div></div></div>';
  const mk = (k, l) => '<div class="chip' + (cat === k ? ' on' : '') + '" data-rc="' + esc(k) + '">' + l + '</div>';
  $('#radio-chips').innerHTML = mk('fav', '⭐ Favoriten') + mk('top', 'Top 250') + RADIO_GENRES.map((g) => mk('genre:' + g, g[0].toUpperCase() + g.slice(1))).join('');
  $('#radio-chips').querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => { state.radioCat = c.dataset.rc; paintRadio(); }));
  const go = () => { state.radioQuery = ($('#radio-q').value || '').trim(); state.radioCat = 'search'; paintRadio(); };
  $('#radio-go').addEventListener('click', go);
  $('#radio-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });

  const listEl = $('#radio-list');
  const favIds = state.radioFavIds || (state.radioFavIds = new Set());
  const mkRow = (row) => {
    const s = row;
    const id0 = String(s.id || s.stationuuid || '');
    return {
      num: '📡', title: s.name || s.title || '—',
      artist: [s.category, s.tag, s.country, s.bitrate ? s.bitrate + ' kbps' : ''].filter(Boolean).join(' · ') || 'Internet-Radio',
      id: id0, url: s.url, category: s.category || s.tag || s.genre || '', country: s.country || '', bitrate: s.bitrate, favicon: s.favicon || '',
      nobadge: true, lenText: '',
      _nav: async () => {
        try { await POST('/api/radio/play/' + encodeURIComponent(id0), { url: s.url, name: s.name || s.title, category: s.category || '', favicon: s.favicon || '' }, 12000); toast('📡 ' + (s.name || s.title || 'Station') + ' läuft', 'ok'); setTimeout(playerPoll, 900); }
        catch (e) { toast(e.message, 'err'); }
      },
      extra: '<button class="chip" data-star="' + esc(id0) + '" style="padding:3px 10px">' + (favIds.has(id0) ? '★' : '☆') + '</button>',
      _favRow: !!s.fav,
    };
  };
  const finish = (rows, note) => {
    paintTable(listEl, rows, { cols: '|Station|Genre · Herkunft|★', empty: note || 'Keine Stationen.' });
    listEl.querySelectorAll('[data-star]').forEach((b) => b.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = b.dataset.star;
      const row = rows.find((x) => String(x.id) === String(id));
      try {
        if (favIds.has(id)) { await POST('/api/radio/favs/remove', { id }); favIds.delete(id); toast('★ Favorit entfernt'); }
        else { if (!row) return; await POST('/api/radio/favs/add', { id: row.id, url: row.url, name: row.title, category: row.category || '', country: row.country || '', bitrate: row.bitrate, favicon: row.favicon || '' }); favIds.add(id); toast('⭐ gemerkt', 'ok'); }
        paintRadio();
      } catch (err) { toast(err.message, 'err'); }
    }));
  };

  if (cat === 'fav') {
    api('/api/radio/favs', {}, 10000).then((d) => {
      state.radioFavIds = new Set(((d && d.favs) || []).map((f) => String(f.id)));
      const rows = ((d && d.favs) || []).map((f) => { const r = mkRow(f); r.num = '⭐'; return r; });
      finish(rows, 'Noch keine Favoriten — unter Top 250 / Genre / Suche mit ☆ merken.');
    }).catch((e) => finish([], e.message));
    return;
  }
  if (cat === 'top') { api('/api/radio/stations', {}, 12000).then((d) => finish(((d && d.stations) || []).map(mkRow))).catch((e) => finish([], e.message)); return; }
  if (cat === 'search' || cat.startsWith('genre:')) {
    const tag = cat.startsWith('genre:') ? cat.slice(6) : '';
    const q = cat === 'search' ? (state.radioQuery || '') : '';
    if (!q && !tag) { finish([], 'Suchbegriff eingeben — oder Genre-Chip antippen.'); return; }
    api('/api/radio/search?q=' + encodeURIComponent(q) + '&tag=' + encodeURIComponent(tag) + '&limit=80', {}, 30000).then((d) => {
      finish(((d && d.stations) || []).map(mkRow), 'Keine Treffer — anderen Begriff/Genre versuchen.');
    }).catch((e) => finish([], e.message));
    return;
  }
}

/* ───────── WARTESCHLANGE ───────── */
function paintQueue(keep) {
  const body = $('#queue-body');
  const rows = state.queue.map((x, i) => ({
    pos: i === (state.cur && state.cur.queueIndex) ? '▶' : String(i + 1).padStart(2, '0'),
    title: x.title || x.name || x.path || '', artist: [x.artist, x.uri ? 'Spotify' : 'lokal'].filter(Boolean).join(' · '),
    _idx: i, uri: x.uri, path: x.path, len: x.durationMs ? fmtT(x.durationMs / 1000) : '',
  }));
  if (!rows.length) { body.innerHTML = '<div class="muted" style="padding:16px">Die Warteschlange ist leer — unter Charts/Jahres-Charts mit „ALLES abspielen" füllen.</div>'; return; }
  if (!keep) body.innerHTML = '<div id="queue-list"></div>';
  paintTable($('#queue-list'), rows, { cols: '#|Titel|Interpret · Quelle|Zeit' });
}
$('#q-clear').addEventListener('click', async () => {
  try { await POST('/api/streaming/queue-set', { queue: [], queueIndex: 0 }); state.queue = []; paintQueue(); toast('Warteschlange geleert', 'ok'); }
  catch (e) { toast(e.message, 'err'); }
});

/* ───────── EINSTELLUNGEN (voller Katalog, Renderer in set.js) ───────── */
const SET_CATS = [['anzeige', 'Anzeige & Standby'], ['speicher', 'Speicher & Bibliothek'], ['netz', 'Netzwerk & WLAN'], ['spotify', 'Spotify'], ['ha', 'Home-Assistant'], ['gpio', 'GPIO-Taster'], ['info', 'Info & Update']];
function paintSet() {
  const chips = $('#set-chips');
  const cat = state.setCat || 'anzeige';
  chips.innerHTML = SET_CATS.map(([k, l]) => '<div class="chip' + (k === cat ? ' on' : '') + '" data-scat="' + k + '">' + l + '</div>').join('');
  chips.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => {
    state.setCat = c.dataset.scat;
    paintSet();
  }));
  const body = $('#set-body');
  body.innerHTML = '<div class="muted" style="padding:16px">Lade …</div>';
  // RENDER-WARTESCHLANGE: schnelles Weiterschalten darf keinen langsam anlaufenden
  // früheren Renderer mehr übermalen (sonst zeigte „Netzwerk" den Inhalt von „Anzeige")
  const f = window.__setRender && window.__setRender[cat];
  if (!f) { body.innerHTML = ''; return; }
  setTail = setTail.then(() => Promise.resolve(f()).then(() => {}, () => {}));
}
let setTail = Promise.resolve();

/* ───────── Uhr ───────── */
function tickClock() {
  const n = new Date();
  $('#clock-t').textContent = n.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  $('#clock-d').textContent = n.toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: 'short' });
}
setInterval(tickClock, 5000); tickClock();

/* ───────── Vollbild ───────── */
$('#tool-full').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => {});
});
$('#tool-set').addEventListener('click', () => show('set'));

/* ───────── Anlauf ───────── */
(function boot() {
  api('/api/library/status', {}, 8000).then((s) => {
    const n = s.tracks || (s.db && s.db.tracks && s.db.tracks.length) || 0;
    $('#tile-tracks').textContent = (n ? n.toLocaleString('de-DE') : '—') + ' Titel im NAS';
  }).catch(() => {});
  api('/api/streaming', {}, 8000).then((s) => {
    if (s && s.connected) { $$('.src b').forEach((x) => x.classList.remove('on')); $('#src-spotify').classList.add('on'); }
    if (s && !s.connected) { $$('.src b').forEach((x) => x.classList.remove('on')); $('#src-local').classList.add('on'); }
  }).catch(() => {});
  show('start');
  playerPoll();
  api('/api/radio/stations', {}, 12000).catch(() => {});  // Vorwärmen der Stationen
  api('/api/radio/favs', {}, 10000).then((f) => { state.radioFavIds = new Set((f.favs || []).map((x) => String(x.id))); }).catch(() => {});  // ⭐-Merker sofort bekannt
})();
