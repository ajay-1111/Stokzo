/** Dates and times. Moments are stored in UTC; anything shown or reported uses the shop's own clock. */
export class Clock {
  static #formats = new Map();
  /** This moment, as ISO text. */
  static now() { return new Date().toISOString(); }
  /** Some days, hours or minutes from now, as ISO text. Use minus numbers for the past. */
  static fromNow({ days = 0, hours = 0, minutes = 0, seconds = 0 }) { return new Date(Date.now() + ((days * 24 + hours) * 60 + minutes) * 6e4 + seconds * 1e3).toISOString(); }
  /** The shop's own date, time and hour for a moment. */
  static local(tz, when = new Date()) {
    let f = Clock.#formats.get(tz);
    if (!f) Clock.#formats.set(tz, f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }));
    const p = Object.fromEntries(f.formatToParts(new Date(when)).map(x => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: Number(p.hour) };
  }
  /** Move a YYYY-MM-DD date by some months. The 31st becomes the last day of a shorter month. */
  static addMonths(date, n) { const [y, m, d] = date.split('-').map(Number), last = new Date(Date.UTC(y, m + n, 0)); return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d, last.getUTCDate()))).toISOString().slice(0, 10); }
  /** Move a date by some days. */
  static addDays(date, n) { return new Date(Date.parse(date) + n * 864e5).toISOString().slice(0, 10); }
  /** Days from one date to another, counting both. */
  static daysBetween(from, to) { return Math.round((Date.parse(to) - Date.parse(from)) / 864e5) + 1; }
  /** 2026-12-23 as "Wednesday 23 December". */
  static niceDay(d) { return new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }); }
}
export const { now, fromNow, local, addDays, addMonths, daysBetween, niceDay } = Clock;
/** Wait a moment. */
export const wait = ms => new Promise(done => setTimeout(done, ms));
