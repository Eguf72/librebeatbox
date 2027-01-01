/* ══════════ Einstellungen — der volle Katalog (wie am Display) ══════════
   Geladen NACH app.js; es nutzt dessen Helfer ($, esc, toast, api, POST). */
(function () {
  'use strict';
  const escSafe = esc;

  const opts = (pairs, val) => pairs.map(([v, l]) => `<option value="${esc(v)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  function kvPaint(id, rows) { const el = document.getElementById(id); if (el) el.innerHTML = (rows || []).map(([k, v]) => `<span class="k">${esc(k)}</span><span>${esc(v)}</span>`).join(''); }
  function sysRows(s) {
    if (!s) return [['Status', 'nicht verfügbar']];
    return [['Modell', s.model || '—'], ['Betriebssystem', s.osName || '—'], ['CPU', (s.cpu || '—') + (s.cpuCores ? ' · ' + s.cpuCores + ' Kerne' : '')],
      ['CPU-Auslastung', s.cpuUsage != null ? s.cpuUsage + ' %' : '—'], ['Ram', (s.memTotalGB || '—') + ' GB · frei ' + (s.memFreeGB || '—') + ' GB'],
      ['Temperatur', s.cpuTemp != null ? s.cpuTemp + ' °C' : '—'], ['Laufzeit', s.uptime || '—'],
      ['Speicher', s.diskTotalGB != null ? (s.diskTotalGB - s.diskFreeGB) + ' / ' + s.diskTotalGB + ' GB' : '—']];
  }

  /* ── ANZEIGE & STANDBY + Rechner + Gerät steuern ── */
  async function renderSettingsAnzeige() {
    const host = document.getElementById('set-body');
    if (!host) return;
    const ui2 = await api('/api/config/ui').catch(() => null);
    const sysRaw = await api('/api/config/system', {}, 15000).catch(() => null);
    const sys = sysRaw && (sysRaw.system || sysRaw);   // Route packt die Zeilen unter „system“ ein
    const u = (ui2 && ui2.ui) || {};
    host.innerHTML = `
    <div class="card"><h3>Anzeige &amp; Standby (Netzwerk-Player)</h3>
      <div class="row"><label>Display dunkel nach</label>
        <select id="sel-display-off">${opts([[0, 'aus'], [5, '5 min'], [10, '10 min'], [30, '30 min'], [60, '60 min']], u.displayOffMin || 0)}</select></div>
      <div class="row"><label>Standby (Display aus + Pause) nach</label>
        <select id="sel-standby">${opts([[0, 'aus'], [5, '5 min'], [15, '15 min'], [30, '30 min'], [60, '60 min']], u.standbyMin || 0)}</select></div>
      <div class="row"><label>Player-Ansicht (Kiosk)</label>
        <select id="sel-playerui">${opts([['cover', 'Cover'], ['meter', 'Cover + UV-Meter']], u.playerUi || 'cover')}</select></div>
      <div class="row"><label>Bildschirm-Tastatur</label>
        <select id="sel-osk">${opts([['auto', 'An (Berührung)'], ['immer', 'Immer'], ['off', 'Aus']], (u.osk || 'auto'))}</select></div>
      <div class="row" style="margin-top:8px"><button id="btn-test-kbd">Tastatur jetzt testweise zeigen/verstecken</button></div>
    </div>
    <div class="card"><h3>Rechner</h3><div class="kv" id="kv-sys"></div></div>
    <div class="card"><h3>Gerät steuern</h3>
      <div class="btns"><button id="btn-reboot" class="warn">Neu starten</button><button id="btn-shutdown" class="danger">Herunterfahren</button></div>
    </div>`;
    kvPaint('kv-sys', sysRows(sys));
    const selSend = (k) => (e) => api('/api/config/ui', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ [k]: e.target.value === 'auto' ? 'auto' : (isNaN(+e.target.value) ? e.target.value : +e.target.value) }) }).then(() => toast('Gespeichert ✓')).catch((er) => toast(er.message, 'err'));
    document.getElementById('sel-display-off').onchange = selSend('displayOffMin');
    document.getElementById('sel-standby').onchange = selSend('standbyMin');
    document.getElementById('sel-playerui').onchange = selSend('playerUi');
    document.getElementById('sel-osk').onchange = selSend('osk');
    document.getElementById('btn-test-kbd').onclick = () => api('/api/config/osk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }) }).then((r) => { toast(r.hint || 'Tastatur gestartet — Display ansehen', r.hint ? 'err' : ''); if (r.hint === '') setTimeout(() => api('/api/config/osk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: false }) }), 6000); }).catch((e) => toast(e.message, 'err'));
    document.getElementById('btn-reboot').onclick = () => confirm('Neu starten?') && api('/api/config/system-power', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'reboot' }) }).then(() => toast('Neustart läuft — die Seite kommt wieder')).catch((e) => toast(e.message, 'err'));
    document.getElementById('btn-shutdown').onclick = () => confirm('Herunterfahren?') && api('/api/config/system-power', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'shutdown' }) }).then(() => toast('Fährt herunter — Strom danach abziehen')).catch((e) => toast(e.message, 'err'));
  }

  /* ── SPEICHER: NAS-Mount + Bibliothek + Musik-Ordner ── */
  async function renderStorageSet() {
    const host = document.getElementById('set-body');
    if (!host) return;
    const st = await api('/api/config/storage').catch(() => null);
    host.innerHTML = `
    <div class="card"><h3>Status</h3><div class="kv" id="kv-st"></div></div>
    <div class="card"><h3>Netzwerk-Ordner verbinden (SMB)</h3>
      <div class="row"><label>Server-IP</label><input type="text" id="st-server" placeholder="192.168.2.101"></div>
      <div class="row"><label>Freigabe</label><input type="text" id="st-share" placeholder="medien"></div>
      <div class="row"><label>Mountpunkt</label><input type="text" id="st-mp" placeholder="/media/pi/musik"></div>
      <div class="btns"><button id="st-mounted" class="primary">Verbinden</button><button id="st-unmounted" class="danger">Trennen</button><button id="st-scan">Netzwerk nach Servern suchen</button></div>
      <div class="list" id="st-dl"></div>
    </div>
    <div class="card"><h3>Bibliothek</h3>
      <div class="btns"><button id="btn-scan" class="primary">Bibliothek scannen</button></div>
      <p class="muted" id="scan-status">Lade Bibliotheksstand …</p>
    </div>
    <div class="card"><h3>Musik-Ordner wählen (aus dem Mount)</h3>
      <div class="btns"><button id="st-browse">Ordner-Browser öffnen (Standard-Musikordner)</button></div>
      <div class="list" id="browse"></div>
    </div>`;
    kvPaint('kv-st', st ? [
      ['Musik-Ordner', st.musicDir || '—'],
      ['Mounts', (st.mounts || []).length
        ? (st.mounts || []).map((m) => (m.source || '?') + ' → ' + (m.mountPoint || m.target || m.mountpoint || '?') + (m.type ? ' (' + m.type + ')' : '')).join(' · ')
        : 'keine'],
    ] : [['Status', 'unavailable']]);
    document.getElementById('st-mounted').onclick = async () => {
      const body = { type: 'smb', server: document.getElementById('st-server').value.trim(), share: document.getElementById('st-share').value.trim(), mountpoint: document.getElementById('st-mp').value.trim() || '/media/pi/musik' };
      try {
        await api('/api/config/storage/mount', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        toast('Mount läuft — kann ~1 Minute dauern');
        setTimeout(() => renderStorageSet(), 3000);
      } catch (e) { toast(e.message, 'err'); }
    };
    document.getElementById('st-unmounted').onclick = async () => {
      try { await api('/api/config/storage/unmount', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mountpoint: document.getElementById('st-mp').value.trim() || '/media/pi/musik' }) }); toast('Trennung angestoßen'); setTimeout(() => renderStorageSet(), 2000); }
      catch (e) { toast(e.message, 'err'); }
    };
    document.getElementById('st-scan').onclick = async () => {
      try {
        const d = await api('/api/config/storage/discover', {}, 36000);
        const rows = (d.found || []).map((f) => `<div class="li"><div><b>${esc(f.host || f.ip)}</b><div class="muted">${esc((f.types || []).join('/'))}</div></div><button data-use='${esc(JSON.stringify({ host: f.host || f.ip }))}'>Übernehmen</button></div>`).join('');
        document.getElementById('st-dl').innerHTML = rows || '<div class="muted">Keine Server gefunden</div>';
        document.getElementById('st-dl').querySelectorAll('button[data-use]').forEach((b) => b.onclick = () => {
          const dd = JSON.parse(b.dataset.use);
          document.getElementById('st-server').value = dd.host;
        });
      } catch (e) { toast(e.message, 'err'); }
    };
    // BIBLIOTHEKSSTAND sofort zeigen (der Strich sollte nie unverständlich sein)
    api('/api/library/status', {}, 12000).then((sc) => {
      const el = document.getElementById('scan-status');
      if (!el) return;
      if (sc.scanning) { el.textContent = '🔄 Scan läuft: ' + (sc.progress ? JSON.stringify(sc.progress) : 'im Gange'); return; }
      const d0 = sc.scannedAt ? new Date(sc.scannedAt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'noch nie';
      el.textContent = 'Bibliothek: ' + (sc.tracks || 0) + ' Titel · ' + (sc.genres || 0) + ' Genres · ' + (sc.playlists || 0) + ' Playlists · gescannt am ' + d0;
    }).catch(() => {});
    document.getElementById('btn-scan').onclick = async () => {
      try {
        await api('/api/library/scan', { method: 'POST' });
        toast('Scan gestartet');
        const t = setInterval(async () => {
          const sc = await api('/api/library/status').catch(() => null);
          if (!sc) return;
          const el = document.getElementById('scan-status');
          if (!el) { clearInterval(t); return; }
          el.textContent = sc.scanning ? ('🔄 Scan läuft: ' + (sc.progress ? JSON.stringify(sc.progress) : 'im Gange')) : ('✅ fertig: ' + (sc.tracks || 0) + ' Titel · gescannt am ' + (sc.scannedAt ? new Date(sc.scannedAt).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'));
          if (!sc.scanning) clearInterval(t);
        }, 1500);
      } catch (e) { toast(e.message, 'err'); }
    };
    document.getElementById('st-browse').onclick = async () => {
      try {
        const d = await api('/api/config/storage/browse?path=/media/pi/musik/musik', {}, 9000);
        const dirs = (d.folders || []).map((f) => `<div class="li"><div>${esc(f.dir || (f.name || f))}</div><button data-b="${esc((f.dir || (f.name || f)))}">Wählen</button></div>`).join('');
        document.getElementById('browse').innerHTML = dirs || '<div class="muted">Keine Unterordner (erst Mount verbinden)</div>';
        document.getElementById('browse').querySelectorAll('button[data-b]').forEach((b) => b.onclick = async () => {
          try { await api('/api/config/storage/music-dir', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: b.dataset.b }) }); toast('Musik-Ordner gespeichert ✓ — jetzt Bibliothek scannen'); renderStorageSet(); }
          catch (e) { toast(e.message, 'err'); }
        });
      } catch (e) { toast(e.message, 'err'); }
    };
  }

  /* ── NETZWERK + WLAN ── */
  async function renderNetSet() {
    const host = document.getElementById('set-body');
    if (!host) return;
    const nRaw = await api('/api/config/network', {}, 15000).catch(() => null);
    const n = nRaw && (nRaw.network || nRaw);   // Route packt unter „network“ ein
    host.innerHTML = `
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
    document.getElementById('btn-wscan').onclick = async () => {
      document.getElementById('w-status').textContent = 'scanne…';
      try {
        const d = await api('/api/config/wifi', {}, 30000);
        document.getElementById('w-list').innerHTML = (d.networks || []).map((x) => `<div class="li"><div><b>${esc(x.ssid)}</b><div class="muted">${x.open ? 'offen' : 'versch.'} · ${x.signal} dBm</div></div><button data-w="${esc(x.ssid)}" class="primary">Wählen</button></div>`).join('') || '<div class="muted">Keine Netze</div>';
        document.getElementById('w-status').textContent = (d.networks || []).length + ' Netze';
        document.getElementById('w-list').querySelectorAll('button[data-w]').forEach((b) => b.onclick = () => {
          document.getElementById('w-conn').classList.remove('hidden');
          document.getElementById('w-ssid').textContent = b.dataset.w;
          window.__wifi = b.dataset.w;
        });
      } catch (e) { toast(e.message, 'err'); document.getElementById('w-status').textContent = ''; }
    };
    document.getElementById('btn-wconn').onclick = async () => {
      try {
        await api('/api/config/wifi', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ssid: window.__wifi, psk: document.getElementById('w-psk').value }) });
        toast('Übernommen — Verbindung wechselt (wenige Sekunden)');
      } catch (e) { toast(e.message, 'err'); }
    };
  }

  /* ── GPIO-Taster ── */
  async function renderGpioSet() {
    const host = document.getElementById('set-body');
    if (!host) return;
    let d = null;
    try { d = await api('/api/gpio/config', {}, 10000); } catch (e) { host.innerHTML = '<div class="card"><div class="muted">GPIO-Dienst: ' + esc(e.message || e) + '</div></div>'; return; }
    // actions kann als PAARE [id,label] ODER blanke Texte kommen — beides füttern
    // (blanke Texte als [[text,text]…]: mein Paar-Destructuring zerteilte sonst 'standby' → 's','t' ⇒ Ein-Buchstabe-Dropdowns)
    const acts0 = (d.actions || []).map((a) => (Array.isArray(a) ? a : [a, a]));
    const rows = (d.buttons || []).map((b, i) => `
    <div class="row">
      <label>GPIO ${esc(b.pin != null ? b.pin : '—')}</label>
      <select data-gpio-act="${i}">${acts0.map(([id, label]) => `<option value="${esc(id)}" ${b.action === id ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>
    </div>`).join('');
    host.innerHTML = `
    <div class="card"><h3>Taster-Belegung</h3>
      <div id="gpio-rows">${rows}</div>
      <div class="btns" style="margin-top:12px"><button class="primary" id="gpio-save">Speichern</button></div>
      <p class="muted" style="margin-top:8px">Änderungen übernimmt der GPIO-Dienst automatisch (≤ 2 s).</p>
    </div>`;
    document.getElementById('gpio-save').onclick = async () => {
      try {
        const buttons = (d.buttons || []).map((b, i) => {
          const sel = host.querySelector(`[data-gpio-act="${i}"]`);
          return Object.assign({}, b, { action: sel ? sel.value : b.action });
        });
        await api('/api/gpio/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ buttons }) });
        toast('GPIO-Belegung gespeichert ✓');
        renderGpioSet();
      } catch (e) { toast(e.message, 'err'); }
    };
  }

  /* ── HOME ASSISTANT ── */
  async function renderHaSet() {
    const host = document.getElementById('set-body');
    if (!host) return;
    host.innerHTML = '<div class="card"><h3>Home Assistant</h3><div class="kv" id="kv-ha">Lade…</div></div>';
    try {
      const d = await api('/api/ha', {}, 10000);
      kvPaint('kv-ha', [['Verbunden', d.connected ? 'ja ✓' : 'nein'], ['Hinweis', d.note || (d.entityId ? 'Entity: ' + d.entityId : '')]]);
    } catch (e) { kvPaint('kv-ha', [['Status', 'nicht verfügbar: ' + (e.message || '')]]); }
  }

  /* ── SPOTIFY: Konto · Kopplung · Zugangsdaten · Manuelle Vollendung (ohne Charts — die leben in der Charts-Ansicht) ── */
  let spConnectTries = 0;

  async function renderSpotifySet() {
    const host = document.getElementById('set-body');
    if (!host) return;
    const cred = await api('/api/config/spotify-creds').catch(() => null);
    const sp = await api('/api/streaming').catch(() => null);
    host.innerHTML = `
    <div class="card"><h3>Status</h3><div class="kv" id="kv-c"></div>
      <p class="muted" style="margin:8px 0 0">Die Spotify-Anmeldung läuft in der PC-Ansicht vollständig im Browser — einmal einrichten, dauerhaft aktiv.</p>
    </div>

    <div class="card"><h3>Spotify einrichten — 3 Schritte (einmalig)</h3>
      <div class="stepb"><b>1 · Zugangsdaten holen</b>
        <p class="muted">Im Spotify-Dashboard eine App öffnen/anlegen und dort als Redirect-URI GENAU diese Zeile eintragen:<br>
        <code>http://127.0.0.1:3000/api/streaming/spotify/callback</code><br>Dashboard speichern — danach stehen dort <b>Client-ID</b> und <b>Client-Secret</b> bereit.</p>
        <p class="muted">💡 <b>Der Login selbst läuft am DISPLAY:</b> nach Schritt 3 öffnet sich die Spotify-Anmelde-Seite im Display-Browser (dort ist die Box — die Adresse passt automatisch) — einmal durchlaufen, danach erneuert sich die Anmeldung dauerhaft von selbst.</p>
        <div class="row"><button id="btn-dash" class="primary">Spotify-Dashboard öffnen ↗</button></div>
      </div>
      <div class="stepb"><b>2 · Zugangsdaten eintragen</b>
        <div class="row"><label>Client-ID</label><input type="text" id="cred-id" style="flex:1;min-width:220px"></div>
        <div class="row"><label>Client-Secret</label><input type="password" id="cred-secret" style="flex:1;min-width:220px"></div>
        <div class="row"><button id="cred-save" class="primary">Speichern</button><span class="badge" id="cred-state"></span></div>
      </div>
      <div class="stepb"><b>3 · Verbinden</b>
        <div class="row"><button id="btn-login" class="primary">Mit Spotify verbinden ↗</button><span class="muted">Der Spotify-Login läuft im Browser — einmal durchlaufen, fertig.</span></div>
      </div>
    </div>

    <details class="card"><summary style="cursor:pointer;font-weight:700">Alternative: Kopplung per Code (nur Wiedergabe — ohne Web-Listen)</summary>
      <div style="padding-top:10px">
        <div class="kv" id="kv-spd"></div>
        <div class="row">
          <span style="font-size:20px;font-weight:800;letter-spacing:2px" id="connect-code">—</span>
          <a id="pair-open" href="https://www.spotify.com/pair/" target="_blank"><button class="primary">Code eintragen (spotify.com/pair) ↗</button></a>
          <button id="btn-connect-restart">Neuen Code erzeugen</button>
        </div>
        <p class="muted" id="connect-hint">Code einmal eintragen — danach läuft Wiedergabe über die Box als «LibreBeatbox Speaker».</p>
        <div class="row" style="margin-top:8px">
          <label style="min-width:110px">Geräte-Name</label><input type="text" id="connect-name">
          <label style="min-width:70px">Bitrate</label>
          <select id="connect-bitrate"><option value="auto">Auto</option><option value="96">96 kbps</option><option value="160">160 kbps</option><option value="320">320 kbps</option></select>
          <button id="btn-connect-settings" class="primary">Übernehmen</button>
        </div>
      </div>
    </details>
    <details class="card"><summary style="cursor:pointer;font-weight:700">Selten nötig: Login manuell vollenden (Callback-URL einfügen)</summary>
      <div style="padding-top:10px">
        <div class="row"><input type="text" id="manual-url" style="flex:1;min-width:240px" placeholder="Vollständige callback-URL (code=…&state=…) einfügen"></div>
        <button id="manual-go" class="primary">Vollenden</button>
        <p class="muted" style="margin-top:6px">Nur wenn der Login nicht von selbst durchläuft — die callback-URL hier einfügen.</p>
      </div>
    </details>`;

    kvPaint('kv-c', [
      ['Verbunden', (sp && sp.connected) ? ((sp.user && sp.user.name) || 'ja') : 'nein'],
      ['Premium', (sp && sp.premium) ? 'ja ✓' : 'unbestätigt'],
      ['Zugangsdaten', (cred && cred.set) ? 'eingerichtet ✓' : 'fehlen — Schritt 2 ausführen'],
    ]);
    const cs0 = document.getElementById('cred-state');
    if (cs0) cs0.textContent = (cred && cred.set) ? 'eingerichtet ✓' : 'offen';

    document.getElementById('btn-dash').onclick = () => { window.open('https://developer.spotify.com/dashboard', '_blank'); };
    document.getElementById('btn-login').onclick = () => { window.location.href = '/api/streaming/spotify/login'; };
    document.getElementById('cred-save').onclick = async () => {
      try {
        await api('/api/config/spotify-creds', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: document.getElementById('cred-id').value.trim(), clientSecret: document.getElementById('cred-secret').value.trim() }) });
        toast('Gespeichert ✓ — jetzt Schritt 3: Verbinden');
        renderSpotifySet();
      } catch (e) { toast(e.message, 'err'); }
    };

    api('/api/config/connect-status', {}, 12000).then((d) => {
      // ═══ EINDEUTIGE ZUSTANDSMELDUNG — in Übergangsphasen NIE nach Codes fragen ═══
      let kopplung = '';
      if (!d.service && !d.serviceDead) kopplung = '⏳ Verbindung wird aufgebaut — der Speaker-Dienst startet gerade (bitte einen Moment, prüft alle 6 s …)';
      else if (d.service && !d.bound && !d.needsNewCode) kopplung = '⏳ Kopplung bereit — Code wartet auf EINTRAGUNG (einmalig, Knopf unten) …';
      else if (d.bound) kopplung = 'gebunden ✓ — kein weiterer Schritt (Kopplungscodes nicht mehr nötig)';
      else kopplung = 'Code abgelaufen — neuen erzeugen ↓';
      kvPaint('kv-easy', [
        ['Kopplung/Verbindung', kopplung],
        ['Web-Features', (sp && sp.connected) ? 'aktiv ✓ (Speaker-Verfahren — Kopplung reicht)' : '↗ Knopf „Web-Features aktivieren"'],
      ]);
      kvPaint('kv-spd', [
        ['Dienst', d.service ? 'läuft ✓' : (!d.serviceDead ? '⏳ startet gerade …' : 'nicht erreichbar')],
      ]);
      document.getElementById('connect-code').textContent = d.code || (d.bound ? 'gekoppelt' : '—');
      api('/api/config/connect-settings', {}, 8000).then((cs2) => {
        const cn = document.getElementById('connect-name'); if (cn && !cn.value) cn.value = cs2.name || '';
        const cb = document.getElementById('connect-bitrate'); if (cb) cb.value = cs2.bitrate || 'auto';
      }).catch(() => {});
      document.getElementById('btn-connect-settings').onclick = async () => {
        try {
          await api('/api/config/connect-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: document.getElementById('connect-name').value.trim(), bitrate: document.getElementById('connect-bitrate').value }) }, 20000);
          toast('Name/Bitrate übernommen ✓ (Dienst neu gestartet)');
        } catch (err) { toast(err.message, 'err'); }
      };
      document.getElementById('btn-connect-restart').classList.toggle('hidden', !!d.bound || !!d.needsInstaller);
      const openA = document.getElementById('pair-open');
      if (d.approvalUrl) { openA.setAttribute('href', d.approvalUrl); openA.classList.remove('hidden'); } else { openA.classList.add('hidden'); }
      const hint = document.getElementById('connect-hint');
      if (hint) {
        if (d.needsInstaller) {
          document.getElementById('connect-code').textContent = 'auto';
          hint.innerHTML = '<button class="primary" id="btn-connect-install" style="padding:12px 18px">⚙ Spotify-Speaker automatisch einrichten</button>';
          const ib = document.getElementById('btn-connect-install');
          if (ib) ib.onclick = async () => {
            ib.disabled = true; ib.textContent = 'installiere — Box startet kurz neu …';
            await api('/api/config/connect-install', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }).catch((err) => toast(err.message, 'err'));
            let n = 0;
            const t = setInterval(() => {
              n++;
              api('/api/config/connect-status', {}, 10000).then((d2) => {
                if (d2.service) { clearInterval(t); renderSpotifySet(); toast('Spotify-Connect installiert ✓'); }
                else if (n > 30) { clearInterval(t); ib.disabled = false; }
              }).catch(() => {});
            }, 5000);
          };
        } else if (d.serviceDead) {
          hint.innerHTML = '<b style="color:#c33">Dienst startet nicht — Grund:</b><br><code style="display:block;white-space:pre-wrap;font-size:12px">' + esc(String(d.connectLog || '')).slice(0, 240) + '</code>';
        } else {
          hint.innerHTML = d.hint || '';
        }
      }
    }).catch(() => {});
    try {
      if ((!d.bound && d.service) || !d.service) {
        spConnectTries = (window.__spTries || 0) + 1;
        if (spConnectTries <= 3) setTimeout(() => { try { renderSpotifySet(); } catch (e) {} }, 6000);
      } else { window.__spTries = 0; }
    } catch (e) { /* egal */ }
    document.getElementById('btn-connect-restart').onclick = async () => {
      try { await api('/api/config/connect-restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Neuer Code …'); renderSpotifySet(); }
      catch (e) { toast(e.message, 'err'); }
    };
    document.getElementById('manual-go').onclick = async () => {
      const url = document.getElementById('manual-url').value.trim();
      const q = url.split('?')[1] || '';
      if (!q) { toast('Bitte die callback-URL mit code=…&state=… einfügen', 'err'); return; }
      try { await api('/api/streaming/spotify/manual?' + q); toast('Spotify verbunden ✓'); renderSpotifySet(); }
      catch (e) { toast(e.message, 'err'); }
    };
  }

  /* ── INFO & UPDATE ── */
  /* ── INFO & UPDATE ── */
  async function renderInfoSet() {
    const host = document.getElementById('set-body');
    if (!host) return;
    const ver = await api('/api/config/version', {}, 15000).catch(() => null);
    const cfg = await api('/api/config', {}, 8000).catch(() => null);
    host.innerHTML = `
    <div class="card"><h3>Version</h3><div class="kv" id="kv-v"></div>
      <div class="row" style="margin-top:12px"><button id="btn-update" class="primary">Jetzt updaten</button><span class="badge" id="upstate"></span></div>
    </div>
    <div class="card"><h3>App</h3><div class="kv" id="kv-a"></div></div>
    <div class="card"><h3>Nützliche Adressen</h3><div class="kv">
      <span class="k">Netzwerk-Player (Display)</span><span>http://${location.hostname}:3000</span>
      <span class="k">Steuerung (diese Seite)</span><span>http://${location.hostname}:${location.port}</span>
    </div></div>`;
    if (ver) {
      const vSem = ver.versionFull || ver.version || '—';   // SemVer (MAJOR.MINOR.PATCH)
      const sameStand = ver.build && ver.remote && String(ver.build) === String(ver.remote);
      kvPaint('kv-v', [
        ['Version (SemVer)', vSem],
        ['Commit-Zähler', (ver.commits || 0) + ' (nur Info — kein SemVer-Teil)'],
        ['Stand der Box', (ver.build || '—') + (sameStand ? '  = neuester Stand ✓' : '')],
        ['Neuester Stand', ver.remote || '—'],
        ['Neue Version', ver.updateAvailable ? 'verfügbar ✓ — Knopf ist aktiv' : 'keine (aktuell)'],
      ]);
    } else kvPaint('kv-v', [['Status', '—']]);
    const upel = document.getElementById('upstate');
    upel.textContent = ver && ver.updateAvailable ? 'Update verfügbar' : 'aktuell';
    const btn = document.getElementById('btn-update');
    btn.disabled = !(ver && ver.updateAvailable);
    btn.onclick = () => {
      upel.textContent = 'läuft — Box zieht Code und startet neu …';
      api('/api/config/update', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }).then(() => {
        let tries = 0;
        const t = setInterval(() => {
          tries++;
          api('/api/config/version', {}, 6000).then((v) => {
            clearInterval(t);
            upel.textContent = 'abgeschlossen ✓';
            toast('Update abgeschlossen ✓ — ' + (v.build || ''));
            renderInfoSet();
          }).catch(() => { if (tries >= 12) { clearInterval(t); upel.textContent = 'Kein Kontakt — Seite neu laden?'; } });
        }, 3000);
      }).catch((e) => toast(e.message, 'err'));
    };
    kvPaint('kv-a', [['Anwendung', (cfg && cfg.app && cfg.app.name) || 'LibreBeatbox'], ['Plattform', (cfg && cfg.app && cfg.app.platform) || '—'], ['Node', (cfg && cfg.server && cfg.server.nodeVersion) || '—']]);
  }

  window.__setRender = {
    anzeige: renderSettingsAnzeige,
    system: renderSettingsAnzeige,
    speicher: renderStorageSet,
    netz: renderNetSet,
    spotify: renderSpotifySet,
    ha: renderHaSet,
    gpio: renderGpioSet,
    info: renderInfoSet,
  };
})();
