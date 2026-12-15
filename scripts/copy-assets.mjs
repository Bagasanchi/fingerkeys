// Copies the hand-tracking engine and piano samples out of node_modules into
// public/, so the site serves them itself (no third-party CDN needed).
import { cpSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

const wasmSrc = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const wasmDst = join(root, 'public/mediapipe/wasm');
mkdirSync(wasmDst, { recursive: true });
for (const f of readdirSync(wasmSrc)) {
  if (f.startsWith('vision_wasm_internal')) copyFileSync(join(wasmSrc, f), join(wasmDst, f));
}

const pianoSrc = join(root, 'node_modules/@audio-samples/piano-mp3-velocity8/audio');
const pianoDst = join(root, 'public/samples/piano');
mkdirSync(pianoDst, { recursive: true });
for (const f of readdirSync(pianoSrc)) {
  // "D#4v8.mp3" -> "Ds4.mp3" ('#' is awkward in URLs)
  const out = f.replace('v8', '').replace('#', 's');
  cpSync(join(pianoSrc, f), join(pianoDst, out));
}
console.log('Copied hand-tracking engine and piano samples into public/');
