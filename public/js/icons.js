/**
 * LibreBeatbox – Inline-SVG-Icon-Set (kein Emoji-Font nötig)
 *
 * Raspberry Pi OS Lite hat keine Emoji-Schrift (DejaVu ≠ Emoji),
 * deshalb rendert Chromium für 📂 📻 🎧 nur leere Boxen. Diese
 * SVG-Icons (Stroke-Stil, currentColor) ersetzen alle Emojis in der UI
 * und färben sich per CSS passend zur Quellen-Farbe.
 *
 * Verwendung (JS):
 *   const svg = LB_ICONS.get('folder', 20);   // 20 = Pixelgröße
 */
(function () {
  'use strict';

  // Kern-Pfade (24×24 viewBox)
  const PATHS = {
    folder:
      '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    radio:
      '<circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>' +
      '<path d="M8.9 15.1a4 4 0 0 1 0-6.2"/>' +
      '<path d="M15.1 8.9a4 4 0 0 1 0 6.2"/>' +
      '<path d="M5.7 17.9a8 8 0 0 1 0-11.8"/>' +
      '<path d="M18.3 6.1a8 8 0 0 1 0 11.8"/>',
    headphones:
      '<path d="M3 14v-1a9 9 0 0 1 18 0v1"/>' +
      '<path d="M21 14h-3a1 1 0 0 0-1 1v3a1 1 0 0 0 1 1h1a2 2 0 0 0 2-2v-3z" fill="currentColor" stroke="none"/>' +
      '<path d="M3 14h3a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2z" fill="currentColor" stroke="none"/>',
    gear:
      '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/>' +
      '<circle cx="12" cy="12" r="3"/>',
    home:
      '<path d="M3 10.5 12 3l9 7.5"/>' +
      '<path d="M5 10v10h5v-6h4v6h5V10"/>',
    play:
      '<polygon points="8,5 19,12 8,19" fill="currentColor" stroke="none"/>',
    pause:
      '<rect x="6.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/>' +
      '<rect x="13.5" y="5" width="4" height="14" rx="1.2" fill="currentColor" stroke="none"/>',
    stop:
      '<rect x="7" y="7" width="10" height="10" rx="1.6" fill="currentColor" stroke="none"/>',
    prev:
      '<rect x="5" y="5" width="2.6" height="14" rx="1" fill="currentColor" stroke="none"/>' +
      '<polygon points="19,5 8.5,12 19,19" fill="currentColor" stroke="none"/>',
    next:
      '<rect x="16.4" y="5" width="2.6" height="14" rx="1" fill="currentColor" stroke="none"/>' +
      '<polygon points="5,5 15.5,12 5,19" fill="currentColor" stroke="none"/>',
    refresh:
      '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
    up:
      '<path d="M12 19V5"/><path d="M5 12l7-7 7 7"/>',
    back:
      '<path d="M15 18l-6-6 6-6"/>',
    vol:
      '<path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" stroke="none"/>' +
      '<path d="M15.5 8.5a5 5 0 0 1 0 7"/>' +
      '<path d="M18.5 5.5a9.5 9.5 0 0 1 0 13"/>',
    volMute:
      '<path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" stroke="none"/>' +
      '<path d="M17 9l5 6"/><path d="M22 9l-5 6"/>',
    music:
      '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    speaker:
      '<path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" stroke="none"/>' +
      '<path d="M15.5 8.5a5 5 0 0 1 0 7"/>',
    screen:
      '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/><path d="M12 16v4"/>',
    sliders:
      '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>',
    info:
      '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01"/><path d="M12 11v5"/>',
    star:
      '<path d="M12 3.6l2.6 5.4 5.9.85-4.25 4.15 1 5.9L12 17.1l-5.25 2.75 1-5.9L2.9 9.85l5.9-.85z"/>',
    starFill:
      '<path d="M12 3.6l2.6 5.4 5.9.85-4.25 4.15 1 5.9L12 17.1l-5.25 2.75 1-5.9L2.9 9.85l5.9-.85z" fill="currentColor" stroke="none"/>',
    shuffle:
      '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m14 14 7 7"/><path d="M4 4l6 6"/>',
    queue:
      '<path d="M4 6h12"/><path d="M4 11h12"/><path d="M4 16h7"/><circle cx="17" cy="18" r="2.6"/><path d="M19.6 18V7.5l2-.9"/>',
    book:
      '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    album:
      '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
    clock:
      '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    wifi:
      '<path d="M2 8.5C7.5 3.5 16.5 3.5 22 8.5"/><path d="M5 12c4-3.4 10-3.4 14 0"/><path d="M8.5 15.5c2-1.6 5-1.6 7 0"/><circle cx="12" cy="19" r="1.4" fill="currentColor" stroke="none"/>',
    gpio:
      '<rect x="9" y="9" width="6" height="6" rx="1.2"/><path d="M12 2v4"/><path d="M12 18v4"/><path d="M2 12h4"/><path d="M18 12h4"/><path d="M5 5l3 3"/><path d="M19 5l-3 3"/><path d="M5 19l3-3"/><path d="M19 19l-3-3"/>',
    user:
      '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 5-6 8-6s6.5 2 8 6"/>',
    search:
      '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/>',
    fire:
      '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 3z"/>',
    listv:
      '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
    duov:
      '<rect x="3" y="4" width="7" height="7" rx="1.2"/><path d="M13 6h8"/><path d="M13 9h6"/><rect x="3" y="13" width="7" height="7" rx="1.2"/><path d="M13 15h8"/><path d="M13 18h6"/>',
    gridv:
      '<rect x="3" y="3" width="5.4" height="5.4" rx="1.2"/><rect x="9.3" y="3" width="5.4" height="5.4" rx="1.2"/><rect x="15.6" y="3" width="5.4" height="5.4" rx="1.2"/><rect x="3" y="9.9" width="5.4" height="5.4" rx="1.2"/><rect x="9.3" y="9.9" width="5.4" height="5.4" rx="1.2"/><rect x="15.6" y="9.9" width="5.4" height="5.4" rx="1.2"/><rect x="3" y="16.8" width="5.4" height="3.2" rx="1.2"/>',
  };

  /** svg-String erzeugen (size in px, sonst CSS steuert) */
  function svg(name, size, cls) {
    const body = PATHS[name] || PATHS.music;
    const s = size ? ` width="${size}" height="${size}"` : '';
    const c = cls ? ` class="${cls}"` : '';
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
      `stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"` +
      s + c + ' aria-hidden="true">' + body + '</svg>';
  }

  window.LB_ICONS = { get: svg, paths: PATHS };
})();
