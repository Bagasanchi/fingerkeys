// Hand wobble → vibrato. Kept apart from hands.js so it can be tested without a camera.

/**
 * Turns a hand's side-to-side shake into vibrato: how wide (depth 0..1) and how
 * fast (rate in Hz). Slow drifting and tracking jitter are ignored: only a
 * back-and-forth motion with at least two turns counts.
 */
export class Wobble {
  constructor() {
    this.hist = []; // [time ms, detrended x]
    this.slow = null;
    this.depth = 0;
    this.rate = 5.5;
    this.sensitivity = 0.5;
  }

  push(x, now) {
    if (x == null) {
      this.hist.length = 0;
      this.slow = null;
      this.depth *= 0.6;
      return { depth: this.depth, rate: this.rate };
    }
    // Remove the hand's slow movement, keep the fast back-and-forth.
    const dt = this.last ? Math.min(200, now - this.last) : 33;
    this.last = now;
    const k = 1 - Math.exp(-dt / 180);
    this.slow = this.slow == null ? x : this.slow + (x - this.slow) * k;
    this.hist.push([now, x - this.slow]);
    while (this.hist.length && now - this.hist[0][0] > 650) this.hist.shift();

    const { amp, rate } = measureWobble(this.hist);
    // Sensitivity sets how big a shake is needed. Jitter is about 0.002 of the picture width.
    const floor = 0.012 - this.sensitivity * 0.009;
    const target = rate >= 2.5 ? Math.max(0, Math.min(1, (amp - floor) / 0.03)) : 0;
    this.depth += (target - this.depth) * (target > this.depth ? 0.35 : 0.15);
    if (target > 0) this.rate += (Math.max(3, Math.min(9, rate)) - this.rate) * 0.3;
    if (this.depth < 0.02) this.depth = 0;
    return { depth: this.depth, rate: this.rate };
  }
}

/** Size (RMS) and speed (turns per second / 2) of a wobble trace. */
export function measureWobble(hist) {
  if (hist.length < 5) return { amp: 0, rate: 0 };
  const span = (hist[hist.length - 1][0] - hist[0][0]) / 1000;
  if (span < 0.25) return { amp: 0, rate: 0 };
  let sq = 0;
  let crossings = 0;
  for (let i = 0; i < hist.length; i++) {
    sq += hist[i][1] * hist[i][1];
    if (i && Math.sign(hist[i][1]) !== Math.sign(hist[i - 1][1]) && Math.abs(hist[i][1] - hist[i - 1][1]) > 0.004) crossings++;
  }
  const amp = Math.sqrt(sq / hist.length);
  return { amp, rate: crossings >= 2 ? crossings / 2 / span : 0 };
}
