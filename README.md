# fingerkeys

Play piano with your hands. Hold your hands up to your webcam: your left hand picks a note or chord by how many fingers you raise, your right hand plays it.

Runs entirely in the browser. The camera picture never leaves your device.

## How to play

| Left hand (picks) | Step |
|---|---|
| 1 to 5 fingers (thumb counts) | steps 1 to 5 of the key |
| 🤘 index and pinky | step 6 |
| 🤟 thumb, index and pinky | step 7 |

| Right hand (plays) | What happens |
|---|---|
| ✊ fist | quiet |
| ☝️ one finger | play |
| ✌️ two fingers | play an octave higher |
| three fingers | play an octave lower |

- **Notes or chords:** single notes for melodies, chords for backing your singing (press `C` to switch).
- **Song presets:** search 181 mostly Mongolian songs (Latin or Cyrillic spelling) and the fingers map to the song's chords, with a "next" hint. Keys, speeds and chords are software estimates from the recordings, and shaky ones are marked "rough estimate".
- **Sound:** presets plus plain-language sliders (brightness, room, let notes ring, echo, shimmer, grit, low end).
- **Wrist tilt:** lean the playing hand left for a darker tone, right for brighter.
- **Record:** save a video (screen + sound) or sound only, with your voice from the microphone.
- **Loop:** record a short part that keeps repeating so you can sing over it.
- **No camera:** hold keys `1`–`7` (Shift for an octave up) or press the pads.

## Develop

```
npm install
npm run dev
npm test
```

`npm run build` copies the MediaPipe hand-tracking engine and the piano samples from `node_modules` into `public/` and builds to `dist/`. Instruments live in `src/audio.js` (`INSTRUMENTS`), so more can be added next to the piano. Songs live in `src/song-data.js`, one line each: title, artist, key, speed and chords.

## Credits

- Piano: [Salamander Grand Piano](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm, CC BY 3.0 (via `@audio-samples/piano-mp3-velocity8`).
- Other sampled instruments: [FluidR3 GM sound font](https://member.keymusician.com/Member/FluidR3_GM/index.html) by Frank Wen, CC BY 3.0, rendered to MP3 by [midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts) (Benjamin Gleitzman). Stored in `public/samples/gm`.
- Morin khuur: a synth model made in this app, not recordings.
- Hand tracking: [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) by Google, Apache 2.0.
- Audio: [Tone.js](https://tonejs.github.io/), MIT.
