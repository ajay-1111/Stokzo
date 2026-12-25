// The team: who works here, what they may do, and their hours.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { int, id, text, oneOf, emailAddress, moment } from '../shared/Validator.js';
import { now, local, niceDay } from '../shared/Clock.js';
import { tell } from './notices.js';
import { audit } from '../shared/AuditTrail.js';
import { addressOf } from './notify.js';
import { goodPassword, goodPin, invite, endSessions } from './account.js';

/** What an employee may do on the shop floor. Managers and owners can always do these. */
export const PERMS = ['sell', 'drawer', 'deliver', 'adjust'];
/** A person's shop-floor permissions. */
export const permsOf = u => { const p = JSON.parse(u.perms ?? '{}'); return Object.fromEntries(PERMS.map(k => [k, u.role !== 'staff' || p[k] !== false])); };
/** The minimum wage in force on a date, in pence per hour. */
export const minimumWage = (band, day = now().slice(0, 10)) => config.pay.minimumWage.filter(w => w.from <= day).sort((a, b) => b.from.localeCompare(a.from))[0]?.[band] ?? 0;

/** What the owner sees about a person. */
const view = (db, u, home) => ({ id: u.id, name: u.name, email: addressOf(db, u), role: u.role, active: u.active, manualLimit: u.manual_limit, canReports: u.can_reports, stockAlerts: u.stock_alerts, payType: u.pay_type, payRate: u.pay_rate, wageBand: u.wage_band, leaveDays: u.leave_days,
  perms: permsOf(u), belowMinimum: u.pay_type === 'hourly' && u.pay_rate > 0 && u.pay_rate < minimumWage(u.wage_band), twoStep: !!u.totp_on, waiting: !u.password_hash, erased: !!u.erased_at, visiting: u.shop_id !== home });
/** Everyone who can work in this shop. */
export const staffList = async ({ db, shop }) => (await db.all('SELECT * FROM people ORDER BY active DESC, name')).map(u => view(db, u, shop.id));

/** Add a person or change one. Without a password, they get an email to choose their own. */
export async function saveStaff(ctx, b) {
  const { db, shop, org, user } = ctx;
  const name = text(b.name, 'Name', { max: 80 }), mail = emailAddress(b.email), role = oneOf(b.role, 'Role', ['staff', 'manager', 'owner']), active = b.active === false ? 0 : 1, key = b.id == null ? null : id(b.id);
  const taken = await db.get('SELECT id FROM users WHERE email_hash=ANY(?)', db.vault.fingerprints(mail));
  if (taken && taken.id !== key) fail('exists', 'That email is already used', 409);
  const v = [name, db.vault.fingerprint(mail), db.vault.lock(mail, 'email'), role, active, int(b.manualLimit ?? config.till.manualLimit, 'Manual sale limit'), b.canReports ? 1 : 0, b.stockAlerts ? 1 : 0,
    oneOf(b.payType ?? 'hourly', 'Pay type', ['hourly', 'salaried']), int(b.payRate ?? 0, 'Pay'), oneOf(b.wageBand ?? '21+', 'Wage band', ['21+', '18-20', 'under18', 'apprentice']), int(b.leaveDays ?? config.pay.defaultLeaveDays, 'Holiday days', { max: 60 }), JSON.stringify(Object.fromEntries(PERMS.map(k => [k, b.perms?.[k] !== false])))];
  const passwordHash = b.password ? await db.vault.hash(await goodPassword(b.password, [name, mail])) : null, pinHash = b.pin ? await db.vault.hash(goodPin(b.pin, role), 'pin') : null;
  try {
    return await db.tx(async () => {
      let k = key;
      if (k != null) {
        const old = await db.get('SELECT * FROM users WHERE id=? AND id IN (SELECT id FROM people) FOR UPDATE', k) ?? fail('missing', 'Not found', 404);
        if (old.erased_at) fail('erased', 'This person’s details have been removed', 409);
        if (k === user.id && (role !== 'owner' || !active)) fail('self', 'You cannot remove your own owner access', 409);
        await db.run('UPDATE users SET name=?,email_hash=?,email_enc=?,role=?,active=?,manual_limit=?,can_reports=?,stock_alerts=?,pay_type=?,pay_rate=?,wage_band=?,leave_days=?,perms=? WHERE id=?', ...v, k);
        if (passwordHash) await db.run('UPDATE users SET password_hash=?,password_at=? WHERE id=?', passwordHash, now(), k);
        if (pinHash) await db.run('UPDATE users SET pin_hash=? WHERE id=?', pinHash, k);
        if ((!active || old.role !== role || passwordHash || pinHash) && k !== user.id) await endSessions(db, k);
        await audit(db, shop.id, user.id, 'staff_changed', k, { role, active, perms: JSON.parse(v[12]), payChanged: old.pay_rate !== v[9] || old.pay_type !== v[8] });
      } else {
        k = await db.insert('INSERT INTO users (name,email_hash,email_enc,role,active,manual_limit,can_reports,stock_alerts,pay_type,pay_rate,wage_band,leave_days,perms,password_hash,pin_hash,shop_id,org_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', ...v, passwordHash, pinHash, shop.id, org);
        if (!passwordHash) await invite(ctx, { id: k, name, mail });
        await audit(db, shop.id, user.id, 'staff_added', k, { role });
      }
      return view(db, await db.get('SELECT * FROM users WHERE id=?', k), shop.id);
    });
  } catch (e) { if (e.code === '23505') fail('exists', 'That email is already used', 409); throw e; }
}

