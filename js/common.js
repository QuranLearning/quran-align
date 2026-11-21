// Shared helpers: DOM, toast, audio player (Web Audio with <audio> fallback), waveform canvas.
(function () {
  const C = window.APP_CONFIG;
  const U = window.U = {};

  U.$ = (s, r) => (r || document).querySelector(s);
  U.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  U.el = (tag, attrs, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach(k => k != null && e.append(k.nodeType ? k : document.createTextNode(k)));
    return e;
  };
  U.toast = (msg, kind) => {
    let box = U.$('#toasts');
    if (!box) { box = U.el('div', { id: 'toasts' }); document.body.append(box); }
    const t = U.el('div', { class: 'toast ' + (kind || '') }, msg);
    box.append(t);
    setTimeout(() => t.classList.add('out'), kind === 'err' ? 6000 : 2600);
    setTimeout(() => t.remove(), kind === 'err' ? 6600 : 3200);
  };
  U.fmt = t => (t == null || isNaN(t)) ? '—' : Number(t).toFixed(3);
  U.styleLabel = s => C.STYLE_LABELS[s] || s;
  U.roleLabel = r => C.ROLE_LABELS[r] || r;
  U.recLabel = r => r.reciter_ar + ' — ' + U.styleLabel(r.style);
  U.suraName = s => (window.SURA_NAMES && window.SURA_NAMES[s]) || ('سورة ' + s);
  U.ar = n => String(n).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);

  // ---------------------------------------------------------------- audio
  class Player {
    constructor() { this.ctx = null; this.buf = null; this.el = null; this.src = null; this.playing = false; this.duration = 0; this.wave = false; }
    async load(url) {
      this.stop(); this.buf = null; this.el = null; this.wave = false; this.url = url;
      try {
        const r = await fetch(url, { mode: 'cors' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const ab = await r.arrayBuffer();
        this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
        this.buf = await this.ctx.decodeAudioData(ab);
        this.duration = this.buf.duration; this.wave = true;
        return { wave: true };
      } catch (e) {
        // CORS-blocked or not decodable: play with an <audio> element (no waveform, less exact stop)
        const a = new Audio(); a.preload = 'auto'; a.src = url;
        await new Promise((res, rej) => {
          a.onloadedmetadata = res;
          a.onerror = () => rej(new Error('الملف الصوتي غير متاح: ' + url));
        });
        this.el = a; this.duration = a.duration;
        return { wave: false, reason: String(e.message || e) };
      }
    }
    play(from, to, rate, onEnd) {
      this.stop();
      rate = rate || 1; from = Math.max(0, from || 0); to = Math.min(to == null ? this.duration : to, this.duration);
      if (to <= from) return;
      this.from = from; this.to = to; this.rate = rate; this.onEnd = onEnd; this.playing = true;
      if (this.buf) {
        this.ctx.resume();
        const s = this.ctx.createBufferSource();
        s.buffer = this.buf; s.playbackRate.value = rate; s.connect(this.ctx.destination);
        this.t0 = this.ctx.currentTime;
        s.start(0, from); s.stop(this.t0 + (to - from) / rate);
        s.onended = () => { if (this.src === s) this._ended(); };
        this.src = s;
      } else if (this.el) {
        const a = this.el; a.playbackRate = rate; a.currentTime = from; a.play();
        const tick = () => {
          if (!this.playing || this.el !== a) return;
          if (a.currentTime >= to || a.ended) { a.pause(); this._ended(); return; }
          this.raf = requestAnimationFrame(tick);
        };
        this.raf = requestAnimationFrame(tick);
      }
    }
    _ended() { this.playing = false; this.src = null; const f = this.onEnd; this.onEnd = null; f && f(); }
    stop() {
      if (this.src) { const s = this.src; this.src = null; try { s.stop(); } catch (e) { /* already stopped */ } }
      if (this.el) this.el.pause();
      cancelAnimationFrame(this.raf);
      this.playing = false; this.onEnd = null;
    }
    get time() {
      if (!this.playing) return null;
      if (this.buf) return Math.min(this.to, this.from + (this.ctx.currentTime - this.t0) * this.rate);
      return this.el ? this.el.currentTime : null;
    }
  }
  U.Player = Player;

  // ---------------------------------------------------------------- waveform
  // view = [t0, t1] seconds; regions = [{start, end, cls, label, key}]; one region can be "editable" (drag its edges)
  class Wave {
    constructor(canvas, opts) {
      this.c = canvas; this.o = opts || {}; this.t0 = 0; this.t1 = 1; this.regions = []; this.edit = null; this.playhead = null; this.cursor = null;
      this.buf = null; this.peaks = null;
      canvas.addEventListener('pointerdown', e => this._down(e));
      canvas.addEventListener('pointermove', e => this._move(e));
      canvas.addEventListener('pointerup', e => this._up(e));
      canvas.addEventListener('pointerleave', () => { if (!this.drag) this.c.style.cursor = ''; });
      new ResizeObserver(() => this.draw()).observe(canvas);
      if (document.fonts) document.fonts.ready.then(() => this.draw());
    }
    setBuffer(buf) { this.buf = buf; this._cache = null; }
    setView(t0, t1) { this.t0 = Math.max(0, t0); this.t1 = Math.max(this.t0 + 0.05, t1); this._cache = null; }
    x(t) { return (t - this.t0) / (this.t1 - this.t0) * this.w; }
    t(x) { return this.t0 + x / this.w * (this.t1 - this.t0); }
    _peaks(w) {
      if (!this.buf) return null;
      const key = w + ':' + this.t0 + ':' + this.t1;
      if (this._cache && this._cache.key === key) return this._cache.p;
      const d = this.buf.getChannelData(0), sr = this.buf.sampleRate, p = new Float32Array(w * 2);
      const s0 = Math.floor(this.t0 * sr), per = (this.t1 - this.t0) * sr / w;
      for (let i = 0; i < w; i++) {
        let mn = 0, mx = 0;
        const a = Math.floor(s0 + i * per), b = Math.min(d.length, Math.floor(s0 + (i + 1) * per));
        const step = Math.max(1, Math.floor((b - a) / 200));
        for (let j = a; j < b; j += step) { const v = d[j]; if (v < mn) mn = v; if (v > mx) mx = v; }
        p[2 * i] = mn; p[2 * i + 1] = mx;
      }
      this._cache = { key, p };
      return p;
    }
    draw() {
      const c = this.c, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
      if (!W || !H) return;
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
      this.w = W; this.h = H;
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const cs = getComputedStyle(c);
      const col = n => cs.getPropertyValue(n).trim();
      // regions
      for (const r of this.regions) {
        if (r.end == null || r.start == null) continue;
        const x0 = this.x(r.start), x1 = this.x(r.end);
        if (x1 < 0 || x0 > W) continue;
        g.fillStyle = col('--rg-' + (r.cls || 'done'));
        g.fillRect(x0, 0, x1 - x0, H);
        if (r.dashed) { g.save(); g.setLineDash([5, 4]); g.strokeStyle = col('--asr'); g.lineWidth = 1.5; g.strokeRect(x0 + 0.75, 1, Math.max(1, x1 - x0 - 1.5), H - 2); g.restore(); }
        if (r.label && x1 - x0 > 18 && this.o.labels) {
          g.fillStyle = col('--rg-label'); g.font = '17px Hafs, serif'; g.textAlign = 'center';
          g.fillText(r.label, (x0 + x1) / 2, 16, x1 - x0 - 4);
        }
      }
      // waveform
      const p = this._peaks(Math.max(1, Math.floor(W)));
      g.fillStyle = col('--wave');
      if (p) {
        const mid = H / 2 + (this.o.labels ? 6 : 0), amp = (H / 2 - (this.o.labels ? 12 : 4));
        for (let i = 0; i < W; i++) {
          const y0 = mid - p[2 * i + 1] * amp, y1 = mid - p[2 * i] * amp;
          g.fillRect(i, y0, 1, Math.max(1, y1 - y0));
        }
      } else {
        g.fillStyle = col('--muted'); g.font = '13px system-ui'; g.textAlign = 'center';
        g.fillText(this.o.emptyText || '', W / 2, H / 2);
      }
      // editable region edges
      if (this.edit && this.edit.start != null && this.edit.end != null) {
        g.strokeStyle = col('--accent'); g.lineWidth = 2;
        for (const t of [this.edit.start, this.edit.end]) {
          const x = this.x(t); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
          g.fillStyle = col('--accent'); g.fillRect(x - 5, 0, 10, 8); g.fillRect(x - 5, H - 8, 10, 8);
        }
      }
      if (this.cursor != null) { const x = this.x(this.cursor); g.fillStyle = col('--cursor'); g.fillRect(x - 0.5, 0, 1, H); }
      if (this.playhead != null) { const x = this.x(this.playhead); g.fillStyle = col('--playhead'); g.fillRect(x - 1, 0, 2, H); }
    }
    _pos(e) { const r = this.c.getBoundingClientRect(); return e.clientX - r.left; }
    _near(x) {
      if (!this.edit || this.o.readonly || this.edit.start == null) return null;
      const ds = Math.abs(x - this.x(this.edit.start)), de = Math.abs(x - this.x(this.edit.end));
      if (Math.min(ds, de) > 7) return null;
      return ds <= de ? 'start' : 'end';
    }
    _down(e) {
      const x = this._pos(e), which = this._near(x);
      if (which) { this.drag = which; this.c.setPointerCapture(e.pointerId); return; }
      const t = this.t(x);
      const r = this.regions.find(r => r.start != null && t >= r.start && t <= r.end);
      this.o.onClick && this.o.onClick(t, r, e);
    }
    _move(e) {
      const x = this._pos(e);
      if (this.drag) {
        let t = Math.max(0, Math.min(this.o.duration ? this.o.duration() : 1e9, this.t(x)));
        if (this.drag === 'start') t = Math.min(t, this.edit.end - 0.02); else t = Math.max(t, this.edit.start + 0.02);
        this.edit[this.drag] = Math.round(t * 1000) / 1000;
        this.o.onDrag && this.o.onDrag(this.drag, this.edit[this.drag]);
        return;
      }
      this.c.style.cursor = this._near(x) ? 'ew-resize' : 'pointer';
    }
    _up(e) {
      if (this.drag) { const w = this.drag; this.drag = null; this.o.onDragEnd && this.o.onDragEnd(w); }
    }
  }
  U.Wave = Wave;
})();
