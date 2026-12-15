// Sound engine: instruments plug into one shared effects chain.
import * as Tone from 'tone';

import { INSTRUMENTS } from './instruments.js';

// ---- Sound settings ------------------------------------------------------------
// Every slider is 0..1 so the page can show it in plain words.
export const DEFAULT_SOUND = {
  volume: 0.75,
  touch: 0.7,
  brightness: 0.7,
  room: 0.3,
  ring: 0.45,
  echo: 0,
  echoRepeats: 0.35,
  echoSpeed: '8n.',
  shimmer: 0,
  warmth: 0,
  body: 0.5,
  attack: 0,
  drive: 0,
  vibrato: 0,
};

export const SOUND_PRESETS = {
  grand: { label: 'Grand piano', hint: 'Clean and clear, like a piano in a nice room.', ...DEFAULT_SOUND },
  bedroom: { label: 'Soft bedroom', hint: 'Quiet and close, good under a soft voice.', ...DEFAULT_SOUND, touch: 0.45, brightness: 0.42, room: 0.18, ring: 0.5, body: 0.6 },
  nightdrive: { label: 'Late night', hint: 'Dark and spacey with a slow echo. Great for sad songs.', ...DEFAULT_SOUND, touch: 0.55, brightness: 0.38, room: 0.62, ring: 0.75, echo: 0.22, echoRepeats: 0.4, echoSpeed: '4n', shimmer: 0.15 },
  dreamy: { label: 'Dreamy', hint: 'Wobbly, washy and floating.', ...DEFAULT_SOUND, brightness: 0.5, room: 0.78, ring: 0.85, echo: 0.3, echoRepeats: 0.5, shimmer: 0.45 },
  lofi: { label: 'Lo-fi tape', hint: 'Warm, muffled and a bit worn, like an old cassette.', ...DEFAULT_SOUND, brightness: 0.3, warmth: 0.45, shimmer: 0.5, room: 0.3, body: 0.65 },
  fu: { label: 'f u (mxrningstar)', hint: 'Warm, close acoustic guitar with a full low end, matched to the recording.', ...DEFAULT_SOUND, touch: 0.32, brightness: 0.65, room: 0.16, ring: 0.28, body: 0.95 },
  hall: { label: 'Concert hall', hint: 'Huge space with long, ringing notes.', ...DEFAULT_SOUND, brightness: 0.62, room: 0.88, ring: 0.8 },
};

const lerp = (a, b, t) => a + (b - a) * t;
export const ringSeconds = (ring) => lerp(0.12, 6, ring * ring);
export const attackSeconds = (attack) => lerp(0.002, 0.9, Math.pow(attack, 1.5));
export const vibratoDepth = (steady, hand) => Math.min(0.6, steady * 0.15 + hand * 0.35);
export function applyDrive(node, drive) {
  node.wet.value = drive <= 0.01 ? 0 : lerp(0.35, 1, drive);
  node.distortion = lerp(0.25, 0.95, drive);
}

export class SoundEngine {
  constructor() {
    this.ready = false;
    this.instrumentId = 'piano';
    this.sound = { ...DEFAULT_SOUND };
    this.tempo = 80;
  }

