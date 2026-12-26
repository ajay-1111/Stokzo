// Looking inside a shop to help it. Support needs a ticket or a reason, the look ends by itself, and the shop can see it happened.
// Passwords, PINs, card keys, pay, and customers' details are never shown here, to anybody.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { fromNow, local } from '../shared/Clock.js';
import { date, flag, id, int, oneOf, text, uuid } from '../shared/Validator.js';
import { Guard } from '../shared/Guard.js';
import { sha } from '../shared/tokens.js';
import { audit } from '../shared/AuditTrail.js';
import { find } from '../../shared/search.js';
import { KINDS } from '../integrations/index.js';
import { addressOf, queueEmail } from './notify.js';
import { sendLink } from './account.js';
import { getAll, settings, testIntegration } from './settings.js';
import { changeProducts } from './products-edit.js';
import { liveDeals, products } from './stock.js';
import { safetyCheck } from './safety.js';
import { checks } from './care.js';
import { addLine, open, refOf, titleOf } from './tickets.js';
import { deskLog } from './desk.js';

const C = config.support;
/** j•••@example.com, so support can say which address without reading it all out. */
const masked = mail => (mail ? mail.replace(/^(.)[^@]*/, '$1•••') : null);
/** Every shop, with enough to see at a glance which need a call. */
export const deskShops = async ({ db }) => (await db.all('SELECT * FROM desk_shops()')).map(s => ({ id: s.id, orgId: s.org_id, name: s.name, business: s.business, active: !!s.active, madeAt: s.created_at, lastSale: s.last_sale, week: s.sales_week, people: s.people, failedMail: s.failed_mail, plan: s.plan, standing: s.standing, renewsOn: s.renews_on, tickets: s.open_tickets, quiet: !!s.active && !!s.last_sale && Date.now() - Date.parse(s.last_sale) > C.quietShopDays * 864e5 }));
/** The shop, or stop. */
const shopRow = async (db, key) => await db.get('SELECT * FROM desk_shops() WHERE id=?', id(Number(key))) ?? fail('missing', 'Shop not found', 404);
/** The look this person has open in that shop, or nothing. */
const visitNow = (db, person, shopId) => db.get('SELECT * FROM support_visits WHERE person_id=? AND shop_id=? AND until>now() ORDER BY id DESC LIMIT 1', person.id, shopId);
/** What can be seen without looking inside: the account, tickets, and earlier looks. */
export async function deskShop({ db, person }, _, __, q) {
  const s = await shopRow(db, q.id), a = await db.get('SELECT * FROM support_accounts WHERE org_id=?', s.org_id), v = await visitNow(db, person, s.id);
  return { id: s.id, orgId: s.org_id, name: s.name, business: s.business, nation: s.nation, active: !!s.active, madeAt: s.created_at, shops: s.shops, lastSale: s.last_sale, week: s.sales_week, people: s.people, account: { plan: s.plan, pence: s.pence, standing: s.standing, renewsOn: s.renews_on, notes: open(db, a?.notes_enc) ?? '' }, visit: v ? { until: v.until, ticketId: v.ticket_id } : null,
    tickets: (await db.all('SELECT id,subject_enc,status,at,allow_fix FROM tickets WHERE shop_id=? ORDER BY id DESC LIMIT 30', s.id)).map(t => ({ id: t.id, status: t.status, at: t.at, subject: titleOf(db, t), ref: refOf(t), allowFix: t.allow_fix, open: !['solved', 'closed'].includes(t.status) })), visits: (await db.all('SELECT v.at,v.reason,v.ticket_id,p.name FROM support_visits v JOIN support_people p ON p.id=v.person_id WHERE v.shop_id=? ORDER BY v.id DESC LIMIT 20', s.id)).map(x => ({ at: x.at, name: x.name, reason: x.reason, ref: x.ticket_id && refOf({ id: x.ticket_id }) })) };
}
/** Start looking inside. It is written in the shop's own sealed records and on the ticket, before anything is shown. */
export async function startVisit({ db, person }, b) {
  const s = await shopRow(db, b.id), t = b.ticketId ? await db.get('SELECT * FROM tickets WHERE id=?', id(b.ticketId)) : null; if (t && (t.shop_id !== s.id || ['solved', 'closed'].includes(t.status))) fail('ticket', 'Choose an open ticket from this shop', 409);
  if (!t && person.role !== 'lead') fail('ticket', 'Open the shop from one of its tickets. Only a lead can look without one.', 403); const reason = t ? `Ticket ${refOf(t)}` : text(b.reason, 'Reason', { max: 200 });
  await db.as({ org: s.org_id, shop: s.id }, () => audit(db, s.id, null, 'support_looked', t ? refOf(t) : '', { until: C.visitMinutes })); await db.run('INSERT INTO support_visits (person_id,org_id,shop_id,ticket_id,reason,until) VALUES (?,?,?,?,?,?)', person.id, s.org_id, s.id, t?.id ?? null, reason, fromNow({ minutes: C.visitMinutes }));
  if (t) await addLine(db, t, { who: 'system', name: person.name, personId: person.id, kind: 'look', body: `${person.name.split(' ')[0]} from support looked inside the shop to help` }); await deskLog(db, person.id, 'shop_opened', { ticket: t?.id, shop: s.id, detail: reason }); return { ok: true };
}

