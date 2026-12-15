// Draws the camera picture, hand dots, the sound wave and the big note name.

export const STEP_COLORS = ['#f5b041', '#e2763c', '#d64f8a', '#a35ad8', '#5a7ff0', '#38b6c9', '#57c27a', '#f5b041'];

const CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];
const TIPS = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };
const MONO = "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace";
const SHAPE_WORDS = { 2: '1st', 3: '7th', 4: 'dom 7', 5: 'octave up' };

export class Stage {
  constructor(canvas, video) {
    this.canvas = canvas;
    this.video = video;
    this.ctx = canvas.getContext('2d');
    this.state = { label: '', sub: '', color: STEP_COLORS[0], hands: [], wave: null, camOn: false, level: -Infinity, loop: null, rec: false, recTime: 0 };
    this.fade = 0;
    this.lite = false; // performance mode: fewer pixels, simpler drawing
    // Measure the canvas only when its size changes, not every frame (that forces a page layout).
    this.box = { width: canvas.clientWidth || 1, height: canvas.clientHeight || 1 };
    if (window.ResizeObserver) {
      new ResizeObserver(([e]) => { this.box = { width: e.contentRect.width, height: e.contentRect.height }; }).observe(canvas);
    } else {
      window.addEventListener('resize', () => { this.box = { width: canvas.clientWidth, height: canvas.clientHeight }; });
    }
  }

