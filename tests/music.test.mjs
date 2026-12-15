import test from 'node:test';
import assert from 'node:assert/strict';
import { noteForStep, diatonicChord, parseChord, voiceChord, SONG_PRESETS } from '../src/music.js';

test('E major steps match the reel (1=E, 3=G#, 4=A)', () => {
  const o = { rootPc: 4, scaleId: 'major', octave: 4 };
  assert.equal(noteForStep(1, o).midi, 64);
  assert.equal(noteForStep(3, o).midi, 68);
  assert.equal(noteForStep(4, o).midi, 69);
  assert.equal(noteForStep(8, o).midi, 76);
});

test('diatonic chords in C major and B minor', () => {
  const c = (s) => diatonicChord(s, { rootPc: 0, scaleId: 'major' });
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((s) => c(s).name), ['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim']);
  assert.equal(c(2).roman, 'ii');
  assert.equal(diatonicChord(5, { rootPc: 0, scaleId: 'major', sevenths: true }).name, 'G7');
  const b = (s) => diatonicChord(s, { rootPc: 11, scaleId: 'minor' }).name;
  assert.deepEqual([1, 3, 4, 5, 6, 7].map(b), ['Bm', 'D', 'Em', 'F#m', 'G', 'A']);
});

test('parses typed chords', () => {
  assert.deepEqual(parseChord('F#m7').intervals, [0, 3, 7, 10]);
  assert.equal(parseChord('F#m7').rootPc, 6);
  assert.equal(parseChord('Bb').rootPc, 10);
  assert.equal(parseChord('Csus4').name, 'Csus4');
  assert.equal(parseChord('Hm'), null);
  assert.equal(parseChord('C/G').bassPc, 7);
});

test('voicing keeps chords in a window with a low bass', () => {
  const v = voiceChord(parseChord('Bm'), { octave: 4, bass: true });
  assert.deepEqual(v, [47, 54, 59, 62]);
  for (const n of v.slice(1)) assert.ok(n >= 53 && n < 65);
});

test('song preset chords all parse', () => {
  for (const p of SONG_PRESETS) if (p.slots) for (const s of p.slots) assert.ok(parseChord(s), s);
});

test('f u full song: 40 bars, sections line up', async () => {
  const { SONG_PRESETS, presetRows, sectionAt } = await import('../src/music.js');
  const fu = SONG_PRESETS.find((p) => p.id === 'fu');
  const flat = presetRows(fu).flat();
  assert.equal(flat.length, 39); // 39 chord changes, the last A rings out
  assert.deepEqual(flat.slice(0, 8), [1, 2, 3, 4, 1, 2, 3, 5]);
  assert.equal(flat.at(-1), 3);
  assert.equal(sectionAt(fu, 0).section.name, 'Part 1');
  assert.equal(sectionAt(fu, 8).section.name, 'Part 2');
  assert.equal(sectionAt(fu, 38).section.name, 'Ending');
  assert.equal(sectionAt(fu, 39), null);
});

test('f u play-along bars: 40 bars, ends on A, can start from a part', async () => {
  const { SONG_PRESETS, songBars } = await import('../src/music.js');
  const fu = SONG_PRESETS.find((p) => p.id === 'fu');
  const { bars, loop } = songBars(fu);
  assert.equal(loop, false);
  assert.equal(bars.length, 40);
  assert.equal(bars[38].kind, 'last');
  assert.equal(bars[38].step, 3);
  assert.equal(bars[39].kind, 'hold');
  assert.equal(bars[7].fill, true);
  const fromEnd = songBars(fu, 4).bars;
  assert.equal(fromEnd.length, 8);
  assert.equal(fromEnd[0].chip, 32);
});

