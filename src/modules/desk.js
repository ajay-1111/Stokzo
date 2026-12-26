// The support desk's own people: signing in, the team, tickets as support sees them, saved answers, messages to shops, reports and the desk's permanent log.
import { randomBytes } from 'node:crypto';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { fromNow } from '../shared/Clock.js';
import { Csv } from '../shared/Csv.js';
import { date, emailAddress, flag, id, moment, oneOf, text } from '../shared/Validator.js';
import { Guard, limit } from '../shared/Guard.js';
import { Totp } from '../shared/Totp.js';
import { sha, token } from '../shared/tokens.js';
import { goodPassword } from './account.js';
import { addressOf, queueEmail } from './notify.js';
import { STAGES, addFiles, addLine, dueFrom, forCustomer, makeTicket, open, refOf, titleOf, tellCustomer, tellDesk } from './tickets.js';

const C = config.support, URGENCY = Object.keys(C.firstReplyHours), OPEN = `status NOT IN ('solved','closed')`;
/** The stages in the desk's words. */
const DESK_STAGES = { ...STAGES, waiting: 'Waiting for them' };
/** Write down what somebody on the desk did. Never names or addresses of customers: this list is permanent. */
export const deskLog = (db, personId, action, { ticket = null, shop = null, detail = null } = {}) => db.desk(() => db.run('INSERT INTO support_log (person_id,action,ticket_id,shop_id,detail) VALUES (?,?,?,?,?)', personId, action, ticket, shop, detail));

