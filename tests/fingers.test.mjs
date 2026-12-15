import test from 'node:test';
import assert from 'node:assert/strict';
import { raisedFingers, stepFromShape, decideStep, Steady } from '../src/fingers.js';

// Build a simple synthetic hand (metres, palm facing camera, fingers up = -y).
function hand(up) {
  const p = (x, y, z = 0) => ({ x, y, z });
  const lm = new Array(21);
  lm[0] = p(0, 0);
  const bases = { index: [5, -0.025], middle: [9, -0.005], ring: [13, 0.013], pinky: [17, 0.03] };
  for (const [f, [i, x]] of Object.entries(bases)) {
    lm[i] = p(x, -0.085);
    if (up[f]) {
      lm[i + 1] = p(x, -0.125); lm[i + 2] = p(x, -0.15); lm[i + 3] = p(x, -0.17);
    } else {
      // curled toward the palm
      lm[i + 1] = p(x, -0.11, -0.02); lm[i + 2] = p(x, -0.09, -0.04); lm[i + 3] = p(x, -0.07, -0.03);
    }
  }
  lm[1] = p(-0.03, -0.02);
  lm[2] = p(-0.05, -0.04);
  if (up.thumb) { lm[3] = p(-0.07, -0.06); lm[4] = p(-0.09, -0.08); }
  else { lm[3] = p(-0.04, -0.065, -0.02); lm[4] = p(-0.02, -0.075, -0.03); }
  return lm;
}
const F = (s) => Object.fromEntries(['thumb', 'index', 'middle', 'ring', 'pinky'].map((k) => [k, s.includes(k)]));

test('counts raised fingers', () => {
  const cases = [
    [[], 0], [['index'], 1], [['index', 'middle'], 2], [['thumb', 'index', 'middle'], 3],
    [['index', 'middle', 'ring', 'pinky'], 4], [['thumb', 'index', 'middle', 'ring', 'pinky'], 5],
  ];
  for (const [f, n] of cases) {
    const up = raisedFingers(hand(F(f)));
    assert.deepEqual(up, F(f), `fingers ${f}`);
    assert.equal(stepFromShape(up), n);
  }
});

test('rock and love-you shapes are 6 and 7', () => {
  assert.equal(stepFromShape(raisedFingers(hand(F(['index', 'pinky'])))), 6);
  assert.equal(stepFromShape(raisedFingers(hand(F(['thumb', 'index', 'pinky'])))), 7);
});

test('right hand decides play, octave up and down', () => {
  assert.deepEqual(decideStep(3, 0, 'two'), { step: 0, octave: 0 });
  assert.deepEqual(decideStep(3, 1, 'two'), { step: 3, octave: 0 });
  assert.deepEqual(decideStep(3, 2, 'two'), { step: 3, octave: 1 });
  assert.deepEqual(decideStep(3, 3, 'two'), { step: 3, octave: -1 });
  assert.deepEqual(decideStep(0, 1, 'two'), { step: 0, octave: 0 });
  assert.deepEqual(decideStep(4, null, 'one'), { step: 4, octave: 0 });
});

test('steady filter ignores one-frame flicker', () => {
  const s = new Steady(3);
  assert.equal(s.push(2, 0), null);
  assert.equal(s.push(2, 30), 2);
  assert.equal(s.push(3, 60), 2);
  assert.equal(s.push(2, 90), 2);
  assert.equal(s.push(3, 120), 2);
  assert.equal(s.push(3, 150), 2);
  assert.equal(s.push(3, 180), 3);
  assert.equal(s.push(null, 200), 3); // brief loss is remembered
  assert.equal(s.push(null, 600), null);
});

test('right hand shapes the chord', () => {
  assert.deepEqual(decideStep(3, null, 'shape'), { step: 3, octave: 0 });
  assert.deepEqual(decideStep(3, 1, 'shape'), { step: 3, octave: 0 });
  assert.deepEqual(decideStep(3, 2, 'shape'), { step: 3, octave: 0, shape: 'inv1' });
  assert.deepEqual(decideStep(3, 3, 'shape'), { step: 3, octave: 0, shape: 'sev' });
  assert.deepEqual(decideStep(3, 4, 'shape'), { step: 3, octave: 0, shape: 'dom7' });
  assert.deepEqual(decideStep(3, 5, 'shape'), { step: 3, octave: 1 });
  assert.deepEqual(decideStep(0, 2, 'shape'), { step: 0, octave: 0 });
});
