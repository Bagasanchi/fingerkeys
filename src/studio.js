// "Build the song": record one instrument at a time over the song.
// Tracks store what you played (not audio), so they stay in time and can be
// turned up, muted or redone. The voice track is the one real audio recording.
import * as Tone from 'tone';
import { INSTRUMENTS } from './instruments.js';
import { attackSeconds, ringSeconds, applyDrive, vibratoDepth } from './audio.js';

// ---- Drum beats -------------------------------------------------------------------
// The picking hand chooses a beat (1–7 fingers), the playing hand starts and
// stops it. Each beat is 16 steps (sixteenth notes) of one 4/4 bar.
const x = (s) => s.split('').map((c) => (c === 'x' ? 1 : c === 'o' ? 0.55 : 0));
export const BEATS = [
  { name: 'Basic beat', sub: 'kick, snare, hats', kick: x('x.........x.....'), snare: x('....x.......x...'), hat: x('x.x.x.x.x.x.x.x.') },
  { name: 'Busy beat', sub: 'more kick and hats', kick: x('x.....x...x..x..'), snare: x('....x.......x..o'), hat: x('xoxoxoxoxoxoxoxo') },
  { name: 'Half time', sub: 'slow and heavy', kick: x('x.......x.....x.'), snare: x('........x.......'), hat: x('x...x...x...x...') },
  { name: 'Four on the floor', sub: 'dance kick', kick: x('x...x...x...x...'), clap: x('....x.......x...'), open: x('..x...x...x...x.') },
  { name: 'Drum fill', sub: 'snare roll', kick: x('x...............'), snare: x('..o.o.ooxoxoxxxx'), tom: x('........x.x.x...') },
  { name: 'Crash and hold', sub: 'cymbal hit', kick: x('x...............'), crash: x('x...............') },
  { name: 'Just hats', sub: 'quiet ticking', hat: x('xoxoxoxoxoxoxoxo') },
];

export class Kit {
  constructor(output) {
    this.out = output;
    const env = (a, d) => ({ attack: a, decay: d, sustain: 0, release: 0.01 });
    this.kick = new Tone.MembraneSynth({ pitchDecay: 0.045, octaves: 6, envelope: env(0.001, 0.4), volume: -2 }).connect(output);
    const snHp = new Tone.Filter(1800, 'bandpass').connect(output);
    this.snare = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: env(0.001, 0.16), volume: -8 }).connect(snHp);
    this.snareBody = new Tone.MembraneSynth({ pitchDecay: 0.02, octaves: 2, envelope: env(0.001, 0.12), volume: -14 }).connect(output);
    const hatHp = new Tone.Filter(8000, 'highpass').connect(output);
    this.hat = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: env(0.001, 0.04), volume: -20 }).connect(hatHp);
    this.open = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: env(0.001, 0.25), volume: -22 }).connect(hatHp);
    const crHp = new Tone.Filter(5000, 'highpass').connect(output);
    this.crash = new Tone.NoiseSynth({ noise: { type: 'pink' }, envelope: env(0.001, 1.6), volume: -16 }).connect(crHp);
    const clapBp = new Tone.Filter(1200, 'bandpass').connect(output);
    this.clap = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: env(0.004, 0.12), volume: -10 }).connect(clapBp);
    this.tom = new Tone.MembraneSynth({ pitchDecay: 0.06, octaves: 3, envelope: env(0.001, 0.3), volume: -8 }).connect(output);
    this.nodes = [snHp, hatHp, crHp, clapBp];
  }

  /** Play step `i` (0..15) of beat number `beat` (1..7) at `time`. */
  step(beat, i, time, gain = 1) {
    const b = BEATS[beat - 1];
    if (!b) return;
    const hit = (lane, fn) => { const v = b[lane]?.[i]; if (v) fn(v * gain); };
    hit('kick', (v) => this.kick.triggerAttackRelease('C1', '8n', time, v));
    hit('snare', (v) => { this.snare.triggerAttackRelease('16n', time, v); this.snareBody.triggerAttackRelease('G2', '16n', time, v); });
    hit('hat', (v) => this.hat.triggerAttackRelease('32n', time, v));
    hit('open', (v) => this.open.triggerAttackRelease('8n', time, v));
    hit('crash', (v) => this.crash.triggerAttackRelease('2n', time, v));
    hit('clap', (v) => this.clap.triggerAttackRelease('16n', time, v));
    hit('tom', (v) => this.tom.triggerAttackRelease(i < 10 ? 'G2' : 'D2', '8n', time, v));
  }

  dispose() {
    [this.kick, this.snare, this.snareBody, this.hat, this.open, this.crash, this.clap, this.tom, ...this.nodes].forEach((n) => n.dispose());
  }
}

// ---- Track parts ------------------------------------------------------------------------
export const PARTS = {
  drums: { label: 'Drums', hint: 'Your left hand picks a beat (1 to 7 fingers, shown on the pads). The beat keeps going while your right hand holds up a finger, in time with the song. Make a fist to stop it.' },
  bass: { label: 'Bass line', hint: 'Your left hand picks the chord, the same fingers as the Play tab, and you play its lowest note. Right hand: one finger plays, two goes an octave up, three an octave down.' },
  chords: { label: 'Chords', hint: 'The same as the Play tab: your left hand picks the chord, your right hand plays it. Follow Now and Next on the video.' },
  notes: { label: 'Melody', hint: 'Your left hand picks a note of the scale, your right hand plays it. Shake your playing hand gently side to side for vibrato.' },
  voice: { label: 'Your voice', hint: 'Sing or rap over everything you have recorded. Wear headphones, so the microphone hears only you and not the song.' },
};

