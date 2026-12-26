// Help and tickets, from the customer's side: the contact page, live chat, a shop's own tickets, and every email along the way.
import { tellDeskPhones } from './push.js';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { now, fromNow } from '../shared/Clock.js';
import { emailAddress, flag, id, int, oneOf, text } from '../shared/Validator.js';
import { limit } from '../shared/Guard.js';
import { sha, token } from '../shared/tokens.js';
import { audit } from '../shared/AuditTrail.js';
import { addressOf, queueEmail } from './notify.js';

const C = config.support, LABEL = 'ticket', PHOTO = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
/** What each stage is called. */
export const STAGES = { new: 'New', working: 'Being worked on', waiting: 'Waiting for your reply', solved: 'Solved', closed: 'Closed' };
/** The title of a ticket. */
export const titleOf = (db, t) => (t.subject_enc ? open(db, t.subject_enc) : '(deleted)');
/** The number people quote, such as ST-1001. */
export const refOf = t => `ST-${t.id}`;
/** Encrypt something on a ticket. */
const lock = (db, v) => (v == null ? null : db.vault.lock(v, LABEL));
/** Read something on a ticket. */
export const open = (db, v) => (v == null ? null : db.vault.unlock(v, LABEL));
/** When somebody should have answered by. */
export const dueFrom = urgency => fromNow({ hours: C.firstReplyHours[urgency] });
/** Seen within the last few seconds, so there is no need to email as well. */
const here = at => !!at && Date.now() - Date.parse(at) < C.quietSeconds * 1000;

/* ---- Emails ---- */
/** Email somebody about a ticket. */
const tell = (db, appUrl, t, to, { title, lead, items = [], button = 'Open my ticket', link, note = '' }) => to && queueEmail(db, null, to, `[${refOf(t)}] ${title}`, `${lead}\n\n${items.map(([a, b]) => `${a}: ${b}`).join('\n')}\n\n${link}\n\n${note}`.trim(), null,
  { pic: 'support', shop: config.app.title, title, lead, groups: items.length ? [{ title: `${refOf(t)}, ${titleOf(db, t)}`, items: items.map(([a, b]) => [a, b, '']) }] : [], button, link, note });
/** Email the customer. */
export const tellCustomer = (db, appUrl, t, m) => tell(db, appUrl, t, open(db, t.email_enc), { link: `${appUrl}/#ticket=${open(db, t.token_enc)}`, note: 'Reply on that page, so everything stays together. This link is only for you.', ...m });
/** Email the person looking after it, or everybody on the desk who wants these emails when nobody is yet. */
export async function tellDesk(db, appUrl, t, m, only = t.assigned_to) {
  await tellDeskPhones(db, { title: `${refOf(t)}: ${m.title}`, body: m.lead ?? '', view: `desk/tickets/${t.id}` });
  for (const p of await db.all(`SELECT * FROM support_people WHERE active=1 AND mails=1 AND totp_on=1 AND (?::int IS NULL OR id=?)`, only, only)) await tell(db, appUrl, t, addressOf(db, p), { button: 'Open the ticket', link: `${appUrl}/#desk/tickets/${t.id}`, note: 'Sent because you are on the support desk.', ...m });
}

