import { fail } from './errors.js';

/** Checks everything that arrives from outside. Each check returns a clean value or stops with a clear message. */
export class Validator {
  /** A whole number inside a range. */
  static int(v, name, { min = 0, max = 100_000_000 } = {}) { return Number.isInteger(v) && v >= min && v <= max ? v : fail('invalid', `${name} must be a whole number from ${min} to ${max}`); }
  /** A record number. Anything odd becomes 0, which never matches a record. */
  static id(v) { return Number.isInteger(v) && v > 0 && v < 2 ** 31 ? v : 0; }
  /** Trimmed text without hidden control characters. */
  static text(v, name, { max = 200, optional = false } = {}) {
    if (optional && (v == null || v === '')) return null;
    if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)) fail('invalid', `${name} is needed (up to ${max} characters)`);
    return v.trim();
  }
  /** One of a fixed list. */
  static oneOf(v, name, list) { return list.includes(v) ? v : fail('invalid', `${name} must be one of: ${list.join(', ')}`); }
  /** An email address, in lower case. */
  static emailAddress(v, { optional = false } = {}) {
    const e = Validator.text(v, 'Email', { max: 254, optional });
    if (e && !/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/.test(e)) fail('invalid', 'Email is not valid');
    return e && e.toLowerCase();
  }
  /** A real calendar date as YYYY-MM-DD. */
  static date(v, name = 'Date') { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && v > '1900' && v < '2200' && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? v : fail('invalid', `${name} is not a real date`); }
  /** A moment in time, as ISO text. */
  static moment(v, name = 'Time') { const t = Date.parse(v); return Number.isNaN(t) || t < 0 || t > 7e12 ? fail('invalid', `${name} is not valid`) : new Date(t).toISOString(); }
  /** A list with a sensible number of items, each an object. */
  static list(v, name, { min = 1, max = 500 } = {}) { return Array.isArray(v) && v.length >= min && v.length <= max && v.every(x => x && typeof x === 'object') ? v : fail('invalid', `${name}: send ${min} to ${max} items`); }
  /** A UUID made by the till, in lower case. */
  static uuid(v, message = 'Id is missing') { return typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v.toLowerCase() : fail('invalid', message); }
  /** True only for a real true, never for "false" or 1. */
  static flag(v) { return v === true; }
}
export const { int, id, text, oneOf, emailAddress, date, moment, list, uuid, flag } = Validator;
