import { fail, int, text, oneOf, now, audit, hashSecret, checkSecret, gbp } from './core.js';
import { isRealDate } from '../public/rules.js';
import { queueEmail } from './notify.js';
import { niceDay } from './mail.js';
import { textPdf } from './pdf.js';
import { payslipHash } from './vault.js';

// UK minimum wage from 1 April 2026, pence per hour. Update every April.
export const MIN_WAGE = { '21+': 1271, '18-20': 1085, under18: 800, apprentice: 800 };
const minutes = e => Math.max(0, Math.round((Date.parse(e.ended_at) - Date.parse(e.started_at)) / 6e4) - e.break_minutes);
const minWageProblem = (u, gross, mins) => u.pay_type === 'hourly' && mins > 0 && gross < Math.floor((MIN_WAGE[u.wage_band] * mins) / 60);

/** What an employee may do on the shop floor. Managers and owners can always do these. */
export const PERMS = ['sell', 'drawer', 'deliver', 'adjust'];
export const permsOf = u => { const p = JSON.parse(u.perms ?? '{}'); return Object.fromEntries(PERMS.map(k => [k, u.role !== 'staff' || p[k] !== false])); };

const publicUser = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active, manualLimit: u.manual_limit, canReports: u.can_reports,
  stockAlerts: u.stock_alerts, payType: u.pay_type, payRate: u.pay_rate, wageBand: u.wage_band, perms: permsOf(u), belowMinimum: u.pay_type === 'hourly' && u.pay_rate > 0 && u.pay_rate < MIN_WAGE[u.wage_band] });
export const staffList = ({ db, shop }) => db.all('SELECT * FROM users WHERE shop_id=? ORDER BY active DESC, name', shop.id).map(publicUser);

const password = v => (typeof v === 'string' && v.length >= 10 && v.length <= 200 ? v : fail('invalid', 'Passwords need at least 10 characters'));
const pin = v => (/^\d{4,8}$/.test(v ?? '') ? v : fail('invalid', 'A PIN is 4 to 8 digits'));

