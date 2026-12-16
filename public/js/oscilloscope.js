/**
 * LibreBeatbox – Analoge Pegelanzeigen (Canvas, 4 Versionen mit Tap-Wechsel)
 *
 *  0 · Analoges Nadel-VU-Meter        (runde Röhre, Zeiger + dB-Skala)
 *  1 · Stereo-Balken-VU-Meter         (rechteckig, L/R Segment-LEDs)
 *  2 · Rund-Stereo-Balken-VU-Meter    (Kreisröhre, 2 vertikale Balken)
 *  3 · Spektrumanalysator             (14 Bänder mit Peak-Hold)
 *
 * Antippen (Touch/Klick) wechselt zur nächsten Version · Wahl wird
 * in localStorage gemerkt.
 *
 * Pegel-Simulation: Der Server gibt das Audio direkt über ALSA aus
 * (nicht im Browser) — die Anzeige läuft daher auf physikalisch
 * simulierten Signalen (Random-Walk mit VU-Ballistik, korrelierte
 * Stereokanäle, rosa-verteilter Spektrums-Walk). Für echte Daten ist
 * meter.setLevels(L, R) bzw. meter.setBands([...]) vorbereitet.
 */
(function () {
  'use strict';

  const VU_REST = (-48 * Math.PI) / 180;
  const VU_MAX = (48 * Math.PI) / 180;
  const VU_DB_LIST = [-20, -10, -7, -5, -3, -1, 0, +1, +2, +3];

  function dbToFraction(db) {
    if (db <= 0) return ((db + 20) / 20) * 0.78;
    return 0.78 + (db / 3) * 0.22;
  }

  const clamp01 = (v) => Math.max(0, Math.min(1, v));

  /* ════════════════════════════════════════════════════════════════
     Anzeige 0 · Analoges Nadel-VU-Meter
     ════════════════════════════════════════════════════════════════ */
  class NeedleVU {
    /** DIGITALER Nadel-VU: dunkles LCD-Panel · LED-Bogenskala (grün→gelb→rot) ·
     *  leuchtende Cyan-Nadel · Mono-Schrift — statt warmer Analog-Röhrenoptik */
    constructor() { this.dial = null; this.sizeKey = ''; }

    render(ctx, W, H, s) {
      if (!this.dial || this.sizeKey !== W + 'x' + H) this._buildDial(W, H);
      ctx.drawImage(this.dial, 0, 0);

      const R = Math.min(W, H) / 2 - 3;
      const pivotX = W / 2, pivotY = H / 2 + R * 0.62;

      // Zeiger: Mittelwert beider Kanäle
      const level = clamp01((s.levelL + s.levelR) / 2);

      // LED-Bogenskala: 21 Punkte leuchten entlang der Skala
      const nLED = 20, fracSeg = Math.round(level * nLED);
      for (let i = 0; i <= nLED; i++) {
        const ang = VU_REST + (i / nLED) * (VU_MAX - VU_REST);
        const cosA = Math.cos(ang), sinA = Math.sin(ang);
        const rLED = R * 0.90;
        const lit = i <= fracSeg && s.playing;
        ctx.beginPath();
        ctx.arc(pivotX + sinA * rLED, pivotY - cosA * rLED, lit ? R * 0.017 : R * 0.010, 0, Math.PI * 2);
        if (lit) {
          const col = i >= 17 ? '#ff4657' : (i >= 12 ? '#ffd23b' : '#37ff8b');
          ctx.fillStyle = col;
          ctx.shadowColor = col;
          ctx.shadowBlur = R * 0.03;
        } else {
          ctx.fillStyle = 'rgba(110,190,170,0.22)';
          ctx.shadowBlur = 0;
        }
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Nadel: Cyan, leuchtend
      const ang = VU_REST + level * (VU_MAX - VU_REST);
      ctx.save();
      ctx.translate(pivotX, pivotY);
      ctx.rotate(ang);
      ctx.shadowColor = 'rgba(94,255,214,0.65)';
      ctx.shadowBlur = R * 0.05;
      ctx.strokeStyle = '#5ff5d0';
      ctx.lineWidth = Math.max(1.4, R / 72);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, R * 0.06);
      ctx.lineTo(0, -R * 1.13);
      ctx.stroke();
      ctx.restore();

      // Pivot
      ctx.fillStyle = '#16332b';
      ctx.beginPath(); ctx.arc(pivotX, pivotY, R * 0.055, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#5ff5d0';
      ctx.beginPath(); ctx.arc(pivotX, pivotY, R * 0.022, 0, Math.PI * 2); ctx.fill();
    }

    _buildDial(W, H) {
      const R = Math.min(W, H) / 2 - 3;
      const off = document.createElement('canvas');
      off.width = W; off.height = H;
      const g = off.getContext('2d');
      const cx = W / 2, cy = H / 2;
      const pivotX = cx, pivotY = cy + R * 0.62;

      // Dunkles LCD-Panel
      const grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#0b221d');
      grad.addColorStop(1, '#06120f');
      g.fillStyle = grad;
      g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();

      // Feines Raster (digital)
      g.strokeStyle = 'rgba(95,245,208,0.05)';
      g.lineWidth = 1;
      for (let y = cy - R; y <= cy + R; y += Math.max(8, R / 16)) {
        g.beginPath(); g.moveTo(cx - R, y); g.lineTo(cx + R, y); g.stroke();
      }
      for (let x = cx - R; x <= cx + R; x += Math.max(8, R / 16)) {
        g.beginPath(); g.moveTo(x, cy - R); g.lineTo(x, cy + R); g.stroke();
      }

      // Rahmen
      g.strokeStyle = 'rgba(95,245,208,0.45)';
      g.lineWidth = Math.max(1.5, R / 55);
      g.beginPath(); g.arc(cx, cy, R - g.lineWidth / 2, 0, Math.PI * 2); g.stroke();

      // Eck-Klammmern (digital)
      const bk = R * 0.16, inset = R * 0.06;
      g.strokeStyle = 'rgba(95,245,208,0.35)';
      const corners = [[cx - R + inset, cy - R + inset, 1, 1], [cx + R - inset, cy - R + inset, -1, 1], [cx - R + inset, cy + R - inset, 1, -1], [cx + R - inset, cy + R - inset, -1, -1]];
      g.lineWidth = Math.max(2, R / 40);
      corners.forEach(([x, y, sx, sy]) => {
        g.beginPath();
        g.moveTo(x + bk * sx, y);
        g.lineTo(x, y);
        g.lineTo(x, y + bk * sy);
        g.stroke();
      });

      // Skalenticks + dB-Zahlen (Mono-Schrift)
      const sR = R * 0.84;
      g.strokeStyle = 'rgba(110,190,170,0.55)';
      g.lineWidth = Math.max(1.2, R / 60);
      g.beginPath();
      g.arc(pivotX, pivotY, sR, Math.PI / 2 + VU_REST, Math.PI / 2 + VU_MAX);
      g.stroke();

      g.textAlign = 'center';
      g.textBaseline = 'middle';
      VU_DB_LIST.forEach((db) => {
        const f = dbToFraction(db);
        const ang = VU_REST + f * (VU_MAX - VU_REST);
        const cosA = Math.cos(ang), sinA = Math.sin(ang);
        const major = [-20, -10, -5, -3, 0, +3].includes(db);
        const col = db >= 0 ? 'rgba(255,70,87,0.9)' : 'rgba(150,230,210,0.75)';
        g.strokeStyle = col;
        g.lineWidth = major ? Math.max(1.4, R / 70) : Math.max(1, R / 110);
        const t1 = sR, t2 = sR + (major ? R * 0.07 : R * 0.035);
        g.beginPath();
        g.moveTo(pivotX + sinA * t1, pivotY - cosA * t1);
        g.lineTo(pivotX + sinA * t2, pivotY - cosA * t2);
        g.stroke();
        if (major) {
          g.fillStyle = col;
          g.font = `700 ${Math.max(8, Math.round(R * 0.10))}px monospace`;
          const lR = sR + R * 0.17;
          g.fillText(String(db), pivotX + sinA * lR, pivotY - cosA * lR);
        }
      });

      // Ziffern-Label digital
      g.fillStyle = 'rgba(95,245,208,0.9)';
      g.font = `700 ${Math.max(9, Math.round(R * 0.12))}px monospace`;
      g.fillText('VU', cx, cy - R * 0.02);
      g.font = `600 ${Math.max(7, Math.round(R * 0.07))}px monospace`;
      g.fillStyle = 'rgba(110,190,170,0.55)';
      g.fillText('dB', cx, cy + R * 0.09);
      g.font = `500 ${Math.max(6, Math.round(R * 0.055))}px monospace`;
      g.fillStyle = 'rgba(110,190,170,0.4)';
      g.fillText('LIBREBEATBOX', cx, cy + R * 0.42);

      this.dial = off;
      this.sizeKey = W + 'x' + H;
    }
  }

  /* ════════════════════════════════════════════════════════════════
     Gemeinsame Balken-Zeichnung (Segment-LED-Zeile)
     s.fraction: 0..1 · Peak-Hold separat gezeichnet
     ════════════════════════════════════════════════════════════════ */
  const SEG_COLORS = ['#2fdc7f', '#2fdc7f', '#2fdc7f', '#2fdc7f', '#2fdc7f',
    '#2fdc7f', '#ffb340', '#ffb340', '#ffb340', '#ff4d6d'];

  /**
   * Horizontale Segment-Zeile (rect) · vertikale Segment-Spalte (round)
   */
  function drawSegment(ctx, x, y, w, h, fraction, peak, vertical) {
    const N = 10;
    const active = Math.round(fraction * N);
    if (vertical) {
      const segH = (h / N) - Math.max(1, h * 0.012);
      for (let i = 0; i < N; i++) {
        const sy = y + h - (i + 1) * (h / N);
        ctx.fillStyle = i < active ? SEG_COLORS[i] : 'rgba(255,255,255,0.06)';
        roundRect(ctx, x, sy, w, segH, Math.min(2.5, w * 0.12));
        ctx.fill();
        if (i < active && i >= 9) {
          ctx.fillStyle = 'rgba(255,90,110,0.35)';
          roundRect(ctx, x, sy, w, segH, Math.min(2.5, w * 0.12));
          ctx.fill();
        }
      }
    } else {
      const segW = (w / N) - Math.max(1, w * 0.012);
      for (let i = 0; i < N; i++) {
        ctx.fillStyle = i < active ? SEG_COLORS[i] : 'rgba(255,255,255,0.06)';
        roundRect(ctx, x + i * (w / N), y, segW, h, Math.min(2.5, h * 0.12));
        ctx.fill();
      }
    }
    // Peak-Hold-Marker
    if (peak > 0.02) {
      ctx.fillStyle = on_peakColor(peak);
      if (vertical) {
        const py = y + h - peak * h;
        ctx.fillRect(x, py, w, Math.max(2, h * 0.02));
      } else {
        const px = x + peak * w;
        ctx.fillRect(px, y, Math.max(2, w * 0.02), h);
      }
    }
  }
  function on_peakColor(p) { return p > 0.8 ? '#ff6b7f' : p > 0.55 ? '#ffd166' : '#baf5d4'; }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ════════════════════════════════════════════════════════════════
     Anzeige 1 · Stereo-Balken-VU-Meter (rechteckig)
     ════════════════════════════════════════════════════════════════ */
  class StereoBarVU {
    render(ctx, W, H, s) {
      // Gehäuse-Glas
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#11111a');
      bg.addColorStop(1, '#0a0a10');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const m = H * 0.10;
      const iw = W - 2 * m;
      const rowH = H * 0.16;
      const gapY = H * 0.06;

      const rows = [
        { label: 'L', level: s.levelL, peak: s.peakL },
        { label: 'R', level: s.levelR, peak: s.peakR },
      ];

      rows.forEach((ch, i) => {
        const y = H * 0.24 + i * (rowH + gapY);
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.font = `700 ${Math.round(H * 0.11)}px sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(ch.label, m * 0.15, y + rowH / 2);

        drawSegment(ctx, m + H * 0.10, y, iw - H * 0.10, rowH, ch.level, ch.peak, false);
      });

      // dB-Skala unten (fette Werte mit Luft, damit nichts kollidiert)
      ctx.fillStyle = 'rgba(255,255,255,0.4)';
      ctx.font = `${Math.max(5.5, Math.round(H * 0.07))}px sans-serif`;
      ctx.textAlign = 'center';
      const scaleW = iw - H * 0.10;
      [['-20', 0.02], ['-10', 0.40], ['-7', 0.545], ['-5', 0.625], ['-3', 0.715], ['0', 0.82]].forEach(([txt, f]) => {
        ctx.fillText(txt, m + H * 0.10 + scaleW * f, H * 0.9);
      });
      ctx.textAlign = 'right';
      ctx.fillText('dB', m + iw, H * 0.9);
    }
  }

  /* ════════════════════════════════════════════════════════════════
     Anzeige 2 · Rund-Stereo-Balken-VU-Meter (Kreisröhre)
     ════════════════════════════════════════════════════════════════ */
  class RoundStereoVU {
    render(ctx, W, H, s) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, Math.min(W, H) / 2 - 2, 0, Math.PI * 2);
      ctx.clip();

      // Dunkles Röhren-Innere mit leichtem Glühen
      const bg = ctx.createRadialGradient(W / 2, H * 0.72, 4, W / 2, H / 2, Math.max(W, H) / 2);
      bg.addColorStop(0, '#1a1626');
      bg.addColorStop(0.6, '#0d0b14');
      bg.addColorStop(1, '#05040a');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const R = Math.min(W, H) / 2 - 2;
      const cx = W / 2, cy = H / 2;
      const barW = R * 0.20;
      const barBottom = cy + R * 0.52;
      const barTop = cy - R * 0.55;
      const barH = barBottom - barTop;
      const gap = R * 0.10;

      // dB-Ticks am Rand (rechts außen)
      ctx.strokeStyle = 'rgba(255,255,255,0.25)';
      ctx.lineWidth = 1;
      ctx.font = `${Math.max(5, Math.round(R * 0.085))}px sans-serif`;
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      VU_DB_LIST.filter((_, i) => i % 2 === 0).forEach((db) => {
        const f = dbToFraction(db);
        const ty = barBottom - f * barH;
        ctx.beginPath();
        ctx.moveTo(cx + barW + gap + R * 0.22, ty);
        ctx.lineTo(cx + barW + gap + R * 0.32, ty);
        ctx.stroke();
        ctx.fillText(String(db), cx + barW + gap + R * 0.36, ty);
      });

      // Bars (vertikal)
      const leftX = cx - R * 0.30 - barW / 2;
      const rightX = cx + R * 0.30 - barW / 2;

      drawSegment(ctx, leftX, barTop, barW, barH, s.levelL, s.peakL, true);
      drawSegment(ctx, rightX, barTop, barW, barH, s.levelR, s.peakR, true);

      // Kanal-Beschriftung + Röhren-Extras
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = `700 ${Math.round(R * 0.13)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText('L', leftX + barW / 2, Math.min(barBottom + R * 0.12, cy + R * 0.86));
      ctx.fillText('R', rightX + barW / 2, Math.min(barBottom + R * 0.12, cy + R * 0.86));

      ctx.fillStyle = 'rgba(255,215,140,0.5)';
      ctx.font = `600 ${Math.max(5, Math.round(R * 0.10))}px sans-serif`;
      ctx.fillText('VU', cx, barTop - R * 0.02);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.font = `600 ${Math.max(5, Math.round(R * 0.07))}px sans-serif`;
      ctx.fillText('LIBREBEATBOX', cx, cy + R * 0.72);

      ctx.restore();
    }
  }

  /* ════════════════════════════════════════════════════════════════
     Anzeige 3 · Spektrumanalysator
     ════════════════════════════════════════════════════════════════ */
  class SpectrumVU {
    render(ctx, W, H, s) {
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#0b0b12');
      bg.addColorStop(1, '#070709');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const N = s.bands.length;
      const m = H * 0.14;
      const baseY = H * 0.84;
      const chartW = W - 2 * m;
      const slot = chartW / N;
      const barW = slot * 0.66;
      const maxH = baseY - H * 0.10;

      s.bands.forEach((b, i) => {
        const x = m + i * slot + (slot - barW) / 2;
        const h = clamp01(b.v) * maxH;

        // Balken: unten kräftig, oben heller
        const grad = ctx.createLinearGradient(0, baseY - h, 0, baseY);
        grad.addColorStop(0, '#c8ffd9');
        grad.addColorStop(0.35, '#54e69a');
        grad.addColorStop(1, '#1f9e57');
        ctx.fillStyle = grad;
        roundRect(ctx, x, baseY - h, barW, h, 2);
        ctx.fill();

        // Peak-Hold-Punkt
        const ph = clamp01(b.peak) * maxH;
        ctx.fillStyle = ph > maxH * 0.82 ? '#ff6b7f' : '#eafff2';
        ctx.beginPath();
        ctx.arc(x + barW / 2, baseY - ph, Math.max(1.5, H * 0.012), 0, Math.PI * 2);
        ctx.fill();
      });

      // Frequenz-Labels (Log-Mitte)
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.font = `${Math.max(5, Math.round(H * 0.062))}px sans-serif`;
      ctx.textAlign = 'center';
      const labels = { 1: '250', 4: '1k', 7: '2k5', 10: '6k', 13: '16k' };
      Object.entries(labels).forEach(([idx, txt]) => {
        const x = m + (+idx) * slot + slot / 2;
        ctx.fillText(txt, x, H * 0.95);
      });
    }
  }

  /* ════════════════════════════════════════════════════════════════
     MeterCarousel – verwaltet die 4 Versionen + Pegel-Simulation
     ════════════════════════════════════════════════════════════════ */
  const MODES = [
    { key: 'needle', label: 'VU-METER', round: true, cls: NeedleVU },
    { key: 'stereo', label: 'STEREO VU', round: false, cls: StereoBarVU },
    { key: 'tube', label: 'RÖHRE', round: true, cls: RoundStereoVU },
    { key: 'spect', label: 'SPEKTRUM', round: false, cls: SpectrumVU },
  ];

  class MeterCarousel {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {object} opts { onModeChange(mode) }
     */
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.opts = opts;
      this.playing = false;
      this.running = false;
      this.rafId = null;
      this.t = 0;

      // Simulations-Zustand
      this.levelL = 0; this.levelR = 0;
      this.peakL = 0; this.peakR = 0;
      this.levelTargetL = 0; this.levelTargetR = 0;
      this.nextTargetAt = 0;
      this.bands = Array.from({ length: 14 }, () => ({ v: 0, peak: 0, target: 0 }));
      this.nextBandAt = 0;

      // Modus
      this.modeIndex = 0;
      const saved = parseInt(localStorage.getItem('lb.meter') || '0', 10);
      if (saved >= 0 && saved < MODES.length) this.modeIndex = saved;
      this.displays = MODES.map((m) => new m.cls());

      // Tap → nächste Version
      const cycle = () => this.setMode((this.modeIndex + 1) % MODES.length, true);
      canvas.addEventListener('click', cycle);

      this._resize = this._resize.bind(this);
      this._loop = this._loop.bind(this);
      window.addEventListener('resize', this._resize);
      this._resize();
      this._emitMode();
    }

    get mode() { return MODES[this.modeIndex]; }

    setMode(i, announce) {
      this.modeIndex = i % MODES.length;
      localStorage.setItem('lb.meter', String(this.modeIndex));
      this._emitMode();
      if (announce && typeof this.opts.onModeChange === 'function') {
        this.opts.onModeChange(this.mode.label);
      }
    }

    _emitMode() {
      const wrap = this.canvas.closest('.meter-wrap, .osc-round-wrap');
      if (wrap) wrap.classList.toggle('round', !!this.mode.round);
      const label = document.getElementById('meter-label');
      if (label) label.textContent = this.mode.label;
    }

    setActive(isPlaying) {
      this.playing = !!isPlaying;
      if (this.playing && !this.running) this.start();
      if (!this.playing) this.nextTargetAt = 0;
      // Nach Pause weiterlaufen lassen, bis alle Anzeigen ruhig sind
      this.settleFrames = 90; // ~1,5 s
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.settleFrames = undefined;
      this._resize();
      this.rafId = requestAnimationFrame(this._loop);
    }

    stop() {
      this.running = false;
      if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    }

    /** echte L/R-Pegel 0..1 (später via Server-Stream) */
    setLevels(l, r) {
      this.levelTargetL = clamp01(l);
      this.levelTargetR = clamp01(r);
    }

    _resize() {
      const c = this.canvas;
      const rect = c.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.floor(rect.width * dpr);
      c.height = Math.floor(rect.height * dpr);
      this.displays.forEach((d) => { delete d.sizeKey; });
    }

    _loop() {
      const c = this.canvas, ctx = this.ctx;
      // Kein 2D-Context (jsdom/Tests) → still und kein Krach
      if (!c || !ctx) { if (this.running) this.rafId = requestAnimationFrame(this._loop); return; }
      const W = c.width, H = c.height;
      this.t += 1;

      // ── Pegel-Simulation (korrelierte Kanäle) ──
      if (this.playing) {
        if (this.t >= this.nextTargetAt) {
          const base = 0.38 + Math.random() * 0.45;
          const spike = Math.random() < 0.14;
          const b = spike ? 0.9 + Math.random() * 0.1 : base;
          this.levelTargetL = clamp01(b);
          this.levelTargetR = clamp01(b * (0.82 + Math.random() * 0.3));
          this.nextTargetAt = this.t + 18 + Math.floor(Math.random() * 30);
        }
      } else {
        if (this.t >= this.nextTargetAt) { this.levelTargetL = 0; this.levelTargetR = 0; this.nextTargetAt = this.t + 4; }
      }
      const k = (target, cur) => (target > cur ? 0.09 : 0.16);
      this.levelL += (this.levelTargetL - this.levelL) * k(this.levelTargetL, this.levelL);
      this.levelR += (this.levelTargetR - this.levelR) * k(this.levelTargetR, this.levelR);
      // Peaks
      this.peakL = Math.max(this.peakL * 0.992, this.levelL);
      this.peakR = Math.max(this.peakR * 0.992, this.levelR);

      // ── Spektrum-Simulation (rosa verteilt, 14 Bänder) ──
      if (this.playing) {
        if (this.t >= this.nextBandAt) {
          this.nextBandAt = this.t + 4;
          const env = clamp01((this.levelL + this.levelR) / 2 * 1.15);
          this.bands.forEach((b, i) => {
            // Rosa-Drop: tiefere Bänder lauter
            const pink = Math.pow(1 - i / this.bands.length, 0.55);
            const jitter = 0.55 + Math.random() * 0.65;
            b.target = clamp01(env * pink * jitter * 1.05);
          });
        }
      } else {
        this.bands.forEach((b) => { b.target = 0; });
      }
      this.bands.forEach((b) => {
        b.v += (b.target - b.v) * (b.target > b.v ? 0.22 : 0.10);
        b.peak = Math.max(b.peak * 0.988, b.v);
      });

      // ── Aktuelle Anzeige zeichnen ──
      const s = {
        t: this.t, playing: this.playing,
        levelL: this.levelL, levelR: this.levelR,
        peakL: this.peakL, peakR: this.peakR,
        bands: this.bands,
      };
      this.displays[this.modeIndex].render(ctx, W, H, s);

      // ── Stoppen, wenn ruht ──
      if (!this.playing) {
        if (this.settleFrames !== undefined) this.settleFrames -= 1;
        const calm =
          this.levelL < 0.01 && this.levelR < 0.01 &&
          this.peakL < 0.01 && this.peakR < 0.01 &&
          this.bands.every((b) => b.v < 0.01);
        if (this.settleFrames !== undefined && (this.settleFrames <= 0 || calm)) {
          this.running = false;
          this.rafId = null;
          return;
        }
      } else {
        this.settleFrames = undefined;
      }

      this.rafId = requestAnimationFrame(this._loop);
    }
  }

  window.MeterCarousel = MeterCarousel;
})();
