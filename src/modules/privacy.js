// UK GDPR and Data (Use and Access) Act tools: the notice, copies of data, erasure, requests, complaints and breaches.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { id, text, oneOf, moment } from '../shared/Validator.js';
import { now, addDays } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { Guard, limit } from '../shared/Guard.js';
import { addressOf, queueEmail } from './notify.js';
import { settings } from './settings.js';
import { endSessions } from './account.js';

const P = config.privacy, R = config.retention;
/** What the app holds, why, and for how long. The privacy notice, the owner's record and the design document are all made from this one list. */
export const HOLDS = [
  { what: 'Name, email, role and permissions', who: 'Staff', why: 'To run your account', basis: 'Contract', keep: 'Until you leave, then removed when the owner erases your details' },
  { what: 'Hours, holidays, pay and payslips', who: 'Staff', why: 'To pay you correctly and prove it', basis: 'Legal obligation', keep: `${R.payYears} years after the pay date` },
  { what: 'Sales, refunds, drawer and stock records you made', who: 'Staff', why: 'Tax records and preventing loss', basis: 'Legal obligation and legitimate interests', keep: `At least ${R.salesYears} years, under a number instead of your name once you are erased` },
  { what: 'Sign-ins, with network address and browser type', who: 'Staff', why: 'To spot somebody else using your account', basis: 'Legitimate interests', keep: `${R.securityDays} days` },
  { what: 'Refused sales and incidents', who: 'Customers and staff', why: 'Licensing law and safety', basis: 'Legal obligation and legitimate interests', keep: `${R.incidentMonths} months` },
  { what: 'Age checks', who: 'Customers', why: 'Licensing law', basis: 'Legal obligation', keep: 'Only that a check was made. The date of birth is never stored' },
  { what: 'Name, phone, email, points and what you bought', who: 'Loyalty customers', why: 'To run the points you asked to join', basis: 'Consent', keep: `Until you ask us to remove it, or ${R.customerMonths} months after your last visit` },
  { what: 'An email address for a receipt', who: 'Customers', why: 'To send the receipt you asked for', basis: 'Contract', keep: '7 days, then deleted. It is never used for anything else' },
  { what: 'Gift cards', who: 'Customers', why: 'To know what is left on each one', basis: 'Contract', keep: 'The last four digits and the balance. No name is kept' },
  { what: 'Name and phone number on a tab', who: 'Customers who owe the shop', why: 'To know who owes what', basis: 'Contract', keep: `Until the tab is paid and closed, then ${R.shopperDays} days` },
  { what: 'Name, phone number and order', who: 'Customers who order ahead', why: 'To get the order ready and hand it over', basis: 'Contract', keep: `${R.shopperDays} days after it is finished` },
  { what: 'Training, licences and right to work dates', who: 'Staff', why: 'Licensing and employment law', basis: 'Legal obligation', keep: 'Until the owner erases your details' },
  { what: 'Name, email, shop and what you wrote when asking for help', who: 'Anybody who contacts support', why: 'To answer you, and to learn from what goes wrong', basis: 'Legitimate interests', keep: `${R.ticketMonths} months after the ticket is closed, then deleted` },
  { what: 'When support looked inside a shop, and why', who: 'Shops and support staff', why: 'So a shop can always check', basis: 'Legitimate interests', keep: 'As long as the shop’s records' },
  { what: 'Which phones and computers get alerts', who: 'Staff', why: 'To send the alerts you chose', basis: 'Consent', keep: 'Until you turn them off. The address is encrypted' },
  { what: 'What the customer screen shows, and what is tapped on it', who: 'Customers', why: 'To show the basket, find your points or email a receipt', basis: 'Contract', keep: 'Until the next customer, and never more than a day' },
  { what: 'Digital proof of age', who: 'Customers', why: 'Licensing law', basis: 'Legal obligation', keep: 'Only whether you are old enough, for one day. No name, picture or date of birth' },
  { what: 'Words said to Stokzo', who: 'Staff', why: 'To do the job you asked for', basis: 'Legitimate interests', keep: 'Not kept. Sound never reaches this app. Your browser may send it to its own maker to turn it into words' },
  { what: 'Which legal terms were accepted, by whom and when', who: 'Owners', why: 'To prove what was agreed', basis: 'Legitimate interests', keep: 'As long as the business has an account, and 6 years after' },
  { what: 'Card payments', who: 'Customers', why: 'To take payment', basis: 'Contract', keep: 'Only the amount and a reference. Card numbers never reach this app' },
];
/** The public privacy notice for the app, or for one shop when somebody is signed in. */
export async function notice(ctx) {
  const s = ctx?.shop && (await settings(ctx.db, ctx.shop.id)).privacy;
  return { app: config.app.title, shop: ctx?.shop?.name ?? null, contact: s?.contact || P.email || config.app.privacyEmail || null, extra: s?.extra ?? '', holds: HOLDS, replyDays: P.replyDays, regulator: P.regulator, regulatorUrl: P.regulatorUrl, cookies: 'One cookie, which keeps you signed in. There is no tracking and no advertising.' };
}