/* ---- Signing in ---- */
let nobody;
/** Check an email, a password and a code. Two-step sign-in is not optional here. */
export async function deskIn(db, b, { ip, device }) {
  const mail = String(b.email ?? '').trim().toLowerCase().slice(0, 254); await limit(db, 'deskAddress', ip); const tries = await limit(db, 'deskAccount', mail); nobody ??= await db.vault.hash('nobody has this password');
  return db.desk(async () => {
    const p = await db.get('SELECT * FROM support_people WHERE email_hash=ANY(?) AND active=1', db.vault.fingerprints(mail)), right = await db.vault.check(b.password, p?.password_hash ?? nobody); if (!p?.password_hash || !right) fail('wrong', 'Email or password is not right', 401);
    if (p.totp_on) { if (!b.code) return { needsCode: true }; if (!await deskCode(db, p.id, b.code)) fail('wrong', 'That code is not right', 401); }
    await tries.good(); const t = token(); await db.run('INSERT INTO support_sessions (token_hash,person_id,device,expires_at) VALUES (?,?,?,?)', sha(t), p.id, device, fromNow({ hours: C.sessionHours })); await deskLog(db, p.id, 'signed_in', { detail: device });
    if (p.totp_on) await queueEmail(db, null, addressOf(db, p), 'New sign-in to the support desk', `Hi ${p.name},\n\nYour support desk account was used on ${device}. If that was not you, tell your lead now.`, `desk-in:${p.id}:${device}:${new Date().toISOString().slice(0, 10)}`);
    return { session: t };
  });
}
/** A code from the app, or a recovery code that works once. */
const deskCode = (db, key, typed) => db.tx(async () => {
  const p = await db.get('SELECT * FROM support_people WHERE id=? FOR UPDATE', key), code = String(typed ?? '').replace(/\s/g, '').toLowerCase().slice(0, 40), step = Totp.check(db.vault.unlock(p.totp_secret, `desk:${p.id}`), code, p.totp_last ?? 0);
  if (step) { await db.run('UPDATE support_people SET totp_last=? WHERE id=?', step, p.id); return true; } const left = JSON.parse(p.recovery ?? '[]'), i = left.indexOf(sha(code)); if (i < 0) return false; left.splice(i, 1); await db.run('UPDATE support_people SET recovery=? WHERE id=?', JSON.stringify(left), p.id); return true;
});
/** Who is asking, from their cookie. */
export const deskPerson = (db, sid) => db.desk(async () => {
  const p = sid && await db.get('SELECT p.* FROM support_sessions s JOIN support_people p ON p.id=s.person_id WHERE s.token_hash=? AND s.expires_at>now() AND s.seen_at>now()-make_interval(mins=>?) AND p.active=1', sha(sid), C.idleMinutes); if (!p) fail('signed_out', 'Sign in first', 401);
  await db.run(`UPDATE support_sessions SET seen_at=now() WHERE token_hash=? AND seen_at<now()-interval '1 minute'`, sha(sid)); await db.run(`UPDATE support_people SET seen_at=now() WHERE id=? AND (seen_at IS NULL OR seen_at<now()-interval '15 seconds')`, p.id); return p;
});
/** Turn on two-step sign-in, which must be done before anything else. */
export async function deskTwoStep({ db, person }, b) {
  if (person.totp_on) fail('on', 'Two-step sign-in is already on', 409);
  if (b.step === 'start') { const s = Totp.secret(); await db.run('UPDATE support_people SET totp_secret=? WHERE id=?', db.vault.lock(s, `desk:${person.id}`), person.id); return { secret: s, link: `otpauth://totp/${encodeURIComponent(`${config.app.title} support:${addressOf(db, person)}`)}?secret=${s}&issuer=${encodeURIComponent(`${config.app.title} support`)}` }; }
  if (!person.totp_secret) fail('start', 'Start again', 409); const codes = await limit(db, 'code', `desk:${person.id}`), step = Totp.check(db.vault.unlock(person.totp_secret, `desk:${person.id}`), b.code, 0) ?? fail('wrong', 'That code is not right. Check the phone’s clock is automatic.', 403); await codes.good();
  const list = Array.from({ length: config.security.recoveryCodes }, () => randomBytes(8).toString('hex')); await db.run('UPDATE support_people SET totp_on=1,totp_last=?,recovery=? WHERE id=?', step, JSON.stringify(list.map(sha)), person.id); await deskLog(db, person.id, 'two_step_on'); return { codes: list };
}
/** Make a link that lets one support person choose a password. */
export async function deskLink(db, appUrl, p, fresh) {
  const t = token(); await db.run('UPDATE support_tokens SET used_at=now() WHERE person_id=? AND used_at IS NULL', p.id); await db.run('INSERT INTO support_tokens (token_hash,person_id,expires_at) VALUES (?,?,?)', sha(t), p.id, fresh ? fromNow({ days: config.security.inviteDays }) : fromNow({ minutes: config.security.resetMinutes })); return `${appUrl}/#desk-set=${t}`;
}
/** Email that link. */
const mailLink = async (db, appUrl, p, fresh) => { const link = await deskLink(db, appUrl, p, fresh), subject = fresh ? `Join ${config.app.title} support` : 'Reset your support desk password', lead = fresh ? 'You have been added to the support desk. Choose a password to start.' : 'Use this link to choose a new password.', note = 'It works once. If you did not expect it, ignore this email.'; await queueEmail(db, null, addressOf(db, p), subject, `Hi ${p.name},\n\n${lead}\n\n${link}\n\n${note}`, null, { pic: 'security', shop: `${config.app.title} support`, title: subject, lead, button: 'Choose my password', link, note }); };
/** Ask for a new password. The answer never says whether the address is known. */
export async function deskReset({ db, appUrl }, b, { ip }) { const mail = String(b.email ?? '').trim().toLowerCase().slice(0, 254); await limit(db, 'resetAddress', ip); await limit(db, 'reset', `desk:${mail}`); await db.desk(async () => { const p = await db.get('SELECT * FROM support_people WHERE email_hash=ANY(?) AND active=1', db.vault.fingerprints(mail)); if (p) await mailLink(db, appUrl, p, false); }); return { ok: true }; }
/** Use the link. */
export async function deskJoin(db, b, { ip }) {
  await limit(db, 'link', ip); const password = await goodPassword(b.password);
  return db.desk(() => db.tx(async () => { const t = await db.get('UPDATE support_tokens SET used_at=now() WHERE token_hash=? AND used_at IS NULL AND expires_at>now() RETURNING person_id', sha(String(b.token ?? ''))) ?? fail('link', 'That link has ended. Ask for a new one.', 410); await db.run('UPDATE support_people SET password_hash=? WHERE id=?', await db.vault.hash(password), t.person_id); await db.run('DELETE FROM support_sessions WHERE person_id=?', t.person_id); await deskLog(db, t.person_id, 'password_set'); return { ok: true }; }));
}

