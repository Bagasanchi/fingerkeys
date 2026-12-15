// A small backing band (drums and bass) made from synthesizers, so it sounds
// original and needs no extra downloads. It plays one bar at a time; the song
// runner in main.js tells it which chord each bar is.
import { Tone } from './audio.js';

const lerp = (a, b, t) => a + (b - a) * t;

export class Band {
  constructor(engine) {
    this.engine = engine;
    this.ready = false;
    this.volume = 0.6;
    this.on = true;
  }

  init() {
    if (this.ready) return;
    this.bus = new Tone.Volume(-8);
    // Into the limiter, so the band is in the speakers and in recordings,
    // but skips the piano's own effects (echo, shimmer and so on).
    this.bus.connect(this.engine.limiter);

    const room = new Tone.Reverb({ decay: 1.4, wet: 0.18 }).connect(this.bus);

    this.kick = new Tone.MembraneSynth({
      pitchDecay: 0.045, octaves: 6, oscillator: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.42, sustain: 0, release: 0.1 }, volume: -2,
    }).connect(this.bus);

    // Snare: a short noise burst plus a little tone for body.
    const snareFilter = new Tone.Filter({ type: 'bandpass', frequency: 1900, Q: 0.7 }).connect(room);
    this.snare = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.17, sustain: 0 }, volume: -10 }).connect(snareFilter);
    this.snareBody = new Tone.MembraneSynth({ pitchDecay: 0.02, octaves: 2, envelope: { attack: 0.001, decay: 0.12, sustain: 0 }, volume: -16 }).connect(room);

    // Hats: high-passed noise, short.
    const hatFilter = new Tone.Filter({ type: 'highpass', frequency: 7500 }).connect(this.bus);
    this.hat = new Tone.NoiseSynth({ noise: { type: 'white' }, envelope: { attack: 0.001, decay: 0.045, sustain: 0 }, volume: -22 }).connect(hatFilter);

    // Bass: a round, soft synth bass.
    this.bass = new Tone.MonoSynth({
      oscillator: { type: 'triangle' },
      filter: { Q: 1, type: 'lowpass', rolloff: -24 },
      envelope: { attack: 0.01, decay: 0.3, sustain: 0.7, release: 0.25 },
      filterEnvelope: { attack: 0.01, decay: 0.25, sustain: 0.4, release: 0.3, baseFrequency: 120, octaves: 2.2 },
      volume: -6,
    }).connect(this.bus);

    this.ready = true;
    this.applyVolume();
  }

  setVolume(v) { this.volume = v; this.applyVolume(); }
  setOn(on) { this.on = on; this.applyVolume(); }

  applyVolume() {
    if (!this.ready) return;
    this.bus.mute = !this.on || this.volume <= 0.001;
    this.bus.volume.rampTo(lerp(-30, 0, this.volume), 0.05);
  }

  /** Low bass note (MIDI) for a chord: its bass or root, between A1 and G#2. */
  static bassMidi(chord) {
    const pc = chord.bassPc ?? chord.rootPc;
    let m = 33 + ((pc - 9 + 12) % 12); // 33 = A1
    return m;
  }

  /**
   * Plays one 4/4 bar starting at `time`.
   * kind: 'groove' (normal), 'last' (one hit, let it ring), 'hold' (silent bar).
   * second: the chord for beats 3 and 4, if it changes halfway.
   */
  playBar(time, chord, { kind = 'groove', fill = false, second = null, drums = true, bass = true, style = null, energy = 2 } = {}) {
    if (!this.ready || !chord) return;
    const q = Tone.Time('4n').toSeconds();
    const e = q / 2;
    const s = q / 4;
    const root = Tone.Frequency(Band.bassMidi(chord), 'midi');
    const fifth = Tone.Frequency(Band.bassMidi(chord) + 7, 'midi');
    const octave = Tone.Frequency(Band.bassMidi(chord) + 12, 'midi');

    if (kind === 'hold') return;
    if (kind === 'last') {
      if (drums) this.kick.triggerAttackRelease('C1', '8n', time, 0.9);
      if (bass) this.bass.triggerAttackRelease(root, q * 7, time, 0.85);
      return;
    }
    if (style === 'rock') {
      if (drums) this.rockDrums(time, fill, energy);
      if (bass) this.rockBass(time, chord, second, energy);
      return;
    }
    if (drums) this.drumBar(time, fill);
    if (bass) this.bassBar(time, root, fifth, octave, second);
  }

  /**
   * A slow rock band that grows and falls back.
   * energy 1: kick on 1, a soft snare on 3, soft eighth hats.
   * energy 2: the full beat, snare on 2 and 4, sixteenth hats.
   */
  rockDrums(time, fill, energy) {
    const q = Tone.Time('4n').toSeconds();
    const s = q / 4;
    if (energy <= 1) {
      this.kick.triggerAttackRelease('C1', '8n', time, 0.8);
      this.snare.triggerAttackRelease('16n', time + 2 * q, 0.4);
      this.snareBody.triggerAttackRelease('G2', '16n', time + 2 * q, 0.5);
      for (let i = 0; i < 8; i++) this.hat.triggerAttackRelease('32n', time + i * 2 * s, i % 2 ? 0.25 : 0.45);
      if (fill) for (let k = 0; k < 4; k++) this.snare.triggerAttackRelease('32n', time + 3 * q + k * s, 0.3 + k * 0.12);
      return;
    }
    this.kick.triggerAttackRelease('C1', '8n', time, 1);
    this.kick.triggerAttackRelease('C1', '8n', time + q + 2 * s, 0.6);
    this.kick.triggerAttackRelease('C1', '8n', time + 2 * q, 0.9);
    this.kick.triggerAttackRelease('C1', '8n', time + 3 * q + 2 * s, 0.55);
    for (const b of [1, 3]) {
      this.snare.triggerAttackRelease('16n', time + b * q, 1);
      this.snareBody.triggerAttackRelease('G2', '16n', time + b * q, 0.9);
    }
    for (let i = 0; i < 16; i++) this.hat.triggerAttackRelease('32n', time + i * s, i % 4 === 0 ? 0.8 : i % 2 ? 0.3 : 0.55);
    if (fill) for (let k = 1; k < 4; k++) this.snare.triggerAttackRelease('32n', time + 3 * q + k * s, 0.5 + k * 0.15);
  }

  /** Rock bass: long root notes when it's light, steady eighths when it's full. */
  rockBass(time, chord, second, energy) {
    const q = Tone.Time('4n').toSeconds();
    const e = q / 2;
    const rootOf = (c) => Tone.Frequency(Band.bassMidi(c), 'midi');
    const a = rootOf(chord);
    const b = second ? rootOf(second) : a;
    if (energy <= 1) {
      this.bass.triggerAttackRelease(a, q * 1.9, time, 0.85);
      this.bass.triggerAttackRelease(b, q * 1.9, time + 2 * q, second ? 0.85 : 0.7);
      return;
    }
    for (let i = 0; i < 8; i++) this.bass.triggerAttackRelease(i < 4 ? a : b, e * 0.85, time + i * e, i % 2 ? 0.7 : 0.9);
  }

  drumBar(time, fill) {
    const q = Tone.Time('4n').toSeconds();
    const e = q / 2;
    const s = q / 4;

    // Drums: a slow, laid-back beat. Kick on 1 and the "and" of 2 and 3,
    // snare on 2 and 4, hats on every eighth.
    this.kick.triggerAttackRelease('C1', '8n', time, 1);
    this.kick.triggerAttackRelease('C1', '8n', time + q + e, 0.7);
    this.kick.triggerAttackRelease('C1', '8n', time + 2 * q + e, 0.8);
    this.snare.triggerAttackRelease('16n', time + q, 0.9);
    this.snareBody.triggerAttackRelease('G2', '16n', time + q, 0.8);
    this.snare.triggerAttackRelease('16n', time + 3 * q, 0.95);
    this.snareBody.triggerAttackRelease('G2', '16n', time + 3 * q, 0.8);
    for (let i = 0; i < 8; i++) this.hat.triggerAttackRelease('32n', time + i * e, i % 2 ? 0.45 : 0.8);
    if (fill) {
      // A little roll into the next part.
      this.snare.triggerAttackRelease('32n', time + 3 * q + e, 0.5);
      this.snare.triggerAttackRelease('32n', time + 3 * q + e + s, 0.7);
    }

  }

  bassBar(time, root, fifth, octave, second) {
    const q = Tone.Time('4n').toSeconds();
    const e = q / 2;
    const s = q / 4;
    // Bass follows the chord: root, a short push, then fifth and octave.
    this.bass.triggerAttackRelease(root, q * 1.4, time, 0.95);
    this.bass.triggerAttackRelease(root, s * 1.5, time + q + e, 0.6);
    if (second) {
      this.bass.triggerAttackRelease(Tone.Frequency(Band.bassMidi(second), 'midi'), q * 1.4, time + 2 * q, 0.9);
      this.bass.triggerAttackRelease(Tone.Frequency(Band.bassMidi(second) + 12, 'midi'), e * 0.9, time + 3 * q + e, 0.55);
      return;
    }
    this.bass.triggerAttackRelease(fifth, e * 1.6, time + 2 * q + e, 0.7);
    this.bass.triggerAttackRelease(octave, e * 0.9, time + 3 * q + e, 0.55);
  }

  stop() {
    if (!this.ready) return;
    this.bass.triggerRelease();
  }
}