/** Everything held about one person, in plain words and in full. */
export async function dataAbout(db, userId) {
  const u = await db.get('SELECT * FROM users WHERE id=?', userId) ?? fail('missing', 'Not found', 404);
  return {
    made: now(), about: { id: u.id, name: u.name, email: addressOf(db, u), role: u.role, payType: u.pay_type, payRate: u.pay_rate, wageBand: u.wage_band, holidayDays: u.leave_days, twoStepSignIn: !!u.totp_on, added: u.created_at },
    hours: await db.all('SELECT started_at,ended_at,break_minutes,query,approved_by IS NOT NULL AS approved FROM time_entries WHERE user_id=? ORDER BY started_at', u.id),
    holidays: await db.all('SELECT from_date,to_date,days,kind,status FROM leave_requests WHERE user_id=? ORDER BY from_date', u.id), rota: await db.all('SELECT starts_at,ends_at,note FROM rota WHERE user_id=? ORDER BY starts_at', u.id),
    payslips: await db.all(`SELECT id,period_from,period_to,pay_date,minutes,gross,tax,ni,pension,other_deductions,other_note,net,correction_of,correction_note,issued_at FROM payslips WHERE user_id=? AND status='issued' ORDER BY pay_date`, u.id),
    signIns: await db.all('SELECT at,event,ip,device FROM security_events WHERE user_id=? ORDER BY id', u.id), devices: await db.all('SELECT device,created_at,seen_at FROM sessions WHERE user_id=?', u.id),
    work: await db.get(`SELECT COUNT(*) FILTER (WHERE kind='sale') AS sales, COUNT(*) FILTER (WHERE kind='refund') AS refunds, MIN(created_at) AS first, MAX(created_at) AS last FROM sales WHERE user_id=?`, u.id),
    file: (await db.all('SELECT kind,name,done_on,expires_on,note_enc FROM staff_records WHERE user_id=? AND removed_at IS NULL ORDER BY done_on', u.id)).map(({ note_enc, ...r }) => ({ ...r, note: note_enc && db.vault.unlock(note_enc, 'staff') })), checks: await db.all('SELECT at,name,value::float8,ok,note FROM check_results WHERE user_id=? ORDER BY id', u.id),
    drawer: await db.all('SELECT kind,amount,reason,at FROM drawer_events WHERE user_id=? ORDER BY at', u.id), actions: await db.all('SELECT at,action,entity FROM audit_log WHERE user_id=? ORDER BY id DESC LIMIT 20000', u.id),
    whyWeHoldIt: HOLDS,
  };
}
/** Hand over a file of everything held. */
const file = (data, key) => ({ raw: JSON.stringify(data, null, 2), type: 'application/json; charset=utf-8', name: `my-data-${key}.json` });
/** Download your own data. */
export async function myData({ db, shop, user }) { await audit(db, shop.id, user.id, 'data_copied', user.id); return file(await dataAbout(db, user.id), user.id); }
/** An owner downloads somebody's data to answer their request. */
export async function staffData({ db, shop, user }, b, key) {
  const u = await db.get('SELECT id FROM people WHERE id=?', id(Number(key))) ?? fail('missing', 'Not found', 404);
  await audit(db, shop.id, user.id, 'data_copied', u.id); return file(await dataAbout(db, u.id), u.id);
}

/**
 * Remove a leaver's personal details. Their sales stay under a number, because tax records must stay whole.
 * If they were paid, their name is kept encrypted, away from everything else, until pay law stops requiring it.
 */
export async function erase({ db, shop, user }, b) {
  await Guard.password(db, user, b.password);
  const key = id(b.id);
  return db.tx(async () => {
    const u = await db.get('SELECT * FROM people WHERE id=?', key) ?? fail('missing', 'Not found', 404);
    if (u.id === user.id) fail('self', 'You cannot erase your own account', 409);
    if (u.shop_id !== shop.id) fail('other_shop', 'Do this in their own shop', 409);
    if (u.active) fail('active', 'Mark them as left first', 409);
    if (u.erased_at) fail('done', 'Their details have already been removed', 409);
    if (await db.get('SELECT 1 FROM time_entries WHERE user_id=? AND payslip_id IS NULL AND approved_by IS NOT NULL', u.id) || await db.get(`SELECT 1 FROM payslips WHERE user_id=? AND status='draft'`, u.id)) fail('unpaid', 'Finish paying them first', 409);
    const last = await db.get('SELECT MAX(pay_date) d FROM payslips WHERE user_id=?', u.id), worked = await db.get('SELECT MAX(started_at) d FROM time_entries WHERE user_id=?', u.id), until = [last.d, worked.d?.slice(0, 10)].filter(Boolean).sort().at(-1);
    const keep = until && `${Number(until.slice(0, 4)) + R.payYears}${until.slice(4)}`.replace('-02-29', '-02-28');
    if (keep) await db.run('INSERT INTO retained_people (user_id,shop_id,data_enc,keep_until) VALUES (?,?,?,?)', u.id, shop.id, db.vault.lock(JSON.stringify({ name: u.name }), 'retained'), addDays(keep, 1));
    await db.run(`UPDATE users SET name=?,email_hash=NULL,email_enc=NULL,password_hash=NULL,pin_hash=NULL,help_hash=NULL,totp_secret=NULL,totp_on=0,recovery=NULL,perms=NULL,pay_rate=0,stock_alerts=0,erased_at=now() WHERE id=?`, `Former employee ${u.id}`, u.id);
    await db.run('UPDATE staff_records SET note_enc=NULL,removed_at=COALESCE(removed_at,now()) WHERE user_id=?', u.id); await db.run('UPDATE time_entries SET query=NULL WHERE user_id=?', u.id); await db.run('UPDATE rota SET note=NULL WHERE user_id=?', u.id);
    await endSessions(db, u.id); await db.run('DELETE FROM user_tokens WHERE user_id=?', u.id); await db.run('DELETE FROM shop_access WHERE user_id=?', u.id);
    await audit(db, shop.id, user.id, 'person_erased', u.id, { payRecordsUntil: keep ?? null });
    return { ok: true, keptUntil: keep ?? null };
  });
}

