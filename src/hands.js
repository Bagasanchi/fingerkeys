// Webcam + MediaPipe hand tracking. Reports which hand is which and how many
// fingers each one raises.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { raisedFingers, stepFromShape, Steady } from './fingers.js';

export class HandTracker {
  constructor(video) {
    this.video = video;
    this.landmarker = null;
    this.running = false;
    this.swap = false; // true = right hand picks notes (for left-handed players)
    this.flip = false; // true = the camera already sends a mirrored picture (some phone-webcam apps do)
    this.pick = new Steady(3);
    this.play = new Steady(3);
    this.latest = { hands: [], pick: null, play: null, playY: null };
    this.lastVideoTime = -1;
    this.onUpdate = () => {};
    this.lite = false; // performance mode: smaller picture, fewer checks per second
    this.cost = 12; // running average of how long one hand check takes, in ms
    this.lastRun = 0;
    this.wobble = { play: new Wobble(), pick: new Wobble() };
  }

  async loadModel() {
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.55,
      minTrackingConfidence: 0.5,
    });
    try {
      this.landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
    } catch (e) {
      console.warn('GPU hand tracking failed, using CPU', e);
      this.landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
    }
  }

  // Every camera the browser can see. Names only show once camera access is allowed.
  static async listCameras() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'videoinput');
  }

  // Start (or switch to) a camera. deviceId '' means the browser's default front camera.
  async startCamera(deviceId = '') {
    // Hand tracking doesn't need HD. A smaller picture is much lighter on the laptop.
    const size = this.lite
      ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30, max: 30 } }
      : { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 30, max: 30 } };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: deviceId ? { deviceId: { exact: deviceId }, ...size } : { facingMode: 'user', ...size },
        audio: false,
      });
    } catch (e) {
      // The saved camera is gone (e.g. the phone app is closed): fall back to the default one.
      if (!deviceId || e.name === 'NotAllowedError') throw e;
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', ...size }, audio: false });
    }
    const old = this.stream;
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
    this.stream = stream;
    if (old && old !== stream) old.getTracks().forEach((t) => t.stop());
    this.lastVideoTime = -1;
    this.pick = new Steady(3);
    this.play = new Steady(3);
    return stream.getVideoTracks()[0]?.getSettings().deviceId || '';
  }

  get cameraId() {
    return this.stream?.getVideoTracks()[0]?.getSettings().deviceId || '';
  }

  start() {
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.tick();
      if (this.video.requestVideoFrameCallback) this.video.requestVideoFrameCallback(loop);
      else requestAnimationFrame(loop);
    };
    loop();
  }

  stop() {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
  }

  tick() {
    const v = this.video;
    if (!this.landmarker || v.readyState < 2 || v.currentTime === this.lastVideoTime) return;
    const now = performance.now();
    // If one check takes long, leave a gap after it so the page, sound and drawing keep up.
    const minGap = Math.max(this.lite ? 45 : 0, this.cost * (this.lite ? 1.5 : 1.1));
    if (now - this.lastRun < minGap) return;
    this.lastVideoTime = v.currentTime;
    this.lastRun = now;
    let res;
    try {
      res = this.landmarker.detectForVideo(v, now);
    } catch (e) {
      console.warn(e);
      return;
    }
    this.cost += (performance.now() - now - this.cost) * 0.1;
    const aspect = (v.videoWidth || 16) / (v.videoHeight || 9);
    const flip = this.flip;
    const hands = (res.landmarks || []).map((raw, i) => {
      // Work in "raw camera" coordinates throughout. A mirrored camera gets un-mirrored here.
      const lm = flip ? raw.map((p) => ({ ...p, x: 1 - p.x })) : raw;
      const world = res.worldLandmarks?.[i] || lm;
      let label = res.handednesses?.[i]?.[0]?.categoryName; // assumes a mirrored image
      if (flip) label = label === 'Left' ? 'Right' : label === 'Right' ? 'Left' : label;
      const up = raisedFingers(world);
      return {
        lm,
        up,
        count: Object.values(up).filter(Boolean).length,
        shapeStep: stepFromShape(up),
        // x in the raw (un-mirrored) camera image; the person's left hand shows up on the right.
        x: lm.reduce((s, p) => s + p.x, 0) / lm.length,
        y: lm[0].y,
        // Tilt of the hand as seen in the mirrored picture, in degrees (+ = leaning right).
        roll: (Math.atan2(-(lm[9].x - lm[0].x) * aspect, -(lm[9].y - lm[0].y)) * 180) / Math.PI,
        label,
      };
    });

    // Work out the person's left and right hand.
    let left = null;
    let right = null;
    if (hands.length >= 2) {
      const [a, b] = hands[0].x > hands[1].x ? [hands[0], hands[1]] : [hands[1], hands[0]];
      left = a;
      right = b;
    } else if (hands.length === 1) {
      const h = hands[0];
      // MediaPipe's label assumes a mirrored selfie image; our image is not
      // mirrored, so its "Left" is the person's right hand. Fall back to position.
      if (h.label === 'Left') right = h;
      else if (h.label === 'Right') left = h;
      else if (h.x > 0.5) left = h;
      else right = h;
    }
    const pickHand = this.swap ? right : left;
    const playHand = this.swap ? left : right;
    if (pickHand) pickHand.role = 'pick';
    if (playHand) playHand.role = 'play';

    const pick = this.pick.push(pickHand ? pickHand.shapeStep : null, now);
    const play = this.play.push(playHand ? playHand.count : null, now);
    const playWob = this.wobble.play.push(playHand ? playHand.x : null, now);
    const pickWob = this.wobble.pick.push(pickHand ? pickHand.x : null, now);
    this.latest = { hands, pick, play, playY: playHand ? playHand.y : null, pickHand, playHand, now, playWob, pickWob };
    this.onUpdate(this.latest);
  }
}