/* ---- What support can see ---- */
const HOUR = 36e5;
/** How long ago, in plain words. */
const ago = at => { if (!at) return 'never'; const h = (Date.now() - Date.parse(at)) / HOUR; return h < 1 ? `${Math.max(1, Math.round(h * 60))} minutes ago` : h < 48 ? `${Math.round(h)} hours ago` : `${Math.round(h / 24)} days ago`; };
/** One finding: ok, warn or bad, what it is, and what to try. */
const found = (state, title, detail, tryThis = '') => ({ state, title, detail, tryThis });
/** Go through everything that usually goes wrong, so the likely cause is at the top. */
async function health(ctx) {
  const { db, shop } = ctx, s = await settings(db, shop.id), all = await getAll(ctx), sale = await db.get('SELECT MAX(created_at) AS at FROM sales'), week = fromNow({ days: -7 }), out = [];
  const print = await db.get(`SELECT COUNT(*) FILTER (WHERE status='failed') AS failed,COUNT(*) AS n FROM print_jobs WHERE expires_at>?`, week), cards = await db.get(`SELECT COUNT(*) FILTER (WHERE status='declined') AS declined,COUNT(*) FILTER (WHERE status IN ('unknown','pending') AND created_at<now()-interval '10 minutes') AS stuck,COUNT(*) FILTER (WHERE status='approved' AND sale_id IS NULL AND created_at<now()-interval '10 minutes') AS loose,COUNT(*) AS n FROM card_attempts WHERE created_at>?`, week);
  const mail = await db.all(`SELECT channel,COUNT(*) AS n,MAX(last_error) AS why FROM outbox WHERE status='failed' AND created_at>? GROUP BY channel`, week), odd = (await db.get(`SELECT COUNT(*) AS n FROM sales WHERE flags<>'' AND created_at>?`, week)).n, manual = (await db.get('SELECT COUNT(*) AS n FROM sale_lines l JOIN sales s ON s.id=l.sale_id WHERE l.product_id IS NULL AND l.manual_reason IS NOT NULL AND s.created_at>? AND NOT EXISTS (SELECT 1 FROM manual_fixes f WHERE f.line_id=l.id)', week)).n;
  const shifts = (await db.get(`SELECT COUNT(*) AS n FROM shifts WHERE closed_at IS NULL AND opened_at<now()-interval '24 hours'`)).n, blocked = (await db.get(`SELECT COUNT(*) AS n FROM security_events WHERE event IN ('sign_in_failed','pin_failed','code_failed','blocked') AND at>now()-interval '1 day' AND shop_id=?`, shop.id)).n, minus = (await db.get('SELECT COUNT(*) AS n FROM stock_levels WHERE qty<0')).n;
  out.push(sale?.at && Date.now() - Date.parse(sale.at) < C.quietShopDays * 24 * HOUR ? found('ok', 'Selling', `Last sale ${ago(sale.at)}`) : found('warn', 'No recent sales', `Last sale ${ago(sale?.at)}`, 'Ask whether the till opens and whether anybody can sign in.'));
  if (s.printer.mode === 'none') out.push(found('warn', 'No receipt printer', 'Not connected yet', 'Devices, step 3.')); else if (s.printer.mode !== 'till' && !all.agent.online) out.push(found('bad', 'Print helper is not running', `Last seen ${ago(all.agent.seenAt)}`, 'Start the print helper on the shop’s computer. If it says the token is wrong, make a new one in Set up.')); else out.push(found(print.failed ? 'warn' : 'ok', 'Printing', print.failed ? `${print.failed} of ${print.n} failed this week. ${all.lastJob?.error ?? ''}` : `${print.n} jobs this week, none failed`, print.failed ? 'Check paper, cable and power, then print a test page.' : ''));
  const pay = KINDS.payments.registry.get(s.payments.provider); out.push(found(pay.linked && !s.payments.live ? 'warn' : cards.stuck || cards.loose ? 'bad' : 'ok', `Card machine: ${pay.title}`, `${cards.n} card payments this week, ${cards.declined} declined${cards.stuck ? `, ${cards.stuck} unclear` : ''}${cards.loose ? `, ${cards.loose} approved with no sale` : ''}`, cards.stuck || cards.loose ? 'Compare these with the card company’s own list before anybody refunds.' : pay.linked && !s.payments.live ? 'It is in practice mode. No money is being taken.' : ''));
  for (const m of mail) out.push(found('bad', `${m.n} failed: ${{ email: 'emails', event: 'messages to another system', alert: 'text messages', shelf: 'shelf label updates', order: 'answers to a delivery app' }[m.channel]}`, String(m.why ?? '').slice(0, 160), 'Fix the cause, then press Send failed emails again.')); if (!mail.length) out.push(found('ok', 'Emails and messages', 'None failed this week'));
  if (odd) out.push(found('warn', 'Sales to check', `${odd} this week, mostly made without internet`, 'The owner can see each one in Records.')); if (manual) out.push(found('warn', 'Sold without a scan', `${manual} not matched to a product yet`, 'Fix in Manual sales. Profit and stock are wrong until then.')); if (minus) out.push(found('warn', 'Stock below nothing', `${minus} products`, 'A delivery was probably not booked in. Count them.')); if (shifts) out.push(found('warn', 'Shifts left open', `${shifts} open for more than a day`, 'Ask them to end the shift and count the drawer.')); if (blocked > 10) out.push(found('warn', 'Failed sign-ins', `${blocked} in the last day`, 'Ask whether it is them. If so, use Unlock.'));
  for (const c of (await safetyCheck({ ...ctx, mailOn: ctx.mailOn })).filter(x => !x.ok)) out.push(found('warn', `To do: ${c.text}`, 'From their own safety check', c.fix)); const order = { bad: 0, warn: 1, ok: 2 }; return { list: out.sort((a, b) => order[a.state] - order[b.state]) };
}
/** Sales: each day, and the latest ones. */
async function sales({ db, shop }) {
  const today = local(shop.timezone).date; return { days: await db.all(`SELECT local_date AS day,COUNT(*) FILTER (WHERE kind='sale') AS n,SUM(total) AS total,COUNT(*) FILTER (WHERE kind='refund') AS refunds FROM sales WHERE local_date>?::date-14 GROUP BY 1 ORDER BY 1 DESC`, today), ways: await db.all(`SELECT p.method,COUNT(*) AS n,SUM(p.amount) AS total FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.local_date>?::date-14 GROUP BY 1 ORDER BY 3 DESC`, today), last: await db.all(`SELECT s.id,s.created_at AS at,s.kind,s.total,s.vat,s.flags,s.offline,split_part(u.name,' ',1) AS by FROM sales s LEFT JOIN users u ON u.id=s.user_id ORDER BY s.created_at DESC LIMIT 60`) };
}
/** One sale, line by line. */
async function sale({ db }, q) { const s = await db.get(`SELECT s.id,s.created_at AS at,s.received_at AS arrived,s.kind,s.total,s.vat,s.flags,s.offline,s.age_check,s.refund_of,split_part(u.name,' ',1) AS by FROM sales s LEFT JOIN users u ON u.id=s.user_id WHERE s.id=?`, uuid(q.ref)) ?? fail('missing', 'Sale not found', 404); return { sale: s, lines: await db.all('SELECT name,qty,unit_price,line_total,vat_rate,grams,manual_reason FROM sale_lines WHERE sale_id=? ORDER BY id', s.id), pays: await db.all('SELECT method,amount FROM payments WHERE sale_id=?', s.id), cards: await db.all('SELECT status,amount,created_at AS at FROM card_attempts WHERE sale_id=?', s.id) }; }
/** Stock, with the same forgiving search the shop has. */
async function stock(ctx, q) { const list = await products(ctx), r = q.q ? find(q.q.slice(0, 60), list, { codes: p => p.codes }) : { items: list }; return { all: list.length, guessed: !!r.guessed, low: list.filter(p => p.low).length, list: r.items.slice(0, 100).map(p => ({ id: p.id, name: p.name, category: p.category, price: p.price, stock: p.stock, low: p.low, reorderAt: p.reorderAt, perDay: p.perDay, soldBy: p.soldBy, codes: p.codes, recalled: p.recalled })) }; }
/** Where one product's stock went. */
async function product(ctx, q) { const { db } = ctx, p = (await products(ctx)).find(x => x.id === Number(q.ref)) ?? fail('missing', 'Product not found', 404); return { product: { id: p.id, name: p.name, price: p.price, stock: p.stock, soldBy: p.soldBy, codes: p.codes, supplier: p.supplier }, moves: await db.all(`SELECT m.at,m.qty,m.reason,m.note,split_part(u.name,' ',1) AS by FROM stock_movements m LEFT JOIN users u ON u.id=m.user_id WHERE m.product_id=? ORDER BY m.id DESC LIMIT 60`, p.id), prices: await db.all(`SELECT at,detail FROM audit_log WHERE action='price_change' AND entity=? ORDER BY id DESC LIMIT 20`, String(p.id)) }; }
/** Who works there, without pay, full addresses or anything secret. */
async function people({ db }) { const open_ = new Map((await db.all('SELECT user_id,MAX(seen_at) AS at,COUNT(*) AS n FROM sessions WHERE expires_at>now() GROUP BY 1')).map(s => [s.user_id, s])); return { list: (await db.all('SELECT * FROM people ORDER BY active DESC,role DESC,name')).map(u => ({ id: u.id, name: u.name, role: u.role, active: !!u.active, email: masked(addressOf(db, u)), joined: !!u.password_hash, twoStep: !!u.totp_on, lang: u.lang ?? 'en', devices: open_.get(u.id)?.n ?? 0, seenAt: open_.get(u.id)?.at ?? null })) }; }
/** What is connected, and how the shop is set. Secrets are only shown as saved or not. */
async function setup(ctx) {
  const all = await getAll(ctx), s = await settings(ctx.db, ctx.shop.id), { shop } = ctx; return { shop: { hours: `${shop.alcohol_from} to ${shop.alcohol_to}`, nation: shop.nation, timezone: shop.timezone, vat: !!shop.vat_number }, links: all.integrations.map(i => ({ kind: i.kind, title: i.title, chosen: i.plugins.find(p => p.name === i.chosen)?.title ?? i.chosen, live: i.live, canTest: !!i.plugins.find(p => p.name === i.chosen)?.canTest, saved: (i.plugins.find(p => p.name === i.chosen)?.fields ?? []).filter(f => f.secret).map(f => ({ label: f.label, saved: !!f.saved })) })), printer: { mode: s.printer.mode, helper: all.agent.seenAt }, on: Object.entries({ loyalty: 'Points', gifts: 'Gift cards', tabs: 'Tabs', web: 'Order page', kiosk: 'Self-checkout' }).map(([k, title]) => ({ title, on: !!s[k].on })), keys: all.keys, devices: await ctx.db.all(`SELECT s.device,s.auth,s.created_at AS at,s.seen_at AS seen,split_part(u.name,' ',1) AS by FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.expires_at>now() ORDER BY s.seen_at DESC LIMIT 50`), deals: (await liveDeals(ctx.db, shop, local(shop.timezone).date)).length, checks: await checks(ctx).then(c => ({ done: c.done, all: c.items.length })) };
}
/** What happened lately, from the shop's own records and its sign-in list. */
async function activity({ db, shop }, q) { const day = q.day ? date(q.day, 'Day') : null; return { records: await db.all(`SELECT a.id,a.at,a.action,a.entity,CASE WHEN a.action ~ '^(staff|payslip|payroll|wages|hours|bill|accounts|person|privacy|customer)' THEN NULL ELSE a.detail END AS detail,split_part(u.name,' ',1) AS by FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.action<>'sale' AND (?::date IS NULL OR (a.at AT TIME ZONE ?)::date=?::date) ORDER BY a.id DESC LIMIT 150`, day, shop.timezone, day), signIns: await db.all(`SELECT e.at,e.event,e.device,split_part(u.name,' ',1) AS by FROM security_events e LEFT JOIN users u ON u.id=e.user_id WHERE e.shop_id=? ORDER BY e.id DESC LIMIT 60`, shop.id) }; }
/** Emails and messages: whether they went, never what they said or to whom. */
const messages = async ({ db }) => ({ list: await db.all(`SELECT id,created_at AS at,channel,CASE WHEN channel='email' THEN split_part(subject,':',1) ELSE subject END AS subject,status,attempts,last_error AS why FROM outbox WHERE subject<>'' ORDER BY id DESC LIMIT 80`), printing: await db.all('SELECT expires_at AS at,status,error AS why FROM print_jobs ORDER BY id DESC LIMIT 30') });
const PARTS = { health, sales, sale, stock, product, people, setup, activity, messages };
/** The shop as its own server code sees it, for one piece of work. */
const inside = (ctx, s, fn) => ctx.db.as({ org: s.org_id, shop: s.id }, async () => fn({ ...ctx, shop: await ctx.db.get('SELECT * FROM shops WHERE id=?', s.id), org: s.org_id, user: { id: null, name: 'Support', role: 'owner' }, person: null, level: 3, quiet: true }));
/** Show one part of a shop, while a look is open. */
export async function lookInside(ctx, _, __, q) { const { db, person } = ctx, s = await shopRow(db, q.id), part = oneOf(q.part, 'Part', Object.keys(PARTS)); if (!await visitNow(db, person, s.id)) fail('visit', 'Say why you are looking first', 403); return inside(ctx, s, c => PARTS[part](c, q)); }

