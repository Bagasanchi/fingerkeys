// Builds playable presets from the song list, and searches them.
import { SONG_PRESETS, parseChord } from './music.js';
import { SONG_DATA } from './song-data.js';

const ESTIMATE = 'Estimate: key, speed and chords were worked out from the recording by software, not taken from a chord chart. Check it by ear.';
const ROUGH = 'Rough estimate: this recording was hard to read, so expect some wrong chords. Use your ear and change the key or chords if they clash.';

// Cyrillic letters in the Latin spelling people usually type.
const CYRILLIC = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n',
  о: 'o', ө: 'u', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ү: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh',
  ъ: '', ы: 'i', ь: 'i', э: 'e', ю: 'yu', я: 'ya',
};

/** Fold spelling differences so "Хайр", "Khair" and "hair" all match. */
export function foldText(text) {
  return String(text).toLowerCase()
    .replace(/[а-яёөү]/g, (c) => CYRILLIC[c] ?? c)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/kh/g, 'h').replace(/zh/g, 'j').replace(/w/g, 'v').replace(/y/g, 'i')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/(\p{L})\1+/gu, '$1')
    .trim();
}

function toPreset([title, artist, keyName, tempo, phrases, rough, meter]) {
  const parts = phrases.split(' | ').map((r) => r.split(' ').map((c) => c.split('*')));
  const rows = parts.map((r) => r.map(([chord]) => chord));
  const slots = [...new Set(rows.flat())];
  const key = parseChord(keyName);
  const minor = keyName.endsWith('m');
  let help = 'Follow the chords below. The lit one is next.';
  if (slots.length === 1) help = 'This song mostly stays on one chord, so hold it and sing.';
  else if (rows.length > 1) help = 'Each line below is one part of the song. Loop the line that fits what you’re singing. The lit chord is next.';
  return {
    id: 'song:' + foldText(`${artist} ${title}`).replace(/ /g, '-'),
    title: `${title} – ${artist}`,
    name: title,
    artist,
    key: key.rootPc,
    scale: minor ? 'minor' : 'major',
    tempo,
    mode: 'chords',
    slots,
    progression: rows.map((r) => r.map((c) => slots.indexOf(c) + 1)),
    barsEach: parts.map((r) => r.map(([, bars]) => Number(bars ?? 1))),
    meter: meter ?? 4,
    help,
    estimate: rough ? 'rough' : 'estimate',
    source: rough ? ROUGH : ESTIMATE,
  };
}

export const SONGS = SONG_DATA.map(toPreset);
export const ALL_PRESETS = [...SONG_PRESETS, ...SONGS];

const haystack = new Map(ALL_PRESETS.map((p) => [p, ` ${foldText(p.title)}`]));

/** Presets where every typed word starts a word in the title or artist. */
export function searchPresets(query) {
  const words = foldText(query).split(' ').filter(Boolean);
  return ALL_PRESETS.filter((p) => words.every((w) => haystack.get(p).includes(` ${w}`)));
}