/* ---- Writing ---- */
/** Add one line to a ticket. */
export const addLine = (db, t, { who, name, personId = null, kind = 'message', hidden = false, body }) => db.insert('INSERT INTO ticket_lines (ticket_id,who,name,name_enc,person_id,kind,private,body_enc) VALUES (?,?,?,?,?,?,?,?)', t.id, who, who === 'customer' ? null : name, who === 'customer' ? lock(db, name) : null, personId, kind, hidden, lock(db, body));
/** Keep pictures sent with a message. */
export async function addFiles(db, t, line, files) {
  const list = (Array.isArray(files) ? files : []).filter(Boolean); if (!list.length) return; if (list.length > C.mostFiles) fail('too_big', `Send up to ${C.mostFiles} pictures at a time`, 413);
  for (const f of list) { if (typeof f !== 'string' || !PHOTO.test(f)) fail('invalid', 'Only pictures can be sent'); if (f.length > C.photoBytes * 1.4) fail('too_big', 'That picture is too large', 413); await db.run('INSERT INTO ticket_files (ticket_id,line_id,data_enc) VALUES (?,?,?)', t.id, line, lock(db, f)); }
}
/** Facts sent with a ticket so nobody has to ask: screen size, browser, version and the last fault. Anything else is left out. */
const factsOf = f => Object.entries({ screen: 'Screen', page: 'Page', browser: 'Browser', size: 'Window', online: 'Connection', waiting: 'Sales waiting to send', fault: 'Last fault', installed: 'Installed as an app' }).filter(([k]) => typeof f?.[k] === 'string' && f[k]).map(([k, t]) => `${t}: ${f[k].slice(0, 120)}`).join('\n');
/** Make a ticket, and tell both sides. `shop` is only given when we know for certain which shop it is. */
export function makeTicket({ db, appUrl }, x) {
  return db.desk(() => db.tx(async () => {
    const secret = token(), key = await db.insert('INSERT INTO tickets (token_hash,token_enc,org_id,shop_id,user_id,source,kind,urgency,subject_enc,name_enc,email_enc,email_hash,shop_said,shop_no,allow_fix,due_at,customer_seen,assigned_to) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', sha(secret), lock(db, secret), x.org ?? null, x.shop ?? null, x.userId ?? null, x.source, x.kind, x.urgency, lock(db, x.subject), lock(db, x.name), lock(db, x.email), x.email ? db.vault.fingerprint(x.email) : null, x.said ?? null, x.no ?? null, !!x.allowFix, dueFrom(x.urgency), x.source === 'desk' ? null : now(), x.assignedTo ?? null), t = await db.get('SELECT * FROM tickets WHERE id=?', key);
    const line = await addLine(db, t, { who: 'customer', name: x.name, body: x.body }); await addFiles(db, t, line, x.files); const facts = factsOf(x.facts); if (facts) await addLine(db, t, { who: 'system', name: config.app.title, kind: 'facts', hidden: true, body: facts });
    const hours = C.firstReplyHours[x.urgency], soon = `${hours} hour${hours === 1 ? '' : 's'}`;
    await tellCustomer(db, appUrl, t, { title: 'We have your message', lead: x.source === 'chat' ? 'Your chat has a ticket, so nothing is lost if you close the page. We will answer here too.' : `Thank you. Somebody will answer within ${soon}.`, items: [['Your message', x.body.slice(0, 300)], ['Support hours', C.hours]] });
    await tellDesk(db, appUrl, t, { title: x.source === 'chat' ? 'Somebody is waiting in live chat' : 'New ticket', lead: `${x.name}${x.said || x.shopName ? `, ${x.shopName ?? x.said}` : ''}`, items: [['Kind', C.kinds[x.kind]], ['Urgency', x.urgency], ['Answer within', soon], ['Message', x.body.slice(0, 300)]] });
    return { id: t.id, ref: refOf(t), token: secret };
  }));
}
/** The customer adds a message. A solved ticket opens again. */
export function customerSays({ db, appUrl }, key, { name, body, files }) {
  return db.desk(() => db.tx(async () => {
    const t = await db.get('SELECT * FROM tickets WHERE id=? FOR UPDATE', key) ?? fail('missing', 'Ticket not found', 404); if (t.status === 'closed') fail('closed', 'This ticket is closed. Start a new one and mention its number.', 409);
    const line = await addLine(db, t, { who: 'customer', name, body }); await addFiles(db, t, line, files); const again = ['solved', 'waiting'].includes(t.status), opened = t.status === 'solved';
    if (opened) await addLine(db, t, { who: 'system', name: config.app.title, kind: 'step', body: 'Opened again' });
    await db.run(`UPDATE tickets SET last_from='customer',customer_seen=now(),changed_at=now(),solved_at=CASE WHEN ? THEN NULL ELSE solved_at END,status=CASE WHEN ? THEN 'working' ELSE status END,due_at=CASE WHEN last_from='support' OR due_at IS NULL THEN ?::timestamptz ELSE due_at END,late_told=CASE WHEN last_from='support' THEN false ELSE late_told END WHERE id=?`, opened, again, dueFrom(t.urgency), t.id);
    if (!here(t.desk_seen)) await tellDesk(db, appUrl, t, { title: opened ? 'A solved ticket is open again' : 'New reply', lead: `${name} wrote back.`, items: [['Message', body.slice(0, 300)]] });
    if (opened) await tellCustomer(db, appUrl, t, { title: 'Your ticket is open again', lead: 'We will look at it again and write back.' });
    return { ok: true };
  }));
}
/** The customer closes a ticket, scores it, or says whether support may change things in the shop. */
export function customerChanges({ db, appUrl }, key, b, name, mayAllow = false) {
  return db.desk(() => db.tx(async () => {
    const t = await db.get('SELECT * FROM tickets WHERE id=? FOR UPDATE', key) ?? fail('missing', 'Ticket not found', 404), what = oneOf(b.do, 'Change', ['close', 'rate', 'allow', 'stop']);
    if (what === 'rate') { if (!['solved', 'closed'].includes(t.status)) fail('open', 'You can score it once it is solved', 409); await db.run('UPDATE tickets SET stars=? WHERE id=?', int(b.stars, 'Score', { min: 1, max: 5 }), t.id); return { ok: true }; }
    if (t.status === 'closed') fail('closed', 'This ticket is already closed', 409);
    if (what === 'close') { await db.run(`UPDATE tickets SET status='closed',closed_at=now(),solved_at=COALESCE(solved_at,now()),allow_fix=false,due_at=NULL,changed_at=now() WHERE id=?`, t.id); await addLine(db, t, { who: 'system', name: config.app.title, kind: 'step', body: `Closed by ${name}` }); await tellCustomer(db, appUrl, t, { title: 'Your ticket is closed', lead: 'You closed it yourself. Tell us how we did when you have a moment.' }); await tellDesk(db, appUrl, t, { title: 'Closed by the customer', lead: `${name} closed it.` }); return { ok: true }; }
    if (!mayAllow || !t.shop_id) fail('not_allowed', 'Only the shop’s owner can decide this, from inside Stokzo', 403);
    await db.run('UPDATE tickets SET allow_fix=?,changed_at=now() WHERE id=?', what === 'allow', t.id); await addLine(db, t, { who: 'system', name: config.app.title, kind: 'step', body: what === 'allow' ? `${name} lets support make changes in the shop, until this ticket is closed` : `${name} no longer lets support make changes` }); return { ok: true };
  }));
}

