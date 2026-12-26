// Emails and events are saved first and sent afterwards, so a failure never affects a sale or a payslip.
import { config } from '../shared/Config.js';
import { now } from '../shared/Clock.js';
import { message } from './mail.js';
import { settings, integration } from './settings.js';
import { events } from '../integrations/events.js';
import { placeWholesale } from '../integrations/wholesale.js';

/** The label that ties encrypted queue entries to their place. */
const LABEL = 'outbox';
/** Queue an email. The address and contents are stored encrypted. `dedupe` stops the same email going out twice. */
export const queueEmail = (db, shopId, to, subject, body, dedupe = null, view = null) =>
  db.run(`INSERT INTO outbox (shop_id,channel,recipient,subject,body,dedupe_key,created_at,view) VALUES (?,'email',?,?,?,?,?,?) ON CONFLICT (dedupe_key) DO NOTHING`, shopId, db.vault.lock(to, LABEL), subject.replace(/[\r\n]+/g, ' ').slice(0, 200), db.vault.lock(body, LABEL), dedupe && `${shopId}:${dedupe}`, now(), view && db.vault.lock(JSON.stringify(view), LABEL));
/** Queue an event for another system, if the shop asked for that kind. */
export async function queueEvent({ db, shop }, event, data) {
  const s = (await settings(db, shop.id)).events;
  if (s.provider === 'none' || !s.values[event]) return;
  await db.run(`INSERT INTO outbox (shop_id,channel,recipient,subject,body,created_at) VALUES (?,'event','',?,?,?)`, shop.id, event, db.vault.lock(JSON.stringify(data), LABEL), now());
}
/** Put something in the queue for a plug-in. It is tried again if the other side is down. */
const queueFor = channel => ({ db, shop }, data, dedupe = null, subject = channel) => db.run('INSERT INTO outbox (shop_id,channel,recipient,subject,body,dedupe_key,created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (dedupe_key) DO NOTHING', shop.id, channel, '', subject, db.vault.lock(JSON.stringify(data), LABEL), dedupe && `${shop.id}:${channel}:${dedupe}`, now());
/** Text somebody who can help, tell shelf labels a price, answer a delivery app, or send an order to a wholesaler. */
export const queueAlert = queueFor('alert'), queueShelf = queueFor('shelf'), queueAnswer = queueFor('order'), queueBuy = queueFor('buy');
/** Deliver one queued entry that is not an email. */
async function deliverOne(db, m, data, http, appUrl) {
  if (m.channel === 'push') return (await import('./push.js')).sendPush(db, data, { appUrl }); // push.js needs this file too, so it is fetched when first used
  if (m.channel === 'buy') return placeWholesale(await (await import('./trips.js')).linkOf(db, data.supplierId) ?? (() => { throw new Error('That supplier is no longer connected'); })(), data.order);
  if (m.channel === 'event') { const i = await integration(db, m.shop_id, 'events'); return events.get(i.provider).send({ id: String(m.id), event: m.subject, data }, i.options); }
  if (m.channel === 'order') { const i = await integration(db, m.shop_id, data.app); return i.plugin.answer(data.remote, data.status, data.why ?? '', { ...i.options, http }); }
  const i = await integration(db, m.shop_id, m.channel === 'alert' ? 'alerts' : 'shelf'); return m.channel === 'alert' ? i.plugin.alert(data, { ...i.options, http }) : i.plugin.show(data, i.options);
}
/** An email address stored with a person. */
export const addressOf = (db, u) => (u.email_enc ? db.vault.unlock(u.email_enc, 'email') : null);

/** Send everything that is waiting. Several servers can do this together: each entry is taken once, and tried again later if it fails. */
export async function flushOutbox(db, { send, appUrl, http, log = () => {} }) {
  const c = config.email, open = v => v && db.vault.unlock(v, LABEL);
  const rows = await db.all('SELECT * FROM outbox_take(?,?)', c.batch, c.attempts);
  if (!rows.length) return 0;
  const orgs = new Map((await db.all('SELECT * FROM all_shops()')).map(s => [s.id, s.org_id]));
  for (const m of rows) {
    try {
      let result = 'sent';
      if (m.channel === 'email') result = await send(message({ recipient: open(m.recipient), subject: m.subject, body: open(m.body), view: open(m.view) }, { appUrl }));
      else { const work = () => deliverOne(db, m, JSON.parse(open(m.body)), http, appUrl); await (m.shop_id ? db.as({ org: orgs.get(m.shop_id), shop: m.shop_id }, work) : db.desk(work)); }
      await db.all('SELECT outbox_done(?,?,NULL,?,?)', m.id, result, c.attempts, c.retrySeconds);
    } catch (e) {
      log({ level: 'warn', event: 'send_failed', channel: m.channel, id: m.id, attempt: m.attempts, error: String(e.message).slice(0, 200) });
      await db.all('SELECT outbox_done(?,NULL,?,?,?)', m.id, String(e.message).slice(0, 300), c.attempts, c.retrySeconds);
    }
  }
  return rows.length;
}
