/**
 * LibreBeatbox – Analoges Oszilloskop (Canvas-Komponente)
 *
 * Optik eines klassischen Analog-Oszilloskops:
 *  - Schwarzer Phosphor-Schirm mit Raster (Graticule)
 *  - Nachleuchten (Persistence) durch halbtransparentes Übermalen
 *  - Leuchtgrüne Kathodenstrahl-Spur mit Glow
 *
 * Hinweis: Solange der Server kein echtes PCM/FFT an den Browser streamt,
 * wird die Wellenform prozedural aus dem Playback-Zustand erzeugt
 * (Wiedergabe → lebendiges Signal, Pause/Gestoppt → flache Linie).
 *
 * Aufruf:  const scope = new Oscilloscope(canvasEl);
 *          scope.setActive(true);   // läuft
 *          scope.setActive(false);  // Flachlinie
 *          scope.destroy();
 */
(function () {
  'use strict';

  const BG_FADE = 'rgba(2, 7, 4, 0.28)';      // Phosphor-Abkling
  const TRACE = '#39ff8a';
  const TRACE_DIM = 'rgba(57, 255, 138, 0.45)';
  const GRID = 'rgba(60, 255, 140, 0.10)';
  const GRID_MAIN = 'rgba(60, 255, 140, 0.22)';

  class Oscilloscope {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {object} opts  { round: true } → rundes Röhren-Oszilloskop
     *                        (HiFi-Endstufen-Optik: Kreisraster,
     *                        horizontale Spur, Phosphor-Nachleuchten)
     */
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.round = !!opts.round;  // Runde Glasröhre statt flaches Rechteck
      this.active = false;        // Wiedergabe läuft?
      this.running = false;       // Render-Loop aktiv?
      this.t = 0;                 // Zeitakku für Phasen
      this.rafId = null;
      this.fps = 60;

      // Wellenform-Parameter (werden leicht driften gelassen = „analog")
      this.f1 = 3.1;              // Grundschwingung (Zyklen über Breite)
      this.f2 = 5.4;
      this.drift = { f1: 0.00031, f2: -0.00019 };
      this.amp = 0.72;

      this._resize = this._resize.bind(this);
      this._loop = this._loop.bind(this);
      window.addEventListener('resize', this._resize);
      this._resize();
    }

    /** Wiedergabe-Zustand setzen */
    setActive(isPlaying) {
      this.active = !!isPlaying;
      if (this.active && !this.running) this.start();
      // Nach einem Stopp zeigt die Flachlinie ca. 1,5 s nach
      if (!this.active) setTimeout(() => { if (!this.active) this.stop(); }, 1500);
    }

    start() {
      if (this.running) return;
      this.running = true;
      this._resize();
      this.rafId = requestAnimationFrame(this._loop);
    }

    stop() {
      this.running = false;
      if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    }

    destroy() {
      this.stop();
      window.removeEventListener('resize', this._resize);
    }

    _resize() {
      const c = this.canvas;
      // Interne Auflösung dem CSS-Behälter anpassen (scharf auf Retina ~2x)
      const rect = c.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.floor(rect.width * dpr);
      c.height = Math.floor(rect.height * dpr);
      // Voll fluten, damit kein Geist vom alten Bild bleibt
      this.ctx.fillStyle = '#020704';
      this.ctx.fillRect(0, 0, c.width, c.height);
      if (this.running && !this.rafId) this.rafId = requestAnimationFrame(this._loop);
    }

    _loop() {
      if (!this.running) return;
      const c = this.canvas, ctx = this.ctx;
      const W = c.width, H = c.height;
      this.t += 1;

      if (this.round) {
        // ── Runde Röhre: kreisförmig clippen ──
        ctx.save();
        ctx.beginPath();
        ctx.arc(W / 2, H / 2, Math.min(W, H) / 2 - 2, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = BG_FADE;
        ctx.fillRect(0, 0, W, H);
        this._drawRoundGrid(ctx, W, H);
        this._drawTrace(ctx, W, H);
        ctx.restore();
      } else {
        // 1) Phosphor-Abklingen: Screen leicht übermalen
        ctx.fillStyle = BG_FADE;
        ctx.fillRect(0, 0, W, H);
        // 2) Raster (Graticule) dezent nachzeichnen
        this._drawGrid(ctx, W, H);
        // 3) Spur zeichnen
        this._drawTrace(ctx, W, H);
      }

      this.rafId = requestAnimationFrame(this._loop);
    }

    _drawTrace(ctx, W, H) {
      ctx.save();
      ctx.lineWidth = Math.max(1.6, Math.round(H / 90));
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      if (this.active) {
        // Drift der Frequenzen – wirkt wie leicht unruhiges analoges Signal
        this.f1 += this.drift.f1; this.f2 += this.drift.f2;
        if (this.f1 > 4.2 || this.f1 < 2.2) this.drift.f1 *= -1;
        if (this.f2 > 6.6 || this.f2 < 4.2) this.drift.f2 *= -1;

        const t = this.t * 0.035;
        const ampSlow = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(t * 0.9)) * (0.6 + 0.4 * Math.sin(t * 0.23 + 1.7));

        ctx.strokeStyle = TRACE;
        ctx.shadowColor = TRACE;
        ctx.shadowBlur = Math.max(6, H / 18);

        const steps = Math.floor(W / 2.4);
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const x = (i / steps) * W;
          const u = (i / steps) * Math.PI * 2;
          // Summe zweier Schwingungen + Rauschen (analoges Grundrauschen)
          const wave =
            Math.sin(u * this.f1 + t * 2.2) * 0.62 +
            Math.sin(u * this.f2 - t * 1.34 + Math.sin(t * 0.5) * 2) * 0.38;
          const noise = (Math.random() - 0.5) * 0.13;
          const y = H / 2 - (ampSlow * this.amp * (wave + noise)) * H * 0.42;
          i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else {
        // Flachlinie („GND") mit ganz leichtem Jitter
        ctx.strokeStyle = TRACE_DIM;
        ctx.shadowColor = TRACE;
        ctx.shadowBlur = Math.max(3, H / 40);
        ctx.beginPath();
        const y = H / 2 + (Math.random() - 0.5) * 1.4;
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }

      ctx.restore();
    }

    /** Röhren-Raster: konzentrische Ringe + Fadenkreuz (Round-Modus) */
    _drawRoundGrid(ctx, W, H) {
      const cx = W / 2, cy = H / 2;
      const R = Math.min(W, H) / 2 - 2;

      ctx.save();
      ctx.strokeStyle = GRID;
      ctx.lineWidth = 1;

      // 3 konzentrische Ringe
      [0.33, 0.66, 0.97].forEach((f) => {
        ctx.beginPath();
        ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Fadenkreuz
      ctx.strokeStyle = GRID_MAIN;
      ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();

      // Diagonal-Ticks (wie Röhren-Einteilung)
      const tick = R * 0.08;
      [45, 135, 225, 315].forEach((deg) => {
        const rad = (deg * Math.PI) / 180;
        ctx.strokeStyle = GRID;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(rad) * (R - tick), cy + Math.sin(rad) * (R - tick));
        ctx.lineTo(cx + Math.cos(rad) * R, cy + Math.sin(rad) * R);
        ctx.stroke();
      });
      ctx.restore();
    }

    _drawGrid(ctx, W, H) {
      ctx.save();
      ctx.strokeStyle = GRID;
      ctx.lineWidth = 1;

      // 10 Raster-Zellen (klassisch)
      const cells = 10;
      const cellW = W / cells, cellH = H / Math.max(6, Math.round(cells * H / W));
      for (let x = cellW; x < W; x += cellW) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      }
      for (let y = cellH; y < H; y += cellH) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }

      // Mittelachsen kräftiger
      ctx.strokeStyle = GRID_MAIN;
      ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
      ctx.restore();
    }
  }

  // Global verfügbar machen (keine Build-Tools auf dem Pi-Display)
  window.Oscilloscope = Oscilloscope;
})();
