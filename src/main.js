import { SoundEngine, SOUND_PRESETS, DEFAULT_SOUND, INSTRUMENTS, Tone } from './audio.js';
import { INSTRUMENT_LIST, FAMILIES, instrumentSound } from './instruments.js';
import { HandTracker } from './hands.js';
import { decideStep } from './fingers.js';
import { Stage, STEP_COLORS } from './stage.js';
import { Recorder, Looper } from './recorder.js';
import { Band } from './band.js';
import {
  KEY_ROOTS, SCALES, presetRows, sectionAt, songBars, noteForStep, diatonicChord, parseChord, voiceChord, usesFlats, pcName, pickNote, guitarHit, presetVoicing, soloNotes, soloMatch, lineEvents, shapeChord, invertVoicing, CHORD_SHAPES,
} from './music.js';
import { ALL_PRESETS, SONGS, searchPresets } from './songs.js';
import { BEATS, PARTS, DEFAULT_TRACKS, newTrack, snap16, stateAt, eventsIn, mergeTake, mergeVib, filledBars, TrackVoice } from './studio.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ---------------------------------------------------------------- settings
const SAVE_KEY = 'fingerkeys:v1';
const defaults = {
  mode: 'notes', song: 'scale', custom: 'Am F C G', rootPc: 0, scaleId: 'major', octave: 4,
  bass: true, sevenths: false, strum: 0.15, hands: 'two', swap: false, instrument: 'piano', handVib: true, vibSense: 0.5, camId: '', camFlips: {}, lite: false, heightVol: false, tiltTone: true,
  sound: { ...DEFAULT_SOUND }, soundPreset: 'grand', recKind: 'video', voice: true, mic: 0.5, snap: true,
  tempo: 80, click: false, chordStyle: 'hold', bandOn: true, melodyOn: true, paPart: 'chords', soloGuide: true, bandVol: 0.6, practice: 1, buildGuide: true, guide: true,
};
let S = { ...defaults };
try {
  const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
  if (saved) S = { ...defaults, ...saved, sound: { ...DEFAULT_SOUND, ...(saved.sound || {}) } };
} catch { /* ignore */ }
const save = () => localStorage.setItem(SAVE_KEY, JSON.stringify(S));
let settingsVer = 0;

// ---------------------------------------------------------------- engine parts
const engine = new SoundEngine();
engine.sound = { ...S.sound };
engine.tempo = S.tempo;
const video = $('#video');
const canvas = $('#canvas');
const stage = new Stage(canvas, video);
const tracker = new HandTracker(video);
tracker.swap = S.swap;
tracker.lite = S.lite;
tracker.wobble.play.sensitivity = S.vibSense;
tracker.wobble.pick.sensitivity = S.vibSense;
stage.lite = S.lite;
const recorder = new Recorder(engine, canvas);
const looper = new Looper(engine);
const band = new Band(engine);
band.volume = S.bandVol;
band.on = S.bandOn;

let started = false;
let camOn = false;
let modelReady = false;
let loadingMsg = '';

// Start fetching the heavy files right away, before anyone presses Start.
const modelPromise = tracker.loadModel().then(() => { modelReady = true; }).catch((e) => { console.error(e); throw e; });
modelPromise.catch(() => {});
const pianoPromise = INSTRUMENTS.piano.load();
pianoPromise.catch(() => {});

// ---------------------------------------------------------------- what each step plays
const presetById = new Map(ALL_PRESETS.map((p) => [p.id, p]));
function songPreset() { return presetById.get(S.song) || ALL_PRESETS[0]; }

function customChords() {
  const words = S.custom.split(/[\s,|]+/).filter(Boolean).slice(0, 7);
  const parsed = words.map((w) => ({ w, c: parseChord(w) }));
  return { chords: parsed.map((p) => p.c).filter(Boolean), bad: parsed.filter((p) => !p.c).map((p) => p.w) };
}

/** Chord list for the current chord set, or null for "chords of the key". */
function slotChords() {
  const p = songPreset();
  if (p.slots) return p.slots.map(parseChord);
  if (p.id === 'custom') return customChords().chords;
  return null;
}

function chordForStep(step) {
  const slots = slotChords();
  if (slots) return slots[step - 1] || null;
  return diatonicChord(step, { rootPc: S.rootPc, scaleId: S.scaleId, sevenths: S.sevenths });
}

function describeStep(step, octShift = 0, modeOverride = null, shape = null) {
  if (!step) return null;
  const mode = modeOverride || liveMode();
  const flats = usesFlats(S.rootPc, SCALES[S.scaleId].family);
  const color = STEP_COLORS[(step - 1) % 7];
  if (mode === 'drums') {
    const beat = BEATS[step - 1];
    return beat ? { notes: [], drum: step, label: beat.name, sub: beat.sub, color } : null;
  }
  if (mode === 'bass') {
    const chord = chordForStep(step);
    if (!chord) return null;
    const midi = Band.bassMidi(chord) + 12 * octShift;
    return { notes: [midi], label: pcName(midi, flats), sub: `bass of ${chord.name}`, color };
  }
  if (mode === 'chords') {
    const slots = slotChords();
    let chord;
    if (slots) {
      chord = slots[step - 1];
      if (!chord) return null;
    } else {
      chord = diatonicChord(step, { rootPc: S.rootPc, scaleId: S.scaleId, sevenths: S.sevenths });
    }
    if (shape) {
      const own7 = slots ? null : diatonicChord(step, { rootPc: S.rootPc, scaleId: S.scaleId, sevenths: true });
      const plain = chord;
      chord = shapeChord(chord, shape, own7);
      let notes;
      if (shape === 'inv1') {
        // Same chord with its 3rd at the bottom: the song's own shape if it has one, turned over.
        const own = presetVoicing(songPreset(), plain.name, S.octave + octShift);
        notes = own ? invertVoicing(own, false) : invertVoicing(voiceChord({ ...plain, bassPc: null }, { octave: S.octave + octShift, bass: false }), false);
        if (S.bass) {
          let b = chord.bassPc;
          while (b < notes[0] - 12) b += 12;
          while (b >= notes[0]) b -= 12;
          notes = [b, ...notes];
        }
      } else notes = voiceChord(chord, { octave: S.octave + octShift, bass: S.bass });
      return { notes, label: chord.name, sub: chord.roman || CHORD_SHAPES[shape].label, color, shape };
    }
    return {
      notes: presetVoicing(songPreset(), chord.name, S.octave + octShift) || voiceChord(chord, { octave: S.octave + octShift, bass: S.bass }),
      label: chord.name,
      sub: chord.roman || `finger ${step}`,
      color,
    };
  }
  const scale = SCALES[S.scaleId];
  const solo = soloOn();
  const { midi: plain, degreeIndex, octaveUp } = noteForStep(step, { rootPc: S.rootPc, scaleId: S.scaleId, octave: S.octave + octShift - (solo ? 1 : 0) });
  // In a solo the app finds the octave (and the bent notes): you only show the finger.
  const due = solo ? soloDue(step) : null;
  const midi = due ? due.midi + 12 * (S.octave - 4) : plain;
  const roman = scale.steps.length === 7 ? ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][degreeIndex] : `note ${degreeIndex + 1}`;
  return { notes: [midi], label: pcName(midi, flats), sub: roman + (octaveUp ? ' ↑' : ''), color };
}

// ---------------------------------------------------------------- playing
let current = { key: null, notes: [], step: 0, desc: null };
let songPos = 0;
let PA = null; // play along with the band: { bars, loop, bar, beat, tick, id, hits }
let manual = null; // { step, oct } from keyboard or pads
// Build the song: tracks for the current song, which one is armed, sounds for playback.
let B = { active: false, song: null, tracks: [], armedId: null, voices: new Map(), players: [], audio: new Map(), liveDrum: 0, bus: null, room: null };
const sounding = () => current.notes.length > 0 || !!current.drum;

function strumMs() { return liveMode() === 'chords' ? Math.round(S.strum * 120) : 0; }

function setPlaying(step, octShift, gain, shape = null) {
  const key = step ? `${step}|${octShift}|${shape || ''}|${settingsVer}` : null;
  if (key === current.key) return;
  stopPicking();
  if (current.notes.length) {
    engine.noteOff(current.notes);
    looper.capture('off', current.notes);
  }
  B.liveDrum = 0;
  if (!step || !engine.ready) {
    if (sounding()) buildCapture(null);
    current = { key: null, notes: [], step: 0, desc: null };
    renderPadStates();
    return;
  }
  const d = describeStep(step, octShift, null, shape);
  if (!d) {
    if (sounding()) buildCapture(null);
    current = { key, notes: [], step, desc: null };
    renderPadStates();
    return;
  }
  if (d.drum) {
    B.liveDrum = d.drum;
    current = { key, notes: [], step, desc: d, drum: d.drum };
    buildCapture(d.drum);
    advanceSong(step);
    renderPadStates();
    return;
  }
  buildCapture(d.notes);
  const opts = { strumMs: strumMs(), gain: soloOn() ? gain * 1.6 : gain };
  if (picking()) startPicking(d, gain, octShift);
  else engine.noteOn(d.notes, opts);
  looper.capture('on', d.notes, opts);
  current = { key, notes: d.notes, step, desc: d };
  advanceSong(step);
  renderPadStates();
}

// ---------------------------------------------------------------- picked and strummed chords
// A held chord is played like a guitar on the sixteenth-note grid, in time with
// the band: one note at a time ("pick") or in the song's strum ("strum").
let pick = null; // { notes, chord, section, gain, id, clock, first, ringing }

function picking() { return liveMode() === 'chords' && S.chordStyle !== 'hold'; }

/** The part of the song being played, if the song has parts. */
function playingSection(run) {
  const p = songPreset();
  if (PA && PA.bar >= 0) return p.sections?.[PA.bars[PA.bar].section] ?? null;
  return run.section;
}

/** A part can have its own tempo (a slower ending, say). */
function sectionTempo(sec) { return sec?.tempo ?? S.tempo; }

function pickOne(run, s, time) {
  if (!engine.live?.loaded) return;
  const h = guitarHit(S.chordStyle, songPreset(), playingSection(run), run.chord, run.notes, s, run.octave);
  if (!h) return;
  h.notes.forEach((n, i) => {
    const name = Tone.Frequency(n, 'midi').toNote();
    const t = time + (i * h.spread) / 1000;
    if (run.ringing.has(name)) engine.live.triggerRelease(name, t);
    engine.live.triggerAttack(name, t, engine.velocity(run.gain * h.gain * (h.gains?.[i] ?? 1)));
    if (h.ring) engine.live.triggerRelease(name, t + Tone.Time('16n').toSeconds() * h.ring);
    else run.ringing.add(name);
  });
}

function startPicking(d, gain, octShift) {
  const tr = Tone.getTransport();
  const run = {
    notes: d.notes, chord: d.label, octave: S.octave + octShift, gain, id: null, clock: null, first: Tone.now(), ringing: new Set(),
    section: sectionAt(songPreset(), songPos)?.section ?? null,
  };
  pick = run;
  // The first note or strum sounds right away, so the chord answers your hand at once.
  pickOne(run, 0, run.first);
  const step = () => Tone.Time('16n').toSeconds();
  if (tr.state === 'started') {
    const ppq = tr.PPQ / 4;
    const start = Math.ceil((tr.ticks + 1) / ppq) * ppq;
    run.id = tr.scheduleRepeat((time) => {
      if (pick !== run) return;
      if (time - run.first < step() * 0.6) return; // too close to the first note
      const s = Math.round(tr.getTicksAtTime(time) / ppq);
      pickOne(run, s, time);
    }, '16n', `${start}i`);
  } else {
    let s = 1;
    const tempo = sectionTempo(run.section);
    run.clock = new Tone.Clock((time) => {
      if (pick !== run) return;
      pickOne(run, s++, time);
    }, (tempo * 4) / 60);
    run.clock.start(run.first + 60 / (tempo * 4));
  }
}

function stopPicking() {
  if (!pick) return;
  const run = pick;
  pick = null;
  if (run.id != null) Tone.getTransport().clear(run.id);
  if (run.clock) { run.clock.stop(); run.clock.dispose(); }
  for (const name of run.ringing) engine.live?.triggerRelease(name, Tone.now());
}

function songFlow() {
  const p = songPreset();
  if (!['chords', 'bass'].includes(liveMode())) return null;
  const rows = presetRows(p);
  return rows ? rows.flat() : null;
}

