// "Pay me on Friday." A tab is what one customer owes the shop. Buying on a tab is a sale; paying it back is not.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { flag, id, int, text } from '../shared/Validator.js';
import { fromNow } from '../shared/Clock.js';
import { gbp } from '../shared/Money.js';
import { audit } from '../shared/AuditTrail.js';
import { limit } from '../shared/Guard.js';
import { settings } from './settings.js';

/** Unlock a name or number. */
const open = (db, v) => v && db.vault.unlock(v, 'tab');
/** One tab in the shape the screens use. */
const shape = (db, t) => ({ id: t.id, name: open(db, t.name_enc) ?? 'Closed tab', phone: open(db, t.phone_enc), most: t.most, balance: t.balance, active: !!t.active, lastAt: t.last_at, overdue: t.balance > 0 && t.last_at < fromNow({ days: -config.tabs.remindDays }) });
/** Every tab. Employees see only names and what is owed, to choose the right one at the till. */
export async function tabs({ db, shop, user }) {
  const list = (await db.all('SELECT * FROM tabs WHERE active=1 OR balance<>0 ORDER BY balance DESC,id')).map(t => shape(db, t)), on = (await settings(db, shop.id)).tabs;
  return { ...on, owed: list.reduce((t, x) => t + x.balance, 0), list: user.role === 'staff' ? list.filter(t => t.active).map(({ phone, ...t }) => t) : list };
}
/** Open a tab, or change one. */
export async function saveTab({ db, shop, user }, b) {
  const s = (await settings(db, shop.id)).tabs; if (!s.on) fail('off', 'Tabs are not switched on in this shop', 409); const v = [db.vault.lock(text(b.name, 'Name', { max: 80 }), 'tab'), b.phone ? db.vault.lock(text(b.phone, 'Phone', { max: 30 }), 'tab') : null, int(b.most ?? s.most, 'Most they can owe', { max: config.tabs.ceiling }), b.active === false ? 0 : 1]; let key = b.id == null ? null : id(b.id);
  if (key != null) { if (!await db.run('UPDATE tabs SET name_enc=?,phone_enc=?,most=?,active=?,last_at=CASE WHEN balance=0 THEN now() ELSE last_at END WHERE id=?', ...v, key)) fail('missing', 'Tab not found', 404); } else key = await db.insert('INSERT INTO tabs (name_enc,phone_enc,most,active,shop_id) VALUES (?,?,?,?,?)', ...v, shop.id);
  await audit(db, shop.id, user.id, b.id == null ? 'tab_opened' : 'tab_changed', key, { most: v[2], active: v[3] }); return { id: key };
}
/** Change what is owed and write down why. */
export async function moveTab({ db, shop, user }, tabId, amount, reason, saleId = null) {
  await db.run('UPDATE tabs SET balance=balance+?,last_at=now() WHERE id=?', amount, tabId); await db.run('INSERT INTO tab_moves (shop_id,tab_id,sale_id,amount,reason,user_id) VALUES (?,?,?,?,?,?)', shop.id, tabId, saleId, amount, reason, user.id);
}
/** Check that somebody may owe this much more, and hold their tab until the sale is saved. */
export async function holdTab({ db, shop }, tabId, amount) {
  if (!(await settings(db, shop.id)).tabs.on) fail('off', 'Tabs are not switched on in this shop', 409); const t = await db.get('SELECT * FROM tabs WHERE id=? AND active=1 FOR UPDATE', id(tabId)) ?? fail('tab', 'That tab is closed', 409);
  if (t.balance + amount > t.most) fail('tab', `That is over their limit. They owe ${gbp(t.balance)} and can owe up to ${gbp(t.most)}.`, 409); return t;
}
/** Is this a real payment towards a tab? Returns the words for the receipt. */
export async function checkTabPayment({ db }, tabId, amount) {
  const t = await db.get('SELECT * FROM tabs WHERE id=?', id(tabId)) ?? fail('tab', 'That tab was not found', 409); int(amount, 'Amount', { min: 1 }); if (amount > t.balance) fail('tab', `They only owe ${gbp(t.balance)}`, 409); return `Paid off a tab`;
}
/** Which tab paid for a sale, and whether this much can go back to it. */
export async function refundTab({ db }, originalId, amount) {
  const paid = await db.get(`SELECT tab_id, SUM(amount) t FROM payments WHERE sale_id=? AND method='tab' GROUP BY 1`, originalId) ?? fail('invalid', 'This sale was not put on a tab'), back = (await db.get(`SELECT COALESCE(-SUM(p.amount),0) t FROM payments p JOIN sales s ON s.id=p.sale_id WHERE s.refund_of=? AND p.method='tab'`, originalId)).t;
  if (amount > paid.t - back) fail('invalid', `Only ${gbp(paid.t - back)} of this sale was put on the tab`, 409); return paid.tab_id;
}
/** What has happened to one tab. */
export async function tabHistory({ db, user }, b, _, q) { await limit(db, 'tab', user.id); if (!await db.get('SELECT 1 FROM tabs WHERE id=?', id(Number(q.id)))) fail('missing', 'That tab was not found', 404); return db.all('SELECT m.at,m.amount,m.reason,u.name FROM tab_moves m LEFT JOIN users u ON u.id=m.user_id WHERE m.tab_id=? ORDER BY m.id DESC LIMIT ?', id(Number(q.id)), config.lists.most); }
/** Give up on money that will never be paid. */
export const writeOffTab = (ctx, b) => ctx.db.tx(async () => {
  const t = await ctx.db.get('SELECT * FROM tabs WHERE id=? FOR UPDATE', id(b.id)) ?? fail('missing', 'Tab not found', 404); if (!t.balance) fail('done', 'Nothing is owed', 409); if (!flag(b.sure)) fail('invalid', 'Tick the box to confirm');
  await moveTab(ctx, t.id, -t.balance, 'written_off'); await audit(ctx.db, ctx.shop.id, ctx.user.id, 'tab_written_off', t.id, { amount: t.balance }); return { ok: true };
});
