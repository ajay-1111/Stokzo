// Rules shared by the till (including offline) and the server, so both reach the same answer.

/** Total for a line, applying "n for £x" as many times as it fits. */
export function lineTotal(unit, qty, offerQty, offerPrice) {
  if (!offerQty || offerPrice == null) return unit * qty;
  return Math.floor(qty / offerQty) * offerPrice + (qty % offerQty) * unit;
}

/** VAT already inside a VAT-inclusive price. */
export const vatInside = (total, rate) => Math.round((total * rate) / (100 + rate));

export const isRealDate = d =>
  /^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

/** Is a customer with this date of birth old enough today? Dates are YYYY-MM-DD. */
export function oldEnough(rule, dob, today) {
  if (rule === 'none') return true;
  if (!isRealDate(dob) || dob > today) return false;
  // Tobacco: from 1 January 2027 nobody born on or after 1 January 2009 can ever be sold it.
  if (rule === 'tobacco' && today >= '2027-01-01' && dob >= '2009-01-01') return false;
  const eighteenth = `${Number(dob.slice(0, 4)) + 18}${dob.slice(4)}`;
  return today >= eighteenth;
}

/** Is "HH:MM" inside licensed hours? Handles hours that run past midnight. */
export function withinHours(from, to, now) {
  if (from === to) return true;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** EAN-8, UPC-A, EAN-13 and GTIN-14 check digit. */
export function validBarcode(code) {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** Pull the product number out of a GS1 QR code or DataMatrix; plain barcodes pass through. */
export function normaliseScan(raw) {
  const s = String(raw).trim().replace(/^\][A-Za-z]\d/, '').replace(/^\u001d/, '');
  const gtin = s.match(/^https?:\/\/[^?#]*\/01\/(\d{8,14})(?:[/?#]|$)/)?.[1] ?? s.match(/^(?:\(01\)|01)(\d{14})(?=\D|\d{2})/)?.[1];
  if (!gtin) return s;
  const p = gtin.padStart(14, '0');
  return p.startsWith('0') ? p.slice(1) : p;
}

/** The forms one product number can be stored in (UPC-A is EAN-13 with a leading zero). */
export function barcodeForms(code) {
  const f = new Set([code]);
  if (/^\d{12}$/.test(code)) f.add('0' + code);
  if (/^0\d{12}$/.test(code)) f.add(code.slice(1));
  if (/^0\d{13}$/.test(code)) { f.add(code.slice(1)); if (code[1] === '0') f.add(code.slice(2)); } // GTIN-14 for a single item
  if (/^00000\d{8}$/.test(code)) f.add(code.slice(5));
  return [...f];
}

export const REASONS = {
  damaged: 'Barcode damaged', not_found: 'Not on the system', scanner: 'Scanner not working',
  price_differs: 'Price differs from shelf', loose: 'Loose or single item', other: 'Other',
};