test('Creep full song: 90 bars of G B C Cm, ends on a held G', async () => {
  const { SONG_PRESETS, songBars, sectionAt, presetRows } = await import('../src/music.js');
  const creep = SONG_PRESETS.find((p) => p.id === 'creep');
  const { bars, loop } = songBars(creep);
  assert.equal(loop, false);
  assert.equal(bars.length, 90);
  assert.deepEqual(bars.slice(0, 4).map((b) => b.step), [1, 2, 3, 4]);
  assert.equal(bars[88].kind, 'last');
  assert.equal(bars[88].step, 1);
  assert.equal(bars[89].kind, 'hold');
  assert.equal(sectionAt(creep, 20).section.name, 'Chorus 1');
  assert.equal(presetRows(creep).flat().length, 89);
});

test('f u preset: own sound and band setup', async () => {
  const { SONG_PRESETS } = await import('../src/music.js');
  const p = SONG_PRESETS.find((x) => x.id === 'fu');
  assert.equal(p.sound, 'fu');
  assert.equal(p.instrument, 'eclean');
  assert.equal(p.chordStyle, 'pick');
  assert.equal(p.bandStyle, 'rock');
  assert.deepEqual(p.tracks.map((t) => t.part), ['drums', 'bass', 'chords', 'notes', 'voice']);
  assert.equal(new Set(p.tracks.map((t) => t.id)).size, p.tracks.length);
  assert.ok(p.sections.every((s) => [1, 2].includes(s.energy)));
});

test('f u voicings: open guitar shapes that hold the right chord tones', async () => {
  const { SONG_PRESETS, presetVoicing, parseChord } = await import('../src/music.js');
  const p = SONG_PRESETS.find((x) => x.id === 'fu');
  for (const name of p.slots) {
    const c = parseChord(name);
    const v = presetVoicing(p, c.name);
    assert.ok(v, name);
    const pcs = new Set(c.intervals.map((iv) => (c.rootPc + iv) % 12));
    for (const n of v) assert.ok(pcs.has(n % 12), `${name}: ${n}`);
    assert.equal(v[0] % 12, c.rootPc, `${name} has its root at the bottom`);
    assert.deepEqual([...v].sort((a, b) => a - b), v);
  }
  assert.deepEqual(presetVoicing(p, 'Bm', 5), presetVoicing(p, 'Bm').map((n) => n + 12));
  assert.equal(presetVoicing(p, 'C'), null);
});

test('picking pattern starts low and stays in the chord', async () => {
  const { pickNote, PICK_PATTERN } = await import('../src/music.js');
  assert.equal(PICK_PATTERN.length, 16);
  const bm = [47, 54, 59, 62, 66];
  assert.equal(pickNote(bm, 0), 47);
  assert.equal(pickNote(bm, 4), 66);
  for (let s = 0; s < 32; s++) assert.ok(bm.includes(pickNote(bm, s)));
  assert.equal(pickNote([60, 64], 3), 64);
  assert.equal(pickNote([], 0), null);
});

test('right-hand chord shapes', async () => {
  const { shapeChord, invertVoicing } = await import('../src/music.js');
  const c = diatonicChord(1, { rootPc: 0, scaleId: 'major' });
  assert.equal(shapeChord(c, 'inv1').name, 'C/E');
  assert.equal(shapeChord(c, 'inv1').bassPc, 4);
  assert.equal(shapeChord(c, 'sev', diatonicChord(1, { rootPc: 0, scaleId: 'major', sevenths: true })).name, 'Cmaj7');
  assert.equal(shapeChord(c, 'dom7').name, 'C7');
  assert.equal(shapeChord(c, 'dom7').roman, 'I7');
  assert.equal(shapeChord(parseChord('Em'), 'sev').name, 'Em7');
  assert.equal(shapeChord(parseChord('F#m'), 'dom7').name, 'F#7');
  assert.equal(shapeChord(parseChord('Bb'), 'inv1').name, 'Bb/D');
  assert.equal(shapeChord(c, null), c);
  assert.deepEqual(invertVoicing([48, 55, 60, 64], true), [48, 60, 64, 67]);
});
