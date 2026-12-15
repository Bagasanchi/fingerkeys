// Webcam + MediaPipe hand tracking. Reports which hand is which and how many
// fingers each one raises.
import { raisedFingers, stepFromShape, Steady } from './fingers.js';
import { Wobble } from './wobble.js';

export { Wobble };

const HAND_OPTIONS = {
  runningMode: 'VIDEO',
  numHands: 2,
  minHandDetectionConfidence: 0.55,
  minHandPresenceConfidence: 0.55,
  minTrackingConfidence: 0.5,
};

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

  // Prefer running hand tracking in a background worker, so a slow check never
  // freezes the page. Falls back to running it on the page if that can't start.
  async loadModel() {
    if (typeof Worker !== 'undefined' && typeof createImageBitmap === 'function' && typeof OffscreenCanvas !== 'undefined') {
      try {
        await this.startWorker();
        return;
      } catch (e) {
        console.warn('Background hand tracking failed, running it on the page', e);
        this.worker?.terminate();
        this.worker = null;
      }
    }
    await this.loadOnPage();
  }

  startWorker() {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL('./hand-worker.js', import.meta.url));
      const timer = setTimeout(() => reject(new Error('hand worker took too long to start')), 30000);
      w.onerror = (e) => { clearTimeout(timer); reject(e.error || new Error(e.message || 'hand worker error')); };
      w.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'ready') {
          clearTimeout(timer);
          this.worker = w;
          this.where = m.delegate;
          w.onmessage = (ev) => this.onWorkerMessage(ev.data);
          w.onerror = () => this.dropWorker('crashed');
          resolve();
        } else if (m.type === 'failed') {
          clearTimeout(timer);
          reject(new Error(m.error));
        }
      };
      w.postMessage({ type: 'init', wasm: '/mediapipe/wasm', model: '/models/hand_landmarker.task', options: HAND_OPTIONS });
    });
  }

  onWorkerMessage(m) {
    if (m.type === 'result') {
      this.inFlight = false;
      this.errors = 0;
      this.cost += (m.cost - this.cost) * 0.1;
      this.process({ landmarks: m.landmarks, worldLandmarks: m.worldLandmarks, handednesses: m.handednesses }, m.time);
    } else if (m.type === 'error') {
      this.inFlight = false;
      if (++this.errors > 20) this.dropWorker(m.error);
    }
  }

  // The worker stopped answering: switch to tracking on the page.
  dropWorker(why) {
    if (!this.worker) return;
    console.warn('Background hand tracking stopped, running it on the page:', why);
    this.worker.terminate();
    this.worker = null;
    this.inFlight = false;
    this.loadOnPage().catch((e) => console.warn(e));
  }

  async loadOnPage() {
    // Loaded only if the background worker can't run, to keep the page itself small.
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    const opts = (delegate) => ({ ...HAND_OPTIONS, baseOptions: { modelAssetPath: '/models/hand_landmarker.task', delegate } });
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
    if (this.worker) { this.tickWorker(); return; }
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
    this.process(res, now);
  }

  // Send the newest camera frame to the worker, shrunk to a size hand tracking
  // needs. Only one frame is in flight at a time, so frames never pile up.
  tickWorker() {
    const v = this.video;
    const now = performance.now();
    if (this.inFlight) {
      if (now - this.sentAt > 4000) this.dropWorker('no answer for 4 seconds');
      return;
    }
    if (v.readyState < 2 || v.currentTime === this.lastVideoTime) return;
    if (now - this.lastRun < (this.lite ? 50 : 33)) return; // at most 30 checks a second, 20 in performance mode
    const vw = v.videoWidth || 640;
    const vh = v.videoHeight || 360;
    const w = Math.min(vw, this.lite ? 384 : 512);
    this.lastVideoTime = v.currentTime;
    this.lastRun = now;
    this.inFlight = true;
    this.sentAt = now;
    createImageBitmap(v, { resizeWidth: w, resizeHeight: Math.round((w * vh) / vw), resizeQuality: 'low' })
      .then((bitmap) => {
        if (!this.worker) { bitmap.close(); this.inFlight = false; return; }
        this.worker.postMessage({ type: 'frame', bitmap, time: now }, [bitmap]);
      })
      .catch(() => { this.inFlight = false; });
  }

  // Turn one hand-tracking result into hands, fingers and the steady picks.
  process(res, now) {
    const v = this.video;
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
