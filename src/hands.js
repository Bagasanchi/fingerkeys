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
    this.pick = new Steady(3);
    this.play = new Steady(3);
    this.latest = { hands: [], pick: null, play: null, playY: null };
    this.lastVideoTime = -1;
    this.onUpdate = () => {};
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

  async startCamera() {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    this.video.srcObject = stream;
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
    this.stream = stream;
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
    this.lastVideoTime = v.currentTime;
    const now = performance.now();
    let res;
    try {
      res = this.landmarker.detectForVideo(v, now);
    } catch (e) {
      console.warn(e);
      return;
    }
    const aspect = (v.videoWidth || 16) / (v.videoHeight || 9);
    const hands = (res.landmarks || []).map((lm, i) => {
      const world = res.worldLandmarks?.[i] || lm;
      const label = res.handednesses?.[i]?.[0]?.categoryName; // assumes a mirrored image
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
    this.latest = { hands, pick, play, playY: playHand ? playHand.y : null, pickHand, playHand, now };
    this.onUpdate(this.latest);
  }
}