export function saveStaff({ db, shop, user }, b) {
  const name = text(b.name, 'Name', { max: 80 }), email = text(b.email, 'Email');
  if (!/^\S+@\S+\.\S+$/.test(email)) fail('invalid', 'Email is not valid');
  if (db.get('SELECT 1 FROM users WHERE email=? AND id<>?', email, b.id ?? 0)) fail('exists', 'That email is already used', 409);
  const role = oneOf(b.role, 'Role', ['staff', 'manager', 'owner']), active = b.active === false ? 0 : 1;
  const v = [name, email, role, active, int(b.manualLimit ?? 2500, 'Manual sale limit'), b.canReports ? 1 : 0, b.stockAlerts ? 1 : 0,
    oneOf(b.payType ?? 'hourly', 'Pay type', ['hourly', 'salaried']), int(b.payRate ?? 0, 'Pay'), oneOf(b.wageBand ?? '21+', 'Wage band', Object.keys(MIN_WAGE)), JSON.stringify(Object.fromEntries(PERMS.map(k => [k, b.perms?.[k] !== false])))];
  return db.tx(() => {
    let id = b.id;
    if (id) {
      const old = db.get('SELECT * FROM users WHERE id=? AND shop_id=?', id, shop.id) ?? fail('missing', 'Not found', 404);
      if (id === user.id && (role !== 'owner' || !active)) fail('self', 'You cannot remove your own owner access', 409);
      db.run('UPDATE users SET name=?,email=?,role=?,active=?,manual_limit=?,can_reports=?,stock_alerts=?,pay_type=?,pay_rate=?,wage_band=?,perms=? WHERE id=?', ...v, id);
      if (b.password) db.run('UPDATE users SET password_hash=? WHERE id=?', hashSecret(password(b.password)), id);
      if (b.pin) db.run('UPDATE users SET pin_hash=? WHERE id=?', hashSecret(pin(b.pin)), id);
      if (!active || old.role !== role || b.password || b.pin) if (id !== user.id) db.run('DELETE FROM sessions WHERE user_id=?', id);
      audit(db, shop.id, user.id, 'staff_changed', id, { role, active, perms: JSON.parse(v[10]), pay: old.pay_rate !== v[8] ? { from: old.pay_rate, to: v[8] } : undefined });
    } else {
      id = Number(db.run(`INSERT INTO users (name,email,role,active,manual_limit,can_reports,stock_alerts,pay_type,pay_rate,wage_band,perms,password_hash,pin_hash,shop_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        ...v, hashSecret(password(b.password)), hashSecret(pin(b.pin)), shop.id).lastInsertRowid);
      audit(db, shop.id, user.id, 'staff_added', id, { role });
    }
    return publicUser(db.get('SELECT * FROM users WHERE id=?', id));
  });
}
export function changePassword({ db, user }, b) {
  if (!checkSecret(b.current ?? '', user.password_hash)) fail('wrong', 'Your current password is not right', 403);
  db.run('UPDATE users SET password_hash=? WHERE id=?', hashSecret(password(b.next)), user.id);
  db.run('DELETE FROM sessions WHERE user_id=?', user.id);
  audit(db, user.shop_id, user.id, 'password_changed', user.id);
  return { ok: true };
}

/* ---- Hours ---- */
export function clock({ db, shop, user }, b) {
  const open = db.get('SELECT * FROM time_entries WHERE user_id=? AND ended_at IS NULL', user.id);
  if (!open) { db.run('INSERT INTO time_entries (shop_id,user_id,started_at) VALUES (?,?,?)', shop.id, user.id, now()); return { clockedIn: true }; }
  db.run('UPDATE time_entries SET ended_at=?, break_minutes=? WHERE id=?', now(), int(b.breakMinutes ?? 0, 'Break', { max: 600 }), open.id);
  return { clockedIn: false };
}
const HOURS = `SELECT t.*, u.name FROM time_entries t JOIN users u ON u.id=t.user_id WHERE t.shop_id=? `;
const shape = e => ({ id: e.id, userId: e.user_id, name: e.name, startedAt: e.started_at, endedAt: e.ended_at, breakMinutes: e.break_minutes, minutes: e.ended_at ? minutes(e) : null, approved: !!e.approved_by, query: e.query, paid: !!e.payslip_id });
export const myHours = ({ db, shop, user }) => db.all(HOURS + 'AND t.user_id=? ORDER BY t.started_at DESC LIMIT 60', shop.id, user.id).map(shape);
export const allHours = ({ db, shop }) => db.all(HOURS + 'AND t.payslip_id IS NULL ORDER BY t.started_at DESC LIMIT 200', shop.id).map(shape);
export function queryHours({ db, user }, b) {
  const r = db.run('UPDATE time_entries SET query=? WHERE id=? AND user_id=? AND payslip_id IS NULL', text(b.query, 'Message'), b.id ?? 0, user.id);
  return r.changes ? { ok: true } : fail('missing', 'Those hours can no longer be queried', 404);
}
export function editHours({ db, shop, user }, b) {
  return db.tx(() => {
    const e = db.get('SELECT * FROM time_entries WHERE id=? AND shop_id=?', b.id ?? 0, shop.id) ?? fail('missing', 'Hours not found', 404);
    if (e.payslip_id) fail('locked', 'These hours are already on a payslip', 409);
    const s = Date.parse(b.startedAt), f = Date.parse(b.endedAt);
    if (Number.isNaN(s) || Number.isNaN(f) || f <= s || f - s > 864e5) fail('invalid', 'Check the start and finish times');
    const br = int(b.breakMinutes ?? 0, 'Break', { max: Math.floor((f - s) / 6e4) });
    db.run('UPDATE time_entries SET started_at=?,ended_at=?,break_minutes=?,approved_by=?,query=CASE WHEN ? THEN NULL ELSE query END WHERE id=?',
      new Date(s).toISOString(), new Date(f).toISOString(), br, b.approve ? user.id : null, b.approve ? 1 : 0, e.id);
    audit(db, shop.id, user.id, 'hours_edited', e.id, { from: [e.started_at, e.ended_at, e.break_minutes], to: [b.startedAt, b.endedAt, br], approved: !!b.approve });
    return { ok: true };
  });
}

/* ---- Payslips ---- */
// This app does not work out tax. The owner enters tax, NI and pension from HMRC-recognised payroll software.
export function draftPayslip({ db, shop, user }, b) {
  return db.tx(() => {
    const u = db.get('SELECT * FROM users WHERE id=? AND shop_id=?', b.userId ?? 0, shop.id) ?? fail('invalid', 'Choose an employee');
    for (const k of ['from', 'to', 'payDate']) if (!isRealDate(b[k])) fail('invalid', 'Check the dates');
    if (b.to < b.from) fail('invalid', 'The period ends before it starts');
    const entries = db.all(`SELECT * FROM time_entries WHERE user_id=? AND approved_by IS NOT NULL AND payslip_id IS NULL AND ended_at IS NOT NULL AND substr(started_at,1,10) BETWEEN ? AND ?`, u.id, b.from, b.to);
    const mins = entries.reduce((t, e) => t + minutes(e), 0);
    const gross = u.pay_type === 'hourly' ? Math.round((u.pay_rate * mins) / 60) : Math.round(u.pay_rate / 12);
    if (!gross) fail('no_pay', u.pay_type === 'hourly' ? 'No approved, unpaid hours in this period, or no hourly rate is set' : 'No salary is set', 409);
    const id = Number(db.run('INSERT INTO payslips (shop_id,user_id,period_from,period_to,pay_date,minutes,gross,net) VALUES (?,?,?,?,?,?,?,?)', shop.id, u.id, b.from, b.to, b.payDate, mins, gross, gross).lastInsertRowid);
    for (const e of entries) db.run('UPDATE time_entries SET payslip_id=? WHERE id=?', id, e.id);
    audit(db, shop.id, user.id, 'payslip_drafted', id);
    return payslipRow(db, id);
  });
}
const payslipRow = (db, id) => {
  const p = db.get(`SELECT p.*, u.name, u.email, u.pay_type, u.wage_band FROM payslips p JOIN users u ON u.id=p.user_id WHERE p.id=?`, id);
  return { ...p, email: undefined, belowMinimum: !p.correction_of && minWageProblem(p, p.gross, p.minutes) };
};
const draft = (db, shop, id) => {
  const p = db.get('SELECT * FROM payslips WHERE id=? AND shop_id=?', id ?? 0, shop.id) ?? fail('missing', 'Payslip not found', 404);
  return p.status === 'draft' ? p : fail('locked', 'This payslip has been issued. Add a correction instead.', 409);
};
export function editPayslip({ db, shop, user }, b) {
  const p = draft(db, shop, b.id);
  const signed = { min: p.correction_of ? -100_000_000 : 0 };
  const gross = int(b.gross, 'Gross pay', signed), tax = int(b.tax, 'Tax', { min: -100_000_000 }), ni = int(b.ni, 'National Insurance', signed), pension = int(b.pension, 'Pension', signed), other = int(b.other, 'Other deductions', signed);
  const net = gross - tax - ni - pension - other;
  if (net < 0 && !p.correction_of) fail('invalid', 'Deductions are more than the gross pay');
  const note = text(b.otherNote, 'What the other deduction is for', { optional: !other });
  db.run('UPDATE payslips SET gross=?,tax=?,ni=?,pension=?,other_deductions=?,other_note=?,net=? WHERE id=?', gross, tax, ni, pension, other, note, net, p.id);
  audit(db, shop.id, user.id, 'payslip_edited', p.id, { gross, tax, ni, pension, other });
  return payslipRow(db, p.id);
}
export function discardPayslip({ db, shop, user }, b) {
  return db.tx(() => {
    const p = draft(db, shop, b.id);
    db.run('UPDATE time_entries SET payslip_id=NULL WHERE payslip_id=?', p.id);
    db.run('DELETE FROM payslips WHERE id=?', p.id);
    audit(db, shop.id, user.id, 'payslip_draft_discarded', p.id);
    return { ok: true };
  });
}
export function issuePayslip({ db, shop, user, appUrl }, b) {
  return db.tx(() => {
    const p = draft(db, shop, b.id), row = payslipRow(db, p.id);
    if (!b.figuresChecked) fail('check', 'Confirm the tax, NI and pension figures came from your payroll software', 409);
    db.run(`UPDATE payslips SET status='issued', issued_at=? WHERE id=?`, now(), p.id);
    const u = db.get('SELECT * FROM users WHERE id=?', p.user_id);
    queueEmail(db, shop.id, u.email, p.correction_of ? 'Your pay has been corrected' : 'Your payslip is ready', `Hi ${u.name},\n\nSign in to view or download it: ${appUrl}\n\n${shop.name}`, `payslip:${p.id}`,
      { pic: 'payslip', shop: shop.name, title: p.correction_of ? 'Your pay has been corrected' : 'Your payslip is ready', lead: `Hi ${u.name.split(' ')[0]}, ${p.correction_of ? 'a corrected payslip' : 'your payslip'} from ${shop.name} is ready to view or download.`, button: 'See my payslip', note: 'To keep your pay private, the amount is only shown after you sign in with your password.' });
    audit(db, shop.id, user.id, 'payslip_issued', p.id, { belowMinimum: row.belowMinimum, hash: payslipHash(db, p.id) });
    return payslipRow(db, p.id);
  });
}
export function wagesSent({ db, shop, user }, b) {
  return db.tx(() => {
    const p = db.get(`SELECT * FROM payslips WHERE id=? AND shop_id=? AND status='issued'`, b.id ?? 0, shop.id) ?? fail('missing', 'Issue the payslip first', 409);
    if (p.wages_sent_at) return { ok: true };
    db.run('UPDATE payslips SET wages_sent_at=? WHERE id=?', now(), p.id);
    const u = db.get('SELECT * FROM users WHERE id=?', p.user_id);
    queueEmail(db, shop.id, u.email, 'Your wages have been sent', `Hi ${u.name},\n\n${shop.name} has sent your wages for pay date ${p.pay_date}. Your bank decides when they show in your account.\n\nThe amount is on your payslip in the app.`, `wages:${p.id}`,
      { pic: 'wages', shop: shop.name, title: 'Your wages have been sent', lead: `Hi ${u.name.split(' ')[0]}, ${shop.name} has sent your wages for ${niceDay(p.pay_date)}.`, button: 'See my payslip', note: 'Your bank decides when they show in your account. The amount is on your payslip in the app.' });
    audit(db, shop.id, user.id, 'wages_sent', p.id);
    return { ok: true };
  });
}
export function correctPayslip({ db, shop, user }, b) {
  const p = db.get(`SELECT * FROM payslips WHERE id=? AND shop_id=? AND status='issued'`, b.id ?? 0, shop.id) ?? fail('missing', 'Payslip not found', 404);
  const id = Number(db.run('INSERT INTO payslips (shop_id,user_id,period_from,period_to,pay_date,minutes,gross,net,correction_of,correction_note) VALUES (?,?,?,?,?,0,0,0,?,?)',
    shop.id, p.user_id, p.period_from, p.period_to, p.pay_date, p.id, text(b.note, 'Reason')).lastInsertRowid);
  audit(db, shop.id, user.id, 'payslip_correction', id, { of: p.id });
  return payslipRow(db, id);
}
export const allPayslips = ({ db, shop }) => db.all('SELECT id FROM payslips WHERE shop_id=? ORDER BY id DESC LIMIT 100', shop.id).map(r => payslipRow(db, r.id));
export const myPayslips = ({ db, user }) => db.all(`SELECT id FROM payslips WHERE user_id=? AND status='issued' ORDER BY pay_date DESC, id DESC`, user.id).map(r => payslipRow(db, r.id));

export function payslipPdf({ db, shop, user }, id) {
  const p = db.get('SELECT * FROM payslips WHERE id=? AND shop_id=?', id, shop.id);
  if (!p || (user.role !== 'owner' && (p.user_id !== user.id || p.status !== 'issued'))) fail('missing', 'Payslip not found', 404);
  audit(db, shop.id, user.id, 'payslip_downloaded', p.id);
  const u = db.get('SELECT * FROM users WHERE id=?', p.user_id);
  const rows = [['Gross pay', gbp(p.gross)], ['Income tax', gbp(p.tax)], ['National Insurance', gbp(p.ni)], ['Pension', gbp(p.pension)]];
  if (p.other_deductions) rows.push([p.other_note ?? 'Other deductions', gbp(p.other_deductions)]);
  return textPdf(p.correction_of ? 'Payslip correction' : 'Payslip', [
    ['Employer', shop.name], ['Employee', u.name], ['Pay period', `${p.period_from} to ${p.period_to}`], ['Pay date', p.pay_date],
    ...(p.correction_of ? [['Corrects payslip', `No. ${p.correction_of}: ${p.correction_note}`]] : [['Hours paid', (p.minutes / 60).toFixed(2)]]), null, ...rows, null, ['Net pay', gbp(p.net)],
  ], p.status === 'draft' ? 'DRAFT - not issued' : `Payslip no. ${p.id}`);
}