function advanceSong(step) {
  if (PA?.solo) { const n = soloDue(step); if (n) PA.hits.add(n.i); return; }
  if (PA) { if (playAlongNow()?.step === step) PA.hits.add(playAlongSlot()); return; }
  const flat = songFlow();
  if (!flat) return;
  if (flat[songPos % flat.length] === step) {
    songPos = (songPos + 1) % flat.length;
    renderProgression();
  }
}

function nextSongStep() {
  if (PA?.solo) return PA.solo.due?.step || 0;
  const flat = songFlow();
  return flat ? flat[songPos % flat.length] : 0;
}

function sectionText() {
  const sec = sectionAt(songPreset(), songPos);
  if (!sec) return '';
  const atEnd = sec.index === songPreset().sections.length - 1 && sec.offset === sec.length - 1;
  return ` · ${sec.section.name}${atEnd && sec.section.hold ? ', last chord' : ''}`;
}

// Called every camera frame.
let liveVib = { depth: 0, rate: 5.5 };
let tiltSmooth = 0;
tracker.onUpdate = (r) => {
  if (manual) return;
  const { step, octave, shape } = decideStep(r.pick, r.play, S.hands);
  let gain = 1;
  const soundY = S.hands === 'two' ? r.playY : r.pickHand ? r.pickHand.y : null;
  if (S.heightVol && soundY != null) gain = Math.max(0.3, Math.min(1.15, 1.3 - soundY * 1.1));
  setPlaying(step, octave, gain, liveMode() === 'chords' ? shape : null);

  const h = S.hands === 'two' ? r.playHand : r.pickHand;
  let t = 0;
  if (S.tiltTone && h) {
    const deg = h.roll;
    const dz = 8;
    const adj = Math.abs(deg) < dz ? 0 : deg - Math.sign(deg) * dz;
    t = Math.max(-1, Math.min(1, adj / 40));
  }
  tiltSmooth += (t - tiltSmooth) * 0.25;
  const wob = S.hands === 'two' ? r.playWob : r.pickWob;
  const vd = S.handVib && wob ? wob.depth : 0;
  if (Math.abs(vd - (engine.handVib?.depth ?? 0)) > 0.02 || (vd > 0 && Math.abs(wob.rate - engine.handVib.rate) > 0.3)) engine.setHandVibrato(vd, wob ? wob.rate : 5.5);
  liveVib = { depth: vd, rate: wob ? wob.rate : 5.5 };
  if (sounding()) buildCaptureVib(vd, liveVib.rate);
  if (Math.abs(tiltSmooth - (engine.tilt || 0)) > 0.02) engine.setTilt(tiltSmooth);
};

// ---------------------------------------------------------------- pads under the stage
const FINGER_LABELS = ['1 ☝️', '2 ✌️', '3', '4', '5 🖐️', '6 🤘', '7 🤟'];

const FINGER_ICONS = ['☝️', '✌️', '<i>3</i>', '<i>4</i>', '🖐️', '🤘', '🤟'];

// The left-hand guide on the video: one row per finger count, 7 at the top
// like a scale going up. Rows can be pressed to play without a camera.
function renderPads() {
  lastPadKey = '';
  const wrap = $('#pads');
  wrap.innerHTML = '';
  for (let step = 7; step >= 1; step--) {
    const d = describeStep(step);
    const el = document.createElement('div');
    el.className = 'pad' + (d ? '' : ' empty');
    el.dataset.step = step;
    el.style.setProperty('--c', STEP_COLORS[step - 1]);
    el.title = `${step} finger${step > 1 ? 's' : ''}`;
    el.innerHTML = `<span class="nm">${d ? d.label : '–'}</span><span class="rn">${d ? d.sub : ''}</span><span class="fing">${FINGER_ICONS[step - 1]}</span>`;
    if (d) {
      const down = (e) => {
        e.preventDefault();
        el.setPointerCapture?.(e.pointerId);
        manual = { step, oct: e.shiftKey ? 1 : 0 };
        setPlaying(step, manual.oct, 1);
      };
      const up = () => {
        if (manual?.step === step) { manual = null; setPlaying(0, 0, 1); }
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
    wrap.appendChild(el);
  }
  renderPadStates();
}

// The right-hand guide changes with how the right hand is used.
const RIGHT_GUIDES = {
  two: [[0, '✊', 'Quiet'], [1, '☝️', 'Play'], [2, '✌️', 'Octave up'], [3, '<i>3</i>', 'Octave down']],
  shape: [[1, '☝️', 'Root'], [2, '✌️', CHORD_SHAPES.inv1.label], [3, '<i>3</i>', CHORD_SHAPES.sev.label], [4, '<i>4</i>', CHORD_SHAPES.dom7.label], [5, '🖐️', 'Octave up']],
  one: [[0, '✊', 'Quiet'], [1, '☝️', 'Fingers pick and play']],
};
function renderRightGuide() {
  lastPadKey = '';
  const rows = RIGHT_GUIDES[S.hands] || RIGHT_GUIDES.two;
  const chords = S.mode === 'chords';
  $('#playGuide').innerHTML = rows.map(([g, icon, word]) => {
    const off = S.hands === 'shape' && !chords && g >= 2 && g <= 4;
    return `<span data-g="${g}" class="${off ? 'off' : ''}" title="${off ? 'Works in Chords mode' : ''}"><b>${icon}</b>${word}</span>`;
  }).join('');
  $('#rightTitle').textContent = S.hands === 'one' ? 'One hand' : S.swap ? 'Left hand' : 'Right hand';
  $('#leftTitle').textContent = S.hands === 'one' ? 'Fingers' : S.swap ? 'Right hand' : 'Left hand';
  $$('#handHudSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.hands));
}

let lastPadKey = '';
function renderPadStates() {
  const picked = manual ? manual.step : tracker.latest.pick;
  const next = nextSongStep();
  const play = tracker.latest.play;
  // Only touch the page when something shown actually changed.
  const key = `${current.step}|${sounding()}|${picked}|${next}|${play}|${camOn}|${current.desc?.label}`;
  if (key === lastPadKey) return;
  lastPadKey = key;
  $$('#pads .pad').forEach((el) => {
    const s = Number(el.dataset.step);
    const on = current.step === s && sounding();
    el.classList.toggle('on', on);
    el.classList.toggle('picked', picked === s);
    el.classList.toggle('next', next === s && current.step !== s);
    // A right-hand shape renames the chord while it sounds (C becomes C/E or C7).
    const nm = el.querySelector('.nm');
    if (!nm.dataset.base) nm.dataset.base = nm.textContent;
    const want = on && current.desc?.shape ? current.desc.label : nm.dataset.base;
    if (nm.textContent !== want) nm.textContent = want;
  });
  $$('#playGuide span').forEach((el) => {
    const g = Number(el.dataset.g);
    let on;
    if (S.hands === 'shape') on = g === 1 ? play != null && play <= 1 : play === g;
    else on = play === g || (g === 1 && play >= 4);
    el.classList.toggle('on', camOn && on);
  });
}

// ---------------------------------------------------------------- hint above the stage
function hintText() {
  if (!started || PA) return '';
  if (loadingMsg) return loadingMsg;
  const pickSide = S.swap ? 'right' : 'left';
  const playSide = S.swap ? 'left' : 'right';
  const next = nextSongStep();
  const nextTxt = next ? ` · next: <b>${FINGER_LABELS[next - 1].split(' ')[0]}</b> (${describeStep(next)?.label})${sectionText()}` : '';
  if (sounding()) {
    const stopTxt = S.hands === 'two' ? ` · make a fist with your ${playSide} hand to stop` : S.hands === 'shape' && S.mode === 'chords' ? ` · ${playSide} hand: 2, 3 or 4 fingers change the chord` : '';
    return `Playing <b>${current.desc.label}</b>${nextTxt || (!manual ? stopTxt : '')}`;
  }
  if (!camOn) return `Hold keys <b>1–7</b> or press the notes on the left to play${nextTxt}`;
  if (!modelReady) return 'Loading hand tracking…';
  const r = tracker.latest;
  const pickH = r.pickHand;
  const playH = r.playHand;
  if (!pickH && !playH) return 'Hold your hands up so the camera can see them';
  if (S.hands === 'one') {
    if (!r.pick) return 'Raise 1 to 5 fingers to play';
  } else if (S.hands === 'shape') {
    if (!pickH) return `Raise fingers on your <b>${pickSide} hand</b> to play`;
    if (!r.pick) return `Raise fingers on your ${pickSide} hand to play. Your ${playSide} hand changes the chord`;
  } else {
    if (pickH && !playH) return `Now raise <b>one finger</b> on your ${playSide} hand to play`;
    if (!pickH && playH) return `Raise fingers on your <b>${pickSide} hand</b> to choose what to play`;
    if (!r.pick) return `Your ${pickSide} hand is a fist. Raise fingers to choose`;
    const d = describeStep(r.pick);
    if (!d) return `Nothing is set for ${r.pick} fingers in this chord set`;
    if (!r.play) return `Ready: <b>${d.label}</b>. Raise one ${playSide} finger to play it${nextTxt}`;
  }
  return '';
}

let lastHint = null;
function renderHint() {
  const t = hintText();
  if (t === lastHint) return;
  lastHint = t;
  const el = $('#hintPill');
  el.hidden = !t;
  el.innerHTML = t;
}

// ---------------------------------------------------------------- side panel controls
function seg(id, key, onChange) {
  const el = $(id);
  const paint = () => el.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === S[key]));
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    S[key] = b.dataset.v;
    paint();
    save();
    onChange?.();
  });
  paint();
  return paint;
}

const SLIDERS = {
  strum: { label: 'Strum', ends: ['All at once', 'Spread like a harp'], hint: 'Plays the chord’s notes one after another, low to high.', get: () => S.strum, set: (v) => { S.strum = v; } },
  volume: { label: 'Volume', ends: ['Quiet', 'Loud'], hint: 'How loud everything is.', sound: true },
  brightness: { label: 'Brightness', ends: ['Dark, soft', 'Bright, sharp'], hint: 'Dark sounds mellow and warm. Bright cuts through, like a pop record.', sound: true },
  room: { label: 'Room', ends: ['Small and dry', 'Huge hall'], hint: 'How big the space sounds. More room makes notes blend and float (this is called reverb).', sound: true },
  ring: { label: 'Let notes ring', ends: ['Short', 'Long, like the pedal'], hint: 'How long notes keep sounding after you stop playing them.', sound: true },
  touch: { label: 'Touch', ends: ['Soft press', 'Hard hit'], hint: 'How hard the keys are struck. Harder is louder and punchier.', sound: true },
  attack: { label: 'Attack', ends: ['Sharp hit', 'Slow swell'], hint: 'How notes start. Slow swells sound bowed or breathed, like a violin or a flute.', sound: true },
  drive: { label: 'Drive', ends: ['Clean', 'Distorted amp'], hint: 'Pushes the sound through a guitar amp. Turn it up for rock and metal.', sound: true },
  vibrato: { label: 'Steady vibrato', ends: ['None', 'Lots'], hint: 'A gentle pitch wobble on every note. Waving your hand adds more on top.', sound: true },
  vibSense: { label: 'Wave sensitivity', ends: ['Big waves only', 'Small shakes count'], hint: 'How much you need to shake your hand to get vibrato.', get: () => S.vibSense, set: (v) => { S.vibSense = v; tracker.wobble.play.sensitivity = v; tracker.wobble.pick.sensitivity = v; } },
  echo: { label: 'Echo', ends: ['None', 'Lots'], hint: 'Repeats each note after it plays, like singing in a canyon (this is called delay).', sound: true },
  echoRepeats: { label: 'Echo repeats', ends: ['One bounce', 'Many bounces'], hint: 'How many times the echo comes back. Needs some Echo turned up to hear it.', sound: true },
  shimmer: { label: 'Shimmer', ends: ['Steady', 'Wobbly'], hint: 'A gentle wobble, like an old cassette or a dreamy keyboard (this is called chorus).', sound: true },
  warmth: { label: 'Grit', ends: ['Clean', 'Fuzzy'], hint: 'Adds a fuzzy, worn edge. A little goes a long way.', sound: true },
  body: { label: 'Low end', ends: ['Thin', 'Full and deep'], hint: 'Turns the bass part of the sound down or up.', sound: true },
  mic: { label: 'Voice level', ends: ['Quieter', 'Louder'], hint: 'How loud your voice is in the recording, compared with the piano.', get: () => S.mic, set: (v) => { S.mic = v; recorder.setMicLevel(v * 2); } },
  bandVol: { label: 'Band volume', ends: ['Quiet', 'Loud'], hint: 'How loud the drums and bass are, compared with your piano.', get: () => S.bandVol, set: (v) => { S.bandVol = v; band.setVolume(v); } },
  tempo: { label: 'Speed', ends: ['Slow', 'Fast'], hint: 'Beats per minute. Picking a song sets this for you.', min: 40, max: 160, step: 1, fmt: (v) => `${v} BPM`, get: () => S.tempo, set: (v) => { S.tempo = v; engine.setTempo(v); } },
};

