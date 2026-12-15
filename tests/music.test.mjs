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
  // Where each part starts in the recording, in bars.
  for (const [bar, name] of [[0, 'Intro'], [4, 'Verse 1'], [12, 'Guitar break'], [16, 'Verse 2'], [24, 'Lead guitar'], [32, 'Quiet ending']]) {
    assert.equal(sectionAt(fu, bar).section.name, name);
    assert.equal(sectionAt(fu, bar).offset, 0);
  }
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
  const fromEnd = songBars(fu, 5).bars;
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
  assert.equal(p.tempo, 66);
  assert.equal(p.instrument, 'steel');
  assert.equal(p.chordStyle, 'strum');
  assert.equal(p.bandStyle, 'guitar');
  assert.deepEqual(p.tracks.map((t) => t.part), ['chords', 'notes', 'voice']);
  assert.equal(new Set(p.tracks.map((t) => t.id)).size, p.tracks.length);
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

test('f u lines: notes fit their bars, in key, and only where the part plays', async () => {
  const p = SONG_PRESETS.find((x) => x.id === 'fu');
  const bars = (line) => Object.keys(p.lines[line]).map(Number);
  assert.deepEqual(bars('lead'), [24, 25, 26, 27, 28, 29, 30, 31]);
  assert.deepEqual(bars('voice'), [4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23, 32, 33, 34, 35, 36, 37, 38]);
  for (const line of Object.values(p.lines)) for (const bar of Object.values(line)) {
    for (const [s, len, midi] of bar) {
      assert.ok(s >= 0 && len > 0 && s + len <= 16);
      assert.ok(midi >= 54 && midi <= 73);
    }
  }
});

test('guitar strum: the song rhythm, then single soft notes in the ending', async () => {
  const { guitarHit, presetVoicing, sectionAt } = await import('../src/music.js');
  const p = SONG_PRESETS.find((x) => x.id === 'fu');
  const bm = presetVoicing(p, 'Bm');
  const hits = (pos) => [...Array(16).keys()].filter((s) => guitarHit('strum', p, sectionAt(p, pos).section, 'Bm', bm, s));
  assert.deepEqual(hits(0), [0, 4, 7, 9, 10, 12, 14]);
  assert.deepEqual(hits(32), [0, 3, 5, 8]);
  const loud = guitarHit('strum', p, sectionAt(p, 0).section, 'Bm', bm, 0);
  assert.deepEqual(loud.notes, bm);
  const soft = guitarHit('strum', p, sectionAt(p, 32).section, 'Bm', bm, 0, 5);
  assert.deepEqual(soft.notes, [59, 71]); // an octave up, as asked
  assert.ok(soft.gain < loud.gain);
  // Songs without a strum of their own use the default one, and picking still works.
  assert.ok(guitarHit('strum', { id: 'x' }, null, 'C', [48, 52, 55], 0));
  assert.equal(guitarHit('pick', null, null, 'C', [48, 52, 55], 1).notes.length, 1);
  assert.equal(guitarHit('strum', p, null, 'Bm', [], 0), null);
});

test('f u solo: fingers, octaves and a ready-made track', async () => {
  const { soloNotes, soloMatch, lineEvents, stepForMidi } = await import('../src/music.js');
  const { stateAt } = await import('../src/takes.js');
  const p = SONG_PRESETS.find((x) => x.id === 'fu');
  const notes = soloNotes(p);
  assert.equal(notes.length, Object.values(p.lines.lead).flat().length);
  assert.deepEqual(notes.slice(0, 4).map((n) => n.step), [4, 5, 7, 4]); // E F# A E in B minor
  assert.equal(stepForMidi(72, 11, 'minor'), 2); // the bent note sits with C#
  notes.forEach((n, i) => {
    assert.equal(n.i, i);
    if (!i) return;
    assert.ok(n.at >= notes[i - 1].at + notes[i - 1].len, `note ${i} starts after the one before`);
    assert.notEqual(n.step, notes[i - 1].step, `note ${i} needs a new finger`); // otherwise it can't be played
  });
  assert.equal(soloMatch(notes, 2.6, 7).i, 2); // a little early still counts
  assert.equal(soloMatch(notes, 0, 6), null);
  const ev = lineEvents(p, 'lead');
  for (const n of notes) assert.deepEqual(stateAt(ev, 96 + n.at / 4), [n.midi]);
  assert.equal(stateAt(ev, 95), null);
  assert.equal(stateAt(ev, 128), null);
  assert.deepEqual(soloNotes({}), []);
});
