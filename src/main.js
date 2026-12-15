import { SoundEngine, SOUND_PRESETS, DEFAULT_SOUND, INSTRUMENTS, Tone } from './audio.js';
import { INSTRUMENT_LIST, FAMILIES, instrumentSound } from './instruments.js';
import { HandTracker } from './hands.js';
import { decideStep } from './fingers.js';
import { Stage, STEP_COLORS } from './stage.js';
import { Recorder, Looper } from './recorder.js';
import { Band } from './band.js';
import {
  KEY_ROOTS, SCALES, presetRows, sectionAt, songBars, noteForStep, diatonicChord, parseChord, voiceChord, usesFlats, pcName,
} from './music.js';
import { ALL_PRESETS, SONGS, searchPresets } from './songs.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

// ---------------------------------------------------------------- settings
const SAVE_KEY = 'fingerkeys:v1';
const defaults = {
  mode: 'notes', song: 'scale', custom: 'Am F C G', rootPc: 0, scaleId: 'major', octave: 4,
  bass: true, sevenths: false, strum: 0.15, hands: 'two', swap: false, instrument: 'piano', handVib: true, vibSense: 0.5, camId: '', camFlips: {}, lite: false, heightVol: false, tiltTone: true,
  sound: { ...DEFAULT_SOUND }, soundPreset: 'grand', recKind: 'video', voice: true, mic: 0.5, snap: true,
  tempo: 80, click: false, bandOn: true, bandVol: 0.6, practice: 1,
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

function describeStep(step, octShift = 0) {
  if (!step) return null;
  const flats = usesFlats(S.rootPc, SCALES[S.scaleId].family);
  const color = STEP_COLORS[(step - 1) % 7];
  if (S.mode === 'chords') {
    const slots = slotChords();
    let chord;
    if (slots) {
      chord = slots[step - 1];
      if (!chord) return null;
    } else {
      chord = diatonicChord(step, { rootPc: S.rootPc, scaleId: S.scaleId, sevenths: S.sevenths });
    }
    return {
      notes: voiceChord(chord, { octave: S.octave + octShift, bass: S.bass }),
      label: chord.name,
      sub: chord.roman || `finger ${step}`,
      color,
    };
  }
  const scale = SCALES[S.scaleId];
  const { midi, degreeIndex, octaveUp } = noteForStep(step, { rootPc: S.rootPc, scaleId: S.scaleId, octave: S.octave + octShift });
  const roman = scale.steps.length === 7 ? ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'][degreeIndex] : `note ${degreeIndex + 1}`;
  return { notes: [midi], label: pcName(midi, flats), sub: roman + (octaveUp ? ' ↑' : ''), color };
}

// ---------------------------------------------------------------- playing
let current = { key: null, notes: [], step: 0, desc: null };
let songPos = 0;
let PA = null; // play along with the band: { bars, loop, bar, beat, tick, id, hits }
let manual = null; // { step, oct } from keyboard or pads

function strumMs() { return S.mode === 'chords' ? Math.round(S.strum * 120) : 0; }

function setPlaying(step, octShift, gain) {
  const key = step ? `${step}|${octShift}|${settingsVer}` : null;
  if (key === current.key) return;
  if (current.notes.length) {
    engine.noteOff(current.notes);
    looper.capture('off', current.notes);
  }
  if (!step || !engine.ready) {
    current = { key: null, notes: [], step: 0, desc: null };
    renderPadStates();
    return;
  }
  const d = describeStep(step, octShift);
  if (!d) {
    current = { key, notes: [], step, desc: null };
    renderPadStates();
    return;
  }
  const opts = { strumMs: strumMs(), gain };
  engine.noteOn(d.notes, opts);
  looper.capture('on', d.notes, opts);
  current = { key, notes: d.notes, step, desc: d };
  advanceSong(step);
  renderPadStates();
}

function songFlow() {
  const p = songPreset();
  if (S.mode !== 'chords') return null;
  const rows = presetRows(p);
  return rows ? rows.flat() : null;
}

function advanceSong(step) {
  if (PA) { if (playAlongNow()?.step === step) PA.hits.add(playAlongSlot()); return; }
  const flat = songFlow();
  if (!flat) return;
  if (flat[songPos % flat.length] === step) {
    songPos = (songPos + 1) % flat.length;
    renderProgression();
  }
}

function nextSongStep() {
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
  const { step, octave } = decideStep(r.pick, r.play, S.hands);
  let gain = 1;
  if (S.heightVol && r.playY != null) gain = Math.max(0.3, Math.min(1.15, 1.3 - r.playY * 1.1));
  setPlaying(step, octave, gain);

  const h = S.hands === 'one' ? r.pickHand : r.playHand;
  let t = 0;
  if (S.tiltTone && h) {
    const deg = h.roll;
    const dz = 8;
    const adj = Math.abs(deg) < dz ? 0 : deg - Math.sign(deg) * dz;
    t = Math.max(-1, Math.min(1, adj / 40));
  }
  tiltSmooth += (t - tiltSmooth) * 0.25;
  const wob = S.hands === 'one' ? r.pickWob : r.playWob;
  const vd = S.handVib && wob ? wob.depth : 0;
  if (Math.abs(vd - (engine.handVib?.depth ?? 0)) > 0.02 || (vd > 0 && Math.abs(wob.rate - engine.handVib.rate) > 0.3)) engine.setHandVibrato(vd, wob ? wob.rate : 5.5);
  liveVib = { depth: vd, rate: wob ? wob.rate : 5.5 };
  if (Math.abs(tiltSmooth - (engine.tilt || 0)) > 0.02) engine.setTilt(tiltSmooth);
};

// ---------------------------------------------------------------- pads under the stage
const FINGER_LABELS = ['1 ☝️', '2 ✌️', '3', '4', '5 🖐️', '6 🤘', '7 🤟'];

function renderPads() {
  lastPadKey = "";
  const wrap = $('#pads');
  wrap.innerHTML = '';
  for (let step = 1; step <= 7; step++) {
    const d = describeStep(step);
    const el = document.createElement('div');
    el.className = 'pad' + (d ? '' : ' empty');
    el.dataset.step = step;
    el.style.setProperty('--c', STEP_COLORS[step - 1]);
    el.innerHTML = `<div class="fing">${FINGER_LABELS[step - 1]}</div><div class="nm">${d ? d.label : '–'}</div><div class="rn">${d ? d.sub : ''}</div>`;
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

let lastPadKey = '';
function renderPadStates() {
  const picked = manual ? manual.step : tracker.latest.pick;
  const next = nextSongStep();
  const play = tracker.latest.play;
  // Only touch the page when something shown actually changed.
  const key = `${current.step}|${current.notes.length > 0}|${picked}|${next}|${play}|${camOn}`;
  if (key === lastPadKey) return;
  lastPadKey = key;
  $$('#pads .pad').forEach((el) => {
    const s = Number(el.dataset.step);
    el.classList.toggle('on', current.step === s && current.notes.length > 0);
    el.classList.toggle('picked', picked === s);
    el.classList.toggle('next', next === s && current.step !== s);
  });
  $$('#playGuide span').forEach((el) => {
    const g = Number(el.dataset.g);
    const on = play === g || (g === 1 && play >= 4);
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
  if (current.notes.length) {
    return `Playing <b>${current.desc.label}</b>${nextTxt || (S.hands === 'two' && !manual ? ` · make a fist with your ${playSide} hand to stop` : '')}`;
  }
  if (!camOn) return `Hold keys <b>1–7</b> or press the pads below to play${nextTxt}`;
  if (!modelReady) return 'Loading hand tracking…';
  const r = tracker.latest;
  const pickH = r.pickHand;
  const playH = r.playHand;
  if (!pickH && !playH) return 'Hold your hands up so the camera can see them';
  if (S.hands === 'one') {
    if (!r.pick) return 'Raise 1 to 5 fingers to play';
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
    ? 'Like the video: one hand picks, the other starts and stops the sound.'
    : 'Just one hand: raise fingers and it plays right away. Make a fist to stop. 🤘 and 🤟 still work.';
  $('#playGuide').classList.toggle('single', S.hands === 'one');
  $('#playGuide').hidden = S.hands === 'one';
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
  } else {
    box.innerHTML = rows.map(rowHtml).join('');
  }
}

function applySong(id) {
  stopPlayAlong(true);
  S.song = id;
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
  if (p.sound) { applySoundPreset(p.sound, true); changes.push(SOUND_PRESETS[p.sound].label + ' sound'); }
  paintMode();
  musicChanged();
  if (changes.length) toast(`Set up for ${p.title}: ${changes.join(', ')}`);
}

let paintMode = () => {};
let paintRecKind = () => {};

function buildPanel() {
  // Tabs
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('on', x === t));
    $$('.tabpane').forEach((p) => p.classList.toggle('on', p.dataset.pane === t.dataset.tab));
  }));

  paintMode = seg('#modeSeg', 'mode', musicChanged);
  seg('#handSeg', 'hands', () => { paintPlayPanel(); });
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
    if (PA) Tone.getTransport().bpm.value = S.tempo * S.practice;
  });
  $('#bandChk').addEventListener('change', (e) => { S.bandOn = e.target.checked; band.setOn(S.bandOn); save(); });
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
    S.lite = lite.checked;
    tracker.lite = S.lite;
    stage.lite = S.lite;
    save();
    if (camOn) switchCamera(tracker.cameraId);
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (camOn) refreshCameras(); });

  const swap = $('#swapChk');
  swap.checked = S.swap;
  swap.addEventListener('change', () => { S.swap = swap.checked; tracker.swap = S.swap; save(); });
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
  sel.disabled = !p.sections;
  $('#speedSel').value = String(S.practice);
  $('#bandChk').checked = S.bandOn;
  paintPlayAlongBtn();
}