export const DEFAULT_TRACKS = [
  { id: 'drums', part: 'drums', inst: null },
  { id: 'bass', part: 'bass', inst: 'ebass' },
  { id: 'chords', part: 'chords', inst: 'piano' },
  { id: 'melody', part: 'notes', inst: 'violin' },
  { id: 'voice', part: 'voice', inst: null },
];

export function newTrack(part, inst, id) {
  return { id: id || `${part}-${Math.random().toString(36).slice(2, 7)}`, part, inst, vol: 0.8, mute: false, events: [], vib: [], sound: null };
}

export { snap16, stateAt, eventsIn, mergeTake, mergeVib, filledBars, same } from './takes.js';

// ---- Playback voices ------------------------------------------------------------------
/** The sound chain for one track: instrument → drive → vibrato → volume → shared effects. */
export class TrackVoice {
  constructor(track, dest) {
    this.track = track;
    this.vol = new Tone.Volume(0);
    this.vib = new Tone.Vibrato({ frequency: 5.5, depth: 0, maxDelay: 0.006 });
    this.drive = new Tone.Distortion({ distortion: 0.4, oversample: '2x', wet: 0 });
    this.drive.chain(this.vib, this.vol, dest);
    this.voice = null;
    this.kit = null;
    this.held = [];
    this.ringing = new Set();
  }

  async prepare() {
    const t = this.track;
    if (t.part === 'drums') {
      if (!this.kit) this.kit = new Kit(this.vol);
    } else if (t.part !== 'voice') {
      const inst = INSTRUMENTS[t.inst] || INSTRUMENTS.piano;
      await inst.load();
      if (!this.voice || this.instId !== inst.id) {
        this.voice?.dispose();
        this.voice = inst.createVoice();
        this.voice.connect(this.drive);
        this.instId = inst.id;
      }
      const s = t.sound || inst.defaults;
      this.voice.attack = attackSeconds(s.attack ?? 0);
      this.voice.release = ringSeconds(s.ring ?? 0.45);
      applyDrive(this.drive, s.drive ?? 0);
      this.steadyVib = s.vibrato ?? 0;
    }
    this.setVolume();
  }

  setVolume() {
    const t = this.track;
    this.vol.volume.value = t.mute || t.vol <= 0.01 ? -Infinity : 20 * Math.log10(t.vol) + 2;
  }

  /** Change what's held at `time` to `notes` (null = silence). */
  play(notes, time, strumMs = 0, velocity = 0.75) {
    if (!this.voice) return;
    for (const n of this.held) this.voice.triggerRelease(Tone.Frequency(n, 'midi').toNote(), time);
    this.held = notes ? [...notes] : [];
    this.held.forEach((n, i) => this.voice.triggerAttack(Tone.Frequency(n, 'midi').toNote(), time + (i * strumMs) / 1000, velocity));
  }

  /** One guitar hit (see guitarHit in music.js). Strings ring until struck again or damped. */
  hit(h, time, velocity = 0.52) {
    if (!this.voice || !h) return;
    h.notes.forEach((n, i) => {
      const name = Tone.Frequency(n, 'midi').toNote();
      const t = time + (i * h.spread) / 1000;
      if (this.ringing.has(name)) this.voice.triggerRelease(name, t);
      this.voice.triggerAttack(name, t, Math.min(1, velocity * h.gain * (h.gains?.[i] ?? 1)));
      this.ringing.add(name);
    });
  }

  /** Stop every ringing string (the chord changed or was let go). */
  damp(time) {
    for (const name of this.ringing) this.voice?.triggerRelease(name, time);
    this.ringing.clear();
  }

  /** Pick one note of a chord (a picked guitar), letting it ring for `ring` seconds. */
  pick(note, time, ring, velocity = 0.7) {
    if (!this.voice || note == null) return;
    for (const n of this.held) this.voice.triggerRelease(Tone.Frequency(n, 'midi').toNote(), time);
    this.held = [];
    const name = Tone.Frequency(note, 'midi').toNote();
    this.voice.triggerAttack(name, time, velocity);
    this.voice.triggerRelease(name, time + ring);
  }

  vibrato(depth, rate, time) {
    const d = vibratoDepth(this.steadyVib || 0, depth);
    this.vib.depth.setValueAtTime(d, time);
    this.vib.frequency.setValueAtTime(depth > 0.05 ? rate : 5.5, time);
  }

  stop(time) {
    if (this.voice) {
      this.voice.releaseAll(time);
      this.held = [];
      this.ringing.clear();
    }
    this.vib.depth.cancelScheduledValues(0);
    this.vib.depth.value = 0;
  }

  dispose() {
    this.voice?.dispose();
    this.kit?.dispose();
    [this.drive, this.vib, this.vol].forEach((n) => n.dispose());
  }
}
