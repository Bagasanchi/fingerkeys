// Pure finger-counting logic (no browser APIs), so it can be tested in Node.

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) });
const len = (v) => Math.hypot(v.x, v.y, v.z);
export const dist = (a, b) => len(sub(a, b));

/** Angle at b (degrees) between a-b and c-b. 180 = straight. */
export function angle(a, b, c) {
  const u = sub(a, b);
  const v = sub(c, b);
  const d = (u.x * v.x + u.y * v.y + u.z * v.z) / (len(u) * len(v) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}

const FINGERS = [
  { name: 'index', mcp: 5, pip: 6, dip: 7, tip: 8 },
  { name: 'middle', mcp: 9, pip: 10, dip: 11, tip: 12 },
  { name: 'ring', mcp: 13, pip: 14, dip: 15, tip: 16 },
  { name: 'pinky', mcp: 17, pip: 18, dip: 19, tip: 20 },
];

/**
 * Which fingers are raised, from 21 hand landmarks (world landmarks work best,
 * since they are in metres and not squashed by the camera's aspect ratio).
 */
export function raisedFingers(lm) {
  const wrist = lm[0];
  const palm = dist(lm[0], lm[9]) || 1;
  const up = {};
  for (const f of FINGERS) {
    const straight = angle(lm[f.mcp], lm[f.pip], lm[f.dip]) > 140 && angle(lm[f.pip], lm[f.dip], lm[f.tip]) > 120;
    const reaches = dist(wrist, lm[f.tip]) > dist(wrist, lm[f.pip]) * 1.1;
    up[f.name] = straight && reaches;
  }
  // Thumb: straight-ish, pointing away from the palm, and not tucked against the index knuckle.
  const thumbStraight = angle(lm[2], lm[3], lm[4]) > 140;
  const awayFromPinky = dist(lm[4], lm[17]) > dist(lm[3], lm[17]) * 1.02;
  const awayFromIndex = dist(lm[4], lm[5]) > 0.42 * palm;
  up.thumb = thumbStraight && awayFromPinky && awayFromIndex;
  return up;
}

export function countRaised(lm) {
  const up = raisedFingers(lm);
  return Object.values(up).filter(Boolean).length;
}

/**
 * Holds a count steady: a new count must be seen for `frames` frames in a row
 * before it is accepted, and a lost hand is remembered for `graceMs`.
 */
export class Steady {
  constructor(frames = 3, graceMs = 220) {
    this.frames = frames;
    this.graceMs = graceMs;
    this.value = null; // accepted value (null = no hand)
    this.cand = null;
    this.seen = 0;
    this.lastSeenAt = -Infinity;
  }
  push(v, now) {
    if (v === null) {
      if (now - this.lastSeenAt > this.graceMs) {
        this.value = null;
        this.cand = null;
        this.seen = 0;
      }
      return this.value;
    }
    this.lastSeenAt = now;
    if (v === this.value) {
      this.cand = null;
      this.seen = 0;
      return this.value;
    }
    if (v === this.cand) this.seen += 1;
    else {
      this.cand = v;
      this.seen = 1;
    }
    // Lowering to a fist (0) or first sighting is accepted a bit faster.
    const need = this.value === null || v === 0 ? Math.max(1, this.frames - 1) : this.frames;
    if (this.seen >= need) {
      this.value = v;
      this.cand = null;
      this.seen = 0;
    }
    return this.value;
  }
}

/**
 * Which step (1-7) a picking hand shows. 1-5 = how many fingers are up.
 * 6 = "rock on" (index + pinky), 7 = "love you" (thumb + index + pinky).
 * 0 = fist.
 */
export function stepFromShape(up) {
  const { thumb, index, middle, ring, pinky } = up;
  if (index && pinky && !middle && !ring) return thumb ? 7 : 6;
  return [thumb, index, middle, ring, pinky].filter(Boolean).length;
}

/**
 * Decide what to play.
 * mode 'two': the pick hand chooses the step; the play hand starts it:
 *   fist = quiet, 1 finger = play, 2 fingers = one octave up,
 *   3 fingers = one octave down, open hand = play.
 * mode 'one': the pick hand chooses and plays at once (no second hand needed).
 * mode 'shape': the pick hand chooses and plays; the other hand changes the chord.
 */
export function decideStep(pickStep, playCount, mode) {
  if (!pickStep || pickStep <= 0) return { step: 0, octave: 0 };
  if (mode === 'one') return { step: pickStep, octave: 0 };
  if (mode === 'shape') {
    // The pick hand plays by itself; the other hand changes the chord:
    // 2 = first inversion, 3 = add the 7th, 4 = dominant 7, open hand = octave up.
    const shape = playCount === 2 ? 'inv1' : playCount === 3 ? 'sev' : playCount === 4 ? 'dom7' : null;
    return shape ? { step: pickStep, octave: 0, shape } : { step: pickStep, octave: playCount === 5 ? 1 : 0 };
  }
  if (!playCount || playCount <= 0) return { step: 0, octave: 0 };
  const octave = playCount === 2 ? 1 : playCount === 3 ? -1 : 0;
  return { step: pickStep, octave };
}
