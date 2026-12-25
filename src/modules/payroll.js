// Payslips: drafted from approved hours, checked, issued, locked and corrected.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { int, id, text, date, flag } from '../shared/Validator.js';
import { now, niceDay } from '../shared/Clock.js';
import { gbp } from '../shared/Money.js';
import { Csv } from '../shared/Csv.js';
import { audit } from '../shared/AuditTrail.js';
import { queueEmail, addressOf } from './notify.js';
import { minimumWage, minutes } from './people.js';
import { payslipHash } from './records.js';
import { textPdf } from './pdf.js';

// This app does not work out tax. Either it makes a pay summary before tax, and the shop's accountant sends the official payslip,
// or the owner copies tax, NI and pension from HMRC-recognised payroll software and issues a full payslip here.
/** Work out gross pay from approved hours, or a month of salary. */
export function draftPayslip({ db, shop, user }, b) {
  return db.tx(async () => {
    const u = await db.get('SELECT * FROM people WHERE id=? AND erased_at IS NULL', id(b.userId)) ?? fail('invalid', 'Choose an employee');
    date(b.from, 'From'); date(b.to, 'To'); date(b.payDate, 'Pay date');
    if (u.pay_type === 'salaried' && u.shop_id !== shop.id) fail('other_shop', 'Pay this person’s salary from their own shop', 409);
    if (b.to < b.from) fail('invalid', 'The period ends before it starts');
    const entries = await db.all('SELECT * FROM time_entries WHERE user_id=? AND approved_by IS NOT NULL AND payslip_id IS NULL AND ended_at IS NOT NULL AND (started_at AT TIME ZONE ?)::date BETWEEN ? AND ? FOR UPDATE', u.id, shop.timezone, b.from, b.to);
    const mins = entries.reduce((t, e) => t + minutes(e), 0);
    const gross = u.pay_type === 'hourly' ? Math.round((u.pay_rate * mins) / 60) : Math.round(u.pay_rate / config.pay.monthsPerYear);
    if (!gross) fail('no_pay', u.pay_type === 'hourly' ? 'No approved, unpaid hours in this period, or no hourly rate is set' : 'No salary is set', 409);
    const key = await db.insert('INSERT INTO payslips (shop_id,user_id,period_from,period_to,pay_date,minutes,gross,net,before_tax) VALUES (?,?,?,?,?,?,?,?,?)', shop.id, u.id, b.from, b.to, b.payDate, mins, gross, gross, flag(b.beforeTax ?? config.pay.beforeTax));
    await db.run('UPDATE time_entries SET payslip_id=? WHERE id=ANY(?)', key, entries.map(e => e.id));
    await audit(db, shop.id, user.id, 'payslip_drafted', key);
    return payslipRow(db, key);
  });
}
/** One payslip with the person's name. After somebody has been erased, only an owner can still see the name, from the encrypted copy kept for the law. */
const ROW = 'SELECT p.*, u.name, u.pay_type, u.wage_band, r.data_enc FROM payslips p JOIN users u ON u.id=p.user_id LEFT JOIN retained_people r ON r.user_id=u.id ';
/** Tidy a payslip for the screens. */
const shape = (db, { data_enc, ...p }) => ({ ...p, name: data_enc ? JSON.parse(db.vault.unlock(data_enc, 'retained')).name : p.name, belowMinimum: !p.correction_of && p.pay_type === 'hourly' && p.minutes > 0 && p.gross < Math.floor((minimumWage(p.wage_band, p.period_to) * p.minutes) / 60) });
/** Read one payslip. */
const payslipRow = async (db, key) => shape(db, await db.get(ROW + 'WHERE p.id=?', key));
/** A draft that can still be changed. */
const draft = async (db, key) => {
  const p = await db.get('SELECT * FROM payslips WHERE id=? FOR UPDATE', id(key)) ?? fail('missing', 'Payslip not found', 404);
  return p.status === 'draft' ? p : fail('locked', 'This payslip has been issued. Add a correction instead.', 409);
};
/** Enter the figures from payroll software. */
export function editPayslip({ db, shop, user }, b) { return db.tx(async () => {
  const p = await draft(db, b.id);
  const signed = { min: p.correction_of ? -100_000_000 : 0 };
  const gross = int(b.gross, 'Gross pay', signed), tax = int(b.tax, 'Tax', { min: -100_000_000 }), ni = int(b.ni, 'National Insurance', signed), pension = int(b.pension, 'Pension', signed), other = int(b.other, 'Other deductions', signed);
  if (p.before_tax && (tax || ni || pension || other)) fail('before_tax', 'A pay summary has no tax or deductions on it. Your accountant adds those.', 409);
  const net = gross - tax - ni - pension - other;
  if (net < 0 && !p.correction_of) fail('invalid', 'Deductions are more than the gross pay');
  const note = text(b.otherNote, 'What the other deduction is for', { optional: !other });
  await db.run('UPDATE payslips SET gross=?,tax=?,ni=?,pension=?,other_deductions=?,other_note=?,net=? WHERE id=?', gross, tax, ni, pension, other, note, net, p.id);
  await audit(db, shop.id, user.id, 'payslip_edited', p.id);
  return payslipRow(db, p.id);
}); }
/** Throw away a draft and free its hours. */
export function discardPayslip({ db, shop, user }, b) {
  return db.tx(async () => {
    const p = await draft(db, b.id);
    await db.run('UPDATE time_entries SET payslip_id=NULL WHERE payslip_id=?', p.id);
    await db.run('DELETE FROM payslips WHERE id=?', p.id);
    await audit(db, shop.id, user.id, 'payslip_draft_discarded', p.id);
    return { ok: true };
  });
}
/** Issue a payslip. It is locked from then on, and the employee is emailed without the amount. */
export function issuePayslip({ db, shop, user, appUrl }, b) {
  return db.tx(async () => {
    const p = await draft(db, b.id), row = await payslipRow(db, p.id);
    if (!p.before_tax && !b.figuresChecked) fail('check', 'Confirm the tax, NI and pension figures came from your payroll software', 409);
    await db.run(`UPDATE payslips SET status='issued', issued_at=? WHERE id=?`, now(), p.id);
    const u = await db.get('SELECT * FROM users WHERE id=?', p.user_id), what = p.before_tax ? 'pay summary' : 'payslip', title = p.correction_of ? 'Your pay has been corrected' : `Your ${what} is ready`;
    if (u.email_enc) await queueEmail(db, shop.id, addressOf(db, u), title, `Hi ${u.name},\n\nSign in to view or download it: ${appUrl}\n\n${shop.name}`, `payslip:${p.id}`,
      { pic: 'payslip', shop: shop.name, title, lead: `Hi ${u.name.split(' ')[0]}, ${p.correction_of ? 'a corrected' : 'your'} ${what} from ${shop.name} is ready to view or download.`, button: `See my ${what}`, note: `${p.before_tax ? 'This shows your pay before tax. Your official payslip comes separately. ' : ''}To keep your pay private, the amount is only shown after you sign in with your password.` });
    await audit(db, shop.id, user.id, 'payslip_issued', p.id, { belowMinimum: row.belowMinimum, hash: await payslipHash(db, p.id) });
    return payslipRow(db, p.id);
  });
}
/** Tell the employee their wages are on the way. This moves no money. */
export function wagesSent({ db, shop, user }, b) {
  return db.tx(async () => {
    const p = await db.get(`SELECT * FROM payslips WHERE id=? AND status='issued' FOR UPDATE`, id(b.id)) ?? fail('missing', 'Issue the payslip first', 409);
    if (p.wages_sent_at) return { ok: true };
    await db.run('UPDATE payslips SET wages_sent_at=? WHERE id=?', now(), p.id);
    const u = await db.get('SELECT * FROM users WHERE id=?', p.user_id);
    if (u.email_enc) await queueEmail(db, shop.id, addressOf(db, u), 'Your wages have been sent', `Hi ${u.name},\n\n${shop.name} has sent your wages for pay date ${p.pay_date}. Your bank decides when they show in your account.\n\nYour ${p.before_tax ? 'pay summary' : 'payslip'} is in the app.`, `wages:${p.id}`,
      { pic: 'wages', shop: shop.name, title: 'Your wages have been sent', lead: `Hi ${u.name.split(' ')[0]}, ${shop.name} has sent your wages for ${niceDay(p.pay_date)}.`, button: 'See my payslip', note: 'Your bank decides when they show in your account. Sign in to see your pay.' });
    await audit(db, shop.id, user.id, 'wages_sent', p.id);
    return { ok: true };
  });
}
/** Start a correction. The original never changes. */
export async function correctPayslip({ db, shop, user }, b) {
  const p = await db.get(`SELECT * FROM payslips WHERE id=? AND status='issued'`, id(b.id)) ?? fail('missing', 'Payslip not found', 404);
  const key = await db.insert('INSERT INTO payslips (shop_id,user_id,period_from,period_to,pay_date,minutes,gross,net,correction_of,correction_note,before_tax) VALUES (?,?,?,?,?,0,0,0,?,?,?)',
    shop.id, p.user_id, p.period_from, p.period_to, p.pay_date, p.id, text(b.note, 'Reason'), p.before_tax);
  await audit(db, shop.id, user.id, 'payslip_correction', key, { of: p.id });
  return payslipRow(db, key);
}
/** The latest payslips for everyone. */
export const allPayslips = async ({ db }) => (await db.all(ROW + 'ORDER BY p.id DESC LIMIT ' + config.lists.most)).map(p => shape(db, p));
/** Your own issued payslips. */
export const myPayslips = async ({ db, user }) => (await db.all(ROW + `WHERE p.user_id=? AND p.status='issued' ORDER BY p.pay_date DESC, p.id DESC`, user.id)).map(p => shape(db, p));
/** A payslip as a PDF. Employees can only open their own. */
export async function payslipPdf({ db, shop, user }, key) {
  const p = await db.get('SELECT * FROM payslips WHERE id=?', id(key));
  if (!p || (user.role !== 'owner' && (p.user_id !== user.id || p.status !== 'issued'))) fail('missing', 'Payslip not found', 404);
  await audit(db, shop.id, user.id, 'payslip_downloaded', p.id);
  const u = await db.get('SELECT * FROM users WHERE id=?', p.user_id);
  const rows = p.before_tax ? [] : [['Gross pay', gbp(p.gross)], ['Income tax', gbp(p.tax)], ['National Insurance', gbp(p.ni)], ['Pension', gbp(p.pension)]];
  if (p.other_deductions) rows.push([p.other_note ?? 'Other deductions', gbp(p.other_deductions)]);
  const what = p.before_tax ? 'Pay summary' : 'Payslip';
  return textPdf(`${what}${p.correction_of ? ' correction' : p.before_tax ? ', before tax' : ''}`, [
    ['Employer', shop.name], ['Employee', u.name], ['Pay period', `${p.period_from} to ${p.period_to}`], ['Pay date', p.pay_date],
    ...(p.correction_of ? [['Corrects payslip', `No. ${p.correction_of}: ${p.correction_note}`]] : [['Hours paid', (p.minutes / 60).toFixed(2)]]), ...(rows.length ? [null, ...rows] : []), null, [p.before_tax ? 'Pay before tax' : 'Net pay', gbp(p.net)],
  ], p.status === 'draft' ? 'DRAFT - not issued' : `${what} no. ${p.id}.${p.before_tax ? ' This is not a payslip. Your official payslip, with tax and deductions, comes separately.' : ''}`);
}
/** Everybody's issued pay for a range of pay dates, as a file for the shop's accountant or payroll software. */
export async function payrollCsv({ db, shop, user }, q) {
  const from = date(q.from, 'From'), to = date(q.to, 'To'); if (to < from) fail('invalid', 'The period ends before it starts');
  const rows = (await db.all(ROW + `WHERE p.status='issued' AND p.pay_date BETWEEN ? AND ? ORDER BY u.name,p.pay_date,p.id`, from, to)).map(p => shape(db, p)); if (!rows.length) fail('empty', 'No pay was issued with a pay date in that range', 404);
  await audit(db, shop.id, user.id, 'payroll_downloaded', '', { from, to, rows: rows.length });
  return Csv.write([['Name', 'Pay type', 'From', 'To', 'Pay date', 'Hours', 'Pay before tax', 'Tax', 'National Insurance', 'Pension', 'Other', 'Net', 'Note'],
    ...rows.map(p => [p.name, p.pay_type, p.period_from, p.period_to, p.pay_date, Number((p.minutes / 60).toFixed(2)), p.gross / 100, ...(p.before_tax ? ['', '', '', '', ''] : [p.tax, p.ni, p.pension, p.other_deductions, p.net].map(v => v / 100)), p.correction_of ? `Corrects no. ${p.correction_of}` : ''])]);
}