function paintPlayAlongBtn() {
  const btn = $('#playAlongBtn');
  btn.textContent = PA ? 'Stop' : 'Play along';
  btn.classList.toggle('on', !!PA);
}

function lessonLabel(step) {
  const d = describeStep(step);
  return { f: FINGER_LABELS[step - 1].split(' ').pop(), name: d?.label || '' };
}

function barOfSection(i) {
  const sec = PA.bars[i].section;
  let n = 1;
  for (let j = i - 1; j >= 0 && PA.bars[j].section === sec; j--) n++;
  return n;
}

function renderLesson() {
  const el = $('#lesson');
  if (!PA) { el.hidden = true; return; }
  el.hidden = false;
  $$('#lsBeats i').forEach((b, k) => b.classList.toggle('on', k <= PA.beat));
  const p = songPreset();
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

async function startPlayAlong() {
  if (!started) { toast('Turn on the camera first, or choose “No camera”, then press Play along.'); return; }
  await Tone.start();
  if (!engine.ready) { try { await ensureEngine(); } catch { return; } }
  band.init();
  if (looper.state === 'playing') looper.stopPlaying();
  const p = songPreset();
  const from = p.sections ? Number($('#startPartSel').value || 0) : 0;
  const { bars, loop } = songBars(p, from);
  if (!bars.length) return;
  const tr = Tone.getTransport();
  tr.bpm.value = S.tempo * S.practice;
  const run = { bars, loop, bar: -1, half: false, beat: -1, tick: 0, hits: new Set(), id: null };
  PA = run;
  const q = () => Tone.Time('4n').toSeconds();
  const draw = (fn, time) => Tone.getDraw().schedule(() => { if (PA === run) fn(); }, time);
  run.id = tr.scheduleRepeat((time) => {
    if (PA !== run) return;
    const i = run.tick++;
    if (i === 0) {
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
    }
    const bar = run.bars[b];
    const chord = slotChords()?.[bar.step - 1];
    const second = bar.second && slotChords()?.[bar.second.step - 1];
    if (band.on) band.playBar(time, chord, { kind: bar.kind, fill: bar.fill, second });
    for (let k = 0; k < 4; k++) {
      if (!band.on) engine.tick(time + k * q(), k === 0);
      draw(() => {
        if (k === 0 || (k === 2 && bar.second)) {
          run.bar = b;
          run.half = k === 2;
          const now = playAlongNow();
          songPos = now.chip;
          if (current.step === now.step && current.notes.length) run.hits.add(playAlongSlot());
          renderProgression();
          renderPadStates();
        }
        run.beat = k;
        renderLesson();
      }, time + k * q());
    }
  }, '1m', tr.state === 'started' ? tr.nextSubdivision('1m') : 0);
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
  if (!quiet) {
    const playable = run.bars.reduce((n, b, k) => n + (b.kind !== 'hold' && k <= run.bar ? 1 : 0)
      + (b.second && (k < run.bar || (k === run.bar && run.half)) ? 1 : 0), 0);
    if (playable) toast(`You played ${Math.min(run.hits.size, playable)} of ${playable} chords on time`);
  }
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

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------------------------------------------------------------- draw loop
function frame() {
  if (document.hidden) { requestAnimationFrame(frame); return; }
  const r = tracker.latest;
  const playingDesc = current.notes.length ? current.desc : null;
  const pickedDesc = !playingDesc && r.pick ? describeStep(r.pick) : null;
  const shown = playingDesc || pickedDesc;
  Object.assign(stage.state, {
    hands: camOn ? r.hands : [],
    label: playingDesc ? playingDesc.label : '',
    sub: playingDesc ? playingDesc.sub : '',
    color: shown ? shown.color : STEP_COLORS[0],
    wave: engine.ready ? engine.waveform.getValue() : null,
    loop: { state: looper.state, progress: looper.progress() },
    rec: recorder.recording,
    recTime: recorder.recording ? performance.now() - recorder.startedAt : 0,
    swap: S.swap,
  });
  stage.draw();
  renderHint();
  if (r !== frame.lastR) { frame.lastR = r; renderPadStates(); }
  requestAnimationFrame(frame);
}

buildPanel();
renderPads();
renderProgression();
requestAnimationFrame(frame);
