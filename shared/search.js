// Finding things by name, forgiving spelling, capitals, accents and spaces. Used by every search box, so they all behave the same.

/** Words in one agreed shape: small letters, no accents, no punctuation, and "500 ml" the same as "500ml". */
export const simple = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’`]/g, '').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}.%]+/gu, ' ').replace(/(\d)\s+(ml|cl|l|g|kg|pk|pack)\b/g, '$1$2').replace(/\.(?!\d)/g, ' ').trim();
/** How many slips turn one word into another: a wrong, missing, extra or swapped letter counts one. Gives up past `most`. */
export function slips(a, b, most = 2) {
  if (a === b) return 0; if (Math.abs(a.length - b.length) > most) return most + 1;
  let older = [], old = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) {
      let n = Math.min(old[j] + 1, row[j - 1] + 1, old[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) n = Math.min(n, older[j - 2] + 1);
      row[j] = n; if (n < best) best = n;
    }
    if (best > most) return most + 1; older = old; old = row;
  }
  return old[b.length];
}
/** How many slips are forgiven in a word this long. Short words must be right, or "gin" would find "gum". */
const forgive = n => (n < 4 ? 0 : n < 6 ? 1 : 2);
/** Roughly how a word sounds, so "proseko" finds "Prosecco" and "sovinyon" finds "Sauvignon". */
export const sound = w => w.replace(/ph/g, 'f').replace(/gn|ny/g, 'n').replace(/ck|q|c(?![eiy])/g, 'k').replace(/c/g, 's').replace(/z/g, 's').replace(/^wh/, 'w').replace(/^h|(?<=.)[aeiouywh]/g, '').replace(/^[aeiou]+/, 'a').replace(/(.)\1+/g, '$1');

/** How well one typed word fits one word of a name: 0 is perfect, null is not at all. Over 1 means the spelling was forgiven. */
function fit(typed, word) {
  if (word === typed) return 0; if (word.startsWith(typed)) return .1; if (typed.length > 1 && word.includes(typed)) return .4;
  if (/\d/.test(typed) || /\d/.test(word)) return null; // 70cl is never a misspelling of 75cl
  const n = typed.length, room = forgive(n); if (n === 3 && word.length === 3 && slips(typed, word, 1) === 1 && [...typed].sort().join('') === [...word].sort().join('')) return 1.2;
  if (!room) return null;
  const whole = slips(typed, word, room); if (whole <= room) return 1 + whole / 10;
  if (word.length > n) { const part = Math.min(slips(typed, word.slice(0, n), room), slips(typed, word.slice(0, n + 1), room)); if (part <= Math.max(1, room - 1)) return 1.4 + part / 10; } // still typing
  return n > 4 && sound(typed).length > 2 && sound(typed) === sound(word) ? 1.6 : null;
}
const ready = new WeakMap();
/** The words of an item, worked out once. Joined pairs let "redbull" find "Red Bull". */
function wordsOf(item, read) {
  const text = read(item), had = ready.get(item); if (had?.text === text) return had.words;
  const w = simple(text).split(' ').filter(Boolean), words = [...new Set([...w, ...w.slice(1).map((x, i) => w[i] + x)])]; ready.set(item, { text, words }); return words;
}
/**
 * The items that fit what was typed, best first. Every typed word must fit somewhere.
 * Misspelled matches are only offered when nothing fits as typed, and then `guessed` is true.
 */
export function find(typed, items, { read = x => x.name, codes = () => [] } = {}) {
  const parts = simple(typed).split(' ').filter(Boolean); if (!parts.length) return { items: [...items], guessed: false };
  const hits = [], tried = parts.map(() => new Map()); // each word is only judged once, because shops repeat them
  for (const [at, item] of items.entries()) {
    const words = wordsOf(item, read); let score = 0, worst = 0;
    for (const [n, p] of parts.entries()) {
      let best = /^\d{3,}$/.test(p) && codes(item).some(c => c.includes(p)) ? .1 : null;
      for (const w of words) { let f = tried[n].get(w); if (f === undefined) tried[n].set(w, f = fit(p, w)); if (f != null && (best == null || f < best)) best = f; if (best === 0) break; }
      if (best == null) { score = null; break; } score += best; worst = Math.max(worst, best);
    }
    if (score != null) hits.push({ item, at, score, guess: worst >= 1 });
  }
  const sure = hits.filter(h => !h.guess), use = sure.length ? sure : hits;
  return { items: use.sort((a, b) => a.score - b.score || a.at - b.at).map(h => h.item), guessed: !sure.length && hits.length > 0 };
}

/** Every word that is known to be right, and how it is written. Words from `texts` win over the ones in the settings. */
export function dictionary(texts, extra = []) {
  const all = new Map(); for (const t of [...extra, ...texts]) for (const w of String(t).split(/[^\p{L}'’]+/u)) if (w.length > 2) all.set(simple(w), w);
  return all;
}
/** Correct the spelling of a name, word by word. Known words, short words, words with numbers and anything two words could explain are left alone. */
export function correct(text, known) {
  const changes = [], out = String(text).replace(/[\p{L}'’]+/gu, (w, at, whole) => {
    const k = simple(w), touches = c => /\d/.test(c ?? ''); if (k.length < 5 || known.has(k) || known.has(k.replace(/s$/, '')) || known.has(`${k}s`) || touches(whole[at - 1])) return w;
    let best = null, least = 9, tied = false;
    for (const [x, shown] of known) {
      if (x.length < 4 || Math.abs(x.length - k.length) > 2) continue;
      const n = slips(k, x, k.length < 7 ? 1 : 2), heard = n > forgive(k.length) && k.length > 5 && sound(k).length > 2 && sound(k) === sound(x) ? 2.5 : 9, s = n <= (k.length < 7 ? 1 : 2) ? n + (x[0] === k[0] ? 0 : .5) : heard;
      if (s < least) { best = shown; least = s; tied = false; } else if (s === least && s < 9 && simple(best) !== x) tied = true;
    }
    if (!best || least > 2.5 || tied) return w;
    const right = w === w.toUpperCase() ? best.toUpperCase() : /^\p{Lu}/u.test(w) ? best[0].toUpperCase() + best.slice(1) : best; changes.push([w, right]); return right;
  });
  return { text: out, changes };
}