/* ---- Reading ---- */
/** A ticket as the customer sees it. Private notes are never in it. */
export async function forCustomer(db, t) {
  const files = await db.all('SELECT id,line_id FROM ticket_files WHERE ticket_id=? ORDER BY id', t.id), lines = await db.all('SELECT * FROM ticket_lines WHERE ticket_id=? AND NOT private ORDER BY id', t.id);
  return { id: t.id, ref: refOf(t), subject: titleOf(db, t), kind: C.kinds[t.kind], status: t.status, stage: STAGES[t.status], at: t.at, allowFix: t.allow_fix, stars: t.stars, chat: t.source === 'chat', inShop: !!t.shop_id,
    lines: lines.map(l => ({ id: l.id, who: l.who, name: l.who === 'support' ? l.name.split(' ')[0] : l.who === 'customer' ? open(db, l.name_enc) : l.name, kind: l.kind, at: l.at, body: open(db, l.body_enc), files: files.filter(f => f.line_id === l.id).map(f => f.id) })) };
}
/** Is anybody on the desk ready to chat right now? */
export const deskOpen = db => db.desk(async () => !!await db.get(`SELECT 1 FROM support_people WHERE active=1 AND chats=1 AND seen_at>now()-make_interval(secs=>?) LIMIT 1`, C.hereSeconds));
/** Messages for shops that are showing now. */
export const newsNow = db => db.all(`SELECT id,kind,title,body FROM support_news WHERE ended_at IS NULL AND from_at<=now() AND (until_at IS NULL OR until_at>now()) ORDER BY kind='fault' DESC,id DESC LIMIT 3`);
/** Answers anybody may read. */
const readable = db => db.all('SELECT id,title,body FROM support_answers WHERE open AND removed_at IS NULL ORDER BY used DESC,title LIMIT 100');
/** What the contact page and the chat box need. */
export const helpFor = async db => ({ online: await deskOpen(db), hours: C.hours, kinds: C.kinds, chatSeconds: C.chatSeconds, answers: await readable(db), news: (await db.desk(() => db.all(`SELECT id,kind,title,body FROM support_news WHERE shop_id IS NULL AND ended_at IS NULL AND kind<>'news' AND from_at<=now() AND (until_at IS NULL OR until_at>now()) ORDER BY id DESC LIMIT 3`))) });
/** A message from the contact page, or the start of a chat by somebody who is not signed in. */
export async function contact(ctx, b, { ip }) {
  await limit(ctx.db, 'contact', ip); if (b.website) return { ref: 'ST-0', token: '' }; // a box people cannot see. Only robots fill it in
  const name = text(b.name, 'Your name', { max: 80 }), email = emailAddress(b.email), body = text(b.message, 'Your message', { max: 4000 }), chat = flag(b.chat);
  const r = await makeTicket(ctx, { source: chat ? 'chat' : 'contact', kind: oneOf(b.kind ?? 'question', 'Kind', Object.keys(C.kinds)), urgency: chat ? 'high' : 'normal', subject: body.replace(/\s+/g, ' ').slice(0, 70), name, email, body, said: text(b.shopName, 'Shop name', { max: 120, optional: true }), no: text(b.shopId == null ? null : String(b.shopId), 'Shop ID', { max: 20, optional: true }), files: b.files, facts: b.facts }); return { ref: r.ref, token: r.token };
}
/** Find a ticket by the secret in its link. */
async function byToken(db, v) { const t = typeof v === 'string' && v.length < 100 && await db.desk(() => db.get('SELECT * FROM tickets WHERE token_hash=? AND forgotten_at IS NULL', sha(v))); return t || fail('missing', 'That ticket was not found. Use the newest link we emailed.', 404); }
/** Everything a customer can do from the link in their email, or in a chat without signing in. */
export async function ticketLink(ctx, b, { ip }) {
  const { db } = ctx; if (b.do) await limit(db, 'ticket', ip); const t = await byToken(db, b.token), name = open(db, t.name_enc);
  if (b.do === 'say') return customerSays(ctx, t.id, { name, body: text(b.body, 'Your message', { max: 4000 }), files: b.files });
  if (b.do === 'file') return db.desk(async () => ({ data: open(db, (await db.get('SELECT data_enc FROM ticket_files WHERE id=? AND ticket_id=?', id(b.id), t.id) ?? fail('missing', 'Not found', 404)).data_enc) }));
  if (b.do) return customerChanges(ctx, t.id, b, name); return db.desk(async () => { await db.run('UPDATE tickets SET customer_seen=now() WHERE id=?', t.id); return { ...await forCustomer(db, t), online: await deskOpen(db), chatSeconds: C.chatSeconds }; });
}

