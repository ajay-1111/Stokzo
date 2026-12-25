// The rota and holidays.
import { canUndo } from './undo.js';
import { fail } from '../shared/errors.js';
import { id, text, oneOf, date, moment, list } from '../shared/Validator.js';
import { now, daysBetween, addDays, local, niceDay } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { tell } from './notices.js';

/** Shifts and approved time off for one week, starting on a Monday. Employees see the same rota without anyone's reasons. */
export async function week({ db, shop }, b, _, q) {
  const from = date(q.from, 'Week'), to = addDays(from, 7);
  return {
    shifts: await db.all('SELECT r.id,r.user_id AS "userId",u.name,r.starts_at AS "startsAt",r.ends_at AS "endsAt",r.note FROM rota r JOIN users u ON u.id=r.user_id WHERE (r.starts_at AT TIME ZONE ?)::date>=? AND (r.starts_at AT TIME ZONE ?)::date<? ORDER BY r.starts_at', shop.timezone, from, shop.timezone, to),
    away: await db.all(`SELECT l.user_id AS "userId",u.name,l.from_date AS "from",l.to_date AS "to" FROM leave_requests l JOIN users u ON u.id=l.user_id WHERE l.status='approved' AND l.from_date<? AND l.to_date>=?`, to, from),
  };
}
/** Add a shift, or change one. Clashes with other shifts and approved holidays are refused. */
export async function saveShift(ctx, b) {
  const { db, shop, user } = ctx;
  const u = await db.get('SELECT id,name FROM people WHERE id=? AND active=1', id(b.userId)) ?? fail('invalid', 'Choose a person'), from = moment(b.startsAt, 'Start'), to = moment(b.endsAt, 'Finish'), key = b.id ? id(b.id) : 0, hours = (Date.parse(to) - Date.parse(from)) / 36e5;
  if (hours <= 0 || hours > 16) fail('invalid', 'A shift is up to 16 hours');
  return db.tx(async () => {
    await db.get('SELECT pg_advisory_xact_lock(hashtextextended(?,0))', `rota:${u.id}`);
    if (await db.get('SELECT 1 FROM rota WHERE user_id=? AND id<>? AND starts_at<? AND ends_at>?', u.id, key, to, from)) fail('clash', `${u.name} already has a shift then`, 409);
    if (await db.get(`SELECT 1 FROM leave_requests WHERE user_id=? AND status='approved' AND ? BETWEEN from_date AND to_date`, u.id, local(shop.timezone, from).date)) fail('away', `${u.name} is on holiday then`, 409);
    const v = [u.id, from, to, text(b.note, 'Note', { optional: true, max: 100 })];
    const before = key && await db.get('SELECT user_id FROM rota WHERE id=?', key); if (before && before.user_id !== u.id) await tell(ctx, before.user_id, 'shifts'); // it moved to somebody else
    if (key && !await db.run('UPDATE rota SET user_id=?,starts_at=?,ends_at=?,note=? WHERE id=?', ...v, key)) fail('missing', 'Shift not found', 404);
    if (Date.parse(to) > Date.now()) await tell(ctx, u.id, 'shifts');
    const k = key || await db.insert('INSERT INTO rota (user_id,starts_at,ends_at,note,shop_id) VALUES (?,?,?,?,?)', ...v, shop.id);
    await audit(db, shop.id, user.id, 'rota_changed', k); return { id: k };
  });
}
/** Remove a shift. */
export async function removeShift(ctx, b) {
  const { db, shop, user } = ctx, [gone] = await db.all('DELETE FROM rota WHERE id=? RETURNING user_id,starts_at,ends_at,note', id(b.id)); if (!gone) fail('missing', 'Shift not found', 404);
  if (Date.parse(gone.ends_at) > Date.now()) await tell(ctx, gone.user_id, 'shifts');
  await audit(db, shop.id, user.id, 'rota_removed', id(b.id)); return { ok: true, undo: await canUndo(ctx, 'shift', 'Shift removed', { shift: gone }) };
}
/** Copy last week's shifts into this week, skipping any that clash. */
export async function copyWeek(ctx, b) {
  const to = date(b.to, 'Week'), { shifts } = await week(ctx, {}, null, { from: addDays(to, -7) }); let added = 0;
  if (!shifts.length) fail('empty', 'Last week has no shifts to copy', 409);
  for (const s of list(shifts, 'Shifts')) { try { await saveShift(ctx, { ...s, id: null, startsAt: new Date(Date.parse(s.startsAt) + 7 * 864e5).toISOString(), endsAt: new Date(Date.parse(s.endsAt) + 7 * 864e5).toISOString() }); added++; } catch (e) { if (!['clash', 'away', 'invalid'].includes(e.code)) throw e; } }
  return { added, skipped: shifts.length - added };
}
/** Your next shifts. */
export const myShifts = ({ db, user }) => db.all('SELECT starts_at AS "startsAt",ends_at AS "endsAt",note FROM rota WHERE user_id=? AND ends_at>now() ORDER BY starts_at LIMIT 14', user.id);