  async init() {
    await Tone.start();
    const ctx = Tone.getContext();
    ctx.lookAhead = 0.01; // keep playing feeling instant

    // Per-instrument shaping: amp drive (guitars) and vibrato (steady + from hand waves).
    this.driveNode = new Tone.Distortion({ distortion: 0.4, oversample: '2x', wet: 0 });
    this.vib = new Tone.Vibrato({ frequency: 5.5, depth: 0, maxDelay: 0.006 });
    this.handVib = { depth: 0, rate: 5.5 };
    this.warmthNode = new Tone.Distortion({ distortion: 0.3, oversample: '2x', wet: 0 });
    this.chorus = new Tone.Chorus({ frequency: 0.9, delayTime: 4, depth: 0.6, spread: 120, wet: 0 }).start();
    this.filter = new Tone.Filter({ type: 'lowpass', frequency: 12000, rolloff: -12, Q: 0.3 });
    // Shelf filters, not Tone.EQ3: its bands cancel where they meet and cut a hole near 220–330 Hz.
    this.lowShelf = new Tone.Filter({ type: 'lowshelf', frequency: 220, gain: 0 });
    this.highShelf = new Tone.Filter({ type: 'highshelf', frequency: 3200, gain: 0 });
    this.delay = new Tone.FeedbackDelay({ delayTime: 0.3, feedback: 0.35, wet: 0 });
    this.reverb = new Tone.Reverb({ decay: 3, preDelay: 0.02, wet: 0.3 });
    this.comp = new Tone.Compressor({ threshold: -18, ratio: 3, attack: 0.01, release: 0.2 });
    this.limiter = new Tone.Limiter(-1);
    this.master = new Tone.Volume(-3);
    this.waveform = new Tone.Waveform(512);
    this.meter = new Tone.Meter({ smoothing: 0.85 });

    Tone.connectSeries(this.driveNode, this.vib, this.warmthNode, this.chorus, this.filter, this.lowShelf, this.highShelf, this.delay, this.reverb, this.comp, this.limiter, this.master);
    this.master.connect(Tone.getDestination());
    this.master.connect(this.waveform);
    this.master.connect(this.meter);

    // A tap for recording (instrument + optional microphone).
    const raw = ctx.rawContext;
    this.recDest = raw.createMediaStreamDestination();
    this.master.connect(this.recDest);

    // Metronome goes to the speakers only, never into recordings.
    this.click = new Tone.MembraneSynth({ pitchDecay: 0.008, octaves: 2, envelope: { attack: 0.001, decay: 0.08, sustain: 0 }, volume: -12 }).toDestination();

    await this.loadInstrument(this.instrumentId);
    this.applySound();
    this.ready = true;
  }

  /** The first stage instruments plug into (drive → vibrato → shared effects). */
  get input() { return this.driveNode; }

  async loadInstrument(id) {
    const inst = INSTRUMENTS[id] || INSTRUMENTS.piano;
    const ticket = (this._loadTicket = (this._loadTicket || 0) + 1);
    await inst.load();
    if (ticket !== this._loadTicket) return false; // someone picked another instrument meanwhile
    this.live?.releaseAll?.();
    const oldLive = this.live;
    const oldLoop = this.loopVoice;
    this.live = inst.createVoice();
    this.loopVoice = inst.createVoice();
    this.live.connect(this.driveNode);
    this.loopVoice.connect(this.driveNode);
    this.instrumentId = inst.id;
    this.applySound();
    setTimeout(() => { oldLive?.dispose(); oldLoop?.dispose(); }, 1500);
    return true;
  }

  /** Hand wave → vibrato. depth 0..1, rate in Hz. */
  setHandVibrato(depth, rate) {
    this.handVib = { depth, rate };
    if (this.ready) this.applyVibrato();
  }

  applyVibrato() {
    const d = vibratoDepth(this.sound.vibrato, this.handVib.depth);
    this.vib.depth.rampTo(d, 0.08);
    this.vib.frequency.rampTo(this.handVib.depth > 0.05 ? this.handVib.rate : 5.5, 0.15);
  }

  setSound(patch) {
    Object.assign(this.sound, patch);
    if (this.ready) this.applySound(Object.keys(patch));
  }

  setTempo(bpm) {
    this.tempo = bpm;
    Tone.getTransport().bpm.value = bpm;
    if (this.ready) this.applySound(['echoSpeed']);
  }