const sliderPainters = [];
function buildSliders() {
  $$('.field.slider').forEach((wrap) => {
    const k = wrap.dataset.k;
    const def = SLIDERS[k];
    const id = 'sl-' + k + '-' + Math.random().toString(36).slice(2, 6);
    const min = def.min ?? 0;
    const max = def.max ?? 1;
    const step = def.step ?? 0.01;
    wrap.innerHTML = `<div class="top-row"><label for="${id}">${def.label}</label><span class="val"></span></div>
      <input type="range" id="${id}" min="${min}" max="${max}" step="${step}" />
      <div class="ends"><span>${def.ends[0]}</span><span>${def.ends[1]}</span></div>
      <p class="hint">${def.hint}</p>`;
    const input = wrap.querySelector('input');
    const val = wrap.querySelector('.val');
    const get = () => (def.sound ? S.sound[k] : def.get());
    const paint = () => {
      const v = get();
      input.value = v;
      val.textContent = def.fmt ? def.fmt(v) : `${Math.round(v * 100)}%`;
    };
    input.addEventListener('input', () => {
      const v = Number(input.value);
      if (def.sound) {
        S.sound[k] = v;
        engine.setSound({ [k]: v });
        S.soundPreset = null;
        paintPresets();
      } else def.set(v);
      paint();
      save();
    });
    paint();
    sliderPainters.push(paint);
  });
}

function paintPresets() {
  $$('#presets button').forEach((b) => b.classList.toggle('on', b.dataset.id === S.soundPreset));
}

function applySoundPreset(id, quiet) {
  const p = SOUND_PRESETS[id];
  if (!p) return;
  const { label, hint, ...vals } = p;
  vals.volume = S.sound.volume; // keep the listener's volume
  // Keep how the chosen instrument plays (attack, drive, vibrato).
  vals.attack = S.sound.attack ?? 0;
  vals.drive = S.sound.drive ?? 0;
  vals.vibrato = S.sound.vibrato ?? 0;
  S.sound = { ...vals };
  S.soundPreset = id;
  engine.setSound(S.sound);
  sliderPainters.forEach((f) => f());
  $('#echoSpeedSel').value = S.sound.echoSpeed;
  paintPresets();
  save();
  if (!quiet) toast(`Sound: ${label}`);
}

function buildPresets() {
  const wrap = $('#presets');
  for (const [id, p] of Object.entries(SOUND_PRESETS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = id;
    b.innerHTML = `<b>${p.label}</b><span>${p.hint}</span>`;
    b.addEventListener('click', () => applySoundPreset(id));
    wrap.appendChild(b);
  }
  paintPresets();
}

function musicChanged() {
  settingsVer++;
  save();
  renderPads();
  renderProgression();
  paintPlayPanel();
}

function paintPlayPanel() {
  const chords = S.mode === 'chords';
  $$('.chord-only').forEach((el) => { el.hidden = !chords; });
  $('#modeHint').textContent = chords
    ? 'Each finger count plays a full chord (several notes at once). Great for backing your singing.'
    : 'Each finger count plays one note. Good for melodies and picking out tunes.';
  const p = songPreset();
  $('#songHint').textContent = p.help;
  $('#customChords').hidden = p.id !== 'custom';
  $('#songSource').hidden = !p.source;
  $('#songSource').textContent = p.source || '';
  paintPlayAlong();
  $('#seventhField').hidden = !!slotChords();
  if (p.id === 'custom') {
    const { bad } = customChords();
    $('#customErr').hidden = !bad.length;
    $('#customErr').textContent = bad.length ? `I couldn’t read: ${bad.join(', ')}. Try names like Am, F#m7, Bb or Csus4.` : '';
  } else $('#customErr').hidden = true;
  if (chords && slotChords() && SCALES[S.scaleId] && p.id === 'custom') { /* key only matters for notes mode here */ }
  $('#keySel').value = String(S.rootPc);
  $('#scaleSel').value = S.scaleId;
  $('#songNow').textContent = p.title;
  $$('#songList button').forEach((b) => {
    const on = b.dataset.id === p.id;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
  });
  $('#octVal').textContent = S.octave;
  $('#bassChk').checked = S.bass;
  $('#seventhChk').checked = S.sevenths;
  $('#handHint').textContent = S.hands === 'two'
    ? 'Like the first video: one hand picks, the other starts and stops the sound.'
    : S.hands === 'shape'
      ? 'Like the second video: your left hand picks and plays by itself. In Chords mode your right hand changes the chord: 2 fingers turns it over (1st inversion), 3 adds the 7th, 4 makes it a dominant 7, and an open hand goes an octave up.'
      : 'Just one hand: raise fingers and it plays right away. Make a fist to stop. 🤘 and 🤟 still work.';
  renderRightGuide();
  paintHud();
}

function keyLabel(p) { return `${pcName(p.key, usesFlats(p.key, SCALES[p.scale].family))} ${p.scale}`; }

function renderSongList() {
  const q = $('#songSearch').value.trim();
  const found = searchPresets(q);
  $('#songCount').textContent = !q ? `${SONGS.length} songs. Latin or Cyrillic spelling both work.`
    : found.length ? `${found.length} found` : 'No match. Try fewer letters or the artist’s name.';
  const list = $('#songList');
  list.hidden = !found.length;
  list.replaceChildren(...found.map((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.id = p.id;
    b.classList.toggle('on', p.id === songPreset().id);
    b.setAttribute('aria-pressed', p.id === songPreset().id);
    const title = document.createElement('b');
    title.textContent = p.name || p.title;
    const info = document.createElement('span');
    info.textContent = [p.artist, p.key != null && keyLabel(p), p.tempo && `${p.tempo} BPM`].filter(Boolean).join(' · ');
    b.append(title, info);
    if (p.estimate) {
      const tag = document.createElement('i');
      tag.className = p.estimate;
      tag.textContent = p.estimate === 'rough' ? 'rough estimate' : 'estimate';
      b.append(tag);
    }
    return b;
  }));
  list.scrollTop = 0;
}

let lastSectionShown = -1;
function renderProgression() {
  const p = songPreset();
  const box = $('#progression');
  const rows = presetRows(p);
  if (!rows || S.mode !== 'chords') {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const slots = slotChords();
  // While playing through a song only the highlighted chip moves, so update
  // its classes instead of rebuilding the whole list every bar.
  const buildKey = `${p.id}|${S.mode}|${(slots || []).map((c) => c?.name).join(",")}|${rows.length}`;
  if (buildKey === renderProgression.key && box.firstChild) {
    box.querySelectorAll('.chip').forEach((el) => {
      const pos = Number(el.dataset.pos);
      el.classList.toggle('now', pos === songPos);
      el.classList.toggle('done', pos < songPos && !!p.sections);
    });
    if (p.sections) markSection(p, box);
    return;
  }
  renderProgression.key = buildKey;
  let i = 0;
  const chip = (s) => {
    const html = `<button type="button" class="chip ${i === songPos ? 'now' : ''}${i < songPos && p.sections ? ' done' : ''}" data-pos="${i}"><small>${s}</small>${slots[s - 1]?.name || '?'}</button>`;
    i++;
    return html;
  };
  const rowHtml = (row) => `<div class="prog-row">${row.map(chip).join('<span class="arrow">→</span>')}</div>`;
  if (p.sections) {
    const cur = sectionAt(p, songPos);
    box.innerHTML = p.sections.map((sec, k) => {
      const bars = sec.bars ?? sec.rows.flat().length;
      return `<div class="prog-sec ${cur && cur.index === k ? 'on' : ''}">
        <div class="sec-head"><b>${sec.name}</b><span>${sec.time} · ${bars} bars</span></div>
        ${sec.rows.map(rowHtml).join('')}
        ${sec.hold ? `<p class="hint">${sec.hold}</p>` : ''}
      </div>`;
    }).join('') + `<button type="button" class="ghost small" id="songRestart">Back to the start</button>`;
    markSection(p, box);
  } else {
    box.innerHTML = rows.map(rowHtml).join('');
  }
}

function markSection(p, box) {
  const cur = sectionAt(p, songPos);
  box.querySelectorAll('.prog-sec').forEach((el, k) => el.classList.toggle('on', !!cur && cur.index === k));
  {
    // Keep the part you're in visible while you play through the song.
    // Scrolls only the side panel, never the whole page.
    if (cur && cur.index !== lastSectionShown) {
      const first = lastSectionShown === -1;
      lastSectionShown = cur.index;
      const sec = box.querySelector('.prog-sec.on');
      const pane = box.closest('.tabpane');
      if (!first && sec && pane && pane.scrollHeight > pane.clientHeight) {
        const top = sec.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - 12;
        pane.scrollTo({ top, behavior: 'smooth' });
      }
    }
  }
}

function applySong(id) {
  stopPlayAlong(true);
  const before = songPreset();
  S.song = id;
  S.songSetup = setupKey(id);
  S.paPart = 'chords';
  songPos = 0;
  const p = songPreset();
  const changes = [];
  if (p.key != null) {
    S.rootPc = p.key;
    S.scaleId = p.scale;
    changes.push(keyLabel(p));
  }
  if (p.mode) { S.mode = p.mode; changes.push(p.mode); }
  if (p.tempo) { S.tempo = p.tempo; engine.setTempo(p.tempo); changes.push(`${p.tempo} BPM`); sliderPainters.forEach((f) => f()); }
  if (p.id === 'custom' && S.mode !== 'chords') { S.mode = 'chords'; }
  if (p.instrument && S.instrument !== p.instrument) { pickInstrument(p.instrument, true); changes.push(INSTRUMENTS[p.instrument].name); }
  if (p.sound) { applySoundPreset(p.sound, true); changes.push(SOUND_PRESETS[p.sound].label + ' sound'); }
  // A song's own way of playing chords goes away again with the song.
  const style = p.chordStyle || (before?.chordStyle ? 'hold' : null);
  if (style && S.chordStyle !== style) {
    S.chordStyle = style;
    paintChordStyle();
    changes.push({ pick: 'chords picked like a guitar', strum: 'chords strummed like a guitar', hold: 'chords held' }[style]);
  }
  paintMode();
  musicChanged();
  loadBuild();
  renderBuild();
  if (changes.length) toast(`Set up for ${p.title}: ${changes.join(', ')}`);
}

let paintMode = () => {};
let paintChordStyle = () => {};
let paintHands = () => {};
let paintRecKind = () => {};

function buildPanel() {
  // Tabs
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('on', x === t));
    $$('.tabpane').forEach((p) => p.classList.toggle('on', p.dataset.pane === t.dataset.tab));
    setBuildActive(t.dataset.tab === 'build');
  }));
  buildBuildPanel();

  paintMode = seg('#modeSeg', 'mode', musicChanged);
  paintChordStyle = seg('#chordStyleSeg', 'chordStyle', musicChanged);
  paintHands = seg('#handSeg', 'hands', () => { settingsVer++; save(); paintPlayPanel(); });
  buildHud();
  paintRecKind = seg('#recKindSeg', 'recKind');

  const search = $('#songSearch');
  search.addEventListener('input', renderSongList);
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !search.value.trim()) return;
    const first = $('#songList button');
    if (first) applySong(first.dataset.id);
  });
  $('#songList').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) applySong(b.dataset.id);
  });
  renderSongList();
  const custom = $('#customChords');
  custom.value = S.custom;
  custom.addEventListener('input', () => { S.custom = custom.value; musicChanged(); });

  $('#keySel').innerHTML = KEY_ROOTS.map((k) => `<option value="${k.pc}">${k.name}</option>`).join('');
  $('#keySel').addEventListener('change', (e) => { S.rootPc = Number(e.target.value); musicChanged(); });
  $('#scaleSel').innerHTML = Object.entries(SCALES).map(([id, s]) => `<option value="${id}">${s.label}</option>`).join('');
  $('#scaleSel').addEventListener('change', (e) => { S.scaleId = e.target.value; musicChanged(); });

  $('#progression').addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.id === 'songRestart') songPos = 0;
    else if (t.dataset.pos != null) songPos = Number(t.dataset.pos);
    else return;
    renderProgression();
    lastHint = null;
  });
  $('#playAlongBtn').addEventListener('click', () => { if (PA) stopPlayAlong(false); else startPlayAlong(); });
  $('#speedSel').addEventListener('change', (e) => {
    S.practice = Number(e.target.value);
    save();
    if (PA && !PA.build) Tone.getTransport().bpm.value = sectionTempo(songPreset().sections?.[PA.bars[Math.max(0, PA.bar)].section]) * S.practice;
  });
  $('#bandChk').addEventListener('change', (e) => { S.bandOn = e.target.checked; band.setOn(S.bandOn); $('#melodyChk').disabled = $('#soloGuideChk').disabled = !S.bandOn; save(); });
  $('#soloGuideChk').addEventListener('change', (e) => { S.soloGuide = e.target.checked; save(); });
  $('#paPartSeg').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (!v || v === S.paPart) return;
    stopPlayAlong(true);
    S.paPart = v;
    musicChanged();
  });
  $('#melodyChk').addEventListener('change', (e) => { S.melodyOn = e.target.checked; save(); });
  $('#octDown').addEventListener('click', () => shiftOctave(-1));
  $('#octUp').addEventListener('click', () => shiftOctave(1));
  $('#bassChk').addEventListener('change', (e) => { S.bass = e.target.checked; musicChanged(); });
  $('#seventhChk').addEventListener('change', (e) => { S.sevenths = e.target.checked; musicChanged(); });

  $('#camSel').addEventListener('change', (e) => switchCamera(e.target.value));
  $('#flipChk').addEventListener('change', (e) => {
    const key = camKey();
    if (key) S.camFlips[key] = e.target.checked;
    applyFlip();
    save();
  });
  const lite = $('#liteChk');
  lite.checked = S.lite;
  lite.addEventListener('change', () => {
    if (!lite.checked) liteSwitchedOff = true;
    setLite(lite.checked);
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (camOn) refreshCameras(); });

  const swap = $('#swapChk');
  swap.checked = S.swap;
  swap.addEventListener('change', () => { S.swap = swap.checked; tracker.swap = S.swap; save(); renderRightGuide(); });
  const height = $('#heightChk');
  height.checked = S.heightVol;
  height.addEventListener('change', () => { S.heightVol = height.checked; save(); });
  const tilt = $('#tiltChk');
  tilt.checked = S.tiltTone;
  tilt.addEventListener('change', () => { S.tiltTone = tilt.checked; if (!S.tiltTone) engine.setTilt(0); save(); });

  buildPresets();
  buildSliders();
  const echoSpeed = $('#echoSpeedSel');
  echoSpeed.value = S.sound.echoSpeed;
  echoSpeed.addEventListener('change', () => {
    S.sound.echoSpeed = echoSpeed.value;
    engine.setSound({ echoSpeed: echoSpeed.value });
    save();
  });
  $('#resetSound').addEventListener('click', () => { applySoundPreset('grand', true); pickInstrument(S.instrument, true); toast('Sound reset'); });
  buildInstrumentPicker();
  const hv = $('#handVibChk');
  hv.checked = S.handVib;
  hv.addEventListener('change', () => { S.handVib = hv.checked; if (!S.handVib) engine.setHandVibrato(0, 5.5); save(); });

  const voice = $('#voiceChk');
  voice.checked = S.voice;
  voice.addEventListener('change', () => { S.voice = voice.checked; save(); });
  const snap = $('#snapChk');
  snap.checked = S.snap;
  snap.addEventListener('change', () => { S.snap = snap.checked; save(); });
  const click = $('#clickChk');
  click.checked = S.click;
  click.addEventListener('change', () => { S.click = click.checked; save(); updateClick(); });

  $('#recBtn').addEventListener('click', toggleRecording);
  $('#loopBtn').addEventListener('click', loopPress);
  $('#loopToggle').addEventListener('click', () => {
    if (looper.state === 'playing') looper.stopPlaying();
    else looper.play();
  });
  $('#loopClear').addEventListener('click', () => looper.clear());
  looper.onChange = paintLoop;
  paintLoop();

  paintPlayPanel();
}