/* ---- The team ---- */
/** Everybody on the desk. */
const team = db => db.all('SELECT id,name,role,active,chats,mails,totp_on,seen_at,password_hash IS NOT NULL AS joined FROM support_people ORDER BY active DESC,name');
/** Add somebody, change their role, or stop them signing in. Only a lead may. */
export async function saveDeskPerson({ db, appUrl, person }, b) {
  await Guard.password(db, person, b.password); const role = oneOf(b.role, 'Role', ['lead', 'agent']), name = text(b.name, 'Name', { max: 80 });
  if (b.id) {
    const key = id(b.id), on = b.active !== false; if (key === person.id && (!on || role !== 'lead')) fail('self', 'You cannot remove yourself, or give up being a lead', 409); const p = await db.get('SELECT * FROM support_people WHERE id=?', key) ?? fail('missing', 'Not found', 404);
    await db.run('UPDATE support_people SET name=?,role=?,active=? WHERE id=?', name, role, Number(on), key); if (!on) { await db.run('DELETE FROM support_sessions WHERE person_id=?', key); await db.run(`UPDATE tickets SET assigned_to=NULL WHERE assigned_to=? AND ${OPEN}`, key); }
    if (flag(b.link)) { await db.run('UPDATE support_people SET totp_on=0,totp_secret=NULL,recovery=NULL WHERE id=?', key); await db.run('DELETE FROM support_sessions WHERE person_id=?', key); await mailLink(db, appUrl, p, true); } await deskLog(db, person.id, 'person_changed', { detail: String(key) }); return { id: key };
  }
  const mail = emailAddress(b.email), key = await db.insert('INSERT INTO support_people (name,email_hash,email_enc,role) VALUES (?,?,?,?)', name, db.vault.fingerprint(mail), db.vault.lock(mail, 'email'), role); await mailLink(db, appUrl, await db.get('SELECT * FROM support_people WHERE id=?', key), true); await deskLog(db, person.id, 'person_added', { detail: String(key) }); return { id: key };
}
/** Say whether you are ready for live chat, and whether you want emails. */
export async function deskReady({ db, person }, b) { await db.run('UPDATE support_people SET chats=?,mails=? WHERE id=?', Number(flag(b.chats)), Number(flag(b.mails)), person.id); return { ok: true }; }