  applySound(keys) {
    const s = this.sound;
    const all = !keys;
    const has = (k) => all || keys.includes(k);
    if (has('volume')) this.master.volume.rampTo(s.volume <= 0.01 ? -Infinity : lerp(-30, 6, s.volume), 0.05);
    if (has('brightness')) {
      this.filter.frequency.rampTo(this.baseCutoff() * Math.pow(2, (this.tilt || 0) * 1.6), 0.05);
      this.highShelf.gain.value = lerp(-6, 4, s.brightness);
    }
    if (has('body')) this.lowShelf.gain.value = lerp(-8, 8, s.body);
    if (has('warmth')) {
      this.warmthNode.wet.value = lerp(0, 0.55, s.warmth);
      this.warmthNode.distortion = lerp(0.1, 0.5, s.warmth);
    }
    if (has('shimmer')) this.chorus.wet.value = lerp(0, 0.75, s.shimmer);
    if (has('echo')) this.delay.wet.value = lerp(0, 0.5, s.echo);
    if (has('echoRepeats')) this.delay.feedback.value = lerp(0.05, 0.75, s.echoRepeats);
    if (has('echoSpeed')) {
      const beat = 60 / this.tempo;
      const mult = { '4n': 1, '8n': 0.5, '8n.': 0.75, '16n': 0.25 }[s.echoSpeed] ?? 0.75;
      this.delay.delayTime.rampTo(Math.min(1, beat * mult), 0.1);
    }
    if (has('room')) {
      this.reverb.wet.value = lerp(0, 0.7, s.room);
      clearTimeout(this._revTimer);
      const decay = lerp(1.2, 7, s.room);
      this._revTimer = setTimeout(() => { this.reverb.decay = decay; }, all ? 0 : 250);
    }
    if (has('ring')) {
      const r = ringSeconds(s.ring);
      if (this.live) this.live.release = r;
      if (this.loopVoice) this.loopVoice.release = r;
    }
    if (has('attack')) {
      const a = attackSeconds(s.attack);
      if (this.live) this.live.attack = a;
      if (this.loopVoice) this.loopVoice.attack = a;
    }
    if (has('drive')) applyDrive(this.driveNode, s.drive);
    if (has('vibrato')) this.applyVibrato();
  }

  baseCutoff() {
    return 500 * Math.pow(36, this.sound.brightness);
  }

  /** Wrist tilt (-1..1) leans the tone darker or brighter around the Brightness setting. */
  setTilt(t) {
    this.tilt = t;
    if (!this.ready) return;
    const f = Math.min(20000, Math.max(200, this.baseCutoff() * Math.pow(2, t * 1.6)));
    this.filter.frequency.rampTo(f, 0.06);
  }

  velocity(extra = 1) {
    return Math.max(0.05, Math.min(1, lerp(0.3, 1, this.sound.touch) * extra));
  }

  /** Play notes now. strumMs spreads chord notes out low to high. */
  noteOn(notes, { strumMs = 0, gain = 1, voice = this.live, time } = {}) {
    if (!voice || !voice.loaded) return;
    const t0 = time ?? Tone.now();
    const v = this.velocity(gain);
    notes.forEach((n, i) => {
      voice.triggerAttack(Tone.Frequency(n, 'midi').toNote(), t0 + (i * strumMs) / 1000, v * (i === 0 && notes.length > 2 ? 0.9 : 1));
    });
  }

  noteOff(notes, { voice = this.live, time } = {}) {
    if (!voice) return;
    const t = time ?? Tone.now();
    for (const n of notes) voice.triggerRelease(Tone.Frequency(n, 'midi').toNote(), t);
  }

  allOff() {
    this.live?.releaseAll();
    this.loopVoice?.releaseAll();
  }

  tick(time, accent) {
    this.click.triggerAttackRelease(accent ? 'C6' : 'G5', 0.03, time, accent ? 1 : 0.6);
  }

  level() {
    const v = this.meter?.getValue();
    return typeof v === 'number' ? v : -Infinity;
  }
}

export { Tone, INSTRUMENTS };