/** Holiday days used this calendar year. */
const used = async (db, userId, year) => (await db.get(`SELECT COALESCE(SUM(days),0) n FROM leave_requests WHERE user_id=? AND kind='holiday' AND status='approved' AND date_part('year',from_date)=?`, userId, year)).n;
/** Your holidays, and how many days are left. */
export async function myLeave({ db, shop, user }) {
  const year = Number(local(shop.timezone).date.slice(0, 4)), taken = await used(db, user.id, year);
  return { allowance: user.leave_days, used: taken, left: user.leave_days - taken, list: await db.all('SELECT id,from_date AS "from",to_date AS "to",days,kind,status FROM leave_requests WHERE user_id=? ORDER BY from_date DESC LIMIT 40', user.id) };
}
/** Ask for time off. The app never asks for a reason, because reasons are often about health. */
export async function askLeave({ db, shop, user }, b) {
  const from = date(b.from, 'First day'), to = date(b.to, 'Last day'), days = daysBetween(from, to), kind = oneOf(b.kind ?? 'holiday', 'Type', ['holiday', 'unpaid']);
  if (days < 1 || days > 60) fail('invalid', 'Check the dates');
  const count = Number.isInteger(b.days) && b.days > 0 && b.days <= days ? b.days : days;
  if (await db.get(`SELECT 1 FROM leave_requests WHERE user_id=? AND status IN ('asked','approved') AND from_date<=? AND to_date>=?`, user.id, to, from)) fail('clash', 'You already have time off then', 409);
  const key = await db.insert('INSERT INTO leave_requests (shop_id,user_id,from_date,to_date,days,kind,asked_at) VALUES (?,?,?,?,?,?,?)', shop.id, user.id, from, to, count, kind, now());
  await audit(db, shop.id, user.id, 'leave_asked', key); return { id: key };
}
/** Withdraw your own request. */
export async function cancelLeave({ db, shop, user }, b) {
  if (!await db.run(`UPDATE leave_requests SET status='cancelled' WHERE id=? AND user_id=? AND status IN ('asked','approved') AND from_date>?`, id(b.id), user.id, local(shop.timezone).date)) fail('closed', 'That can no longer be cancelled', 409);
  await audit(db, shop.id, user.id, 'leave_cancelled', id(b.id)); return { ok: true };
}
/** Requests waiting, and recent answers. */
export const allLeave = ({ db }) => db.all(`SELECT l.id,l.user_id AS "userId",u.name,l.from_date AS "from",l.to_date AS "to",l.days,l.kind,l.status FROM leave_requests l JOIN users u ON u.id=l.user_id WHERE l.status='asked' OR l.to_date>now()::date-60 ORDER BY (l.status='asked') DESC, l.from_date DESC LIMIT 100`);
/** Approve or decline a request. Going over the allowance needs a second yes. */
export async function decideLeave(ctx, b) {
  const { db, shop, user } = ctx;
  return db.tx(async () => {
    const l = await db.get(`SELECT l.*,u.leave_days,u.name FROM leave_requests l JOIN users u ON u.id=l.user_id WHERE l.id=? AND l.status='asked' FOR UPDATE OF l`, id(b.id)) ?? fail('missing', 'That request is already answered', 404), over = l.kind === 'holiday' && await used(db, l.user_id, Number(l.from_date.slice(0, 4))) + l.days - l.leave_days;
    if (b.approve && over > 0 && !b.anyway) fail('over', `That is ${over} day${over === 1 ? '' : 's'} more than ${l.name}’s allowance`, 409);
    await db.run('UPDATE leave_requests SET status=?,decided_by=? WHERE id=?', b.approve ? 'approved' : 'declined', user.id, l.id);
    await tell(ctx, l.user_id, 'leave', `${niceDay(l.from_date)} to ${niceDay(l.to_date)}|${b.approve ? 'Approved' : 'Declined'}`);
    const clashes = b.approve ? (await db.get('SELECT COUNT(*) n FROM rota WHERE user_id=? AND (starts_at AT TIME ZONE ?)::date BETWEEN ? AND ?', l.user_id, shop.timezone, l.from_date, l.to_date)).n : 0;
    await audit(db, shop.id, user.id, b.approve ? 'leave_approved' : 'leave_declined', l.id); return { ok: true, clashes };
  });
}