/* ---- Hours ---- */
/** Paid minutes in one shift. */
export const minutes = e => Math.max(0, Math.round((Date.parse(e.ended_at) - Date.parse(e.started_at)) / 6e4) - e.break_minutes);
/** Clock in, or out if already in. */
export async function clock({ db, shop, user }, b) {
  const open = await db.get('SELECT * FROM time_entries WHERE user_id=? AND ended_at IS NULL', user.id);
  if (!open) {
    try { await db.run('INSERT INTO time_entries (shop_id,user_id,started_at) VALUES (?,?,?)', shop.id, user.id, now()); } catch (e) { if (e.code === '23505') fail('clocked_in', 'You are already clocked in, perhaps at another shop', 409); throw e; }
    return { clockedIn: true };
  }
  const worked = Math.floor((Date.now() - Date.parse(open.started_at)) / 6e4);
  await db.run('UPDATE time_entries SET ended_at=?, break_minutes=? WHERE id=?', now(), Math.min(worked, int(b.breakMinutes ?? 0, 'Break', { max: 600 })), open.id);
  return { clockedIn: false };
}
/** Hours with the person's name. */
const HOURS = 'SELECT t.*, u.name FROM time_entries t JOIN users u ON u.id=t.user_id ';
/** One shift, as the screens show it. */
const shape = e => ({ id: e.id, userId: e.user_id, name: e.name, startedAt: e.started_at, endedAt: e.ended_at, breakMinutes: e.break_minutes, minutes: e.ended_at ? minutes(e) : null, approved: !!e.approved_by, query: e.query, paid: !!e.payslip_id });
/** Your own hours. */
export const myHours = async ({ db, user }) => (await db.all(HOURS + 'WHERE t.user_id=? ORDER BY t.started_at DESC LIMIT ' + config.lists.most, user.id)).map(shape);
/** Everyone's hours that are not on a payslip yet. */
export const allHours = async ({ db }) => (await db.all(HOURS + 'WHERE t.payslip_id IS NULL ORDER BY t.started_at DESC LIMIT ' + config.lists.most)).map(shape);
/** Say that something is wrong with your own hours. */
export async function queryHours({ db, user }, b) {
  return await db.run('UPDATE time_entries SET query=? WHERE id=? AND user_id=? AND payslip_id IS NULL', text(b.query, 'Message'), id(b.id), user.id) ? { ok: true } : fail('missing', 'Those hours can no longer be queried', 404);
}
/** Correct or approve hours. */
export async function editHours(ctx, b) {
  const { db, shop, user } = ctx;
  return db.tx(async () => {
    const e = await db.get('SELECT * FROM time_entries WHERE id=? FOR UPDATE', id(b.id)) ?? fail('missing', 'Hours not found', 404);
    if (e.payslip_id) fail('locked', 'These hours are already on a payslip', 409);
    const from = moment(b.startedAt, 'Start'), to = moment(b.endedAt, 'Finish'), span = Date.parse(to) - Date.parse(from);
    if (span <= 0 || span > 864e5) fail('invalid', 'Check the start and finish times');
    const br = int(b.breakMinutes ?? 0, 'Break', { max: Math.floor(span / 6e4) });
    await db.run('UPDATE time_entries SET started_at=?,ended_at=?,break_minutes=?,approved_by=?,query=? WHERE id=?', from, to, br, b.approve ? user.id : null, b.approve ? null : e.query, e.id);
    await audit(db, shop.id, user.id, 'hours_edited', e.id, { from: [e.started_at, e.ended_at, e.break_minutes], to: [from, to, br], approved: !!b.approve });
    if (b.approve) { const t = d => local(shop.timezone, d), paid = Math.round(span / 6e4) - br; await tell(ctx, e.user_id, 'hours', `${niceDay(t(from).date)}|${t(from).time} to ${t(to).time}, ${Math.floor(paid / 60)}h ${paid % 60}m paid|${[e.started_at, e.ended_at].map(Date.parse).join() === [from, to].map(Date.parse).join() && e.break_minutes === br ? 'Approved' : 'Corrected'}`); }
    return { ok: true };
  });
}
