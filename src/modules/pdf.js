// Makes PDF files without any outside package.

/** Text made safe for a PDF, in the letters its built-in fonts know. */
export const pdfText = s => String(s).normalize('NFC').replace(/[\u2018\u2019]/g, "'").replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/[\\()]/g, '\\$&');
/** A4 pages from drawing instructions, one text per page. Fonts: R is ordinary, B is bold. */
export function pdfPages(pages) {
  const font = n => `<< /Type /Font /Subtype /Type1 /BaseFont /${n} /Encoding /WinAnsiEncoding >>`, first = 5;
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${pages.map((_, i) => `${first + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`, font('Helvetica'), font('Helvetica-Bold'),
    ...pages.flatMap((c, i) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${first + i * 2 + 1} 0 R /Resources << /Font << /R 3 0 R /B 4 0 R >> >> >>`, `<< /Length ${Buffer.byteLength(c, 'latin1')} >>\nstream\n${c}\nendstream`])];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(p => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
/** A one-page PDF of label/value rows. A null row draws a rule. */
export function textPdf(title, rows, footer) {
  let y = 770, c = `BT /B 22 Tf 56 ${y} Td (${pdfText(title)}) Tj ET\n`; y -= 44;
  rows.forEach((r, i) => {
    if (!r) { c += `0.7 G 56 ${y + 6} m 540 ${y + 6} l S\n`; y -= 14; return; }
    const f = i === rows.length - 1 ? 'B 14' : 'R 11';
    c += `BT /${f} Tf 56 ${y} Td (${pdfText(r[0])}) Tj ET\nBT /${f} Tf 260 ${y} Td (${pdfText(String(r[1]).slice(0, 55))}) Tj ET\n`; y -= 22;
  });
  return pdfPages([`${c}BT /R 9 Tf 56 50 Td (${pdfText(footer)}) Tj ET`]);
}
