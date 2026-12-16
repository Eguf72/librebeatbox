#!/usr/bin/env node
// Regressions-Smoke: echten Server starten (PORT=3399 PC_PORT=3398 node src/server.js),
// dann: node scripts/e2e-smoke.js — bootet die echte Kiosk-Seite (jsdom), klickt
// alle Einstellungs-Panen, spielt einen Testtitel, prüft die Player-Deck-Umschaltung.
// ═══ Final: Pan einzeln + Play-Zeile INNERHALB #local-list ═══
const jsdom = require('/Users/oliverfuge/Documents/Default Project/Software/EgufMusikCenter/node_modules/jsdom');
const { JSDOM, VirtualConsole } = jsdom;

const vc = new VirtualConsole();
const jsErrors = [];
vc.on('jsdomError', (e) => { const m = String(e.detail && e.detail.message || e.message || e); if (!/CSS|getContext/.test(m)) jsErrors.push(m.slice(0, 160)); });

JSDOM.fromURL('http://localhost:3399/', {
  resources: 'usable', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
  beforeParse: (w) => { w.fetch = (p, o) => { const s = Object.assign({}, o || {}); delete s.signal; return global.fetch(new URL(String(p), 'http://localhost:3399'), s); }; },   // jsdom: cross-realm AbortSignal nicht kompatibel → im Test strippen
}).then((dom) => {
  const win = dom.window, doc = win.document;
  win.addEventListener('error', (e) => jsErrors.push('window.onerror: ' + String(e.message).slice(0, 160)));
  win.addEventListener('unhandledrejection', (e) => jsErrors.push('unhandledrejection: ' + String(e.reason && e.reason.message || e.reason).slice(0, 160)));
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  const toastText = () => { const t = doc.getElementById('toast'); return t ? t.className + ' | ' + t.textContent : '(kein #toast)'; };

  setTimeout(() => {
    console.log('A) Boot-Fehler:', jsErrors.length ? jsErrors.join(' ┃ ') : 'keine ✓');

    // Einstellungen öffnen + JEDEN Pan EINZELN prüfen
    click(doc.querySelector('[data-nav="settings"]'));
    setTimeout(() => {
      const cats = ['allgemein', 'system', 'netzwerk', 'spotify', 'ha', 'gpio', 'speicher', 'info'];
      let i = 0;
      const step = () => {
        if (i >= cats.length) { playStep(); return; }
        const cat = cats[i++];
        const tile = doc.querySelector(`[data-set-cat="${cat}"]`);
        click(tile);
        setTimeout(() => {
          const open = Array.from(doc.querySelectorAll('.set-pane')).filter((p) => !p.classList.contains('hidden')).map((p) => p.dataset.setcat);
          console.log(`   Pan ${cat}: ${open.join(',') === cat ? 'ÖFFNET ✓' : '✗ offen=[' + open.join(',') + ']'}`);
          step();
        }, 250);
      };
      step();

      const playStep = () => {
        // Play-Zeile ECHT im #local-list-Container:
        const list = doc.getElementById('local-list');
        const row = doc.createElement('button');
        row.className = 'list-item';
        row.dataset.track = '/tmp/e2e-fake.mp3';
        list.innerHTML = ''; list.appendChild(row);
        click(row);
        setTimeout(() => {
          console.log('B) Play-Klick → toast:', toastText());
          console.log('C) Gesamt-Fehler:', jsErrors.length ? jsErrors.join(' ┃ ') : 'keine ✓');
          // playerUi-Umschaltung: Deck-Wechsel + beide Cover-Slots:
          const pui = doc.getElementById('sel-playerui');
          pui.value = 'meter'; pui.dispatchEvent(new win.Event('change', { bubbles: true }));
          setTimeout(() => {
            const dc = doc.querySelector('.deck-cover'), dm = doc.querySelector('.deck-meter');
            console.log('D) Deck meter→sichtbar:', !dm.classList.contains('hidden') ? '✓' : '✗', '| deck cover→verborgen:', dc.classList.contains('hidden') ? '✓' : '✗');
            process.exit(jsErrors.length ? 1 : 0);
          }, 400);
        }, 1200);
      };
    }, 400);
  }, 2500);
}).catch((e) => { console.error('LADEN FEHLGESCHEITERT:', e.message); process.exit(1); });
