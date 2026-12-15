// Music theory helpers: keys, scales, notes, chords and song presets.

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

// Key roots offered in the picker (pitch class + how it's written).
export const KEY_ROOTS = [
  { pc: 0, name: 'C' }, { pc: 1, name: 'C#' }, { pc: 2, name: 'D' }, { pc: 3, name: 'Eb' },
  { pc: 4, name: 'E' }, { pc: 5, name: 'F' }, { pc: 6, name: 'F#' }, { pc: 7, name: 'G' },
  { pc: 8, name: 'Ab' }, { pc: 9, name: 'A' }, { pc: 10, name: 'Bb' }, { pc: 11, name: 'B' },
];

export const SCALES = {
  major: { label: 'Major (happy, bright)', steps: [0, 2, 4, 5, 7, 9, 11], family: 'major' },
  minor: { label: 'Minor (sad, moody)', steps: [0, 2, 3, 5, 7, 8, 10], family: 'minor' },
  majorPenta: { label: 'Major pentatonic (can’t sound wrong)', steps: [0, 2, 4, 7, 9], family: 'major' },
  minorPenta: { label: 'Minor pentatonic (can’t sound wrong)', steps: [0, 3, 5, 7, 10], family: 'minor' },
};

// Keys whose signature uses flats, so notes are spelled with b instead of #.
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1, 6]); // F Bb Eb Ab Db Gb
const FLAT_MINOR = new Set([2, 7, 0, 5, 10, 3]); // Dm Gm Cm Fm Bbm Ebm

export function usesFlats(rootPc, family) {
  if (family === 'minor') return FLAT_MINOR.has(rootPc);
  if (rootPc === 1) return false; // write C# major with sharps (we label the root C#)
  return FLAT_MAJOR.has(rootPc);
}

export function pcName(pc, flats) {
  const p = ((pc % 12) + 12) % 12;
  return (flats ? FLAT_NAMES : SHARP_NAMES)[p];
}

