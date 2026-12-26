// Runs inside the page. Returns a list of everything that is out of line on the screen as it is now.
({ touch }) => {
  const W = document.documentElement.clientWidth, H = innerHeight, bad = [], open = document.querySelector('dialog[open]'), root = open ?? document.querySelector('.app') ?? document.body;
  const seen = e => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && e.checkVisibility({ visibilityProperty: true }); };
  const name = e => `<${e.tagName.toLowerCase()}${e.className && typeof e.className === 'string' ? '.' + e.className.trim().replace(/\s+/g, '.') : ''}${e.name ? ` name=${e.name}` : ''}${e.dataset.act ? ` act=${e.dataset.act}` : ''}> "${(e.innerText ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)}"`;
  const up = (e, f) => { for (let x = e.parentElement; x; x = x.parentElement) if (f(x, getComputedStyle(x))) return x; return null; };
  const scrolls = e => up(e, (x, s) => x !== document.body && x.tagName !== 'HTML' && x.tagName !== 'DIALOG' && /auto|scroll|hidden/.test(s.overflowX));
  const floats = e => /fixed|sticky/.test(getComputedStyle(e).position) || !!up(e, (x, s) => x.tagName !== 'DIALOG' && /fixed|sticky/.test(s.position));
  // .unseen is out of sight on purpose: the real file box behind a button, and the box only robots fill in.
  const all = [...root.querySelectorAll('button,.btn,input:not([type=checkbox],[type=radio],[type=hidden]),select,textarea,.choices label')].filter(e => seen(e) && !e.closest('.unseen')).map(e => ({ e, b: e.getBoundingClientRect() }));
  // 1. The page never scrolls sideways.
  if (document.documentElement.scrollWidth > W + 1) bad.push(`the page is ${document.documentElement.scrollWidth}px wide in a ${W}px window`);
  // 2. Every control is inside the window, and big enough to press.
  for (const { e, b } of all) {
    if (!scrolls(e) && (b.left < -1 || b.right > W + 1)) bad.push(`${name(e)} runs off the side: ${Math.round(b.left)} to ${Math.round(b.right)} of ${W}`);
    const least = touch ? 40 : 28; if (b.height < least - .5) bad.push(`${name(e)} is only ${b.height.toFixed(1)}px high`);
    if (touch && b.width < 40 - .5) bad.push(`${name(e)} is only ${b.width.toFixed(1)}px wide`);
    if (e.matches('button,.btn') && e.scrollWidth > e.clientWidth + 1 && !e.matches('#sold')) bad.push(`${name(e)} has words cut off`);
  }
  // 3. Controls side by side have the same height and sit on the same line.
  const groups = new Map(); for (const c of all) { const g = c.e.closest('.row,.bar,.notes,.ends,.scan,.with,.pay,.choices,.qty,.taps'); if (g) groups.set(g, [...(groups.get(g) ?? []), c]); }
  for (const list of groups.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], c = list[j], side = Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top); if (side < 6) continue;
    if (a.e.matches('textarea') || c.e.matches('textarea')) continue;
    if (Math.abs(a.b.bottom - c.b.bottom) > 1 || Math.abs(a.b.top - c.b.top) > 1) bad.push(`${name(a.e)} (${a.b.top.toFixed(1)}-${a.b.bottom.toFixed(1)}) is not level with ${name(c.e)} (${c.b.top.toFixed(1)}-${c.b.bottom.toFixed(1)})`);
  }
  // 4. No control covers another.
  const still = all.filter(c => !floats(c.e) && !scrolls(c.e)); for (let i = 0; i < still.length; i++) for (let j = i + 1; j < still.length; j++) {
    const a = still[i], c = still[j]; if (a.e.contains(c.e) || c.e.contains(a.e)) continue;
    if (Math.min(a.b.right, c.b.right) - Math.max(a.b.left, c.b.left) > 1 && Math.min(a.b.bottom, c.b.bottom) - Math.max(a.b.top, c.b.top) > 1) bad.push(`${name(a.e)} overlaps ${name(c.e)}`);
  }
  // 5. The words of a plain button are in its exact middle.
  for (const { e, b } of all) if (e.matches('button:not(:has(*)),.btn:not(:has(*))') && e.firstChild) { const r = document.createRange(); r.selectNodeContents(e); const t = r.getBoundingClientRect(); if (t.height && Math.abs(t.top + t.height / 2 - (b.top + b.height / 2)) > 1.5) bad.push(`the words in ${name(e)} are ${(t.top + t.height / 2 - b.top - b.height / 2).toFixed(1)}px off the middle`); }
  // 6. Boxes in one column have the same left and right edges.
  for (const f of root.querySelectorAll('dialog form,.login form')) { const col = [...f.children].filter(x => x.matches('label.field')).map(x => x.lastElementChild.getBoundingClientRect()).filter(r => r.width); if (new Set(col.map(r => `${Math.round(r.left)}-${Math.round(r.right)}`)).size > 1) bad.push(`boxes in the form have different edges: ${col.map(r => `${Math.round(r.left)}-${Math.round(r.right)}`)}`); }
  // 7. No words run off the side.
  for (const e of root.querySelectorAll('h1,h2,h3,p,td,th,b,span,small,dt,dd,label,a')) if (e.innerText && seen(e) && !scrolls(e)) { const b = e.getBoundingClientRect(); if (b.right > W + 1 || b.left < -1) bad.push(`${name(e)} runs off the side`); }
  // 8. A pop-up fits, and its last buttons can be reached.
  if (open) { const b = open.getBoundingClientRect(); if (b.top < -1 || b.bottom > H + 1 || b.left < -1 || b.right > W + 1) bad.push(`the pop-up does not fit: ${[b.left, b.top, b.right, b.bottom].map(Math.round)} in ${W}x${H}`); for (const x of open.querySelectorAll('.ends button')) { const r = x.getBoundingClientRect(); if (r.bottom > H + 1 || r.top < 0) bad.push(`${name(x)} is out of sight`); } if (open.scrollWidth > open.clientWidth + 1) bad.push('the pop-up scrolls sideways'); }
  return [...new Set(bad)];
}
