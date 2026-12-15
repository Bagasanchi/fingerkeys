// The instrument list. Each instrument loads only when someone picks it.
//
// Sampled instruments (all but the grand piano and morin khuur) come from the
// FluidR3 General MIDI sound font by Frank Wen, released under Creative Commons
// Attribution 3.0, via the midi-js-soundfonts project by Benjamin Gleitzman.
// The grand piano is the Salamander Grand Piano (CC BY 3.0, Alexander Holm).
// The morin khuur is a synth model built here, not recordings.
import * as Tone from 'tone';

const NOTE_NAMES = ['C', 'Eb', 'Gb', 'A'];

/**
 * Sound settings each instrument starts from when picked.
 * attack: 0 = sharp hit, 1 = slow swell (bowing, breath)
 * ring:   how long notes last after you stop
 * drive:  amp distortion (guitars, organ)
 * vibrato: steady vibrato even without moving your hand
 */
const PLUCK = { attack: 0, ring: 0.45, drive: 0, vibrato: 0 };
const BOWED = { attack: 0.35, ring: 0.35, drive: 0, vibrato: 0.18 };
const BLOWN = { attack: 0.2, ring: 0.25, drive: 0, vibrato: 0.08 };

// [id, name, family, sample folder, lowest octave, highest octave, sound defaults, hint]
const GM = [
  ['epiano', 'Electric piano', 'Keys', 'electric_piano_1', 2, 6, { ...PLUCK, ring: 0.5 }, 'Soft, bell-like keys from 70s soul and lo-fi.'],
  ['harpsichord', 'Harpsichord', 'Keys', 'harpsichord', 2, 6, { ...PLUCK, ring: 0.3 }, 'Plucked old-time keyboard, bright and spiky.'],
  ['musicbox', 'Music box', 'Keys', 'music_box', 3, 6, { ...PLUCK, ring: 0.55 }, 'Tiny, twinkly and a little sad.'],
  ['vibraphone', 'Vibraphone', 'Keys', 'vibraphone', 2, 6, { ...PLUCK, ring: 0.6 }, 'Soft metal bars with a jazzy shimmer.'],
  ['marimba', 'Marimba', 'Keys', 'marimba', 2, 6, { ...PLUCK, ring: 0.25 }, 'Warm wooden bars, short and round.'],
  ['organ', 'Rock organ', 'Keys', 'rock_organ', 2, 6, { attack: 0.02, ring: 0.15, drive: 0.25, vibrato: 0.1 }, 'Classic rock organ. Turn up Drive for a growl.'],
  ['churchorgan', 'Church organ', 'Keys', 'church_organ', 1, 6, { attack: 0.08, ring: 0.4, drive: 0, vibrato: 0 }, 'Huge pipe organ. Great with lots of Room.'],
  ['accordion', 'Accordion', 'Keys', 'accordion', 2, 6, { ...BLOWN, vibrato: 0.12 }, 'Reedy, breathing squeezebox.'],
  ['harmonica', 'Harmonica', 'Keys', 'harmonica', 3, 6, { ...BLOWN, vibrato: 0.15 }, 'Bluesy mouth organ. Wave your hand for a wail.'],

  ['nylon', 'Nylon guitar', 'Guitars', 'acoustic_guitar_nylon', 2, 5, { ...PLUCK, ring: 0.4 }, 'Soft classical guitar. Use Strum in the Play tab to spread chords like a real strum.'],
  ['steel', 'Acoustic guitar', 'Guitars', 'acoustic_guitar_steel', 2, 5, { ...PLUCK, ring: 0.45 }, 'Bright steel-string guitar for campfire chords.'],
  ['eclean', 'Electric guitar (clean)', 'Guitars', 'electric_guitar_clean', 2, 5, { ...PLUCK, ring: 0.4 }, 'Clean electric. Add Shimmer and Echo for an indie sound.'],
  ['ejazz', 'Electric guitar (jazz)', 'Guitars', 'electric_guitar_jazz', 2, 5, { ...PLUCK, ring: 0.35 }, 'Round, mellow hollow-body tone.'],
  ['overdrive', 'Electric guitar (overdrive)', 'Guitars', 'overdriven_guitar', 2, 5, { ...PLUCK, ring: 0.45, drive: 0.25 }, 'Crunchy rock tone. Wave your hand for a bend-like wobble.'],
  ['distortion', 'Electric guitar (distortion)', 'Guitars', 'distortion_guitar', 2, 5, { ...PLUCK, ring: 0.5, drive: 0.35 }, 'Heavy, thick distortion. Single notes cut through best.'],
  ['banjo', 'Banjo', 'Guitars', 'banjo', 2, 5, { ...PLUCK, ring: 0.3 }, 'Twangy and bright, country and folk.'],
  ['sitar', 'Sitar', 'Guitars', 'sitar', 2, 5, { ...PLUCK, ring: 0.6 }, 'Buzzy Indian string instrument.'],
  ['koto', 'Koto', 'Guitars', 'koto', 2, 6, { ...PLUCK, ring: 0.45 }, 'Plucked Japanese zither.'],

  ['upright', 'Upright bass', 'Bass', 'acoustic_bass', 1, 4, { ...PLUCK, ring: 0.3 }, 'Deep wooden jazz bass.'],
  ['ebass', 'Electric bass', 'Bass', 'electric_bass_finger', 1, 4, { ...PLUCK, ring: 0.3 }, 'Solid finger-played bass for any song.'],
  ['slap', 'Slap bass', 'Bass', 'slap_bass_1', 1, 4, { ...PLUCK, ring: 0.25 }, 'Punchy funk bass.'],
  ['synthbass', 'Synth bass', 'Bass', 'synth_bass_1', 1, 4, { ...PLUCK, ring: 0.25, drive: 0.1 }, 'Fat electronic bass.'],

  ['violin', 'Violin', 'Strings', 'violin', 3, 7, BOWED, 'Singing bowed strings. Wave your hand side to side for vibrato.'],
  ['viola', 'Viola', 'Strings', 'viola', 3, 6, BOWED, 'A little lower and darker than the violin.'],
  ['cello', 'Cello', 'Strings', 'cello', 2, 5, { ...BOWED, attack: 0.3 }, 'Deep, warm and emotional. Lovely for sad songs.'],
  ['doublebass', 'Double bass (bowed)', 'Strings', 'contrabass', 1, 4, { ...BOWED, attack: 0.3 }, 'The lowest bowed string.'],
  ['strings', 'String section', 'Strings', 'string_ensemble_1', 2, 6, { ...BOWED, attack: 0.45, ring: 0.5, vibrato: 0 }, 'A whole orchestra of strings. Chords sound huge.'],
  ['pizzicato', 'Plucked strings', 'Strings', 'pizzicato_strings', 2, 6, { ...PLUCK, ring: 0.25 }, 'Orchestra strings plucked with fingers.'],
  ['harp', 'Harp', 'Strings', 'orchestral_harp', 1, 6, { ...PLUCK, ring: 0.6 }, 'Dreamy and soft. Try a high Strum.'],

  ['trumpet', 'Trumpet', 'Brass', 'trumpet', 3, 6, { ...BLOWN, attack: 0.08 }, 'Bright and bold.'],
  ['trombone', 'Trombone', 'Brass', 'trombone', 2, 5, { ...BLOWN, attack: 0.1 }, 'Big, warm slide brass.'],
  ['horn', 'French horn', 'Brass', 'french_horn', 2, 5, { ...BLOWN, attack: 0.2 }, 'Soft, heroic film-score brass.'],
  ['brass', 'Brass section', 'Brass', 'brass_section', 2, 5, { ...BLOWN, attack: 0.08, vibrato: 0 }, 'A punchy group of horns, great for chords.'],

  ['flute', 'Flute', 'Woodwinds', 'flute', 4, 7, { ...BLOWN, vibrato: 0.12 }, 'Airy and light.'],
  ['clarinet', 'Clarinet', 'Woodwinds', 'clarinet', 3, 6, BLOWN, 'Smooth and woody.'],
  ['altosax', 'Alto sax', 'Woodwinds', 'alto_sax', 3, 5, { ...BLOWN, vibrato: 0.12 }, 'Smooth late-night sax.'],
  ['tenorsax', 'Tenor sax', 'Woodwinds', 'tenor_sax', 2, 5, { ...BLOWN, vibrato: 0.12 }, 'Deeper, breathier sax.'],
  ['oboe', 'Oboe', 'Woodwinds', 'oboe', 3, 6, BLOWN, 'Sweet, nasal and a bit lonely.'],
  ['panflute', 'Pan flute', 'Woodwinds', 'pan_flute', 4, 7, { ...BLOWN, attack: 0.15 }, 'Breathy pipes.'],
  ['shakuhachi', 'Shakuhachi', 'Woodwinds', 'shakuhachi', 3, 6, { ...BLOWN, attack: 0.25, vibrato: 0.1 }, 'Japanese bamboo flute, very breathy.'],

  ['choir', 'Choir', 'Voices & synths', 'choir_aahs', 2, 6, { ...BOWED, attack: 0.4, ring: 0.45, vibrato: 0 }, 'A soft “aah” choir. Lovely under singing.'],
  ['pad', 'Warm synth pad', 'Voices & synths', 'pad_2_warm', 2, 6, { attack: 0.5, ring: 0.6, drive: 0, vibrato: 0 }, 'A soft cloud of sound for chords.'],
  ['sawlead', 'Synth lead', 'Voices & synths', 'lead_2_sawtooth', 2, 6, { attack: 0.02, ring: 0.2, drive: 0.1, vibrato: 0.05 }, 'Buzzy electronic lead for melodies.'],

  ['kalimba', 'Kalimba', 'Percussion', 'kalimba', 3, 6, { ...PLUCK, ring: 0.45 }, 'Thumb piano, soft and plinky.'],
  ['steeldrums', 'Steel drums', 'Percussion', 'steel_drums', 3, 6, { ...PLUCK, ring: 0.35 }, 'Sunny island pans.'],
];