/* ---- Tickets ---- */
/** One line for a list. */
const brief = (db, t) => ({ id: t.id, ref: refOf(t), subject: titleOf(db, t), kind: t.kind, urgency: t.urgency, status: t.status, stage: DESK_STAGES[t.status], name: open(db, t.name_enc), shop: t.shop_name ?? t.shop_said, sure: !!t.shop_id, shopId: t.shop_id, source: t.source, assigned: t.person, dueAt: t.due_at, late: !!t.due_at && Date.parse(t.due_at) < Date.now(), theirs: t.last_from === 'customer', at: t.at, changedAt: t.changed_at, stars: t.stars });
const VIEWS = { open: OPEN, mine: `t.assigned_to=? AND ${OPEN}`, nobody: `t.assigned_to IS NULL AND ${OPEN}`, chat: `t.source='chat' AND ${OPEN}`, late: `t.due_at<now() AND ${OPEN}`, waiting: `t.status='waiting'`, done: `t.status IN ('solved','closed')`, all: 'true' };
const FROM = 'SELECT t.*,p.name AS person,(SELECT name FROM desk_shops() d WHERE d.id=t.shop_id) AS shop_name FROM tickets t LEFT JOIN support_people p ON p.id=t.assigned_to WHERE ';
/** A list of tickets, one page at a time, and how many are in each list. */
export async function deskTickets({ db, person }, _, __, q) {
  const view = oneOf(q.view ?? 'open', 'List', Object.keys(VIEWS)), w = [VIEWS[view].replaceAll('status NOT', 't.status NOT')], v = view === 'mine' ? [person.id] : [], page = Math.max(0, Math.min(999, Number(q.page) || 0)); let words = '';
  if (q.q) { const n = /^(?:st-?)?(\d{4,9})$/i.exec(q.q.trim()); if (n) { w.push('t.id=?'); v.push(Number(n[1])); } else if (q.q.includes('@')) { w.push('t.email_hash=ANY(?)'); v.push(db.vault.fingerprints(q.q)); } else words = q.q.trim().slice(0, 60).toLowerCase(); } // titles and names are encrypted, so words are looked for after reading them
  const size = words ? 1000 : 51, got = await db.all(`${FROM}${w.join(' AND ')} ORDER BY ${view === 'done' || view === 'all' ? 't.changed_at DESC' : `(t.last_from='customer') DESC, t.due_at NULLS LAST, t.changed_at DESC`} LIMIT ? OFFSET ?`, ...v, size, words ? 0 : page * 50), all = got.map(t => brief(db, t)), list = words ? all.filter(t => `${t.subject} ${t.name ?? ''} ${t.shop ?? ''}`.toLowerCase().includes(words)).slice(page * 50, page * 50 + 51) : all;
  const counts = await db.get(`SELECT COUNT(*) FILTER (WHERE ${OPEN}) AS open, COUNT(*) FILTER (WHERE assigned_to=? AND ${OPEN}) AS mine, COUNT(*) FILTER (WHERE assigned_to IS NULL AND ${OPEN}) AS nobody, COUNT(*) FILTER (WHERE source='chat' AND ${OPEN}) AS chat, COUNT(*) FILTER (WHERE due_at<now() AND ${OPEN}) AS late, COUNT(*) FILTER (WHERE status='waiting') AS waiting FROM tickets`, person.id);
  return { list: list.slice(0, 50), more: list.length > 50, page, counts };
}
/** Everything about one ticket, with the shop it probably belongs to when that is not certain. */
export async function deskTicket({ db }, _, __, q) {
  const t = await db.get(`${FROM}t.id=?`, id(Number(q.id))) ?? fail('missing', 'Ticket not found', 404); await db.run('UPDATE tickets SET desk_seen=now() WHERE id=?', t.id); const seen = await forCustomer(db, t), hidden = await db.all('SELECT * FROM ticket_lines WHERE ticket_id=? AND private ORDER BY id', t.id);
  const maybe = t.shop_id || !t.email_hash ? [] : await db.all('SELECT m.role,d.id,d.name FROM desk_match(?) m JOIN desk_shops() d ON d.id=m.shop_id', t.email_hash), typed = !t.shop_id && Number(String(t.shop_no ?? '').replace(/\D/g, '')), said = typed ? await db.get('SELECT id,name FROM desk_shops() WHERE id=?', id(typed)) : null;
  return { ...brief(db, t), email: open(db, t.email_enc), said: t.shop_said, no: t.shop_no, allowFix: t.allow_fix, firstReplyAt: t.first_reply_at, solvedAt: t.solved_at, closedAt: t.closed_at, forgotten: !!t.forgotten_at, assignedTo: t.assigned_to, here: !!t.customer_seen && Date.now() - Date.parse(t.customer_seen) < C.quietSeconds * 1000,
    lines: [...seen.lines, ...hidden.map(l => ({ id: l.id, who: l.who, name: l.name, kind: l.kind, at: l.at, hidden: true, body: open(db, l.body_enc), files: [] }))].sort((a, b) => a.id - b.id), maybe: [...maybe.map(m => ({ id: m.id, name: m.name, why: `Their email belongs to the ${m.role} of this shop` })), ...(said && !maybe.some(m => m.id === said.id) ? [{ id: said.id, name: said.name, why: 'They typed this shop’s ID. Check it is really them' }] : [])],
    others: (await db.all(`SELECT id,subject_enc,status,at FROM tickets WHERE id<>? AND ((shop_id IS NOT NULL AND shop_id=?) OR (email_hash IS NOT NULL AND email_hash=?)) ORDER BY id DESC LIMIT 10`, t.id, t.shop_id, t.email_hash)).map(o => ({ id: o.id, status: o.status, at: o.at, subject: titleOf(db, o), ref: refOf(o) })) };
}
/** A picture on a ticket. */
export const deskFile = async ({ db }, _, __, q) => ({ data: open(db, (await db.get('SELECT data_enc FROM ticket_files WHERE id=?', id(Number(q.id))) ?? fail('missing', 'Not found', 404)).data_enc) });
/** Lock a ticket while it changes. */
const hold = async (db, key) => await db.get('SELECT * FROM tickets WHERE id=? FOR UPDATE', id(key)) ?? fail('missing', 'Ticket not found', 404);
/** Reply to the customer, or leave a private note. */
export const deskSays = ({ db, appUrl, person }, b) => db.tx(async () => {
  const t = await hold(db, b.id), body = text(b.body, 'Message', { max: 8000 }), hidden = flag(b.hidden); if (t.status === 'closed' && !hidden) fail('closed', 'This ticket is closed. Open it again first.', 409);
  const line = await addLine(db, t, { who: 'support', name: person.name, personId: person.id, kind: hidden ? 'note' : 'message', hidden, body }); await addFiles(db, t, line, b.files); if (b.answerId) await db.run('UPDATE support_answers SET used=used+1 WHERE id=?', id(b.answerId)); if (hidden) return { ok: true };
  const solved = flag(b.solved); await db.run(`UPDATE tickets SET last_from='support',desk_seen=now(),first_reply_at=COALESCE(first_reply_at,now()),status=?,solved_at=CASE WHEN ? THEN now() ELSE NULL END,due_at=NULL,assigned_to=COALESCE(assigned_to,?),changed_at=now() WHERE id=?`, solved ? 'solved' : 'waiting', solved, person.id, t.id);
  if (solved) await addLine(db, t, { who: 'system', name: config.app.title, kind: 'step', body: 'Marked as solved' });
  if (solved || !(t.customer_seen && Date.now() - Date.parse(t.customer_seen) < C.quietSeconds * 1000)) await tellCustomer(db, appUrl, t, { title: solved ? 'Your ticket is solved' : 'We have replied', lead: solved ? `${person.name.split(' ')[0]} has solved this. If it is not right, reply within ${C.autoCloseDays} days and it opens again.` : `${person.name.split(' ')[0]} from support has written back.`, items: [['Reply', body.slice(0, 600)]], button: solved ? 'Check it, and score us' : 'Read and reply' });
  return { ok: true };
});
const SAY = { working: 'We are working on it', waiting: 'We need something from you', solved: 'Your ticket is solved', closed: 'Your ticket is closed', new: 'Your ticket is waiting in the queue' };
/** Change where a ticket has got to. Every change is written on it, and the people it matters to get an email. */
export const deskChanges = ({ db, appUrl, person }, b) => db.tx(async () => {
  const t = await hold(db, b.id), steps = [], step = body => steps.push(body), set = (sql, ...v) => db.run(`UPDATE tickets SET ${sql},changed_at=now() WHERE id=?`, ...v, t.id);
  if (b.status && b.status !== t.status) { const s = oneOf(b.status, 'Stage', Object.keys(STAGES)); await set(`status=?,solved_at=CASE WHEN ?='solved' THEN now() WHEN ?='closed' THEN COALESCE(solved_at,now()) ELSE NULL END,closed_at=CASE WHEN ?='closed' THEN now() ELSE NULL END,due_at=CASE WHEN ? IN ('solved','closed','waiting') THEN NULL ELSE COALESCE(due_at,?::timestamptz) END,allow_fix=CASE WHEN ?='closed' THEN false ELSE allow_fix END`, s, s, s, s, s, dueFrom(t.urgency), s); step(`${['solved', 'closed'].includes(t.status) && !['solved', 'closed'].includes(s) ? 'Opened again. ' : ''}${STAGES[s]}`); await tellCustomer(db, appUrl, t, { title: SAY[s], lead: s === 'closed' ? 'Thank you. If you need more help, start a new ticket and mention this number.' : s === 'solved' ? `If it is not right, reply within ${C.autoCloseDays} days and it opens again.` : 'You can see everything so far on your ticket.' }); }
  if (b.urgency && b.urgency !== t.urgency) { const u = oneOf(b.urgency, 'Urgency', URGENCY); await set('urgency=?,due_at=CASE WHEN due_at IS NULL THEN NULL ELSE ?::timestamptz END,late_told=false', u, dueFrom(u)); step(`Urgency changed from ${t.urgency} to ${u}`); await tellCustomer(db, appUrl, t, { title: 'Your ticket’s urgency changed', lead: `It was ${t.urgency}, and is now ${u}.` }); }
  if (b.kind && b.kind !== t.kind) { await set('kind=?', oneOf(b.kind, 'Kind', Object.keys(C.kinds))); step(`Sorted as: ${C.kinds[b.kind]}`); }
  if (b.assignedTo !== undefined && (b.assignedTo || null) !== t.assigned_to) { const p = b.assignedTo ? await db.get('SELECT * FROM support_people WHERE id=? AND active=1', id(b.assignedTo)) ?? fail('missing', 'That person was not found', 404) : null; await set('assigned_to=?', p?.id ?? null); step(p ? `${p.name.split(' ')[0]} is looking after this` : 'Back in the queue'); if (p) { await tellCustomer(db, appUrl, t, { title: 'Somebody is looking after your ticket', lead: `${p.name.split(' ')[0]} from support will help you.` }); if (p.id !== person.id) await tellDesk(db, appUrl, t, { title: 'A ticket was given to you', lead: `${person.name} gave you this ticket.` }, p.id); } }
  if (b.shopId !== undefined && b.shopId !== t.shop_id) { const s = await db.get('SELECT id,org_id,name FROM desk_shops() WHERE id=?', id(b.shopId)) ?? fail('missing', 'Shop not found', 404); if (t.shop_id) fail('done', 'This ticket already belongs to a shop', 409); if (!flag(b.checked)) fail('check', 'Check it is really them first, then tick the box'); await set('shop_id=?,org_id=?', s.id, s.org_id); step('Joined to the shop, after checking who is writing'); }
  for (const s of steps) await addLine(db, t, { who: 'system', name: person.name, personId: person.id, kind: 'step', body: s }); if (steps.length) await deskLog(db, person.id, 'ticket_changed', { ticket: t.id, detail: Object.keys(b).filter(k => k !== 'id').join(',') }); return { ok: true };
});
/** Write down a problem somebody told us about by phone or in person. */
export async function deskMakes(ctx, b) {
  const { db, person } = ctx, s = b.shopId ? await db.get('SELECT id,org_id,name FROM desk_shops() WHERE id=?', id(b.shopId)) ?? fail('missing', 'Shop not found', 404) : null, r = await makeTicket(ctx, { org: s?.org_id, shop: s?.id, shopName: s?.name, source: 'desk', kind: oneOf(b.kind, 'Kind', Object.keys(C.kinds)), urgency: oneOf(b.urgency, 'Urgency', URGENCY), subject: text(b.subject, 'Title', { max: 100 }), name: text(b.name, 'Name', { max: 80 }), email: emailAddress(b.email), body: text(b.body, 'What happened', { max: 4000 }), assignedTo: person.id });
  await deskLog(db, person.id, 'ticket_made', { ticket: r.id }); return { id: r.id, ref: r.ref };
}

