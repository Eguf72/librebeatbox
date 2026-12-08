/**
 * LibreBeatbox – Analogue Anzeigen (Canvas-Komponenten)
 *
 *  Oscilloscope : grüne CRT-Röhre mit Phosphor-Nachleuchten (optional rund)
 *  VuMeter      : rundes Analog-VU-Meter mit Zeiger-Ballistik
 *                 (HiFi-Endstufen-Optik: Elfenbein-Zifferblatt, dB-Skala,
 *                 roter Übersteuerbereich, warme Ausleuchtung)
 *
 * Aufruf VU-Meter:
 *   const vu = new VuMeter(canvasEl);
 *   vu.setActive(true);   // Wiedergabe → Zeiger schwingt
 *   vu.setActive(false);  // Pause       → Zeiger fällt in Ruhe
 *
 * Hinweis: Da der Server das Audio direkt per ALSA ausgibt (nicht im Browser),
 * wird der Pegel aus dem Wiedergabe-Zustand erzeugt: Realistischer
 * Level-Random-Walk mit Moment-Physik (Feder + Dämpfung), wie bei echten
 * analogen Anzeigen mit Trägheit. Wenn der Server später echte PCM/FFT-Daten
 * streamt, kann `vu.setLevel(0..1)` extern aufgerufen werden.
 */