// ?v=2: the first deploy had no sample files, and browsers cached that answer for a year.
/** Sample files for one octave range, every third semitone (the sampler fills the gaps). */
function sampleUrls(lo, hi) {
  const urls = {};
  for (let o = lo; o <= hi; o++) for (const n of NOTE_NAMES) urls[n.replace('Eb', 'D#').replace('Gb', 'F#') + o] = `${n}${o}.mp3?v=2`;
  return urls;
}

function sampledInstrument([id, name, family, dir, lo, hi, defaults, hint]) {
  return {
    id, name, family, hint, defaults,
    async load() {
      if (this.buffers) return;
      const urls = sampleUrls(lo, hi);
      this.buffers = await new Promise((resolve, reject) => {
        const b = new Tone.ToneAudioBuffers({ urls, baseUrl: `/samples/gm/${dir}/`, onload: () => resolve(b), onerror: reject });
      });
      this.noteKeys = Object.keys(urls);
    },
    createVoice() {
      const urls = {};
      for (const n of this.noteKeys) urls[n] = this.buffers.get(n);
      return new Tone.Sampler({ urls, release: 1, curve: 'exponential' });
    },
  };
}

// ---- Grand piano (Salamander) -------------------------------------------------
const PIANO_FILES = [];
for (let o = 1; o <= 7; o++) for (const n of ['C', 'D#', 'F#', 'A']) PIANO_FILES.push(n + o);
PIANO_FILES.push('A0', 'C8');