export function midiName(midi, flats) {
  return pcName(midi, flats) + (Math.floor(midi / 12) - 1);
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** The 7-note scale used for chords (pentatonic falls back to its parent scale). */
export function chordScale(scaleId) {
  return SCALES[scaleId].family === 'minor' ? SCALES.minor.steps : SCALES.major.steps;
}

/** Note for a step (1-based) in the chosen key, scale and octave. */
export function noteForStep(step, { rootPc, scaleId, octave }) {
  const steps = SCALES[scaleId].steps;
  const d = step - 1;
  const oct = Math.floor(d / steps.length);
  const idx = d % steps.length;
  const rootMidi = 12 * (octave + 1) + rootPc;
  const midi = rootMidi + steps[idx] + 12 * oct;
  return { midi, degreeIndex: idx, octaveUp: oct };
}

const QUALITY_BY_INTERVALS = {
  '4,7': { suffix: '', kind: 'major' },
  '3,7': { suffix: 'm', kind: 'minor' },
  '3,6': { suffix: 'dim', kind: 'dim' },
  '4,8': { suffix: 'aug', kind: 'aug' },
};

const SEVENTH_SUFFIX = {
  'major,11': 'maj7', 'major,10': '7', 'minor,10': 'm7', 'minor,11': 'm(maj7)', 'dim,10': 'm7b5', 'dim,9': 'dim7',
};

/** Diatonic chord built on a step of the key. */
export function diatonicChord(step, { rootPc, scaleId, sevenths }) {
  const steps = chordScale(scaleId);
  const family = SCALES[scaleId].family;
  const flats = usesFlats(rootPc, family);
  const d = (step - 1) % 7;
  const deg = (k) => {
    const i = d + k;
    return steps[i % 7] + 12 * Math.floor(i / 7);
  };
  const base = deg(0);
  const third = deg(2) - base;
  const fifth = deg(4) - base;
  const q = QUALITY_BY_INTERVALS[`${third},${fifth}`] || { suffix: '', kind: 'major' };
  const intervals = [0, third, fifth];
  let suffix = q.suffix;
  if (sevenths) {
    const sev = deg(6) - base;
    intervals.push(sev);
    suffix = SEVENTH_SUFFIX[`${q.kind},${sev}`] ?? suffix + '7';
  }
  const rootOfChord = (rootPc + base) % 12;
  let roman = ROMAN[d];
  if (q.kind === 'minor' || q.kind === 'dim') roman = roman.toLowerCase();
  if (q.kind === 'dim') roman += '°';
  return {
    name: pcName(rootOfChord, flats) + suffix,
    rootPc: rootOfChord,
    intervals,
    roman,
  };
}

// Chord names typed by people: root letter, optional #/b, then a quality.
const CHORD_TYPES = {
  '': [0, 4, 7], 'maj': [0, 4, 7], 'M': [0, 4, 7],
  'm': [0, 3, 7], 'min': [0, 3, 7], '-': [0, 3, 7],
  '7': [0, 4, 7, 10], 'maj7': [0, 4, 7, 11], 'M7': [0, 4, 7, 11],
  'm7': [0, 3, 7, 10], 'min7': [0, 3, 7, 10], '-7': [0, 3, 7, 10],
  'dim': [0, 3, 6], 'o': [0, 3, 6], 'dim7': [0, 3, 6, 9], 'm7b5': [0, 3, 6, 10],
  'aug': [0, 4, 8], '+': [0, 4, 8],
  'sus2': [0, 2, 7], 'sus4': [0, 5, 7], 'sus': [0, 5, 7],
  'add9': [0, 4, 7, 14], 'madd9': [0, 3, 7, 14], '6': [0, 4, 7, 9], 'm6': [0, 3, 7, 9],
  '9': [0, 4, 7, 10, 14], 'm9': [0, 3, 7, 10, 14], 'maj9': [0, 4, 7, 11, 14],
};
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Parse a chord like "F#m7" or "Bb". Returns null if it can't be read. */
export function parseChord(text) {
  const t = String(text).trim();
  const m = /^([A-Ga-g])([#b♯♭]?)(.*?)(?:\/([A-Ga-g][#b]?))?$/.exec(t);
  if (!m) return null;
  let pc = LETTER_PC[m[1].toUpperCase()];
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  const type = m[3];
  const intervals = CHORD_TYPES[type];
  if (!intervals) return null;
  let bassPc = null;
  if (m[4]) {
    bassPc = LETTER_PC[m[4][0].toUpperCase()] + (m[4][1] === '#' ? 1 : m[4][1] === 'b' ? -1 : 0);
    bassPc = ((bassPc % 12) + 12) % 12;
  }
  const name = m[1].toUpperCase() + (m[2] ? (m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2]) : '') + type + (m[4] ? '/' + m[4] : '');
  return { name, rootPc: ((pc % 12) + 12) % 12, intervals: [...intervals], bassPc, roman: '' };
}

/**
 * Turn a chord into MIDI notes. Chord tones sit in a window around the
 * chosen octave so changes stay smooth, with an optional low bass note.
 */
export function voiceChord(chord, { octave, bass }) {
  const center = 12 * (octave + 1) - 7; // octave 4 -> 53 (F3), window F3..E4
  const notes = chord.intervals.map((iv) => {
    if (iv >= 12) return null; // extensions handled below
    let n = chord.rootPc + iv;
    while (n < center) n += 12;
    while (n >= center + 12) n -= 12;
    return n;
  }).filter((n) => n !== null);
  for (const iv of chord.intervals) {
    if (iv >= 12) {
      let n = chord.rootPc + iv;
      while (n < center + 12) n += 12;
      while (n >= center + 24) n -= 12;
      notes.push(n);
    }
  }
  notes.sort((a, b) => a - b);
  if (bass) {
    const bpc = chord.bassPc ?? chord.rootPc;
    let b = bpc;
    while (b < center - 13) b += 12;
    while (b >= center - 1) b -= 12;
    notes.unshift(b);
  }
  return [...new Set(notes)];
}

/** Ready-made chord sets. Fingers 1..n map to slots in order.
 *  A preset can give `progression` (rows of finger numbers that repeat) or
 *  `sections` (a whole song, played once from start to end). */
export const SONG_PRESETS = [
  {
    id: 'scale',
    title: 'Chords of the key (automatic)',
    help: 'Each finger count plays the matching chord of the key you picked.',
  },
  {
    id: 'fu',
    title: 'f u – mxrningstar (full song)',
    key: 11, scale: 'minor', tempo: 65, mode: 'chords', sound: 'fu', instrument: 'eclean',
    slots: ['Bm', 'F#m7', 'A', 'G', 'Em'],
    // The song is a guitar band song (alternative / post-rock), so the chords
    // are open guitar shapes, picked one string at a time in sixteenths.
    chordStyle: 'pick',
    voicings: {
      Bm: [47, 54, 59, 62, 66], // x24432
      'F#m7': [42, 49, 52, 57, 61, 66], // 242222
      A: [45, 52, 57, 61, 64], // x02220
      G: [43, 47, 50, 55, 62, 67], // 320033
      Em: [40, 47, 52, 55, 59, 64], // 022000
    },
    // The band plays it like a rock band that grows and falls back (see `energy`).
    bandStyle: 'rock',
    // Build a song opens with this band, ready to record track by track.
    setupVer: 2,
    tracks: [
      { id: 'drums', part: 'drums', inst: null },
      { id: 'bass', part: 'bass', inst: 'ebass' },
      { id: 'chords', part: 'chords', inst: 'eclean' },
      { id: 'lead', part: 'notes', inst: 'distortion' },
      { id: 'voice', part: 'voice', inst: null },
    ],
    estimate: 'estimate',
    // The whole song: 10 rounds of four chords, one chord per bar (40 bars, about 2:28 at 65 BPM).
    // Odd rounds end on G, even rounds on Em, and the last round stops on A.
    // energy: 1 = light drums and long bass notes, 2 = the full band.
    sections: [
      { name: 'Part 1', time: '0:00', energy: 1, rows: [[1, 2, 3, 4], [1, 2, 3, 5]] },
      { name: 'Part 2', time: '0:30', energy: 2, rows: [[1, 2, 3, 4], [1, 2, 3, 5]] },
      { name: 'Part 3', time: '0:59', energy: 1, rows: [[1, 2, 3, 4], [1, 2, 3, 5]] },
      { name: 'Part 4', time: '1:29', energy: 2, rows: [[1, 2, 3, 4], [1, 2, 3, 5]] },
      { name: 'Ending', time: '1:58', energy: 1, bars: 8, rows: [[1, 2, 3, 4], [1, 2, 3]], hold: 'Let the last A ring out to finish.' },
    ],
    help: 'The whole song, start to end: one chord per bar at a slow 65 BPM. Hold a chord and it is picked note by note in time, like the guitar in the song. Each part is 8 bars. The green chip is the chord to play next. Tap any chip to jump there.',
    source: 'Estimate: chords and bar counts from Chordify’s auto-detected chart, which matches the song’s 2:29 length. The song is tagged alternative and post-rock, so the chords use open guitar shapes, picked in sixteenths, and the band grows and falls back. Which parts are loud is a guess. Check by ear against the song.',
  },
  {
    id: 'creep',
    title: 'Creep – Radiohead (full song)',
    key: 7, scale: 'major', tempo: 92, mode: 'chords', sound: 'nightdrive',
    slots: ['G', 'B', 'C', 'Cm'],
    estimate: 'estimate',
    // The same four chords, one per bar, all the way through (about 88 bars, 3:50 at 92 BPM).
    sections: [
      { name: 'Intro', time: '0:00', rows: [[1, 2, 3, 4]] },
      { name: 'Verse 1', time: '0:10', rows: [[1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]] },
      { name: 'Chorus 1', time: '0:52', rows: [[1, 2, 3, 4], [1, 2, 3, 4]] },
      { name: 'Verse 2', time: '1:13', rows: [[1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]] },
      { name: 'Chorus 2', time: '1:55', rows: [[1, 2, 3, 4], [1, 2, 3, 4]] },
      { name: 'Bridge', time: '2:16', rows: [[1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]] },
      { name: 'Quiet part', time: '2:57', rows: [[1, 2, 3, 4], [1, 2, 3, 4]] },
      { name: 'Last chorus', time: '3:18', rows: [[1, 2, 3, 4], [1, 2, 3, 4]] },
      { name: 'Ending', time: '3:39', bars: 6, rows: [[1, 2, 3, 4], [1]], hold: 'Let the last G ring out to finish.' },
    ],
    help: 'The whole song, start to end: G, B, C and C minor, one chord per bar at 92 BPM, over and over. Fingers 1 to 4 play them in order. The green chip is the chord to play next. Tap any chip to jump there.',
    source: 'Estimate: the four chords, the key of G and the 92 BPM tempo are well known. The section lengths are counted from the song’s lines, so the start times are rough. Check by ear against the song.',
  },
  {
    id: 'pop4',
    title: 'Four-chord pop (I V vi IV) in C',
    key: 0, scale: 'major', tempo: 90, mode: 'chords',
    slots: ['C', 'G', 'Am', 'F'],
    progression: [[1, 2, 3, 4]],
    help: 'The progression behind hundreds of pop songs. Play 1 → 2 → 3 → 4 and repeat.',
  },
  {
    id: 'sad',
    title: 'Sad ballad (vi IV I V) in G',
    key: 7, scale: 'major', tempo: 72, mode: 'chords',
    slots: ['Em', 'C', 'G', 'D'],
    progression: [[1, 2, 3, 4]],
    help: 'A moody loop that works under almost any slow melody.',
  },
  {
    id: 'custom',
    title: 'My own chords…',
    help: 'Type up to 7 chords separated by spaces. Finger 1 plays the first one, and so on.',
  },
];

/**
 * Picking pattern for one bar of sixteenths, as places in the chord shape
 * (0 = lowest string). -1 = the top note. Low note first, then up and down
 * the upper strings, like a picked guitar.
 */
export const PICK_PATTERN = [0, 2, 3, 4, -1, 4, 3, 2, 1, 2, 3, 4, -1, 4, 3, 2];

/** The note to pick on sixteenth `s` of the bar, from a chord's notes (low to high). */
export function pickNote(notes, s) {
  if (!notes?.length) return null;
  const i = PICK_PATTERN[((s % 16) + 16) % 16];
  if (i < 0) return notes[notes.length - 1];
  return notes[Math.min(i, notes.length - 1)];
}

/** A preset's own chord shape for a chord, moved by whole octaves (4 = as written). */
export function presetVoicing(p, chordName, octave = 4) {
  const v = p?.voicings?.[chordName];
  return v ? v.map((n) => n + 12 * (octave - 4)) : null;
}

/** Rows to show and follow for a preset, whether it uses sections or a plain progression. */
export function presetRows(p) {
  if (p.sections) return p.sections.flatMap((sec) => sec.rows);
  return p.progression || null;
}

/** Which section a position in the flattened song falls in. */
export function sectionAt(p, pos) {
  if (!p.sections) return null;
  let i = 0;
  for (let k = 0; k < p.sections.length; k++) {
    const n = p.sections[k].rows.flat().length;
    if (pos < i + n) return { index: k, section: p.sections[k], offset: pos - i, length: n };
    i += n;
  }
  return null;
}

/**
 * The song as a list of bars for playing along with the band.
 * Each bar: { step, chip, section, kind: 'groove' | 'last' | 'hold', fill }.
 * `chip` is the position in presetRows(p).flat() (what the progression chips show).
 * Songs with sections play once from `fromSection`; plain progressions loop.
 * A progression can give `barsEach` (how many bars each chord lasts, in halves).
 * A bar that changes chord halfway has `second: { step, chip }`.
 */
export function songBars(p, fromSection = 0) {
  const bars = [];
  if (p.sections) {
    let chip = 0;
    p.sections.forEach((sec, k) => {
      const flat = sec.rows.flat();
      const isLastSec = k === p.sections.length - 1;
      const start = bars.length;
      flat.forEach((step, j) => {
        const isLastChord = isLastSec && j === flat.length - 1;
        if (k >= fromSection) bars.push({ step, chip, section: k, kind: isLastChord ? 'last' : 'groove', fill: false });
        chip++;
      });
      const extra = (sec.bars ?? flat.length) - flat.length;
      if (k >= fromSection) {
        for (let x = 0; x < extra; x++) bars.push({ step: flat.at(-1), chip: chip - 1, section: k, kind: 'hold', fill: false });
        if (!isLastSec && bars.length > start) bars[bars.length - 1].fill = true;
      }
    });
    return { bars, loop: false };
  }
  const rows = presetRows(p);
  if (!rows) return { bars, loop: true };
  const halves = rows.flat().flatMap((step, chip) => Array(Math.round((p.barsEach?.flat()[chip] ?? 1) * 2)).fill({ step, chip }));
  for (let i = 0; i < halves.length; i += 2) {
    const [a, b] = [halves[i], halves[i + 1]];
    const bar = { ...a, section: null, kind: 'groove', fill: false };
    if (b && b.chip !== a.chip) bar.second = b;
    bars.push(bar);
  }
  return { bars, loop: true };
}

// ---------------------------------------------------------------- right-hand chord shapes
// With "Right hand shapes chords", the right hand's fingers change the chord the
// left hand picks: 2 = first inversion, 3 = add the 7th, 4 = dominant 7.
export const CHORD_SHAPES = {
  inv1: { label: '1st', long: 'First inversion: the 3rd goes to the bottom' },
  sev: { label: '7th', long: 'Adds the 7th, for a softer, jazzier chord' },
  dom7: { label: 'Dom 7', long: 'Dominant 7: bluesy, pulls toward the next chord' },
};

const ROOT_RE = /^[A-G][#b]?/;

/**
 * A chord changed by a right-hand shape. `diatonic7` is the key's own 7th
 * chord for this step (when the chord comes from the key), used for "sev".
 */
export function shapeChord(chord, shape, diatonic7 = null) {
  if (!chord || !shape || !CHORD_SHAPES[shape]) return chord;
  const root = (ROOT_RE.exec(chord.name) || [''])[0];
  const flats = root.includes('b');
  const base = chord.name.split('/')[0];
  const third = chord.intervals.includes(3) && !chord.intervals.includes(4) ? 3 : 4;
  if (shape === 'inv1') {
    const second = [...chord.intervals].sort((a, b) => a - b)[1] ?? 4;
    const thirdPc = (chord.rootPc + second) % 12;
    return { ...chord, name: `${base}/${pcName(thirdPc, flats)}`, bassPc: thirdPc, inversion: 1, roman: chord.roman ? `${chord.roman}⁶` : '' };
  }
  if (shape === 'sev') {
    if (diatonic7) return { ...diatonic7, bassPc: chord.bassPc ?? null };
    if (chord.intervals.some((iv) => iv === 10 || iv === 11)) return chord;
    const dim = chord.intervals.includes(6) && third === 3;
    const add = dim ? 10 : third === 3 ? 10 : 11;
    const suffix = dim ? 'm7b5' : third === 3 ? '7' : 'maj7';
    const name = dim ? `${root}m7b5` : `${base}${suffix}`;
    return { ...chord, name, intervals: [...chord.intervals, add], roman: chord.roman ? `${chord.roman}7` : '' };
  }
  // Dominant 7: major triad with a flat 7, on the same root.
  const roman = chord.roman ? `${chord.roman.replace('°', '').toUpperCase()}7` : '';
  return { ...chord, name: `${root}7`, intervals: [0, 4, 7, 10], bassPc: chord.bassPc ?? null, roman };
}

/** Move the lowest chord tone (not the bass) up an octave, for an inversion. */
export function invertVoicing(notes, hasBass) {
  const out = [...notes];
  const start = hasBass ? 1 : 0;
  if (out.length - start < 2) return out;
  const low = out.splice(start, 1)[0];
  let n = low + 12;
  while (out.includes(n)) n += 12;
  out.push(n);
  return out.sort((a, b) => a - b);
}