function shiftOctave(d) {
  S.octave = Math.max(1, Math.min(6, S.octave + d));
  musicChanged();
}

// ---------------------------------------------------------------- guide on the video
// Key and sound pickers, the hand guides, octave, a level meter and a full view,
// laid over the camera picture.
function buildHud() {
  const key = $('#hudKey');
  key.innerHTML = KEY_ROOTS.map((k) => `<option value="${k.pc}">${k.name}</option>`).join('');
  key.addEventListener('change', () => { S.rootPc = Number(key.value); musicChanged(); });
  const inst = $('#hudInst');
  inst.innerHTML = INST_OPTIONS();
  inst.addEventListener('change', () => pickInstrument(inst.value));
  $('#guideBtn').addEventListener('click', () => { S.guide = !S.guide; save(); paintHud(); });
  $('#fullBtn').addEventListener('click', () => setFull(!document.body.classList.contains('full')));
  $('#hudHelp').addEventListener('click', () => { $('#helpModal').hidden = false; });
  $('#qualSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || S.scaleId === b.dataset.v) return;
    S.scaleId = b.dataset.v;
    musicChanged();
  });
  $('#handHudSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || S.hands === b.dataset.v) return;
    S.hands = b.dataset.v;
    settingsVer++;
    save();
    paintHands();
    paintPlayPanel();
    toast(S.hands === 'shape' ? 'Left hand plays, right hand shapes the chord' : 'Left hand picks, right hand plays');
  });
  $('#octSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    S.octave = Number(b.dataset.o);
    musicChanged();
  });
  $('#meter').innerHTML = '<i></i>'.repeat(8);
}