  resize() {
    const r = this.box;
    const dpr = Math.min(window.devicePixelRatio || 1, this.lite ? 1 : 1.5);
    const w = Math.round(r.width * dpr);
    const h = Math.round(r.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.dpr = dpr;
  }

  // Gradients are made once per canvas size, not every frame.
  gradient(name, W, H, make) {
    this.grads ||= {};
    const key = `${name}:${W}x${H}`;
    if (!this.grads[key]) {
      for (const k of Object.keys(this.grads)) if (k.startsWith(`${name}:`)) delete this.grads[k];
      this.grads[key] = make();
    }
    return this.grads[key];
  }

  // Map a raw camera point (0..1) to canvas pixels, mirrored like a selfie.
  mapPoint(p) {
    const { cx, cy, cw, ch } = this.cover;
    return { x: cx + (1 - p.x) * cw, y: cy + p.y * ch };
  }

  draw() {
    this.resize();
    const { ctx, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    const s = this.state;
    const dpr = this.dpr;

    ctx.fillStyle = '#0d0c0b';
    ctx.fillRect(0, 0, W, H);

    const vw = this.video.videoWidth || 16;
    const vh = this.video.videoHeight || 9;
    const scale = Math.max(W / vw, H / vh);
    const cw = vw * scale;
    const ch = vh * scale;
    this.cover = { cx: (W - cw) / 2, cy: (H - ch) / 2, cw, ch };

    if (s.camOn && this.video.readyState >= 2) {
      ctx.save();
      if (s.flip) {
        // The camera already sends a mirrored picture, so show it as it comes.
        ctx.drawImage(this.video, this.cover.cx, this.cover.cy, cw, ch);
      } else {
        ctx.translate(W, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(this.video, W - this.cover.cx - cw, this.cover.cy, cw, ch);
      }
      ctx.restore();
      // Dim the picture a little with a gradient (canvas filters are very slow on some laptops).
      ctx.fillStyle = this.gradient('dim', W, H, () => {
        const g = ctx.createLinearGradient(0, H * 0.55, 0, H);
        g.addColorStop(0, 'rgba(0,0,0,0.08)');
        g.addColorStop(1, 'rgba(0,0,0,0.55)');
        return g;
      });
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.fillStyle = this.gradient('bg', W, H, () => {
        const g = ctx.createRadialGradient(W / 2, H * 0.4, 10, W / 2, H * 0.4, Math.max(W, H) * 0.7);
        g.addColorStop(0, '#2a2420');
        g.addColorStop(1, '#0d0c0b');
        return g;
      });
      ctx.fillRect(0, 0, W, H);
    }

    // Hands
    for (const hand of s.hands) {
      const pts = hand.lm.map((p) => this.mapPoint(p));
      const isPick = hand.role === 'pick';
      const isPlay = hand.role === 'play';
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        ctx.moveTo(pts[i].x + 2.6 * dpr, pts[i].y);
        ctx.arc(pts[i].x, pts[i].y, 2.6 * dpr, 0, Math.PI * 2);
      }
      ctx.fill();
      // Glow on raised fingertips.
      for (const [f, idx] of Object.entries(TIPS)) {
        if (!hand.up?.[f]) continue;
        ctx.fillStyle = isPick ? s.color : 'rgba(255,255,255,0.9)';
        ctx.beginPath();
        ctx.arc(pts[idx].x, pts[idx].y, 6 * dpr, 0, Math.PI * 2);
        ctx.fill();
      }
      // Tag above the hand.
      const top = pts.reduce((m, p) => (p.y < m.y ? p : m), pts[0]);
      const pickNum = hand.shapeStep || hand.count;
      const playWord = s.handMode === 'shape'
        ? (s.chordsMode || hand.count === 5 ? SHAPE_WORDS[hand.count] : null) || 'root'
        : hand.count === 0 ? 'fist = quiet' : hand.count === 2 ? 'octave up' : hand.count === 3 ? 'octave down' : 'playing';
      const tag = isPick ? (pickNum ? `${pickNum} · picks` : 'picks') : isPlay ? playWord : `${hand.count}`;
      ctx.font = `600 ${12 * dpr}px ${MONO}`;
      const tw = ctx.measureText(tag).width + 16 * dpr;
      const tx = Math.min(Math.max(top.x - tw / 2, 8 * dpr), W - tw - 8 * dpr);
      const ty = Math.max(top.y - 34 * dpr, 8 * dpr);
      ctx.fillStyle = isPick ? 'rgba(245,176,65,0.9)' : 'rgba(16,13,11,0.78)';
      roundRect(ctx, tx, ty, tw, 22 * dpr, 11 * dpr);
      ctx.fill();
      ctx.fillStyle = isPick ? '#1a1410' : '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, tx + 8 * dpr, ty + 11 * dpr);
    }

    // Sound wave across the lower part, with the note name in a gap in the middle.
    const baseY = H * 0.84;
    const label = s.label;
    this.fade += ((label ? 1 : 0) - this.fade) * 0.15;
    const big = Math.round(Math.min(W, H) * 0.075);
    ctx.font = `700 ${big}px ${MONO}`;
    const labelW = label ? ctx.measureText(label).width : 0;
    const gap = label ? labelW / 2 + 26 * dpr : 0;
    if (s.wave) {
      const n = s.wave.length;
      ctx.strokeStyle = s.color;
      ctx.lineJoin = 'round';
      const amp = H * 0.07;
      const stepI = this.lite ? 4 : 2;
      const t0 = performance.now() / 900;
      const path = new Path2D();
      const drawSide = (from, to) => {
        let started = false;
        for (let i = 0; i < n; i += stepI) {
          const x = (i / (n - 1)) * W;
          if (x < from || x > to) continue;
          // Taper near the label gap and the edges.
          const edge = Math.min(1, x / (W * 0.08), (W - x) / (W * 0.08));
          const y = s.silent ? baseY : baseY + s.wave[i] * amp * edge + Math.sin(i / 30 + t0) * 3 * dpr;
          if (!started) { path.moveTo(x, y); started = true; } else path.lineTo(x, y);
        }
      };
      drawSide(0, W / 2 - gap);
      drawSide(W / 2 + gap, W);
      // A soft glow from a wide faint line (much cheaper than shadowBlur).
      if (!this.lite) {
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = 9 * dpr;
        ctx.stroke(path);
        ctx.globalAlpha = 1;
      }
      ctx.lineWidth = 2 * dpr;
      ctx.stroke(path);
    }
    if (label) {
      ctx.globalAlpha = this.fade;
      ctx.fillStyle = s.color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // A soft glow behind the chord name (one blurred draw, skipped in performance mode).
      if (!this.lite) {
        ctx.shadowColor = s.color;
        ctx.shadowBlur = 22 * dpr;
      }
      ctx.fillText(label, W / 2, baseY);
      ctx.shadowBlur = 0;
      if (s.sub) {
        const small = Math.round(Math.min(W, H) * 0.026);
        ctx.font = `600 ${small}px ${MONO}`;
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.fillText(s.sub, W / 2, baseY + big * 0.55 + small);
      }
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
    }

    // Recording dot
    if (s.rec) {
      const secs = Math.floor(s.recTime / 1000);
      const t = `REC ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
      ctx.font = `700 ${13 * dpr}px ${MONO}`;
      ctx.fillStyle = Math.floor(performance.now() / 500) % 2 ? '#ff4d4d' : '#b33';
      ctx.beginPath();
      ctx.arc(60 * dpr, H - 26 * dpr, 7 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(t, 74 * dpr, H - 26 * dpr);
    }

    // Loop badge
    if (s.loop && s.loop.state !== 'empty') {
      const x = W - 46 * dpr;
      const y = H - 62 * dpr;
      const r = 20 * dpr;
      ctx.lineWidth = 4 * dpr;
      ctx.strokeStyle = 'rgba(255,255,255,0.15)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      if (s.loop.state === 'recording') {
        ctx.strokeStyle = '#ff4d4d';
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (s.loop.state === 'playing') {
        ctx.strokeStyle = '#57c27a';
        ctx.beginPath();
        ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (s.loop.progress || 0));
        ctx.stroke();
      }
      ctx.fillStyle = '#fff';
      ctx.font = `700 ${10 * dpr}px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('LOOP', x, y);
      ctx.textAlign = 'left';
    }

    // Small credit in the corner so shared videos point back to the app.
    ctx.font = `600 ${11 * dpr}px ${MONO}`;
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('fingerkeys', W - 12 * dpr, H - 10 * dpr);
    ctx.textAlign = 'left';
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
