// Finds the words for a phrase in another language. Used by the screens, and tested on its own.

/** Make a translator from { English: other }. A number in a phrase is written as # in the list. Anything not in the list comes back as it was. */
export function translator(list) {
  const known = new Map(Object.entries(list));
  /** One phrase, keeping the spaces around it, any number in it, and a (£) after it. */
  return text => {
    if (typeof text !== 'string' || !text.trim()) return text;
    const [, before, middle, pound, after] = /^(\s*)([\s\S]*?)( \(£\))?(\s*)$/.exec(text), whole = known.get(middle); if (whole) return before + whole + (pound ?? '') + after;
    const numbers = []; const found = known.get(middle.replace(/\d+(?:[.,:]\d+)*/g, n => { numbers.push(n); return '#'; })); return found && numbers.length ? before + found.replace(/#/g, () => numbers.shift()) + (pound ?? '') + after : text;
  };
}
/** Translate what is inside one part of a page. Pieces of one sentence are put together first, so the word order can change. */
export function inside(children, say) {
  if (!Array.isArray(children)) return typeof children === 'string' ? say(children) : children;
  const plain = children.every(c => c == null || typeof c !== 'object'); if (plain) { const whole = children.filter(c => c != null && typeof c !== 'boolean').join(''), told = say(whole); if (told !== whole) return told; }
  return children.map(c => (typeof c === 'string' ? say(c) : c));
}
