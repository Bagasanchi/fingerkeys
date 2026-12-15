import { defineConfig } from 'vite';
export default defineConfig({
  build: { target: 'es2020', chunkSizeWarningLimit: 1500 },
  // The hand-tracking worker is a classic script, so MediaPipe can load its engine inside it.
  worker: { format: 'iife' },
});
