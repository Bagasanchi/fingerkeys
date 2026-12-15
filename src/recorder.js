// Recording (save a video or audio file) and looping (replay a short part).
import { Tone } from './audio.js';

function pickMime(kind) {
  const list = kind === 'video'
    ? ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    : ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}

export class Recorder {
  constructor(engine, canvas) {
    this.engine = engine;
    this.canvas = canvas;
    this.rec = null;
    this.mic = null;
    this.startedAt = 0;
  }

  get recording() {
    return !!this.rec && this.rec.state === 'recording';
  }

  async start({ video, voice, micLevel = 1 }) {
    const raw = Tone.getContext().rawContext;
    if (voice) {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
      });
      const src = raw.createMediaStreamSource(micStream);
      const gain = raw.createGain();
      gain.gain.value = micLevel;
      src.connect(gain);
      gain.connect(this.engine.recDest);
      this.mic = { micStream, src, gain };
    }
    const tracks = [...this.engine.recDest.stream.getAudioTracks()];
    if (video) tracks.unshift(...this.canvas.captureStream(30).getVideoTracks());
    const stream = new MediaStream(tracks);
    const mimeType = pickMime(video ? 'video' : 'audio');
    this.chunks = [];
    this.rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 5_000_000, audioBitsPerSecond: 192_000 } : undefined);
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    this.done = new Promise((resolve) => {
      this.rec.onstop = () => {
        const type = this.rec.mimeType || mimeType || (video ? 'video/webm' : 'audio/webm');
        const blob = new Blob(this.chunks, { type });
        const ext = type.includes('mp4') ? (video ? 'mp4' : 'm4a') : type.includes('ogg') ? 'ogg' : 'webm';
        resolve({ blob, url: URL.createObjectURL(blob), ext, video });
      };
    });
    this.rec.start(500);
    this.startedAt = performance.now();
  }

  async stop() {
    if (!this.rec) return null;
    this.rec.stop();
    const result = await this.done;
    if (this.mic) {
      this.mic.src.disconnect();
      this.mic.gain.disconnect();
      this.mic.micStream.getTracks().forEach((t) => t.stop());
      this.mic = null;
    }
    this.rec = null;
    return result;
  }

  setMicLevel(v) {
    if (this.mic) this.mic.gain.gain.value = v;
  }
}

/**
 * Looper: remembers what you play (which notes, when) and plays it back in a
 * circle with the same sound, so you can sing or play on top.
 */
export class Looper {
  constructor(engine) {
    this.engine = engine;
    this.state = 'empty'; // empty | recording | playing | stopped
    this.events = [];
    this.length = 0;
    this.part = null;
    this.held = new Set();
    this.onChange = () => {};
  }

  startRecording({ snapBeats }) {
    this.clear();
    this.snapBeats = snapBeats;
    this.t0 = Tone.now();
    this.state = 'recording';
    this.onChange();
  }

  /** Called by the app whenever notes start or stop while recording. */
  capture(type, notes, opts = {}) {
    if (this.state !== 'recording') return;
    this.events.push({ time: Math.max(0, Tone.now() - this.t0), type, notes: [...notes], strumMs: opts.strumMs || 0, gain: opts.gain ?? 1 });
  }

  /** Close the loop and start playing it. */
  finishRecording(openNotes) {
    let len = Tone.now() - this.t0;
    if (this.snapBeats) {
      const beat = 60 / this.engine.tempo;
      len = Math.max(1, Math.round(len / beat)) * beat;
    }
    // Anything still held ends at the loop point.
    if (openNotes && openNotes.length) this.events.push({ time: len - 0.02, type: 'off', notes: [...openNotes] });
    this.length = Math.max(0.5, len);
    this.events = this.events.filter((e) => e.time < this.length);
    if (!this.events.some((e) => e.type === 'on')) {
      this.clear();
      return false;
    }
    this.play();
    return true;
  }

  play() {
    if (!this.events.length) return;
    this.part?.dispose();
    const transport = Tone.getTransport();
    this.part = new Tone.Part((time, ev) => {
      if (ev.type === 'on') this.engine.noteOn(ev.notes, { voice: this.engine.loopVoice, time, strumMs: ev.strumMs, gain: ev.gain });
      else this.engine.noteOff(ev.notes, { voice: this.engine.loopVoice, time });
    }, this.events.map((e) => [e.time, e]));
    this.part.loop = true;
    this.part.loopEnd = this.length;
    this.part.start(transport.state === 'started' ? transport.seconds + 0.05 : 0);
    if (transport.state !== 'started') transport.start('+0.03');
    this.state = 'playing';
    this.onChange();
  }

  stopPlaying() {
    this.part?.stop();
    this.engine.loopVoice?.releaseAll();
    this.state = this.events.length ? 'stopped' : 'empty';
    this.onChange();
  }

  clear() {
    this.part?.dispose();
    this.part = null;
    this.engine.loopVoice?.releaseAll();
    this.events = [];
    this.length = 0;
    this.state = 'empty';
    this.onChange();
  }

  /** 0..1 position through the loop, for the progress ring. */
  progress() {
    if (this.state === 'recording') return null;
    if (this.state !== 'playing' || !this.part) return 0;
    return this.part.progress;
  }
}