(function () {
  'use strict';

  const BG_FADE = 'rgba(2, 7, 4, 0.28)';
  const TRACE = '#39ff8a';
  const TRACE_DIM = 'rgba(57, 255, 138, 0.45)';
  const GRID = 'rgba(60, 255, 140, 0.10)';
  const GRID_MAIN = 'rgba(60, 255, 140, 0.22)';

  /* ════════════════════════════════════════════════════════════════
     VU-METER (rund, mit Zeiger)
     ════════════════════════════════════════════════════════════════ */

  const VU_REST = (-48 * Math.PI) / 180;   // Ruhe-Winkel (von „senkrecht")
  const VU_MAX  = (48 * Math.PI) / 180;    // Vollausschlag
  const VU_DB_LIST = [-20, -10, -7, -5, -3, -1, 0, +1, +2, +3];

  /** dB-Skala → Position auf dem Bogen (0..1), nichtlinear wie echtes VU */
  function dbToFraction(db) {
    if (db <= 0) return ((db + 20) / 20) * 0.78;
    return 0.78 + (db / 3) * 0.22;
  }

  class VuMeter {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.playing = false;
      this.running = false;
      this.rafId = null;

      // Zeiger-Physik (Feder/Dämpfung)
      this.angle = VU_REST;   // aktueller Winkel
      this.vel = 0;           // Winkelgeschwindigkeit
      this.level = 0;         // geglätteter Pegel 0..1
      this.target = 0;        // Zielpegel
      this.nextTargetAt = 0;  // Frame-Tick für neuen Ziel-Pegel

      this.dialCache = null;  // statisches Zifferblatt (Resize-gecacht)
      this.t = 0;

      this._resize = this._resize.bind(this);
      this._loop = this._loop.bind(this);
      window.addEventListener('resize', this._resize);
      this._resize();
    }

    setActive(isPlaying) {
      this.playing = !!isPlaying;
      if (this.playing && !this.running) this.start();
      // Nach Aus: Loop läuft, bis der Zeiger wieder ruht
      if (!this.playing) this.nextTargetAt = 0;
    }

    /** Externer echter Pegel 0..1 (später via PCM-Pipe möglich) */
    setLevel(v) {
      this.target = Math.max(0, Math.min(1, v));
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

    _resize() {
      const c = this.canvas;
      const rect = c.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.floor(rect.width * dpr);
      c.height = Math.floor(rect.height * dpr);
      this._buildDial();
      if (this.running && !this.rafId) this.rafId = requestAnimationFrame(this._loop);
    }

    /* ── Statisches Zifferblatt vorzeichnen (Performance) ── */
    _buildDial() {
      const c = this.canvas;
      const W = c.width, H = c.height;
      const R = Math.min(W, H) / 2 - 3;

      const off = document.createElement('canvas');
      off.width = W; off.height = H;
      const g = off.getContext('2d');
      this.dialCache = off;

      const cx = W / 2, cy = H / 2;
      const pivotX = cx, pivotY = cy + R * 0.62;

      // Elfenbein-Zifferblatt mit warmer Vignette
      const grad = g.createRadialGradient(cx, cy - R * 0.25, R * 0.10, cx, cy, R * 1.05);
      grad.addColorStop(0, '#faf3e0');
      grad.addColorStop(0.65, '#f2e6c8');
      grad.addColorStop(1, '#d8c39a');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(cx, cy, R, 0, Math.PI * 2);
      g.fill();

      // Innenring (dunkle Kontur der Glasfront)
      g.strokeStyle = 'rgba(60, 48, 30, 0.55)';
      g.lineWidth = Math.max(1.5, R / 60);
      g.beginPath();
      g.arc(cx, cy, R - g.lineWidth / 2, 0, Math.PI * 2);
      g.stroke();

      // Skalen-Bogen
      const sR = R * 0.84;
      const arcOf = (f) => ({ x: pivotX + Math.sin(VU_REST + f * (VU_MAX - VU_REST)) * sR,
                              y: pivotY - Math.cos(VU_REST + f * (VU_MAX - VU_REST)) * sR });

      // Normalbereich (weiß/dunkel)
      g.strokeStyle = 'rgba(50, 40, 24, 0.85)';
      g.lineWidth = Math.max(1.5, R / 55);
      g.beginPath();
      g.arc(pivotX, pivotY, sR, Math.PI / 2 + VU_REST, Math.PI / 2 + VU_REST + 0.78 * (VU_MAX - VU_REST));
      g.stroke();

      // Roter Übersteuerbereich (0 dB … +3 dB)
      g.strokeStyle = 'rgba(190, 30, 30, 0.9)';
      g.lineWidth = Math.max(2, R / 40);
      g.beginPath();
      g.arc(pivotX, pivotY, sR, Math.PI / 2 + VU_REST + 0.78 * (VU_MAX - VU_REST), Math.PI / 2 + VU_MAX);
      g.stroke();

      // Skalenstriche + Labels (klein wie echte VU)
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      VU_DB_LIST.forEach((db) => {
        const f = dbToFraction(db);
        const ang = VU_REST + f * (VU_MAX - VU_REST);
        const cosA = Math.cos(ang), sinA = Math.sin(ang);
        const major = [-20, -10, -5, -3, 0, +3].includes(db);

        g.strokeStyle = 'rgba(50, 40, 24, 0.9)';
        g.lineWidth = major ? Math.max(1.4, R / 70) : Math.max(1, R / 110);
        const t1 = sR, t2 = sR + (major ? R * 0.07 : R * 0.035);
        g.beginPath();
        g.moveTo(pivotX + sinA * t1, pivotY - cosA * t1);
        g.lineTo(pivotX + sinA * t2, pivotY - cosA * t2);
        g.stroke();

        if (major) {
          g.fillStyle = db >= 0 ? 'rgba(160, 25, 25, 0.95)' : 'rgba(50, 40, 24, 0.9)';
          g.font = `700 ${Math.max(8, Math.round(R * 0.11))}px -apple-system, Segoe UI, sans-serif`;
          const lR = sR + R * 0.17;
          g.fillText(String(db), pivotX + sinA * lR, pivotY - cosA * lR);
        }
      });

      // Beschriftung
      g.fillStyle = 'rgba(50, 40, 24, 0.85)';
      g.font = `700 ${Math.max(9, Math.round(R * 0.13))}px -apple-system, Segoe UI, sans-serif`;
      g.fillText('VU', cx, cy - R * 0.02);
      g.font = `500 ${Math.max(7, Math.round(R * 0.075))}px -apple-system, Segoe UI, sans-serif`;
      g.fillStyle = 'rgba(50, 40, 24, 0.55)';
      g.fillText('dB', cx, cy + R * 0.09);
      g.font = `600 ${Math.max(6, Math.round(R * 0.062))}px -apple-system, Segoe UI, sans-serif`;
      g.fillStyle = 'rgba(50, 40, 24, 0.45)';
      g.fillText('LIBREBEATBOX', cx, cy + R * 0.42);

      // DGL: kleine „Pegel-Ecklampen" links/rechts der Skala (dezent)
      ['rgba(20,20,20,0.25)'].forEach(() => {});
    }

    /* ── Physik + Zeichnen pro Frame ── */
    _loop() {
      const c = this.canvas, ctx = this.ctx;
      const W = c.width, H = c.height;
      const R = Math.min(W, H) / 2 - 3;
      const pivotX = W / 2, pivotY = H / 2 + R * 0.62;
      this.t += 1;

      // 1) Zielpegel erzeugen (nur wenn Wiedergabe läuft)
      if (this.playing) {
        if (this.t >= this.nextTargetAt) {
          const base = 0.38 + Math.random() * 0.45;              // Grundpegel
          this.target = (Math.random() < 0.14) ? 0.9 + Math.random() * 0.1 : base;
          this.nextTargetAt = this.t + 18 + Math.floor(Math.random() * 30);
        }
      } else {
        this.target = 0;
      }

      // 2) Pegel glätten (Anstieg langsamer als Abfall – wie echtes VU)
      const k = this.target > this.level ? 0.09 : 0.16;
      this.level += (this.target - this.level) * k;

      // 3) Zeiger-Federphysik
      const needAng = VU_REST + Math.max(0, Math.min(1, this.level)) * (VU_MAX - VU_REST);
      this.vel += (needAng - this.angle) * 0.16;
      this.vel *= 0.78;
      this.angle += this.vel;

      // 4) Zeichnen
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(this.dialCache, 0, 0);

      // Warme Ausleuchtung (wenn läuft, leicht flackernd)
      if (this.playing) {
        const flicker = 0.85 + 0.15 * Math.sin(this.t * 0.6) * Math.random();
        const glow = ctx.createRadialGradient(W / 2, H / 2 - R * 0.15, R * 0.1, W / 2, H / 2, R);
        glow.addColorStop(0, `rgba(255, 196, 96, ${0.16 * flicker})`);
        glow.addColorStop(1, 'rgba(255, 170, 60, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, W, H);
      }

      // Zeiger (dunkelrot mit Schatten)
      const needleLen = R * 1.13;
      ctx.save();
      ctx.translate(pivotX, pivotY);
      ctx.rotate(this.angle);
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = R * 0.05;
      ctx.shadowOffsetY = R * 0.02;
      ctx.strokeStyle = '#7d1414';
      ctx.lineWidth = Math.max(1.6, R / 75);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, R * 0.06);
      ctx.lineTo(0, -needleLen);
      ctx.stroke();
      ctx.restore();

      // Zeiger-Pivot (Metallkappe)
      ctx.fillStyle = '#2c2c2c';
      ctx.beginPath();
      ctx.arc(pivotX, pivotY, R * 0.055, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#6b6b6b';
      ctx.beginPath();
      ctx.arc(pivotX, pivotY, R * 0.03, 0, Math.PI * 2);
      ctx.fill();

      // Beenden, wenn Ruhe wieder erreicht
      if (!this.playing &&
          Math.abs(this.angle - VU_REST) < 0.004 &&
          Math.abs(this.vel) < 0.004) {
        this.angle = VU_REST;
        this.vel = 0;
        this.running = false;
        this.rafId = null;
        return;
      }

      this.rafId = requestAnimationFrame(this._loop);
    }
  }

  /* ════════════════════════════════════════════════════════════════
     Oszilloskop (flach/rund) – bleibt für später verfügbar
     ════════════════════════════════════════════════════════════════ */

  class Oscilloscope {
    /**
     * @param {HTMLCanvasElement} canvas
     * @param {object} opts  { round: true } → rundes Röhren-Oszilloskop
     */
    constructor(canvas, opts = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.round = !!opts.round;
      this.active = false;
      this.running = false;
      this.t = 0;
      this.rafId = null;
      this.fps = 60;

      this.f1 = 3.1;
      this.f2 = 5.4;
      this.drift = { f1: 0.00031, f2: -0.00019 };
      this.amp = 0.72;

      this._resize = this._resize.bind(this);
      this._loop = this._loop.bind(this);
      window.addEventListener('resize', this._resize);
      this._resize();
    }

    setActive(isPlaying) {
      this.active = !!isPlaying;
      if (this.active && !this.running) this.start();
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
      const rect = c.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.floor(rect.width * dpr);
      c.height = Math.floor(rect.height * dpr);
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
        ctx.fillStyle = BG_FADE;
        ctx.fillRect(0, 0, W, H);
        this._drawGrid(ctx, W, H);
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
          const wave =
            Math.sin(u * this.f1 + t * 2.2) * 0.62 +
            Math.sin(u * this.f2 - t * 1.34 + Math.sin(t * 0.5) * 2) * 0.38;
          const noise = (Math.random() - 0.5) * 0.13;
          const y = H / 2 - (ampSlow * this.amp * (wave + noise)) * H * 0.42;
          i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else {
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

    _drawRoundGrid(ctx, W, H) {
      const cx = W / 2, cy = H / 2;
      const R = Math.min(W, H) / 2 - 2;

      ctx.save();
      ctx.strokeStyle = GRID;
      ctx.lineWidth = 1;

      [0.33, 0.66, 0.97].forEach((f) => {
        ctx.beginPath();
        ctx.arc(cx, cy, R * f, 0, Math.PI * 2);
        ctx.stroke();
      });

      ctx.strokeStyle = GRID_MAIN;
      ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.stroke();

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

      const cells = 10;
      const cellW = W / cells, cellH = H / Math.max(6, Math.round(cells * H / W));
      for (let x = cellW; x < W; x += cellW) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      }
      for (let y = cellH; y < H; y += cellH) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
      }

      ctx.strokeStyle = GRID_MAIN;
      ctx.beginPath(); ctx.moveTo(W / 2, 0); ctx.lineTo(W / 2, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
      ctx.restore();
    }
  }

  window.Oscilloscope = Oscilloscope;
  window.VuMeter = VuMeter;
})();