const piano = {
  id: 'piano', name: 'Grand piano', family: 'Keys', hint: 'A real recorded grand piano.',
  defaults: { attack: 0, ring: 0.45, drive: 0, vibrato: 0 },
  async load() {
    if (this.buffers) return;
    const urls = {};
    for (const n of PIANO_FILES) urls[n] = n.replace('#', 's') + '.mp3';
    this.buffers = await new Promise((resolve, reject) => {
      const b = new Tone.ToneAudioBuffers({ urls, baseUrl: '/samples/piano/', onload: () => resolve(b), onerror: reject });
    });
  },
  createVoice() {
    const urls = {};
    for (const n of PIANO_FILES) urls[n] = this.buffers.get(n);
    return new Tone.Sampler({ urls, release: 1, curve: 'exponential' });
  },
};

// ---- Morin khuur (a synth model) ------------------------------------------------
// Mongolia's horsehead fiddle: two thick strings bowed with horsehair, a
// trapezoid wooden body with a skin or wood top. Deep, breathy, a little
// raspy, with a strong low-mid body. This models that with two slightly
// detuned saw "strings" per note, bow noise, and body resonances.
class MorinKhuurVoice {
  constructor() {
    this.output = new Tone.Gain(0.8);
    // Body: lift the low mids and nasal mids, soften the top like horsehair.
    this.body1 = new Tone.Filter({ type: 'peaking', frequency: 280, Q: 1.2, gain: 7 });
    this.body2 = new Tone.Filter({ type: 'peaking', frequency: 950, Q: 2, gain: 5 });
    this.body3 = new Tone.Filter({ type: 'peaking', frequency: 2400, Q: 3, gain: 2.5 });
    this.top = new Tone.Filter({ type: 'lowpass', frequency: 3600, Q: 0.5, rolloff: -24 });
    this.rasp = new Tone.Chebyshev({ order: 3, wet: 0.12 });
    Tone.connectSeries(this.rasp, this.body1, this.body2, this.body3, this.top, this.output);
    this.strings = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fatsawtooth', count: 2, spread: 14 },
      envelope: { attack: 0.18, decay: 0.3, sustain: 0.85, release: 0.6, attackCurve: 'sine' },
    });
    this.strings.maxPolyphony = 12;
    this.strings.volume.value = -14;
    this.strings.connect(this.rasp);
    // Bow hair on the string: filtered noise that swells with each note.
    this.bowNoise = new Tone.Noise('pink').start();
    this.bowFilter = new Tone.Filter({ type: 'bandpass', frequency: 1400, Q: 0.8 });
    this.bowEnv = new Tone.Gain(0);
    this.bowNoise.chain(this.bowFilter, this.bowEnv, this.body1);
    this.held = 0;
    this.loaded = true;
    this._attack = 0.18;
  }
  connect(node) { this.output.connect(node); return this; }
  set attack(v) { this._attack = v; this.strings.set({ envelope: { attack: Math.max(0.04, v) } }); }
  get attack() { return this._attack; }
  set release(v) { this.strings.set({ envelope: { release: Math.max(0.15, v * 0.6) } }); }
  triggerAttack(note, time, vel = 0.8) {
    const t = time ?? Tone.now();
    this.strings.triggerAttack(note, t, vel);
    this.held++;
    this.bowEnv.gain.cancelScheduledValues(t);
    this.bowEnv.gain.setTargetAtTime(0.05 * vel, t, Math.max(0.03, this._attack / 2));
    this.bowEnv.gain.setTargetAtTime(0.018 * vel, t + this._attack + 0.1, 0.3);
  }
  triggerRelease(note, time) {
    const t = time ?? Tone.now();
    this.strings.triggerRelease(note, t);
    this.held = Math.max(0, this.held - 1);
    if (!this.held) this.bowEnv.gain.setTargetAtTime(0, t, 0.12);
  }
  releaseAll(time) {
    const t = time ?? Tone.now();
    this.strings.releaseAll(t);
    this.held = 0;
    this.bowEnv.gain.setTargetAtTime(0, t, 0.12);
  }
  dispose() {
    [this.strings, this.bowNoise, this.bowFilter, this.bowEnv, this.rasp, this.body1, this.body2, this.body3, this.top, this.output].forEach((n) => n.dispose());
  }
}

