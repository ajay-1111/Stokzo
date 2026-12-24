/** A one-page PDF of label/value rows. A null row draws a rule. */
export function textPdf(title, rows, footer) {
  const esc = s => String(s).normalize('NFC').replace(/[\u2018\u2019]/g, "'").replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, '\\$&');
  let y = 770, c = `BT /B 22 Tf 56 ${y} Td (${esc(title)}) Tj ET\n`;
  y -= 44;
  rows.forEach((r, i) => {
    if (!r) { c += `0.7 G 56 ${y + 6} m 540 ${y + 6} l S\n`; y -= 14; return; }
    const f = i === rows.length - 1 ? 'B 14' : 'R 11';
    c += `BT /${f} Tf 56 ${y} Td (${esc(r[0])}) Tj ET\nBT /${f} Tf 260 ${y} Td (${esc(String(r[1]).slice(0, 55))}) Tj ET\n`;
    y -= 22;
  });
  c += `BT /R 9 Tf 56 50 Td (${esc(footer)}) Tj ET`;
  const font = n => `<< /Type /Font /Subtype /Type1 /BaseFont /${n} /Encoding /WinAnsiEncoding >>`;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 6 0 R /Resources << /Font << /R 4 0 R /B 5 0 R >> >> >>',
    font('Helvetica'), font('Helvetica-Bold'), `<< /Length ${Buffer.byteLength(c, 'latin1')} >>\nstream\n${c}\nendstream`];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