/* ---- Putting things right ---- */
/** Somebody who works in the shop. */
const worker = async (db, key) => await db.get('SELECT * FROM people WHERE id=? AND active=1', id(key)) ?? fail('missing', 'Person not found', 404);
/** Clear the counters that stop somebody signing in. */
async function unlock(db, u) { const mail = addressOf(db, u), places = await db.all('SELECT DISTINCT ip FROM security_events WHERE user_id=? AND ip IS NOT NULL ORDER BY 1 LIMIT 50', u.id), keys = [`loginAccount:${mail}`, `reset:${mail}`, ...places.map(p => `login:${mail}|${p.ip}`), ...['confirm', 'code', 'pin', 'pinDay', 'helpPin'].map(k => `${k}:${u.id}`)]; return db.side('DELETE FROM throttles WHERE key=ANY(?) RETURNING 1', keys.map(sha)); }
/** Each thing support can do: whether the owner must have agreed, whether only a lead may, and what it does. It returns the words for the ticket. */
const FIXES = {
  mail: { do: async ({ db }) => `Sent ${(await db.get('SELECT mail_again() AS n')).n} failed emails and messages again` },
  test: { do: async (c, b) => { await testIntegration(c, { kind: b.kind }); return `Tested the connection to ${KINDS[b.kind].title.toLowerCase()}. It answered`; } },
  link: { do: async (c, b) => { const u = await worker(c.db, b.userId), mail = addressOf(c.db, u) ?? fail('no_email', 'This person has no email address', 409), fresh = !u.password_hash; await sendLink(c, { id: u.id, name: u.name, mail }, fresh ? 'invite' : 'reset', { shop: config.app.title, subject: fresh ? 'Choose your password' : 'Reset your password', lead: 'support sent you this link to choose a new password.', button: 'Choose a new password', note: 'This link works once. Support never sees your password, and will never ask for it.' }); return `Emailed ${u.name.split(' ')[0]} a link to choose a new password`; } },
  unlock: { do: async (c, b) => { const u = await worker(c.db, b.userId); await unlock(c.db, u); return `Unlocked sign-in for ${u.name.split(' ')[0]}`; } },
  signout: { do: async (c, b) => { const u = b.userId ? await worker(c.db, b.userId) : null; await (u ? c.db.run('DELETE FROM sessions WHERE user_id=?', u.id) : c.db.run('DELETE FROM sessions WHERE shop_id=?', c.shop.id)); return u ? `Signed ${u.name.split(' ')[0]} out of every device` : 'Signed everybody out of every device'; } },
  twostep: { lead: true, agreed: true, do: async (c, b) => { const u = await worker(c.db, b.userId); await c.db.run('UPDATE users SET totp_on=0,totp_secret=NULL,recovery=NULL WHERE id=?', u.id); await c.db.run('DELETE FROM sessions WHERE user_id=?', u.id); if (u.email_enc) await queueEmail(c.db, c.shop.id, addressOf(c.db, u), 'Two-step sign-in was turned off', `Hi ${u.name},\n\nSupport turned off two-step sign-in on your account because of a ticket. Sign in and turn it on again. If you did not ask for this, contact support now.`); return `Turned off two-step sign-in for ${u.name.split(' ')[0]}, who should turn it on again`; } },
  product: { agreed: true, do: async (c, b) => { const p = await c.db.get('SELECT p.*,COALESCE((SELECT qty FROM stock_levels l WHERE l.product_id=p.id),0) AS stock FROM products p WHERE p.id=?', id(b.productId)) ?? fail('missing', 'Product not found', 404), next = { id: p.id, was: { price: p.price, stock: p.stock } }, said = []; if (b.stock != null && b.stock !== p.stock) { next.stock = int(b.stock, 'Stock', { max: 100_000_000 }); said.push(`stock from ${p.stock} to ${next.stock}`); } if (b.price != null && b.price !== p.price) { next.price = int(b.price, 'Price', { min: 1, max: 10_000_000 }); said.push(`price from ${(p.price / 100).toFixed(2)} to ${(next.price / 100).toFixed(2)}`); } if (!said.length) fail('invalid', 'Nothing was changed'); await changeProducts(c, { items: [next] }); return `Changed ${p.name}: ${said.join(', and ')}`; } },
};
/** Put something right in a shop, for one ticket. It is written on the ticket, in the shop's records and in the desk's log. */
export async function fixShop(ctx, b) {
  const { db, person } = ctx, s = await shopRow(db, b.id), what = oneOf(b.do, 'Fix', Object.keys(FIXES)), f = FIXES[what], v = await visitNow(db, person, s.id) ?? fail('visit', 'Say why you are looking first', 403);
  const t = v.ticket_id && await db.get('SELECT * FROM tickets WHERE id=?', v.ticket_id); if (!t || ['solved', 'closed'].includes(t.status)) fail('ticket', 'Changes need an open ticket. Open the shop from its ticket.', 409); if (f.lead && person.role !== 'lead') fail('not_allowed', 'Only a lead can do this', 403); if (f.agreed && !t.allow_fix) fail('agree', 'The shop’s owner has not agreed to changes. They can switch it on in their ticket.', 409);
  const words = await inside(ctx, s, async c => { const said = await f.do(c, b); await audit(db, s.id, null, 'support_fixed', refOf(t), { what }); return said; });
  await addLine(db, t, { who: 'support', name: person.name, personId: person.id, kind: 'fix', body: words }); await db.run('UPDATE tickets SET changed_at=now() WHERE id=?', t.id); await deskLog(db, person.id, 'shop_fixed', { ticket: t.id, shop: s.id, detail: what }); return { ok: true, words };
}
/** What a business pays for, and notes about it. */
export async function saveAccount({ db, person }, b) {
  const s = await shopRow(db, b.id); await db.run('INSERT INTO support_accounts (org_id,plan,pence,standing,renews_on,notes_enc) VALUES (?,?,?,?,?,?) ON CONFLICT (org_id) DO UPDATE SET plan=EXCLUDED.plan,pence=EXCLUDED.pence,standing=EXCLUDED.standing,renews_on=EXCLUDED.renews_on,notes_enc=EXCLUDED.notes_enc,changed_at=now()', s.org_id, text(b.plan, 'Plan', { max: 60, optional: true }) ?? '', int(b.pence, 'Price', { max: 100_000_000 }), oneOf(b.standing, 'Standing', ['trial', 'paying', 'late', 'free', 'leaving']), b.renewsOn ? date(b.renewsOn, 'Renews on') : null, b.notes ? db.vault.lock(text(b.notes, 'Notes', { max: 4000 }), 'ticket') : null);
  await deskLog(db, person.id, 'account_changed', { shop: s.id, detail: b.standing }); return { ok: true };
}
/** Pause a business, or open it again. Tills stop, so it needs a lead, their password and a tick. */
export async function pauseShop({ db, person }, b) { await Guard.password(db, person, b.password); const s = await shopRow(db, b.id), on = flag(b.pause); if (on && !flag(b.sure)) fail('check', 'Tick the box. Every till in this business will stop.'); await db.get('SELECT desk_pause(?,?)', s.org_id, on); await deskLog(db, person.id, on ? 'shop_paused' : 'shop_opened_again', { shop: s.id, detail: text(b.reason, 'Reason', { max: 200 }) }); return { ok: true }; }