function paintHud() {
  $('#hud').classList.toggle('noguide', !S.guide);
  $('#guideBtn').textContent = S.guide ? 'Hide guide' : 'Show guide';
  $('#hudKey').value = String(S.rootPc);
  $('#hudInst').value = INSTRUMENTS[S.instrument] ? S.instrument : 'piano';
  const slots = !!slotChords();
  $('#hudKey').disabled = slots && S.mode === 'chords';
  $('#hudKey').title = $('#hudKey').disabled ? 'This song sets its own chords' : 'Key';
  $('#qualSeg').hidden = slots && S.mode === 'chords';
  $$('#qualSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === S.scaleId));
  $$('#octSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.o) === S.octave));
}

function setFull(on) {
  document.body.classList.toggle('full', on);
  $('#fullBtn').textContent = on ? 'Exit full view' : 'Full view';
}

let meterLit = -1;
function paintMeter(peak) {
  // -48 dB and below shows nothing, 0 dB lights all 8 bars.
  const db = peak > 0 ? 20 * Math.log10(peak) : -100;
  const lit = Math.max(0, Math.min(8, Math.round((db + 48) / 6)));
  if (lit === meterLit) return;
  meterLit = lit;
  $$('#meter i').forEach((el, i) => el.classList.toggle('on', 7 - i < lit));
}

// ---------------------------------------------------------------- record & loop
let recTimer = null;
async function toggleRecording() {
  const btn = $('#recBtn');
  if (!engine.ready) await ensureEngine();
  if (recorder.recording) {
    btn.disabled = true;
    const res = await recorder.stop();
    btn.disabled = false;
    btn.classList.remove('on');
    $('#recLabel').textContent = 'Start recording';
    clearInterval(recTimer);
    if (res) {
      const v = $('#recVideo');
      const a = $('#recAudio');
      v.hidden = !res.video;
      a.hidden = res.video;
      (res.video ? v : a).src = res.url;
      const dl = $('#recDownload');
      dl.href = res.url;
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      dl.download = `fingerkeys-${stamp}.${res.ext}`;
      dl.textContent = `Download ${res.video ? 'video' : 'sound'} (.${res.ext})`;
      $('#recResult').hidden = false;
    }
    return;
  }
  try {
    await recorder.start({ video: S.recKind === 'video', voice: S.voice, micLevel: S.mic * 2 });
  } catch (e) {
    console.warn(e);
    if (S.voice) {
      toast('I couldn’t use the microphone, so this recording has the piano only.');
      await recorder.start({ video: S.recKind === 'video', voice: false });
    } else {
      toast('Recording isn’t supported in this browser.');
      return;
    }
  }
  btn.classList.add('on');
  $('#recLabel').textContent = 'Stop recording';
  $('#recResult').hidden = true;
}

function loopPress() {
  if (!engine.ready) return toast('Press Start first so the sound can turn on.');
  if (looper.state === 'recording') {
    const ok = looper.finishRecording(current.notes);
    if (!ok) toast('Nothing was played, so there’s no loop yet. Try again and play a few notes.');
    return;
  }
  looper.startRecording({ snapBeats: S.snap });
  if (current.notes.length) looper.capture('on', current.notes, { strumMs: strumMs() });
}

function paintLoop() {
  const btn = $('#loopBtn');
  const st = looper.state;
  btn.classList.toggle('rec', st === 'recording');
  btn.classList.toggle('play', st === 'playing');
  btn.textContent = st === 'recording' ? '● Recording the loop. Press to close it' : st === 'empty' ? 'Start a loop' : 'Record a new loop';
  $('#loopActions').hidden = st === 'empty' || st === 'recording';
  $('#loopToggle').textContent = st === 'playing' ? 'Pause loop' : 'Play loop';
  $('#loopHint').textContent = {
    empty: 'Press, play a few notes or chords, then press again. What you played keeps repeating.',
    recording: 'Play your part now. Press the button again when you want it to start repeating.',
    playing: 'Your loop is repeating. Play or sing along on top of it.',
    stopped: 'Loop paused. Press Play loop to hear it again.',
  }[st];
}

let clickId = null;
let beatCount = 0;
function updateClick() {
  const tr = Tone.getTransport();
  if (clickId != null) { tr.clear(clickId); clickId = null; }
  if (S.click && engine.ready) {
    beatCount = 0;
    clickId = tr.scheduleRepeat((time) => { engine.tick(time, beatCount % 4 === 0); beatCount++; }, '4n');
    if (tr.state !== 'started') tr.start('+0.05');
  }
}

// ---------------------------------------------------------------- play along with the band
// PA (play-along state) is declared near the top, with songPos.

/** The chord due right now; the second one after a mid-bar change. */
function playAlongNow() {
  const bar = PA.bars[PA.bar];
  return (PA.half && bar?.second) || bar;
}
function playAlongSlot() { return PA.bar + (PA.half ? 0.5 : 0); }

function playAlongAvailable() {
  const p = songPreset();
  return S.mode === 'chords' && !!p.slots && !!presetRows(p) && p.meter !== 3; // the band only plays 4 beats a bar
}

// ---- Playing a solo: the fingers play single notes, the band strums the chords.
function hasSolo() { return !!songPreset().lines?.lead; }
function soloOn() { return S.paPart === 'solo' && !B.active && hasSolo() && playAlongAvailable(); }

/** Where the solo is now, in sixteenths (negative while counting in). */
function soloPos() {
  if (!PA?.solo || PA.solo.tick0 == null) return null;
  const tr = Tone.getTransport();
  const pos = (tr.ticks - PA.solo.tick0) / (tr.PPQ / 4);
  return pos < 0 ? pos : pos % PA.solo.len;
}
/** The solo note a finger is meant for right now, if any. */
function soloDue(step) {
  const pos = soloPos();
  return pos == null ? null : soloMatch(PA.solo.notes, pos, step);
}

const LANE_PX = 26; // width of a sixteenth on the solo lane
function buildSoloLane() {
  const { notes, len } = PA.solo;
  // The first two bars are repeated at the end, so the loop scrolls on smoothly.
  const chips = [...notes, ...notes.filter((n) => n.at < 32).map((n) => ({ ...n, at: n.at + len }))];
  const flats = usesFlats(S.rootPc, SCALES[S.scaleId].family);
  $('#soloRun').innerHTML = chips.map((n) => `<span data-i="${n.i}" style="left:${n.at * LANE_PX}px;width:${n.len * LANE_PX - 3}px;--c:${STEP_COLORS[n.step - 1]}"><b>${n.step}</b><small>${pcName(n.midi, flats)}</small></span>`).join('');
}

/** Called every frame while a solo runs: scroll the lane, show the finger due now and next. */
function paintSolo() {
  const pos = soloPos();
  if (pos == null) return;
  $('#soloRun').style.transform = `translateX(${(-pos * LANE_PX).toFixed(1)}px)`;
  const { notes } = PA.solo;
  const now = notes.findLast((n) => n.at <= pos) || null;
  const next = notes[now ? now.i + 1 : 0] || notes[0];
  const sounding = now && pos < now.at + now.len + 0.25;
  PA.solo.due = sounding && next.at - pos > 0.75 ? now : next;
  const key = `${now?.i}|${sounding}|${PA.solo.due.i}|${PA.hits.size}`;
  if (key === PA.solo.key) return;
  PA.solo.key = key;
  const flats = usesFlats(S.rootPc, SCALES[S.scaleId].family);
  if (pos >= 0) {
    $('#lsNowLabel').textContent = 'Now';
    $('#lsNowF').textContent = sounding ? now.step : '·';
    $('#lsNowC').textContent = sounding ? pcName(now.midi, flats) : '';
  }
  $('#lsNextF').textContent = next.step;
  $('#lsNextC').textContent = pcName(next.midi, flats);
  $$('#soloRun span').forEach((el) => el.classList.toggle('hit', PA.hits.has(Number(el.dataset.i))));
  renderPadStates();
}

function soloScore(run) { return `You played ${run.hits.size} of ${run.solo.notes.length} solo notes on time`; }

function paintPlayAlong() {
  const box = $('#playAlong');
  const ok = playAlongAvailable();
  box.hidden = !ok;
  if (!ok) { stopPlayAlong(true); return; }
  const p = songPreset();
  const sel = $('#startPartSel');
  const parts = p.sections
    ? p.sections.map((sec, k) => `<option value="${k}">${sec.name} (${sec.time})</option>`)
    : ['<option value="0">The beginning</option>'];
  const keep = sel.value;
  sel.innerHTML = parts.join('');
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  sel.disabled = !p.sections || soloOn();
  $('#bandIntro').textContent = p.bandStyle === 'guitar' ? 'The other guitar plays the song with you.' : 'Drums and bass play the song under you, so it sounds like the full track.';
  $('#soloField').hidden = !hasSolo();
  $$('#paPartSeg button').forEach((b) => b.classList.toggle('on', b.dataset.v === (soloOn() ? 'solo' : 'chords')));
  $('#soloHint').hidden = !soloOn();
  $('#soloGuideRow').hidden = !soloOn();
  $('#soloGuideChk').checked = S.soloGuide;
  $('#soloGuideChk').disabled = !S.bandOn;
  $('#speedSel').value = String(S.practice);
  $('#bandChk').checked = S.bandOn;
  $('#bandWhat').textContent = p.bandStyle === 'guitar' ? (soloOn() ? 'rhythm guitar, no drums in this song' : 'lead guitar, no drums in this song') : 'drums and bass';
  $('#melodyField').hidden = !p.lines?.voice || soloOn();
  $('#melodyChk').checked = S.melodyOn;
  $('#melodyChk').disabled = !S.bandOn;
  paintPlayAlongBtn();
}

function paintPlayAlongBtn() {
  const btn = $('#playAlongBtn');
  btn.textContent = PA ? 'Stop' : soloOn() ? 'Play the solo' : 'Play along';
  btn.classList.toggle('on', !!PA);
}

function lessonLabel(step) {
  const d = describeStep(step, 0, 'chords');
  // In Build mode the finger only matters when the fingers pick chords.
  const fingers = !PA?.build || ['chords', 'bass'].includes(liveMode());
  return { f: fingers ? FINGER_LABELS[step - 1].split(' ').pop() : '', name: d?.label || '' };
}

function barOfSection(i) {
  const sec = PA.bars[i].section;
  let n = 1;
  for (let j = i - 1; j >= 0 && PA.bars[j].section === sec; j--) n++;
  return n;
}

function renderLesson() {
  const el = $('#lesson');
  $('#soloLane').hidden = !PA?.solo;
  if (!PA) { el.hidden = true; return; }
  el.hidden = false;
  $$('#lsBeats i').forEach((b, k) => b.classList.toggle('on', k <= PA.beat));
  const p = songPreset();
  if (PA.solo) {
    if (PA.bar < 0) {
      $('#lsNowLabel').textContent = 'Get ready';
      $('#lsNowF').textContent = PA.beat >= 0 ? String(4 - PA.beat) : '4';
      $('#lsNowC').textContent = '';
    }
    $('#lsPart').textContent = `Solo · bar ${Math.max(0, PA.bar) + 1} of ${PA.bars.length}`;
    return; // the rest is drawn by paintSolo
  }
  if (PA.bar < 0) {
    // counting in
    const first = PA.bars[0];
    const nx = lessonLabel(first.step);
    $('#lsNowLabel').textContent = 'Get ready';
    $('#lsNowF').textContent = PA.beat >= 0 ? String(4 - PA.beat) : '4';
    $('#lsNowC').textContent = '';
    $('#lsNextF').textContent = nx.f;
    $('#lsNextC').textContent = nx.name;
    $('#lsPart').textContent = p.sections ? p.sections[first.section].name : 'Starting';
    return;
  }
  const bar = PA.bars[PA.bar];
  const now = lessonLabel(playAlongNow().step);
  $('#lsNowLabel').textContent = bar.kind === 'hold' ? 'Keep holding' : 'Now';
  $('#lsNowF').textContent = now.f;
  $('#lsNowC').textContent = now.name;
  let nextBar = (!PA.half && bar.second) || PA.bars[PA.bar + 1] || (PA.loop ? PA.bars[0] : null);
  if (nextBar && nextBar.kind === 'hold') nextBar = null;
  if (bar.kind === 'last' || bar.kind === 'hold') nextBar = null;
  if (nextBar) {
    const nx = lessonLabel(nextBar.step);
    $('#lsNextF').textContent = nx.f;
    $('#lsNextC').textContent = nx.name;
  } else {
    $('#lsNextF').textContent = '■';
    $('#lsNextC').textContent = 'end';
  }
  $('#lsPart').textContent = p.sections
    ? `${p.sections[bar.section].name} · bar ${barOfSection(PA.bar)}`
    : `bar ${PA.bar + 1}`;
}

/** How the band plays a bar of this song: its style and how full that part is. */
function bandFeel(p, bar) {
  if (!p?.bandStyle) return {};
  return { style: p.bandStyle };
}

/** Plays the song's written lines for one bar: the lead guitar and the sung tune. */
function playLines(p, bar, time, q, { lead = true, voice = true } = {}) {
  if (!p?.lines || bar.kind === 'hold') return;
  if (lead) band.playLine('lead', p.lines.lead?.[bar.chip], time, q, 1);
  if (voice && S.melodyOn) band.playLine('voice', p.lines.voice?.[bar.chip], time, q, p.sections?.[bar.section]?.gain ?? 1);
}

/** Loads the lead guitar, if this song has one. The song still plays without it. */
async function prepareLines(p) {
  if (!p.leadInstrument) return;
  try { await band.prepareLead(p.leadInstrument); } catch (e) { console.warn(e); toast('The lead guitar didn’t load, so you’ll hear the song without it.'); }
}

/** When a run can start, on the transport's own clock: at once if nothing else is in
 *  time with it, or else the next bar line. (Tone's nextSubdivision gives speaker-clock
 *  time, which made every run after the first start late.) */
function nextStart(tr) {
  if (tr.state !== 'started') return 0;
  if (clickId == null && looper.state !== 'playing') {
    setPlaying(0, 0, 1); // a chord still being strummed was on the old clock
    tr.stop();
    tr.position = 0;
    return 0;
  }
  return nextGrid(tr, tr.PPQ * 4);
}
const nextGrid = (tr, ticks) => `${Math.ceil((tr.ticks + tr.PPQ / 8) / ticks) * ticks}i`;

async function startPlayAlong() {
  if (!started) { toast('Turn on the camera first, or choose “No camera”, then press Play along.'); return; }
  await Tone.start();
  if (!engine.ready) { try { await ensureEngine(); } catch { return; } }
  band.init();
  if (looper.state === 'playing') looper.stopPlaying();
  const p = songPreset();
  const from = p.sections ? Number($('#startPartSel').value || 0) : 0;
  const solo = soloOn();
  // A solo run plays only the solo's bars and goes round until you stop.
  const { bars, loop } = solo ? { bars: songBars(p, 0).bars.filter((b) => p.lines.lead[b.chip]), loop: true } : songBars(p, from);
  if (!bars.length) return;
  await prepareLines(p);
  if (PA || songPreset() !== p || soloOn() !== solo) return; // pressed twice, or another song picked, while loading
  const tr = Tone.getTransport();
  const bpmOf = (bar) => sectionTempo(p.sections?.[bar.section]) * S.practice;
  tr.bpm.value = bpmOf(bars[0]);
  const run = { bars, loop, bar: -1, half: false, beat: -1, tick: 0, hits: new Set(), id: null };
  if (solo) run.solo = { notes: soloNotes(p), len: bars.length * 16, tick0: null, due: null, key: '' };
  PA = run;
  if (solo) buildSoloLane();
  let beatLen = 60 / bpmOf(bars[0]);
  const q = () => beatLen;
  const draw = (fn, time) => Tone.getDraw().schedule(() => { if (PA === run) fn(); }, time);
  run.id = tr.scheduleRepeat((time) => {
    if (PA !== run) return;
    const i = run.tick++;
    if (i === 0) {
      if (run.solo) run.solo.tick0 = Math.round(tr.getTicksAtTime(time)) + 4 * tr.PPQ;
      // Count-in: four clicks before the band starts.
      for (let k = 0; k < 4; k++) {
        engine.tick(time + k * q(), k === 0);
        draw(() => { run.beat = k; renderLesson(); }, time + k * q());
      }
      return;
    }
    let b = i - 1;
    if (b >= run.bars.length) {
      if (!run.loop) { draw(() => stopPlayAlong(false), time); return; }
      b %= run.bars.length;
      if (run.solo && b === 0) draw(() => { toast(soloScore(run)); run.hits.clear(); }, time);
    }
    const bar = run.bars[b];
    const bpm = bpmOf(bar);
    if (Math.abs(60 / bpm - beatLen) > 1e-6) tr.bpm.setValueAtTime(bpm, time);
    beatLen = 60 / bpm;
    const chord = slotChords()?.[bar.step - 1];
    const second = bar.second && slotChords()?.[bar.second.step - 1];
    if (band.on) {
      band.playBar(time, chord, { kind: bar.kind, fill: bar.fill, second, ...bandFeel(p, bar) });
      if (run.solo) {
        const notes = presetVoicing(p, chord.name) || voiceChord(chord, { octave: 4, bass: true });
        band.strumBar([...Array(16).keys()].map((s) => guitarHit('strum', p, p.sections?.[bar.section], chord.name, notes, s)), time, beatLen);
        if (S.soloGuide) band.playLine('lead', p.lines.lead[bar.chip], time, beatLen, 0.45);
      } else playLines(p, bar, time, beatLen);
    }
    for (let k = 0; k < 4; k++) {
      if (!band.on) engine.tick(time + k * q(), k === 0);
      draw(() => {
        if (k === 0 || (k === 2 && bar.second)) {
          run.bar = b;
          run.half = k === 2;
          const now = playAlongNow();
          songPos = now.chip;
          if (!run.solo && current.step === now.step && current.notes.length) run.hits.add(playAlongSlot());
          renderProgression();
          renderPadStates();
        }
        run.beat = k;
        renderLesson();
      }, time + k * q());
    }
  }, '1m', nextStart(tr));
  if (tr.state !== 'started') tr.start('+0.1');
  paintPlayAlongBtn();
  renderLesson();
}

function stopPlayAlong(quiet) {
  if (!PA) return;
  const run = PA;
  PA = null;
  const tr = Tone.getTransport();
  if (run.id != null) tr.clear(run.id);
  tr.bpm.value = S.tempo;
  band.stop();
  paintPlayAlongBtn();
  renderLesson();
  renderPadStates();
  lastHint = null;
  if (run.build) { finishBuildRun(run); return; }
  if (run.solo) { if (!quiet && run.bar >= 0) toast(soloScore(run)); return; }
  if (!quiet) {
    const playable = run.bars.reduce((n, b, k) => n + (b.kind !== 'hold' && k <= run.bar ? 1 : 0)
      + (b.second && (k < run.bar || (k === run.bar && run.half)) ? 1 : 0), 0);
    if (playable) toast(`You played ${Math.min(run.hits.size, playable)} of ${playable} chords on time`);
  }
}

// ---------------------------------------------------------------- build the song
// Record one instrument at a time over the song. Tracks keep what was played
// (not sound), so they stay in time and can be redone, muted or turned down.
// B is declared near PA, at the top.

function buildKey(id) { return `fingerkeys:build:${id}`; }
/** Marks which version of a song's band setup a saved song has taken in. */
function setupKey(id) {
  const p = presetById.get(id);
  return p?.setupVer ? `${id}:${p.setupVer}` : id;
}

function loadBuild() {
  const id = S.song;
  if (B.song === id && B.tracks.length) return;
  disposeVoices();
  B.song = id;
  B.audio = new Map();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(buildKey(id)) || 'null'); } catch { /* ignore */ }
  // A song with its own band setup is brought in once: tracks that are still
  // empty take its instruments, and its missing tracks are added. Takes are kept.
  const setup = songPreset().tracks;
  const setupId = setupKey(id);
  if (setup && saved?.tracks?.length && saved.setup !== setupId) {
    const has = (t) => (t.events || []).some((e) => e.v != null);
    // Empty tracks that the new setup no longer has go; tracks with takes stay.
    saved.tracks = saved.tracks.filter((t) => setup.some((d) => d.id === t.id) || has(t) || t.part === 'voice');
    for (const d of setup) {
      const t = saved.tracks.find((x) => x.id === d.id);
      if (!t) saved.tracks.push(newTrack(d.part, d.inst, d.id));
      else if (!has(t) && t.part === d.part) { t.inst = d.inst; t.sound = null; }
      // A written part (the solo) goes into its track, unless you already recorded your own.
      const mine = saved.tracks.find((x) => x.id === d.id);
      if (d.line && !has(mine)) mine.events = lineEvents(songPreset(), d.line);
    }
    const order = (t) => { const i = setup.findIndex((d) => d.id === t.id); return i < 0 ? setup.length : i; };
    saved.tracks.sort((a, b) => order(a) - order(b));
    saved.setup = setupId;
    try { localStorage.setItem(buildKey(id), JSON.stringify(saved)); } catch { /* storage full */ }
  }
  if (saved?.tracks?.length) {
    B.tracks = saved.tracks.map((t) => ({ ...newTrack(t.part, t.inst, t.id), ...t, events: t.part === 'voice' ? [] : (t.events || []) }));
    B.armedId = saved.armedId;
  } else {
    B.tracks = (setup || DEFAULT_TRACKS).map((d) => ({ ...newTrack(d.part, d.inst, d.id), events: d.line ? lineEvents(songPreset(), d.line) : [] }));
    B.armedId = B.tracks[0].id;
  }
  if (!B.tracks.some((t) => t.id === B.armedId)) B.armedId = B.tracks[0]?.id || null;
}