/* ---- Answers and news ---- */
/** Add, change or remove a saved answer. */
export async function saveAnswer({ db, person }, b) {
  if (b.remove) { await db.run('UPDATE support_answers SET removed_at=now() WHERE id=?', id(b.id)); await deskLog(db, person.id, 'answer_removed', { detail: String(b.id) }); return { ok: true }; }
  const v = [text(b.title, 'Title', { max: 120 }), text(b.body, 'Answer', { max: 4000 }), flag(b.open)]; if (b.id) await db.run('UPDATE support_answers SET title=?,body=?,open=?,changed_at=now() WHERE id=? AND removed_at IS NULL', ...v, id(b.id)); else await db.insert('INSERT INTO support_answers (title,body,open) VALUES (?,?,?)', ...v); await deskLog(db, person.id, 'answer_saved', { detail: v[0].slice(0, 60) }); return { ok: true };
}
/** Show a message on every till, or in one shop, until it ends. */
export async function saveNews({ db, person }, b) {
  if (b.end) { await db.run('UPDATE support_news SET ended_at=now() WHERE id=? AND ended_at IS NULL', id(b.id)); await deskLog(db, person.id, 'news_ended', { detail: String(b.id) }); return { ok: true }; }
  const from = b.from ? moment(b.from) : new Date().toISOString(), until = b.until ? moment(b.until) : null; if (until && until <= from) fail('invalid', 'It should end after it starts'); const key = await db.insert('INSERT INTO support_news (kind,title,body,shop_id,from_at,until_at,person_id) VALUES (?,?,?,?,?,?,?)', oneOf(b.kind, 'Kind', ['news', 'work', 'fault']), text(b.title, 'Title', { max: 100 }), text(b.body, 'Words', { max: 400, optional: true }) ?? '', b.shopId ? id(b.shopId) : null, from, until, person.id); await deskLog(db, person.id, 'news_made', { shop: b.shopId ? id(b.shopId) : null, detail: String(key) }); return { id: key };
}
/** Both lists. */
export const answersAndNews = async ({ db }) => ({ answers: await db.all('SELECT id,title,body,open,used FROM support_answers WHERE removed_at IS NULL ORDER BY title'), news: await db.all(`SELECT n.*,(SELECT name FROM desk_shops() d WHERE d.id=n.shop_id) AS shop,ended_at IS NULL AND from_at<=now() AND (until_at IS NULL OR until_at>now()) AS showing FROM support_news n ORDER BY n.id DESC LIMIT 50`) });

