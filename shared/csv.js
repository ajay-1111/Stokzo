/** Read a spreadsheet file, including cells with commas, quotes and line breaks inside them. */
export function readCsv(text) {
  const rows = [[]]; let cell = '', quoted = false; const s = text.replace(/^\ufeff/, ''), first = s.split('\n', 1)[0], sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
    else if (c === '"') quoted = true; else if (c === sep) { rows.at(-1).push(cell.trim()); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell.trim()); cell = ''; rows.push([]); } else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell.trim()); return rows.filter(r => r.some(Boolean));
}
