// Turns values into words, and typed words into values.
/** The app's name as it appears on screen. */
export const NAME = 'stokzo';
/** Pence as pounds, such as £4.50. */
export const gbp = p => `${p < 0 ? '-' : ''}£${(Math.abs(p) / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`;
/** Pence as a plain number for a form. */
export const pounds = p => (p / 100).toFixed(2);
/** A moment, in short. */
export const when = t => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Only the time of a moment. */
export const clockTime = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
/** Minutes as hours and minutes. */
export const hm = m => (m == null ? 'Working now' : `${Math.floor(m / 60)}h ${m % 60}m`);
/** A number with the right word after it. */
export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** Read an amount somebody typed, as whole pence. */
export function pence(v, name = 'Amount', signed = false) {
  const s = String(v ?? '').trim().replace(/^£/, '');
  if (!(signed ? /^-?\d{1,6}(\.\d{1,2})?$/ : /^\d{1,6}(\.\d{1,2})?$/).test(s)) throw new Error(`${name} should look like 12.99`);
  return Math.round(Number(s) * 100);
}
/** Stop unless something was chosen. */
export const need = (v, message) => { if (!v) throw new Error(message); return Number(v); };
/** Move a YYYY-MM-DD date by some days. */
export const shiftDate = (date, n) => new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10);
/** The Monday of the week a date is in. */
export const mondayOf = date => shiftDate(date, -((new Date(date).getUTCDay() + 6) % 7));
/** A date in words, such as Mon 5 Jan. Another year is always named. */
export const day = d => new Date(`${d}T12:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(d.slice(0, 4) !== String(new Date().getFullYear()) && { year: 'numeric' }) });
/** A moment in the form a date and time box wants. */
export const localTime = t => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
/** A code as words: no_sale becomes no sale. */
export const plain = k => String(k).replaceAll('_', ' ');
/** A new id for a sale, made on this device so a repeat is recognised. */
export const uuid = () => crypto.randomUUID?.() ?? '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