function saveBuild() {
  const tracks = B.tracks.map((t) => ({ ...t, events: t.part === 'voice' ? [] : t.events }));
  try { localStorage.setItem(buildKey(B.song), JSON.stringify({ tracks, armedId: B.armedId, setup: setupKey(B.song) })); } catch { /* storage full */ }
}

function armedTrack() { return B.tracks.find((t) => t.id === B.armedId) || null; }

/** What the fingers play right now: the armed track's part while the Build tab is open. */
function liveMode() {
  if (!B.active) return soloOn() ? 'notes' : S.mode;
  const t = armedTrack();
  if (!t) return S.mode;
  return { drums: 'drums', bass: 'bass', chords: 'chords', notes: 'notes', voice: S.mode }[t.part];
}

function buildAvailable() {
  const p = songPreset();
  return !!p.slots && !!presetRows(p) && p.meter !== 3;
}

function trackHas(t) { return t.part === 'voice' ? B.audio.has(t.id) : t.events.some((e) => e.v != null); }

/** Is this part played by one of their own tracks (so the guide band leaves it out)? */
function partCovered(part, run) {
  if (run?.build.kind === 'record' && run.build.track.part === part) return true;
  return B.tracks.some((t) => t.part === part && !t.mute && trackHas(t));
}

/** Load the armed track's instrument into the live engine (or the player's own instrument). */
async function syncLiveInstrument() {
  if (!engine.ready) return;
  const t = B.active ? armedTrack() : null;
  const want = t && t.inst && t.part !== 'drums' && t.part !== 'voice' ? t.inst : S.instrument;
  const sound = t && t.inst && t.part !== 'drums' && t.part !== 'voice'
    ? { ...S.sound, ...(t.sound || instrumentSound(t.inst)) }
    : S.sound;
  setPlaying(0, 0, 1);
  if (engine.instrumentId !== want) {
    const inst = INSTRUMENTS[want] || INSTRUMENTS.piano;
    loadingMsg = `Loading ${inst.name.toLowerCase()}…`;
    try { await engine.loadInstrument(want); } catch (e) { console.error(e); toast(`The ${inst.name.toLowerCase()} didn’t load. Check your connection and try again.`); }
    loadingMsg = '';
  }
  engine.setSound(sound);
}

function setBuildActive(on) {
  if (B.active === on) return;
  if (!on && PA?.build) stopPlayAlong(true);
  B.active = on;
  if (on) { loadBuild(); renderBuild(); }
  settingsVer++;
  setPlaying(0, 0, 1);
  renderPads();
  renderProgression();
  syncLiveInstrument();
}

function armTrack(id) {
  if (PA?.build) return;
  B.armedId = id;
  saveBuild();
  settingsVer++;
  renderBuild();
  renderPads();
  renderProgression();
  syncLiveInstrument();
}

function disposeVoices() {
  for (const v of B.voices.values()) v.dispose();
  B.voices.clear();
  B.players.forEach((p) => p.dispose());
  B.players = [];
}

function studioBus() {
  if (!B.bus) {
    B.bus = new Tone.Volume(-1);
    B.room = new Tone.Reverb({ decay: 2.2, preDelay: 0.02, wet: 0.2 });
    B.room.connect(B.bus);
    B.bus.connect(engine.comp);
  }
  return B.room;
}

function trackVoice(t) {
  let v = B.voices.get(t.id);
  if (!v) { v = new TrackVoice(t, studioBus()); B.voices.set(t.id, v); }
  v.track = t;
  return v;
}

const INST_OPTIONS = () => FAMILIES.map((f) => `<optgroup label="${f}">${INSTRUMENT_LIST.filter((i) => i.family === f)
  .map((i) => `<option value="${i.id}">${i.name}</option>`).join('')}</optgroup>`).join('');

function trackState(t) {
  if (t.part === 'voice') return B.audio.has(t.id) ? 'Recorded' : 'Not recorded yet';
  const n = filledBars(t);
  return n ? `Recorded, ${n} bar${n === 1 ? '' : 's'}` : 'Not recorded yet';
}

function renderBuild() {
  if (!B.active) return;
  const p = songPreset();
  const ok = buildAvailable();
  $('#buildSong').innerHTML = ok
    ? `<b>${p.title}</b>${p.artist ? ` · ${p.artist}` : ''} · ${S.tempo} BPM`
    : 'Pick a song on the Play tab first. Any song with chords and parts works, like the ones from the song list.';
  $('#buildBody').hidden = !ok;
  if (!ok) return;
  const running = !!PA?.build;
  const opts = INST_OPTIONS();
  $('#trackList').innerHTML = B.tracks.map((t) => {
    const part = PARTS[t.part];
    const armed = t.id === B.armedId;
    const rec = running && PA.build.kind === 'record' && PA.build.track.id === t.id;
    const inst = t.part === 'drums' || t.part === 'voice' ? '' : `<select class="tr-inst" aria-label="Instrument for ${part.label}">${opts}</select>`;
    return `<div class="track${armed ? ' armed' : ''}${rec ? ' rec' : ''}${t.mute ? ' muted' : ''}" data-id="${t.id}">
      <button type="button" class="tr-arm" aria-pressed="${armed}" title="Record this track next"><span></span></button>
      <div class="tr-main">
        <div class="tr-top"><b>${part.label}</b>${inst}</div>
        <div class="tr-bottom">
          <input type="range" class="tr-vol" min="0" max="1" step="0.01" value="${t.vol}" aria-label="${part.label} volume" />
          <button type="button" class="tr-mute${t.mute ? ' on' : ''}">${t.mute ? 'Muted' : 'Mute'}</button>
          <button type="button" class="tr-clear"${trackHas(t) ? '' : ' disabled'}>Clear</button>
        </div>
        <small class="tr-state">${rec ? '● Recording…' : trackState(t)}</small>
      </div>
      <button type="button" class="tr-del" aria-label="Remove ${part.label}">×</button>
    </div>`;
  }).join('');
  $$('#trackList .tr-inst').forEach((sel) => {
    const t = B.tracks.find((x) => x.id === sel.closest('.track').dataset.id);
    sel.value = t.inst;
  });
  const sel = $('#buildFromSel');
  const keep = sel.value;
  sel.innerHTML = p.sections
    ? p.sections.map((sec, k) => `<option value="${k}">${sec.name} (${sec.time})</option>`).join('')
    : '<option value="0">The beginning</option>';
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  sel.disabled = !p.sections || running;
  $('#guideChk').checked = S.buildGuide;
  paintBuildButtons();
}

function paintBuildButtons() {
  if (!B.active) return;
  const t = armedTrack();
  const kind = PA?.build?.kind;
  const recBtn = $('#buildRecBtn');
  recBtn.classList.toggle('on', kind === 'record');
  $('#buildRecLabel').textContent = kind === 'record' ? 'Stop recording' : t ? `Record ${PARTS[t.part].label.toLowerCase()}` : 'Pick a track';
  recBtn.disabled = !t || (kind && kind !== 'record');
  const playBtn = $('#buildPlayBtn');
  playBtn.textContent = kind === 'play' ? 'Stop' : 'Play my song';
  playBtn.disabled = kind === 'record' || kind === 'mix';
  const mixBtn = $('#buildMixBtn');
  mixBtn.textContent = kind === 'mix' ? 'Saving… press to stop early' : 'Save the whole song as a sound file';
  mixBtn.disabled = kind === 'record' || kind === 'play';
  $('#buildHint').textContent = t ? PARTS[t.part].hint : 'Pick a track with the round button on its left.';
}

function buildBeatNow(run) {
  const b = run.build;
  if (b.t0 == null) return b.startBeat;
  const raw = Tone.getContext().rawContext;
  const lat = (raw.outputLatency || 0) + (raw.baseLatency || 0) + (camOn && !manual ? 0.1 : 0.02);
  return (raw.currentTime - lat - b.t0) / b.spb + b.startBeat;
}

/** Called whenever what the fingers play changes. */
function buildCapture(v) {
  const run = PA;
  if (!run?.build || run.build.kind !== 'record') return;
  const b = run.build;
  if (b.track.part === 'voice') return;
  const beat = Math.max(b.startBeat, snap16(buildBeatNow(run)));
  const last = b.take[b.take.length - 1];
  // A very short tap still sounds: move its end to the next sixteenth.
  if (last && v == null && last.v != null && Math.abs(last.beat - beat) < 1e-6 && beat > b.startBeat) {
    b.take.push({ beat: beat + 0.25, v: null });
    return;
  }
  b.take.push({ beat, v });
}

function buildCaptureVib(depth, rate) {
  const run = PA;
  if (!run?.build || run.build.kind !== 'record') return;
  const b = run.build;
  if (b.track.part === 'drums' || b.track.part === 'voice') return;
  const last = b.vib[b.vib.length - 1] || { d: 0, r: 5.5 };
  if (Math.abs(depth - last.d) < 0.05 && Math.abs(rate - last.r) < 0.5) return;
  const beat = Math.max(b.startBeat, Math.round(buildBeatNow(run) * 100) / 100);
  b.vib.push({ beat, d: Math.round(depth * 100) / 100, r: Math.round(rate * 10) / 10 });
}

async function startMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const mic = { stream, rec, chunks, startCtx: null };
  mic.started = new Promise((res) => { rec.onstart = () => { mic.startCtx = Tone.getContext().rawContext.currentTime; res(); }; });
  mic.stopped = new Promise((res) => { rec.onstop = () => res(new Blob(chunks, { type: rec.mimeType || type })); });
  rec.start(250);
  await mic.started;
  return mic;
}

