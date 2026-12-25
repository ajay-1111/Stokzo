import { config } from './Config.js';
import { fail } from './errors.js';
import { sha } from './tokens.js';
import { id } from './Validator.js';

/** Slows down guessing, and stops two requests or two servers doing the same job at once. */
export class Guard {
  /**
   * Count an attempt, then stop if there have been too many. `name` is an entry in config security.limits.
   * The attempt is counted before it is checked, so sending many at once does not help, and on its own
   * connection, so a failed sale cannot undo the count.
   */
  static async limit(db, name, who) {
    const { max, minutes } = config.security.limits[name], key = sha(`${name}:${who}`);
    const [r] = await db.side(`INSERT INTO throttles AS t (key,count,until) VALUES (?,1,now()+make_interval(mins=>?)) ON CONFLICT (key) DO UPDATE
      SET count=CASE WHEN t.until<now() THEN 1 ELSE t.count+1 END, until=CASE WHEN t.until<now() OR t.count<=? THEN EXCLUDED.until ELSE t.until END RETURNING count, ceil(extract(epoch from until-now())/60)::int AS wait`, key, minutes, max);
    if (r.count > max) fail('locked', `Too many attempts. Try again in ${r.wait >= 90 ? `${Math.round(r.wait / 60)} hours` : `${Math.max(1, r.wait)} minute${r.wait > 1 ? 's' : ''}`}.`, 429);
    return { good: () => db.side('DELETE FROM throttles WHERE key=?', key) };
  }
  /** Check somebody's PIN, with a short limit and a daily one. */
  static async pin(db, u, pin) {
    const short = await Guard.limit(db, 'pin', u.id), day = await Guard.limit(db, 'pinDay', u.id);
    if (!u.pin_hash || !await db.vault.check(pin, u.pin_hash)) return false;
    await short.good(); await day.good(); return true;
  }
  /** Ask for the password again before anything that touches money, sign-in or personal data. */
  static async password(db, user, password) {
    const l = await Guard.limit(db, 'confirm', user.id);
    if (!user.password_hash || !await db.vault.check(password, user.password_hash)) fail('wrong', 'Your password is not right', 403);
    await l.good();
  }
  /** A manager or owner approves something at the till with their own PIN. */
  static async approver(db, a) {
    if (!a) return null;
    const u = await db.get(`SELECT * FROM people WHERE id=? AND active=1 AND role IN ('manager','owner')`, id(a.userId));
    if (!u) fail('approval', 'Choose a manager or owner to approve this', 403);
    return await Guard.pin(db, u, a.pin) ? u : fail('approval', 'That PIN is not right', 403);
  }
  /** Run something only if nobody else is doing it. Returns null when somebody is. */
  static async claim(db, name, seconds, fn) {
    const key = sha(name), got = await db.side(`INSERT INTO claims AS c (key,until) VALUES (?,now()+make_interval(secs=>?)) ON CONFLICT (key) DO UPDATE SET until=EXCLUDED.until WHERE c.until<now() RETURNING 1 AS ok`, key, seconds);
    if (!got.length) return null;
    try { return { value: await fn() }; } finally { await db.side('DELETE FROM claims WHERE key=?', key); }
  }
}
export const { limit, approver, claim } = Guard;
