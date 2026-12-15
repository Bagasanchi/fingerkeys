// Runs MediaPipe hand tracking off the page's main thread, so a slow hand check
// never freezes scrolling, clicks or sound. The page sends small camera frames
// and gets the hand points back.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

let landmarker = null;

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type === 'init') {
    try {
      const fileset = await FilesetResolver.forVisionTasks(msg.wasm);
      const opts = (delegate) => ({ ...msg.options, baseOptions: { modelAssetPath: msg.model, delegate } });
      let delegate = 'GPU';
      try {
        landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'));
      } catch {
        delegate = 'CPU';
        landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'));
      }
      self.postMessage({ type: 'ready', delegate });
    } catch (err) {
      self.postMessage({ type: 'failed', error: String(err?.message || err) });
    }
    return;
  }
  if (msg.type === 'frame') {
    const { bitmap, time } = msg;
    if (!landmarker) { bitmap.close(); return; }
    const t0 = performance.now();
    try {
      const res = landmarker.detectForVideo(bitmap, time);
      self.postMessage({
        type: 'result',
        time,
        cost: performance.now() - t0,
        landmarks: res.landmarks,
        worldLandmarks: res.worldLandmarks,
        handednesses: res.handednesses ?? res.handedness,
      });
    } catch (err) {
      self.postMessage({ type: 'error', time, error: String(err?.message || err) });
    } finally {
      bitmap.close();
    }
  }
};