async function startBuildRun(kind) {
  if (PA) stopPlayAlong(true);
  if (!started) { toast('Turn on the camera first, or choose “No camera”, then come back here.'); return; }
  await Tone.start();
  if (!engine.ready) { try { await ensureEngine(); } catch { return; } }
  if (!buildAvailable()) return;
  band.init();
  if (looper.state === 'playing') looper.stopPlaying();
  const track = kind === 'record' ? armedTrack() : null;
  if (kind === 'record' && !track) return;
  const p = songPreset();
  const from = p.sections ? Number($('#buildFromSel').value || 0) : 0;
  const full = songBars(p, 0).bars;
  const { bars } = songBars(p, from);
  if (!bars.length) return;
  await prepareLines(p);
  const offset = full.length - bars.length;
  const startBeat = offset * 4;

  // Get every other track's sound ready before the count-in.
  loadingMsg = 'Getting your tracks ready…';
  const playing = B.tracks.filter((t) => !(track && t.id === track.id) && trackHas(t));
  try {
    for (const t of playing) await trackVoice(t).prepare();
    if (track?.part === 'drums') await trackVoice(track).prepare();
  } catch (e) {
    console.error(e);
    loadingMsg = '';
    toast('Some instrument sounds didn’t load. Check your connection and try again.');
    return;
  }
  loadingMsg = '';

  let mic = null;
  if (track?.part === 'voice') {
    try { mic = await startMic(); } catch (e) {
      console.warn(e);
      toast('I couldn’t use the microphone. Allow it in the address bar and try again.');
      return;
    }
  }
  let mixRec = null;
  if (kind === 'mix') {
    try { await recorder.start({ video: false, voice: false }); mixRec = true; } catch { toast('Saving sound isn’t supported in this browser.'); return; }
    $('#buildResult').hidden = true;
  }

  const tr = Tone.getTransport();
  tr.bpm.value = S.tempo;
  const spb = 60 / S.tempo;
  const run = {
    bars, loop: false, bar: -1, half: false, beat: -1, tick: 0, hits: new Set(), id: null,
    build: { kind, track, offset, startBeat, endBeat: (offset + bars.length) * 4, spb, t0: null, take: [], vib: [], mic, mixRec, d16: null, ended: false },
  };
  PA = run;
  const b = run.build;
  if (track && track.part !== 'voice') buildCapture(current.drum || (current.notes.length ? current.notes : null));
  const draw = (fn, time) => Tone.getDraw().schedule(() => { if (PA === run) fn(); }, time);
  band.setOn(S.buildGuide);

  run.id = tr.scheduleRepeat((time) => {
    if (PA !== run) return;
    const i = run.tick++;
    const q = spb;
    if (i === 0) {
      b.t0 = time + 4 * q;
      for (let k = 0; k < 4; k++) {
        engine.tick(time + k * q, k === 0);
        draw(() => { run.beat = k; renderLesson(); }, time + k * q);
      }
      return;
    }
    const bi = i - 1;
    if (bi >= bars.length) { b.ended = true; draw(() => stopPlayAlong(false), time); return; }
    const bar = bars[bi];
    const A = offset + bi;
    const chord = slotChords()?.[bar.step - 1];
    const second = bar.second && slotChords()?.[bar.second.step - 1];

    const drums = !partCovered('drums', run) && p.bandStyle !== 'guitar';
    const bassOn = !partCovered('bass', run);
    if (S.buildGuide && (drums || bassOn)) band.playBar(time, chord, { kind: bar.kind, fill: bar.fill, second, drums, bass: bassOn, ...bandFeel(p, bar) });
    if (S.buildGuide) playLines(p, bar, time, q, { lead: !partCovered('notes', run), voice: !B.tracks.some((t) => t.part === 'voice' && !t.mute && trackHas(t)) });
    // A click to keep time while recording, when no drums are playing.
    const otherDrums = B.tracks.some((t) => t.part === 'drums' && t !== track && !t.mute && trackHas(t));
    if (kind === 'record' && !otherDrums && !(S.buildGuide && drums)) for (let k = 0; k < 4; k++) engine.tick(time + k * q, k === 0);

    for (const t of B.tracks) {
      if (track && t.id === track.id) continue;
      if (!trackHas(t)) continue;
      const v = B.voices.get(t.id);
      if (!v) continue;
      const lo = A * 4;
      const hi = lo + 4;
      if (t.part === 'voice') {
        if (bi === 0) {
          const a = B.audio.get(t.id);
          const pl = new Tone.Player(a.buffer).connect(v.vol);
          B.players.push(pl);
          const off = (lo - a.beat) * q;
          if (off >= 0) { if (off < a.buffer.duration) pl.start(time, off); } else pl.start(time - off);
        }
        continue;
      }
      if (t.part === 'drums') {
        for (let s = 0; s < 16; s++) {
          const beat = stateAt(t.events, lo + s / 4);
          if (beat) v.kit.step(beat, s, time + (s * q) / 4);
        }
        continue;
      }
      if (t.part === 'chords' && S.chordStyle === 'pick') {
        // Picked chords: one note of the held chord on each sixteenth.
        for (let s = 0; s < 16; s++) {
          const notes = stateAt(t.events, lo + s / 4);
          if (notes) v.pick(pickNote(notes, s), time + (s * q) / 4, (q / 4) * 3, s % 8 === 0 ? 0.8 : 0.62);
        }
        continue;
      }
      if (t.part === 'chords' && S.chordStyle === 'strum') {
        for (let s = 0; s < 16; s++) {
          const notes = stateAt(t.events, lo + s / 4);
          const at16 = time + (s * q) / 4;
          const key = notes?.join() ?? '';
          if (key !== v.strumKey) { v.damp(at16); v.strumKey = key; }
          const asWritten = key === (chord && presetVoicing(p, chord.name, S.octave)?.join());
          if (notes) v.hit(guitarHit('strum', p, p.sections?.[bar.section], asWritten ? chord.name : null, notes, s, S.octave), at16);
        }
        continue;
      }
      const strum = t.part === 'chords' ? Math.round(S.strum * 120) : 0;
      if (bi === 0) {
        v.play(stateAt(t.events, lo), time, strum);
        const vb = [...t.vib].reverse().find((e) => e.beat <= lo + 1e-6);
        v.vibrato(vb ? vb.d : 0, vb ? vb.r : 5.5, time);
      }
      for (const e of eventsIn(t.events, lo, hi)) {
        if (bi === 0 && e.beat <= lo + 1e-6) continue;
        v.play(e.v, time + (e.beat - lo) * q, strum);
      }
      for (const e of eventsIn(t.vib, lo, hi)) v.vibrato(e.d, e.r, time + (e.beat - lo) * q);
    }

    for (let k = 0; k < 4; k++) {
      draw(() => {
        if (k === 0 || (k === 2 && bar.second)) {
          run.bar = bi;
          run.half = k === 2;
          songPos = playAlongNow().chip;
          renderProgression();
          renderPadStates();
        }
        run.beat = k;
        renderLesson();
      }, time + k * q);
    }
  }, '1m', nextStart(tr));

  // The drum beat you're holding plays on the sixteenth-note grid.
  if (track?.part === 'drums') {
    const kit = trackVoice(track);
    b.d16 = tr.scheduleRepeat((time) => {
      if (PA !== run || b.t0 == null || time < b.t0 - 0.002 || !B.liveDrum) return;
      const s = Math.round((time - b.t0) / (spb / 4)) % 16;
      kit.kit.step(B.liveDrum, s, time);
    }, '16n', tr.state === 'started' ? nextGrid(tr, tr.PPQ / 4) : 0);
  }
  if (tr.state !== 'started') tr.start('+0.1');
  paintPlayAlongBtn();
  renderLesson();
  renderBuild();
}

/** Tidy up after a Build run and keep the take. */
async function finishBuildRun(run) {
  const b = run.build;
  const tr = Tone.getTransport();
  if (b.d16 != null) tr.clear(b.d16);
  const now = Tone.now();
  for (const v of B.voices.values()) v.stop(now);
  B.players.forEach((p) => { try { p.stop(); } catch { /* not started */ } p.dispose(); });
  B.players = [];
  B.liveDrum = 0;
  band.setOn(S.bandOn);

  if (b.kind === 'record') {
    const t = b.track;
    const toBeat = b.ended ? b.endBeat : Math.min(b.endBeat, Math.ceil(buildBeatNow(run) * 4) / 4);
    if (t.part === 'voice') {
      b.mic.rec.stop();
      const blob = await b.mic.stopped;
      b.mic.stream.getTracks().forEach((x) => x.stop());
      if (b.t0 == null || toBeat <= b.startBeat) { toast('Nothing was recorded, so the track stayed as it was.'); renderBuild(); return; }
      try {
        const raw = Tone.getContext().rawContext;
        const buffer = await raw.decodeAudioData(await blob.arrayBuffer());
        const lat = (raw.outputLatency || 0) + (raw.baseLatency || 0) + 0.03;
        B.audio.set(t.id, { buffer: new Tone.ToneAudioBuffer(buffer), beat: (b.mic.startCtx - lat - b.t0) / b.spb + b.startBeat });
        t.events = [{ beat: b.startBeat, v: 1 }];
        toast('Voice recorded. Press Play my song to hear it with everything.');
      } catch (e) {
        console.error(e);
        toast('The voice recording couldn’t be read. Try again.');
      }
    } else if (b.t0 == null || toBeat <= b.startBeat || !b.take.some((e) => e.v != null && e.beat < toBeat)) {
      toast('Nothing was recorded, so the track stayed as it was.');
    } else {
      t.events = mergeTake(t.events, b.take, b.startBeat, toBeat);
      if (t.part !== 'drums') {
        t.vib = mergeVib(t.vib, b.vib, b.startBeat, toBeat);
        t.sound = { attack: engine.sound.attack, ring: engine.sound.ring, drive: engine.sound.drive, vibrato: engine.sound.vibrato };
      }
      saveBuild();
      const n = filledBars(t);
      toast(`${PARTS[t.part].label} recorded, ${n} bar${n === 1 ? '' : 's'} with sound. Pick the next track, or press Record again to redo it.`);
    }
  }
  if (b.kind === 'mix' && b.mixRec) {
    const res = await recorder.stop();
    if (res) {
      const a = $('#buildAudio');
      a.src = res.url;
      const dl = $('#buildDownload');
      dl.href = res.url;
      const name = songPreset().title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'song';
      dl.download = `${name}-my-version.${res.ext}`;
      dl.textContent = `Download song (.${res.ext})`;
      $('#buildResult').hidden = false;
    }
  }
  renderBuild();
}

function addTrack(part) {
  const def = { bass: 'ebass', chords: 'nylon', notes: 'violin' }[part] || null;
  const t = newTrack(part, def);
  B.tracks.push(t);
  saveBuild();
  armTrack(t.id);
}

function buildBuildPanel() {
  const list = $('#trackList');
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.track');
    if (!row) return;
    const t = B.tracks.find((x) => x.id === row.dataset.id);
    if (!t) return;
    if (e.target.closest('.tr-mute')) {
      t.mute = !t.mute;
      B.voices.get(t.id)?.setVolume();
      saveBuild();
      renderBuild();
      return;
    }
    if (e.target.closest('.tr-clear')) {
      if (PA?.build) return;
      t.events = [];
      t.vib = [];
      B.audio.delete(t.id);
      saveBuild();
      renderBuild();
      toast(`${PARTS[t.part].label} cleared`);
      return;
    }
    if (e.target.closest('.tr-del')) {
      if (PA?.build) return;
      B.tracks = B.tracks.filter((x) => x !== t);
      B.voices.get(t.id)?.dispose();
      B.voices.delete(t.id);
      B.audio.delete(t.id);
      if (B.armedId === t.id) B.armedId = B.tracks[0]?.id || null;
      saveBuild();
      armTrack(B.armedId);
      return;
    }
    if (e.target.closest('input, select')) return;
    armTrack(t.id);
  });
  list.addEventListener('input', (e) => {
    const row = e.target.closest('.track');
    const t = row && B.tracks.find((x) => x.id === row.dataset.id);
    if (!t || !e.target.matches('.tr-vol')) return;
    t.vol = Number(e.target.value);
    B.voices.get(t.id)?.setVolume();
    saveBuild();
  });
  list.addEventListener('change', (e) => {
    const row = e.target.closest('.track');
    const t = row && B.tracks.find((x) => x.id === row.dataset.id);
    if (!t || !e.target.matches('.tr-inst')) return;
    t.inst = e.target.value;
    t.sound = null;
    saveBuild();
    if (t.id === B.armedId) syncLiveInstrument();
    toast(`${PARTS[t.part].label}: ${INSTRUMENTS[t.inst].name}`);
  });
  $('#addTrackBtn').addEventListener('click', () => addTrack($('#addTrackSel').value));
  $('#buildRecBtn').addEventListener('click', () => {
    if (PA?.build?.kind === 'record') stopPlayAlong(false);
    else startBuildRun('record');
  });
  $('#buildPlayBtn').addEventListener('click', () => {
    if (PA?.build?.kind === 'play') stopPlayAlong(true);
    else startBuildRun('play');
  });
  $('#buildMixBtn').addEventListener('click', () => {
    if (PA?.build?.kind === 'mix') stopPlayAlong(true);
    else startBuildRun('mix');
  });
  $('#guideChk').addEventListener('change', (e) => { S.buildGuide = e.target.checked; save(); });
}