/* ---- Seeing how it is going ---- */
/** Who is here, the words the screens use, and the team. */
export const deskMe = async ({ db, person }) => ({ person: { id: person.id, name: person.name, role: person.role, chats: !!person.chats, mails: !!person.mails, needsTwoStep: !person.totp_on }, ...(person.totp_on ? { kinds: C.kinds, urgencies: URGENCY, stages: DESK_STAGES, team: await team(db), chatSeconds: C.chatSeconds, visitMinutes: C.visitMinutes, photoBytes: C.photoBytes } : {}) });
/** The first screen: what needs somebody now, and whether the service is healthy. */
export async function deskToday({ db, appUrl, mailOn }) {
  const shops = await db.all('SELECT * FROM desk_shops()'), mail = await db.get('SELECT * FROM desk_mail()'), backup = await db.get(`SELECT at FROM system_state WHERE key='last_backup'`), day = 864e5, on = shops.filter(s => s.active), quiet = on.filter(s => s.last_sale && Date.now() - Date.parse(s.last_sale) > C.quietShopDays * day);
  const t = await db.get(`SELECT COUNT(*) FILTER (WHERE ${OPEN}) AS open, COUNT(*) FILTER (WHERE status='new') AS new, COUNT(*) FILTER (WHERE due_at<now() AND ${OPEN}) AS late, COUNT(*) FILTER (WHERE source='chat' AND last_from='customer' AND ${OPEN}) AS chats, COUNT(*) FILTER (WHERE at>now()-interval '7 days') AS week, ROUND(AVG(stars) FILTER (WHERE closed_at>now()-interval '90 days'),1) AS stars, ROUND(EXTRACT(epoch FROM percentile_cont(.5) WITHIN GROUP (ORDER BY first_reply_at-at) FILTER (WHERE first_reply_at>now()-interval '30 days'))/60) AS reply FROM tickets`);
  return { shops: { all: shops.length, active: on.length, selling: on.filter(s => s.last_sale && Date.now() - Date.parse(s.last_sale) < day).length, fresh: on.filter(s => Date.now() - Date.parse(s.created_at) < 7 * day).length }, tickets: t, quiet: quiet.slice(0, 10).map(s => ({ id: s.id, name: s.name, at: s.last_sale })), mailTrouble: on.filter(s => s.failed_mail > 0).slice(0, 10).map(s => ({ id: s.id, name: s.name, n: s.failed_mail })), renewals: on.filter(s => s.renews_on && Date.parse(s.renews_on) < Date.now() + 14 * day).slice(0, 10).map(s => ({ id: s.id, name: s.name, on: s.renews_on, standing: s.standing })),
    health: [{ text: 'Emails can be sent', ok: mailOn }, { text: `Emails are going out${mail.waiting ? `, ${mail.waiting} waiting` : ''}`, ok: !mail.oldest || Date.now() - Date.parse(mail.oldest) < 15 * 6e4 }, { text: `${mail.failed || 'No'} emails failed this week`, ok: !mail.failed }, { text: 'A backup was made in the last day and a half', ok: config.backup.madeByHost || !!backup && Date.now() - Date.parse(backup.at) < 36 * 36e5 }, { text: 'The connection is encrypted (HTTPS)', ok: appUrl.startsWith('https:') }], here: (await team(db)).filter(p => p.seen_at && Date.now() - Date.parse(p.seen_at) < C.hereSeconds * 1000).map(p => ({ name: p.name, chats: !!p.chats })), version: config.app.version ?? null };
}
/** How the desk is doing between two dates, on screen or as a file without names. */
export async function deskReport({ db }, _, __, q) {
  const from = date(q.from, 'From'), to = date(q.to, 'To'), rows = await db.all(`SELECT t.*,p.name AS person FROM tickets t LEFT JOIN support_people p ON p.id=t.assigned_to WHERE t.at::date BETWEEN ? AND ? ORDER BY t.id`, from, to), mins = (a, b) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 6e4) : null);
  if (q.format === 'csv') return { raw: Csv.write([['ticket', 'made', 'from', 'kind', 'urgency', 'stage', 'looked after by', 'minutes to first reply', 'minutes to solve', 'score'], ...rows.map(t => [refOf(t), t.at, t.source, t.kind, t.urgency, t.status, t.person ?? '', mins(t.at, t.first_reply_at) ?? '', mins(t.at, t.solved_at) ?? '', t.stars ?? ''])]), type: 'text/csv; charset=utf-8', name: `tickets-${from}-to-${to}.csv` };
  const middle = l => { const s = l.filter(x => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; }, group = (key, label) => [...Map.groupBy(rows, key)].map(([k, l]) => ({ name: label(k), n: l.length, reply: middle(l.map(t => mins(t.at, t.first_reply_at))), solve: middle(l.map(t => mins(t.at, t.solved_at))), stars: ((s) => (s.length ? Math.round(s.reduce((a, t) => a + t.stars, 0) / s.length * 10) / 10 : null))(l.filter(t => t.stars)) })).sort((a, b) => b.n - a.n);
  return { from, to, n: rows.length, solved: rows.filter(t => t.solved_at).length, inTime: rows.filter(t => t.first_reply_at && mins(t.at, t.first_reply_at) <= C.firstReplyHours[t.urgency] * 60).length, answered: rows.filter(t => t.first_reply_at).length, reply: middle(rows.map(t => mins(t.at, t.first_reply_at))), solve: middle(rows.map(t => mins(t.at, t.solved_at))), kinds: group(t => t.kind, k => C.kinds[k] ?? k), people: group(t => t.person ?? 'Nobody', k => k) };
}
/** The desk's permanent list of what everybody did. */
export const deskHistory = ({ db }) => db.all('SELECT l.id,l.at,p.name,l.action,l.ticket_id AS ticket,(SELECT name FROM desk_shops() d WHERE d.id=l.shop_id) AS shop,l.detail FROM support_log l LEFT JOIN support_people p ON p.id=l.person_id ORDER BY l.id DESC LIMIT 200');

