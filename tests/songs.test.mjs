import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChord, songBars } from '../src/music.js';
import { SONGS, ALL_PRESETS, searchPresets, foldText } from '../src/songs.js';

test('every song in the list is a playable preset', () => {
  assert.equal(SONGS.length, 181);
  assert.equal(new Set(ALL_PRESETS.map((p) => p.id)).size, ALL_PRESETS.length, 'ids are unique');
  for (const s of SONGS) {
    assert.ok(s.slots.length >= 1 && s.slots.length <= 7, `${s.title}: ${s.slots.length} chords`);
    for (const c of s.slots) assert.ok(parseChord(c), `${s.title}: ${c}`);
    for (const step of s.progression.flat()) assert.ok(step >= 1 && step <= s.slots.length, s.title);
    assert.ok(s.key >= 0 && s.key < 12 && s.tempo >= 40 && s.tempo <= 160, s.title);
    assert.ok(s.estimate && /estimate/i.test(s.source), `${s.title} is marked as an estimate`);
  }
});

test('chord lengths line up with whole bars for the band', () => {
  for (const s of SONGS.filter((x) => x.meter === 4)) {
    for (const row of s.barsEach) assert.equal(row.reduce((a, b) => a + b, 0) % 1, 0, `${s.title}: ${row}`);
    const total = s.barsEach.flat().reduce((a, b) => a + b, 0);
    assert.equal(songBars(s).bars.length, total, s.title);
  }
  const { bars, loop } = songBars({ progression: [[1, 2, 3]], barsEach: [[2, 0.5, 1.5]] });
  assert.equal(loop, true);
  assert.deepEqual(bars.map((b) => [b.step, b.second?.step]), [[1, undefined], [1, undefined], [2, 3], [3, undefined]]);
});

test('search ignores alphabet, case and common spelling differences', () => {
  const names = (q) => searchPresets(q).map((p) => p.title);
  assert.equal(foldText('Хайр'), foldText('khair'));
  assert.ok(names('navch').some((t) => t.startsWith('Навч')));
  assert.ok(names('салхин').some((t) => t.includes('OUTLAW')));
  assert.ok(names('VANDEBO haru').length === 1);
  assert.ok(names('f u mxrn').some((t) => t.startsWith('f u')));
  assert.equal(names('qwxk nothing').length, 0);
  assert.equal(names('').length, ALL_PRESETS.length);
});