/* ---- Requests, complaints and breaches ---- */
/** How long there is to answer each kind. */
const DUE = kind => (kind === 'breach' ? P.breachHours * 36e5 : P.replyDays * 864e5);
/** Labels that tie encrypted entries to their place. */
const L = 'privacy';
/** The register of requests, complaints and breaches, with what is due first. */
export const register = async ({ db }) => (await db.all('SELECT * FROM privacy_requests ORDER BY closed_at IS NOT NULL, due_at LIMIT 200')).map(r => ({ id: r.id, kind: r.kind, person: r.person_enc && db.vault.unlock(r.person_enc, L), detail: db.vault.unlock(r.detail_enc, L), outcome: r.outcome_enc && db.vault.unlock(r.outcome_enc, L), receivedAt: r.received_at, dueAt: r.due_at, acknowledgedAt: r.acknowledged_at, closedAt: r.closed_at, late: !r.closed_at && r.due_at < now() }));
/** Add one. */
async function addRequest(db, shopId, { kind, person, detail, at = now(), by = null }) {
  return db.insert('INSERT INTO privacy_requests (shop_id,kind,person_enc,detail_enc,received_at,due_at,created_by) VALUES (?,?,?,?,?,?,?)', shopId, kind, person ? db.vault.lock(person, L) : null, db.vault.lock(detail, L), at, new Date(Date.parse(at) + DUE(kind)).toISOString(), by);
}
/** An owner writes down a request, a complaint or a breach. */
export async function saveRequest({ db, shop, user }, b) {
  const kind = oneOf(b.kind, 'Type', ['access', 'erase', 'correct', 'object', 'complaint', 'breach']), at = b.receivedAt ? moment(b.receivedAt, 'Received') : now();
  if (at > now()) fail('invalid', 'The date is in the future');
  const key = await addRequest(db, shop.id, { kind, person: text(b.person, 'Who', { optional: true }), detail: text(b.detail, 'What happened', { max: 4000 }), at, by: user.id });
  await audit(db, shop.id, user.id, 'privacy_request_added', key, { kind }); return { id: key };
}
/** Note that it was acknowledged, or close it with what was done. */
export async function updateRequest({ db, shop, user }, b) {
  const n = b.outcome == null ? await db.run('UPDATE privacy_requests SET acknowledged_at=COALESCE(acknowledged_at,now()) WHERE id=? AND closed_at IS NULL', id(b.id))
    : await db.run('UPDATE privacy_requests SET acknowledged_at=COALESCE(acknowledged_at,now()),closed_at=now(),outcome_enc=? WHERE id=? AND closed_at IS NULL', db.vault.lock(text(b.outcome, 'What was done', { max: 4000 }), L), id(b.id));
  if (!n) fail('missing', 'That one is already closed', 404);
  await audit(db, shop.id, user.id, b.outcome == null ? 'privacy_request_acknowledged' : 'privacy_request_closed', id(b.id)); return { ok: true };
}
/** Somebody on the team makes a request or complaint from inside the app. The owners are told, and the clock starts. */
export async function askPrivacy({ db, shop, user }, b) {
  await limit(db, 'privacy', user.id);
  const kind = oneOf(b.kind, 'Type', ['access', 'erase', 'correct', 'object', 'complaint']), key = await addRequest(db, shop.id, { kind, person: user.name, detail: text(b.detail, 'What you need', { max: 4000 }), by: user.id });
  await audit(db, shop.id, user.id, 'privacy_request_added', key, { kind });
  for (const o of await db.all(`SELECT * FROM people WHERE role='owner' AND active=1 AND email_enc IS NOT NULL`)) await queueEmail(db, shop.id, addressOf(db, o), 'A data protection request needs an answer', `Somebody on your team sent a data protection request. Acknowledge it and answer within ${P.replyDays} days. Sign in and open Privacy.`, `privacy:${key}:${o.id}`, { pic: 'security', shop: shop.name, title: 'A data protection request needs an answer', lead: `Somebody on your team sent a request. The law gives you ${P.replyDays} days.`, button: 'Open Privacy' });
  return { id: key, days: P.replyDays };
}