/* ---- Inside a shop ---- */
/** A ticket this person may see: their own, or any in the shop for managers and owners. */
async function mine({ db, user, level }, key) { return await db.get('SELECT * FROM tickets WHERE id=? AND forgotten_at IS NULL AND (? OR user_id=?)', id(Number(key)), level > 1, user.id) ?? fail('missing', 'Ticket not found', 404); }
/** The Help screen. */
export async function shopHelp(ctx) {
  const { db, user, level, shop } = ctx; return { ...await helpFor(db), shopId: shop.id, tickets: (await db.all('SELECT * FROM tickets WHERE forgotten_at IS NULL AND (? OR user_id=?) ORDER BY changed_at DESC LIMIT 100', level > 1, user.id)).map(t => ({ id: t.id, ref: refOf(t), subject: titleOf(db, t), status: t.status, stage: STAGES[t.status], at: t.at, changedAt: t.changed_at, answer: t.last_from === 'support' && !['closed'].includes(t.status) })),
    visits: level > 2 ? (await db.all('SELECT at,ticket_id,reason FROM support_visits ORDER BY id DESC LIMIT 20')).map(v => ({ at: v.at, ref: v.ticket_id && refOf({ id: v.ticket_id }), reason: v.reason })) : [] };
}
/** A shop asks for help. We already know who and where they are. */
export async function askHelp(ctx, b) {
  const { db, shop, org, user, person, level } = ctx; await limit(db, 'ticket', user.id); const email = b.email ? emailAddress(b.email) : addressOf(db, person) ?? fail('no_email', 'Add an email address, so we can write back'), body = text(b.message, 'Your message', { max: 4000 }), chat = flag(b.chat);
  const r = await makeTicket(ctx, { org, shop: shop.id, shopName: shop.name, userId: user.id, source: chat ? 'chat' : 'app', kind: oneOf(b.kind ?? 'question', 'Kind', Object.keys(C.kinds)), urgency: flag(b.stopped) ? 'urgent' : chat ? 'high' : 'normal', subject: text(b.subject ?? body.replace(/\s+/g, ' ').slice(0, 70), 'Title', { max: 100 }), name: person.name, email, body, files: b.files, facts: b.facts, allowFix: level > 2 && flag(b.allowFix) });
  await audit(db, shop.id, user.id, 'help_asked', r.ref); return { id: r.id, ref: r.ref };
}
/** One of the shop's tickets. */
export async function shopTicket(ctx, b, _, q) { const { db } = ctx, t = await mine(ctx, q.id), out = await forCustomer(db, t); await db.run('UPDATE tickets SET customer_seen=now() WHERE id=?', t.id); return { ...out, online: await deskOpen(db), chatSeconds: C.chatSeconds }; }
/** Write on one of the shop's tickets. */
export async function shopSays(ctx, b) { await limit(ctx.db, 'ticket', ctx.user.id); const t = await mine(ctx, b.id); return customerSays(ctx, t.id, { name: ctx.person.name, body: text(b.body, 'Your message', { max: 4000 }), files: b.files }); }
/** Close, score, or allow changes. */
export async function shopChanges(ctx, b) { const t = await mine(ctx, b.id), r = await customerChanges(ctx, t.id, b, ctx.person.name, ctx.level > 2); if (['allow', 'stop'].includes(b.do)) await audit(ctx.db, ctx.shop.id, ctx.user.id, b.do === 'allow' ? 'support_allowed' : 'support_stopped', refOf(t)); return r; }
/** A picture on one of the shop's tickets. */
export async function shopFile(ctx, b, _, q) { const { db } = ctx, f = await db.get('SELECT * FROM ticket_files WHERE id=?', id(Number(q.id))) ?? fail('missing', 'Not found', 404); await mine(ctx, f.ticket_id); return { data: open(db, f.data_enc) }; }
