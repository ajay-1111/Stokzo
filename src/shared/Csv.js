/** Reads and writes spreadsheet files safely. */
export class Csv {
  /** One cell. Text that a spreadsheet would run as a formula is made harmless. */
  static cell(x) { const s = String(x ?? ''); return `"${(typeof x === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; }
  /** Rows of cells as a file Excel opens correctly. */
  static write(rows) { return '\ufeff' + rows.map(r => r.map(Csv.cell).join(',')).join('\r\n'); }
}
