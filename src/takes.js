// What a Build-the-song track remembers, and how a new take merges in.
// No sound code here, so it can be tested in Node.

// ---- Events ----------------------------------------------------------------------------
// A track's events are { beat, v } in song beats (4 per bar), sorted by beat.
// v is what was playing from that beat on: a list of notes, a drum beat number, or null.

/** Round a beat to the nearest sixteenth note. */
export const snap16 = (beat) => Math.round(beat * 4) / 4;

/** What was playing at `beat`. */
export function stateAt(events, beat) {
  let v = null;
  for (const e of events) {
    if (e.beat > beat + 1e-6) break;
    v = e.v;
  }
  return v;
}

/** Events with from <= beat < to. */
export function eventsIn(events, from, to) {
  return events.filter((e) => e.beat >= from - 1e-6 && e.beat < to - 1e-6);
}

/**
 * Put a new take into a track: keep the old events outside [from, to),
 * use the new take inside it, and drop repeats of the same value.
 */
export function mergeTake(old, take, from, to) {
  const keep = old.filter((e) => e.beat < from - 1e-6 || e.beat >= to - 1e-6);
  const inside = take.filter((e) => e.beat >= from - 1e-6 && e.beat < to - 1e-6);
  // After the take, go back to what the old track was doing there.
  const after = old.length ? stateAt(old, to) : null;
  const merged = [...keep.filter((e) => e.beat < from - 1e-6), { beat: from, v: null }, ...inside];
  merged.push({ beat: to, v: after }, ...keep.filter((e) => e.beat >= to - 1e-6));
  merged.sort((a, b) => a.beat - b.beat);
  const out = [];
  for (const e of merged) {
    if (out.length && Math.abs(out[out.length - 1].beat - e.beat) < 1e-6) out[out.length - 1] = e;
    else if (!out.length || !same(out[out.length - 1].v, e.v)) out.push(e);
  }
  while (out.length && out[0].v == null) out.shift();
  return out;
}

/** Vibrato points { beat, d, r }: keep the old ones outside [from, to), the take inside. */
export function mergeVib(old, take, from, to) {
  const before = old.filter((e) => e.beat < from - 1e-6);
  const after = old.filter((e) => e.beat >= to - 1e-6);
  const last = [...old].reverse().find((e) => e.beat < to - 1e-6);
  const inside = take.filter((e) => e.beat >= from - 1e-6 && e.beat < to - 1e-6);
  return [...before, { beat: from, d: 0, r: 5.5 }, ...inside, { beat: to, d: last ? last.d : 0, r: last ? last.r : 5.5 }, ...after]
    .sort((a, b) => a.beat - b.beat);
}

/** Bars (4 beats each) that hold something in a track. */
export function filledBars(track) {
  const bars = new Set();
  const ev = track.events;
  ev.forEach((e, i) => {
    if (e.v == null) return;
    const end = ev[i + 1] ? ev[i + 1].beat : e.beat + 4;
    for (let b = Math.floor(e.beat / 4); b * 4 < end - 1e-6; b++) bars.add(b);
  });
  return bars.size;
}

export function same(a, b) {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((n, i) => n === b[i]);
  return a === b;
}

