import test from 'node:test';
import assert from 'node:assert/strict';
import { snap16, stateAt, eventsIn, mergeTake, mergeVib, filledBars } from '../src/takes.js';
import { Wobble } from '../src/wobble.js';

test('snap16 rounds to sixteenth notes', () => {
  assert.equal(snap16(1.13), 1.25);
  assert.equal(snap16(0.1), 0);
});

test('stateAt finds what was playing', () => {
  const ev = [{ beat: 0, v: [60] }, { beat: 2, v: null }, { beat: 4, v: [62] }];
  assert.deepEqual(stateAt(ev, 1), [60]);
  assert.equal(stateAt(ev, 3), null);
  assert.deepEqual(stateAt(ev, 4), [62]);
  assert.equal(stateAt([], 1), null);
  assert.equal(eventsIn(ev, 2, 4).length, 1);
});

test('mergeTake replaces only the recorded range', () => {
  const old = [{ beat: 0, v: [60] }, { beat: 8, v: [64] }, { beat: 12, v: null }];
  const take = [{ beat: 4, v: [67] }, { beat: 6, v: null }];
  const out = mergeTake(old, take, 4, 8);
  assert.deepEqual(stateAt(out, 2), [60]);
  assert.deepEqual(stateAt(out, 5), [67]);
  assert.equal(stateAt(out, 7), null);
  assert.deepEqual(stateAt(out, 9), [64]);
  assert.equal(stateAt(out, 13), null);
});

test('mergeTake keeps a note that was ringing into the end of the take', () => {
  const old = [{ beat: 0, v: [60] }];
  const out = mergeTake(old, [{ beat: 4, v: [62] }], 4, 8);
  assert.deepEqual(stateAt(out, 5), [62]);
  assert.deepEqual(stateAt(out, 9), [60]);
});

test('a later event at the same beat wins (last gesture before the count-in ends)', () => {
  const out = mergeTake([], [{ beat: 0, v: [60] }, { beat: 0, v: [62] }], 0, 8);
  assert.deepEqual(stateAt(out, 1), [62]);
});

test('mergeVib resets vibrato at the edges of a take', () => {
  const out = mergeVib([{ beat: 0, d: 0.5, r: 6 }], [{ beat: 5, d: 0.8, r: 7 }], 4, 8);
  const at = (b) => [...out].reverse().find((e) => e.beat <= b);
  assert.equal(at(2).d, 0.5);
  assert.equal(at(4.5).d, 0);
  assert.equal(at(6).d, 0.8);
  assert.equal(at(9).d, 0.5);
});

test('filledBars counts bars with sound', () => {
  assert.equal(filledBars({ events: [{ beat: 0, v: [60] }, { beat: 8, v: null }] }), 2);
  assert.equal(filledBars({ events: [] }), 0);
});

test('hand wobble: jitter and slow drift stay quiet, a side-to-side shake is vibrato', () => {
  const run = (fx) => { const w = new Wobble(); let r; for (let i = 0; i < 40; i++) r = w.push(fx(i * 33), i * 33); return r; };
  const jitter = run((t) => 0.5 + (Math.floor(t / 33) % 2 ? 0.002 : -0.002));
  const drift = run((t) => 0.3 + t / 4000);
  const shake = run((t) => 0.5 + 0.04 * Math.sin((2 * Math.PI * 5 * t) / 1000));
  assert.equal(jitter.depth, 0);
  assert.equal(drift.depth, 0);
  assert.ok(shake.depth > 0.5, `depth ${shake.depth}`);
  assert.ok(shake.rate > 3.5 && shake.rate < 7, `rate ${shake.rate}`);
});