const morin = {
  id: 'morin', name: 'Morin khuur (horsehead fiddle)', family: 'Mongolian',
  hint: 'Mongolia’s two-string horsehead fiddle. This is a sound model made from synths, not recordings. Wave your hand for its singing vibrato, and try single notes in a low octave.',
  defaults: { attack: 0.4, ring: 0.35, drive: 0, vibrato: 0.15 },
  async load() {},
  createVoice() { return new MorinKhuurVoice(); },
};

// ---- Warm synth (a synth model) ---------------------------------------------------
// A soft, round synth for chords: two slightly detuned triangle waves per note,
// a gentle low-pass that opens a little as each note starts, and a slow chorus.
class WarmSynthVoice {
  constructor() {
    this.output = new Tone.Gain(0.9);
    this.chorus = new Tone.Chorus({ frequency: 0.6, delayTime: 4, depth: 0.35, wet: 0.35 }).start();
    this.filter = new Tone.Filter({ type: 'lowpass', frequency: 1800, Q: 0.7, rolloff: -24 });
    this.warm = new Tone.Filter({ type: 'peaking', frequency: 220, Q: 0.9, gain: 3 });
    Tone.connectSeries(this.filter, this.warm, this.chorus, this.output);
    this.synth = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'fattriangle', count: 2, spread: 18 },
      envelope: { attack: 0.03, decay: 0.6, sustain: 0.55, release: 1.2 },
    });
    this.synth.maxPolyphony = 16;
    this.synth.volume.value = -8;
    this.synth.connect(this.filter);
    this.loaded = true;
    this._attack = 0.03;
  }
  connect(node) { this.output.connect(node); return this; }
  set attack(v) { this._attack = v; this.synth.set({ envelope: { attack: Math.max(0.01, v) } }); }
  get attack() { return this._attack; }
  set release(v) { this.synth.set({ envelope: { release: Math.max(0.2, v * 1.2) } }); }
  triggerAttack(note, time, vel = 0.8) {
    const t = time ?? Tone.now();
    this.synth.triggerAttack(note, t, vel);
    // A small "wah" as the note starts, then it settles.
    this.filter.frequency.cancelScheduledValues(t);
    this.filter.frequency.setTargetAtTime(2600, t, 0.02);
    this.filter.frequency.setTargetAtTime(1600, t + 0.08, 0.35);
  }
  triggerRelease(note, time) { this.synth.triggerRelease(note, time ?? Tone.now()); }
  releaseAll(time) { this.synth.releaseAll(time ?? Tone.now()); }
  dispose() {
    [this.synth, this.filter, this.warm, this.chorus, this.output].forEach((n) => n.dispose());
  }
}

const warmSynth = {
  id: 'warmsynth', name: 'Warm synth', family: 'Voices & synths',
  hint: 'A soft, round synth for chords, made here from synths, not recordings. Lovely with the right hand shaping 7th chords.',
  defaults: { attack: 0.05, ring: 0.55, drive: 0, vibrato: 0 },
  async load() {},
  createVoice() { return new WarmSynthVoice(); },
};

export const INSTRUMENT_LIST = [piano, ...GM.map(sampledInstrument), warmSynth, morin];
export const INSTRUMENTS = Object.fromEntries(INSTRUMENT_LIST.map((i) => [i.id, i]));
export const FAMILIES = [...new Set(INSTRUMENT_LIST.map((i) => i.family))];

/** Sound settings an instrument brings with it, as a patch for the sound engine. */
export function instrumentSound(id) {
  const d = (INSTRUMENTS[id] || piano).defaults;
  return { attack: d.attack, ring: d.ring, drive: d.drive, vibrato: d.vibrato };
}