/**
 * Turns a hand's side-to-side shake into vibrato: how wide (depth 0..1) and how
 * fast (rate in Hz). Slow drifting and tracking jitter are ignored: only a
 * back-and-forth motion with at least two turns counts.
 */
export class Wobble {
  constructor() {
    this.hist = []; // [time ms, detrended x]
    this.slow = null;
    this.depth = 0;
    this.rate = 5.5;
    this.sensitivity = 0.5;
  }

  push(x, now) {
    if (x == null) {
      this.hist.length = 0;
      this.slow = null;
      this.depth *= 0.6;
      return { depth: this.depth, rate: this.rate };
    }
    // Remove the hand's slow movement, keep the fast back-and-forth.
    const dt = this.last ? Math.min(200, now - this.last) : 33;
    this.last = now;
    const k = 1 - Math.exp(-dt / 180);
    this.slow = this.slow == null ? x : this.slow + (x - this.slow) * k;
    this.hist.push([now, x - this.slow]);
    while (this.hist.length && now - this.hist[0][0] > 650) this.hist.shift();

    const { amp, rate } = measureWobble(this.hist);
    // Sensitivity sets how big a shake is needed. Jitter is about 0.002 of the picture width.
    const floor = 0.012 - this.sensitivity * 0.009;
    const target = rate >= 2.5 ? Math.max(0, Math.min(1, (amp - floor) / 0.03)) : 0;
    this.depth += (target - this.depth) * (target > this.depth ? 0.35 : 0.15);
    if (target > 0) this.rate += (Math.max(3, Math.min(9, rate)) - this.rate) * 0.3;
    if (this.depth < 0.02) this.depth = 0;
    return { depth: this.depth, rate: this.rate };
  }
}

/** Size (RMS) and speed (turns per second / 2) of a wobble trace. */
export function measureWobble(hist) {
  if (hist.length < 5) return { amp: 0, rate: 0 };
  const span = (hist[hist.length - 1][0] - hist[0][0]) / 1000;
  if (span < 0.25) return { amp: 0, rate: 0 };
  let sq = 0;
  let crossings = 0;
  for (let i = 0; i < hist.length; i++) {
    sq += hist[i][1] * hist[i][1];
    if (i && Math.sign(hist[i][1]) !== Math.sign(hist[i - 1][1]) && Math.abs(hist[i][1] - hist[i - 1][1]) > 0.004) crossings++;
  }
  const amp = Math.sqrt(sq / hist.length);
  return { amp, rate: crossings >= 2 ? crossings / 2 / span : 0 };
}