/** Work that happens by itself: warn when an answer is late, close what has been solved for a while, and forget old tickets. */
export async function deskJobs(db, appUrl) {
  await Guard.claim(db, 'desk-jobs', 120, () => db.desk(async () => {
    for (const { id: key } of await db.all(`SELECT id FROM tickets WHERE due_at<now() AND NOT late_told AND ${OPEN} LIMIT 50`)) await db.tx(async () => { const t = await hold(db, key); if (t.late_told) return; await db.run('UPDATE tickets SET late_told=true WHERE id=?', t.id); await addLine(db, t, { who: 'system', name: config.app.title, kind: 'step', hidden: true, body: 'The answer is late' }); await tellDesk(db, appUrl, t, { title: 'An answer is late', lead: `This ${t.urgency} ticket should have been answered by now.` }, null); });
    for (const { id: key } of await db.all(`SELECT id FROM tickets WHERE status='solved' AND solved_at<now()-make_interval(days=>?) LIMIT 50`, C.autoCloseDays)) await db.tx(async () => { const t = await hold(db, key); if (t.status !== 'solved') return; await db.run(`UPDATE tickets SET status='closed',closed_at=now(),allow_fix=false,changed_at=now() WHERE id=?`, t.id); await addLine(db, t, { who: 'system', name: config.app.title, kind: 'step', body: `Closed by itself, ${C.autoCloseDays} days after it was solved` }); await tellCustomer(db, appUrl, t, { title: 'Your ticket is closed', lead: 'It was solved a while ago and we have not heard from you. If you need more help, start a new ticket.' }); });
  }));
}