// ---------------------------------------------------------------- keyboard
const heldKeys = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target.matches('input[type=text], input[type=search], select') || e.metaKey || e.ctrlKey || e.altKey) return;
  const n = Number(e.code.replace('Digit', '').replace('Numpad', ''));
  if (n >= 1 && n <= 7 && /Digit|Numpad/.test(e.code)) {
    e.preventDefault();
    if (e.repeat || heldKeys.has(n)) return;
    heldKeys.add(n);
    if (!engine.ready) return;
    manual = { step: n, oct: e.shiftKey ? 1 : 0 };
    setPlaying(n, manual.oct, 1);
    return;
  }
  if (e.key === 'f' || e.key === 'F') setFull(!document.body.classList.contains('full'));
  if (e.key === 'Escape' && document.body.classList.contains('full')) setFull(false);
  if (e.key === 'ArrowUp') { e.preventDefault(); shiftOctave(1); }
  if (e.key === 'ArrowDown') { e.preventDefault(); shiftOctave(-1); }
  if (e.key === 'c' || e.key === 'C') {
    S.mode = S.mode === 'chords' ? 'notes' : 'chords';
    paintMode();
    musicChanged();
    toast(S.mode === 'chords' ? 'Chords' : 'Single notes');
  }
});
window.addEventListener('keyup', (e) => {
  const n = Number(e.code.replace('Digit', '').replace('Numpad', ''));
  if (!heldKeys.has(n)) return;
  heldKeys.delete(n);
  if (manual?.step === n) {
    const others = [...heldKeys];
    if (others.length) {
      const m = others[others.length - 1];
      manual = { step: m, oct: manual.oct };
      setPlaying(m, manual.oct, 1);
    } else {
      manual = null;
      setPlaying(0, 0, 1);
    }
  }
});

// ---------------------------------------------------------------- instruments
function buildInstrumentPicker() {
  const sel = $('#instSel');
  sel.innerHTML = FAMILIES.map((f) => `<optgroup label="${f}">${INSTRUMENT_LIST.filter((i) => i.family === f)
    .map((i) => `<option value="${i.id}">${i.name}</option>`).join('')}</optgroup>`).join('');
  sel.value = INSTRUMENTS[S.instrument] ? S.instrument : 'piano';
  $('#instHint').textContent = (INSTRUMENTS[S.instrument] || INSTRUMENTS.piano).hint;
  sel.addEventListener('change', () => pickInstrument(sel.value));
}

/** Switch the live instrument and bring in its own attack, drive and vibrato. */
async function pickInstrument(id, quiet) {
  const inst = INSTRUMENTS[id] || INSTRUMENTS.piano;
  S.instrument = inst.id;
  $('#instSel').value = inst.id;
  $('#hudInst').value = inst.id;
  $('#instHint').textContent = inst.hint;
  Object.assign(S.sound, instrumentSound(inst.id));
  S.soundPreset = null;
  paintPresets();
  sliderPainters.forEach((f) => f());
  save();
  if (!engine.ready) return;
  setPlaying(0, 0, 1);
  loadingMsg = `Loading ${inst.name.toLowerCase()}…`;
  try {
    const done = await engine.loadInstrument(inst.id);
    if (done) {
      engine.setSound(S.sound);
      if (!quiet) toast(inst.name);
    }
  } catch (e) {
    console.error(e);
    toast(`The ${inst.name.toLowerCase()} didn’t load. Check your connection and try again.`);
  }
  loadingMsg = '';
}

// ---------------------------------------------------------------- start
async function ensureEngine() {
  if (engine.ready) return;
  const inst = INSTRUMENTS[S.instrument] || INSTRUMENTS.piano;
  loadingMsg = `Loading ${inst.name.toLowerCase()}…`;
  if (inst.id === 'piano') await pianoPromise;
  engine.instrumentId = inst.id;
  await engine.init();
  band.init();
  engine.setTempo(S.tempo);
  loadingMsg = '';
  updateClick();
  if (B.active) syncLiveInstrument();
}

$('#startBtn').addEventListener('click', async () => {
  const btn = $('#startBtn');
  const err = $('#startError');
  btn.disabled = true;
  btn.textContent = 'Starting…';
  err.hidden = true;
  Tone.start(); // must happen right inside the click
  started = true;
  const enginePromise = ensureEngine();
  try {
    S.camId = await tracker.startCamera(S.camId);
    save();
    camOn = true;
    stage.state.camOn = true;
    applyFlip();
    refreshCameras();
  } catch (e) {
    console.warn(e);
    err.hidden = false;
    err.textContent = e && e.name === 'NotAllowedError'
      ? 'The camera was blocked. Allow it in your browser’s address bar and try again, or play with your keyboard instead.'
      : 'I couldn’t start a camera on this device. You can still play with your keyboard or by tapping the pads.';
    btn.disabled = false;
    btn.textContent = 'Try the camera again';
    await enginePromise;
    return;
  }
  $('#startScreen').hidden = true;
  try {
    await enginePromise;
  } catch (e) {
    console.error(e);
    toast('The piano sounds didn’t load. Check your connection and reload.');
  }
  try {
    await modelPromise;
    tracker.start();
  } catch (e) {
    console.error(e);
    toast('Hand tracking couldn’t start in this browser. Try Chrome, or use keys 1–7.');
  }
});

$('#noCamBtn').addEventListener('click', async () => {
  Tone.start();
  started = true;
  $('#startScreen').hidden = true;
  try { await ensureEngine(); } catch (e) { console.error(e); toast('The piano sounds didn’t load. Check your connection and reload.'); }
});

// ---------------------------------------------------------------- camera picker
let cameras = [];
function camKey() {
  const cam = cameras.find((c) => c.deviceId === tracker.cameraId);
  return cam ? cam.label || cam.deviceId : '';
}
function camName(c, i) {
  return (c.label || `Camera ${i + 1}`).replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '');
}
function applyFlip() {
  const key = camKey();
  const flip = !!(key && S.camFlips[key]);
  tracker.flip = flip;
  stage.state.flip = flip;
  $('#flipChk').checked = flip;
}
async function refreshCameras() {
  try { cameras = await HandTracker.listCameras(); } catch { cameras = []; }
  const sel = $('#camSel');
  const cur = tracker.cameraId;
  sel.innerHTML = '';
  cameras.forEach((c, i) => {
    const o = document.createElement('option');
    o.value = c.deviceId;
    o.textContent = camName(c, i);
    sel.append(o);
  });
  sel.value = cur;
  $('#camField').hidden = !camOn || cameras.length === 0;
  applyFlip();
}
async function switchCamera(id) {
  const sel = $('#camSel');
  sel.disabled = true;
  try {
    S.camId = await tracker.startCamera(id);
    save();
    const now = cameras.find((c) => c.deviceId === S.camId);
    if (id && S.camId !== id) toast('That camera didn’t start, so I went back to the usual one. Is its app open?');
    else if (now) toast(`Camera: ${camName(now, cameras.indexOf(now))}`);
  } catch (e) {
    console.warn(e);
    toast('That camera didn’t start. Close other apps that use it and try again.');
  }
  sel.disabled = false;
  refreshCameras();
}

// ---------------------------------------------------------------- help, share, toast
$('#helpBtn').addEventListener('click', () => { $('#helpModal').hidden = false; });
$('#helpClose').addEventListener('click', () => { $('#helpModal').hidden = true; });
$('#helpModal').addEventListener('click', (e) => { if (e.target.id === 'helpModal') $('#helpModal').hidden = true; });
$('#shareBtn').addEventListener('click', async () => {
  const url = location.origin + '/';
  try {
    if (navigator.share && /Mobi|Android|iPhone/i.test(navigator.userAgent)) await navigator.share({ title: 'fingerkeys', text: 'Play piano with your hands', url });
    else { await navigator.clipboard.writeText(url); toast('Link copied'); }
  } catch { /* cancelled */ }
});

let liteSwitchedOff = false;
function setLite(on) {
  S.lite = on;
  $('#liteChk').checked = on;
  tracker.lite = on;
  stage.lite = on;
  save();
  if (camOn) switchCamera(tracker.cameraId);
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------------------------------------------------------------- speed readout
// Counts frames, time spent drawing, and time the page was frozen by long jobs,
// and shows them in the panel footer so slowness can be measured, not guessed.
const speed = { frames: 0, work: 0, blocked: 0, t0: performance.now(), fps: 60, workMs: 0, blockedPct: 0 };
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) speed.blocked += e.duration;
  }).observe({ type: 'longtask', buffered: false });
} catch { /* not supported */ }
function tickSpeed(workMs) {
  speed.frames++;
  speed.work += workMs;
  const now = performance.now();
  const dt = now - speed.t0;
  if (dt < 1000) return;
  speed.fps = Math.round((speed.frames * 1000) / dt);
  speed.workMs = speed.work / Math.max(1, speed.frames);
  speed.blockedPct = Math.min(100, Math.round((speed.blocked / dt) * 100));
  speed.frames = 0; speed.work = 0; speed.blocked = 0; speed.t0 = now;
  const hand = tracker.landmarker || tracker.worker ? ` · hand check ${Math.round(tracker.cost)} ms${tracker.worker ? ' (in the background)' : ''}` : '';
  $('#speedInfo').textContent = `Speed: ${speed.fps} frames a second · drawing ${speed.workMs.toFixed(1)} ms · page frozen ${speed.blockedPct}% of the time${hand}`;
  speed.onSecond?.();
}

document.addEventListener('visibilitychange', () => {
  Object.assign(speed, { frames: 0, work: 0, blocked: 0, t0: performance.now() });
  speed.slow = 0;
});

// Turn on performance mode by itself when the page keeps running slowly,
// unless the player switched it off themselves.
speed.slow = 0;
speed.onSecond = () => {
  if (S.lite || liteSwitchedOff || document.hidden || performance.now() < 6000) { speed.slow = 0; return; }
  const struggling = speed.fps < 24 || speed.blockedPct > 30;
  speed.slow = struggling ? speed.slow + 1 : 0;
  if (speed.slow < 3) return;
  speed.slow = 0;
  setLite(true);
  toast('The page was running slowly, so Performance mode is now on. You can switch it off under Camera.');
};

// ---------------------------------------------------------------- draw loop
function frame() {
  if (document.hidden) { requestAnimationFrame(frame); return; }
  if (PA?.solo) paintSolo();
  const tStart = performance.now();
  const r = tracker.latest;
  const playingDesc = sounding() ? current.desc : null;
  const pickedDesc = !playingDesc && r.pick ? describeStep(r.pick) : null;
  const shown = playingDesc || pickedDesc;
  const wave = engine.ready ? engine.waveform.getValue() : null;
  let peak = 0;
  if (wave) for (let i = 0; i < wave.length; i += 8) { const a = Math.abs(wave[i]); if (a > peak) peak = a; }
  const loud = peak > 0.002;
  paintMeter(peak);
  const label = playingDesc ? playingDesc.label : '';
  const color = shown ? shown.color : STEP_COLORS[0];
  const loopState = looper.state;
  // Redraw the big picture only when something on it changed. Redrawing an
  // unchanged picture 60 times a second kept weak laptops busy and made the
  // whole page feel slow.
  const vt = camOn ? tracker.video.currentTime : -1;
  const sig = `${label}|${color}|${loopState}|${recorder.recording}|${S.swap}|${S.hands}|${camOn}|${stage.box.width}x${stage.box.height}`;
  const fading = Math.abs(stage.fade - (label ? 1 : 0)) > 0.01;
  const changed = sig !== frame.sig || vt !== frame.vt || r !== frame.drawnR || loud || frame.loud
    || fading || recorder.recording || loopState === 'playing' || loopState === 'recording';
  const minGap = stage.lite ? 33 : 0; // performance mode draws at most 30 times a second
  if (changed && tStart - (frame.lastDraw || 0) >= minGap) {
    Object.assign(stage.state, {
      hands: camOn ? r.hands : [],
      label,
      sub: playingDesc ? playingDesc.sub : '',
      color,
      wave,
      silent: !loud,
      loop: { state: loopState, progress: looper.progress() },
      rec: recorder.recording,
      recTime: recorder.recording ? performance.now() - recorder.startedAt : 0,
      swap: S.swap,
      handMode: S.hands,
      chordsMode: S.mode === 'chords',
    });
    stage.draw();
    frame.sig = sig; frame.vt = vt; frame.drawnR = r; frame.loud = loud; frame.lastDraw = tStart;
  }
  renderHint();
  if (r !== frame.lastR) { frame.lastR = r; renderPadStates(); }
  tickSpeed(performance.now() - tStart);
  requestAnimationFrame(frame);
}

buildPanel();
// The chosen song's setup was improved since the last visit: bring it in once.
if (songPreset().setupVer && S.songSetup !== setupKey(S.song)) applySong(S.song);
renderPads();
renderProgression();
requestAnimationFrame(frame);
