// Undo for stock, deliveries, prices, offers, orders and shifts. Nothing is ever rubbed out: undoing adds a matching entry the other way, so the records still show both.
// Sales are undone with a refund instead, because the law wants every sale kept and a manager has to agree to give money back.
import { config } from '../shared/Config.js';
import { fromNow } from '../shared/Clock.js';
import { fail } from '../shared/errors.js';
import { id } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { permsOf } from './people.js';
import { queueEvent } from './notify.js';
import { moveStock } from './stock.js';
import { tell } from './notices.js';

/** Remember how to undo something. Returns its number, which the screen uses for its Undo button. */
export async function canUndo({ db, shop, user, quiet, kept }, kind, label, data) {
  if (kept) { for (const k of ['rows', 'moves', 'added']) (kept[k] ??= []).push(...data[k] ?? []); return null; } // part of something bigger, which is undone as one
  await db.run('DELETE FROM undoable WHERE at<?', fromNow({ hours: -config.undo.hours }));
  return quiet ? null : db.insert('INSERT INTO undoable (shop_id,user_id,kind,label,data) VALUES (?,?,?,?,?::jsonb)', shop.id, user.id, kind, label.slice(0, 160), JSON.stringify(data));
}
/** Add something to an undo that was just made. */
export const alsoUndo = (db, key, more) => key && db.run('UPDATE undoable SET data=data || ?::jsonb WHERE id=?', JSON.stringify(more), key);
/** Which columns of a table changed, as { column: [before, after] }. */
export const changesIn = (before, after) => Object.fromEntries(Object.keys(before).filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map(k => [k, [before[k], after[k]]]));

/** Say that something has moved on since, so undoing would spoil somebody else's work. */
const stale = what => fail('changed', `${what} has been changed again since. Change it by hand instead.`, 409);
/** The tables whose rows can be put back, and the columns that may change. */
const ROWS = { products: ['name', 'category_id', 'supplier_id', 'price', 'cost', 'floor_price', 'offer_qty', 'offer_price', 'case_size', 'safety_stock', 'key_item', 'quick_key', 'active', 'sold_by', 'container', 'containers', 'marked_price', 'daily', 'online'], deals: ['name', 'qty', 'price', 'product_ids', 'starts_on', 'ends_on', 'active'], suppliers: ['name', 'email', 'lead_days'], categories: ['name', 'vat_rate', 'rule'], batches: ['cleared'], purchase_orders: ['status'] };
/** Put rows back as they were, if nobody has touched those parts since. rows: [{ table, id, name, changes }] */
async function putBack(ctx, rows = []) {
  const { db, shop, user } = ctx;
  for (const r of rows) {
    const cols = Object.keys(r.changes).filter(c => ROWS[r.table]?.includes(c)); if (!cols.length) continue;
    const now = await db.get(`SELECT * FROM ${r.table} WHERE id=? FOR UPDATE`, r.id) ?? fail('missing', `${r.name} is no longer there`, 404);
    if (cols.some(c => JSON.stringify(now[c]) !== JSON.stringify(r.changes[c][1]))) stale(r.name);
    await db.run(`UPDATE ${r.table} SET ${cols.map(c => `${c}=?`).join(',')} WHERE id=?`, ...cols.map(c => r.changes[c][0]), r.id);
    if (r.table === 'products' && (r.changes.price || r.changes.cost)) await audit(db, shop.id, user.id, 'price_change', r.id, { from: now.price, to: r.changes.price?.[0] ?? now.price, costFrom: now.cost, costTo: r.changes.cost?.[0] ?? now.cost });
  }
}
/** What each kind needs: how senior you must be, which permission, and how it is put back. */
const KINDS = {
  stock: { rank: 1, perm: 'adjust', undo: undoStock }, delivery: { rank: 1, perm: 'deliver', undo: undoStock }, edit: { rank: 2, undo: undoStock }, batch: { rank: 1, undo: undoStock },
  shift: { rank: 2,
    /** Put a removed shift back on the rota. */
    async undo(ctx, { shift: s }) { if (Date.parse(s.ends_at) < Date.now()) fail('over', 'That shift is already over', 409); await ctx.db.run('INSERT INTO rota (shop_id,user_id,starts_at,ends_at,note) VALUES (?,?,?,?,?)', ctx.shop.id, s.user_id, s.starts_at, s.ends_at, s.note); await tell(ctx, s.user_id, 'shifts'); } },
};
/** Reverse stock movements, order lines and changed rows, in one go. */
async function undoStock(ctx, { moves = [], rows = [], order, orderRow, added = [] }) {
  const { db, shop, user } = ctx;
  await putBack(ctx, orderRow ? [...rows, orderRow] : rows);
  if (order) for (const l of order.lines) await db.run('UPDATE order_lines SET received=GREATEST(0,received-?) WHERE order_id=? AND product_id=?', l.qty, order.id, l.productId);
  if (added.length) { const sold = await db.get('SELECT p.name FROM sale_lines l JOIN products p ON p.id=l.product_id WHERE l.product_id=ANY(?) LIMIT 1', added); if (sold) fail('sold', `${sold.name} has been sold since, so it cannot be taken away`, 409); await db.run('UPDATE products SET active=0 WHERE id=ANY(?)', added); }
  for (const m of moves) await moveStock(db, shop.id, [{ productId: m.productId, qty: -m.qty }], m.reason, null, user.id, 'Undone'); // the same reason, so losses and deliveries add up to the truth
  if (moves.length) await queueEvent(ctx, 'stock.changed', { reason: 'undo', items: moves.map(m => ({ productId: m.productId, qty: -m.qty })) });
}
/** May this person undo this? You can undo your own work while you still have the permission. Managers can undo anybody's. */
const may = (c, u) => { const k = KINDS[u.kind]; return c.level >= k.rank && (c.level > 1 || (u.user_id === c.user.id && (!k.perm || permsOf(c.person)[k.perm]))); };
/** What can still be undone, newest first. */
export async function undoList(c) {
  const rows = await c.db.all('SELECT x.id,x.kind,x.label,x.at,x.user_id,u.name FROM undoable x JOIN users u ON u.id=x.user_id WHERE x.undone_at IS NULL AND x.at>? ORDER BY x.id DESC LIMIT 100', fromNow({ hours: -config.undo.hours }));
  return rows.filter(u => may(c, u)).map(({ user_id, kind, ...u }) => ({ ...u, mine: user_id === c.user.id }));
}
/** Undo one thing, once, however many times or on however many tills it is pressed. */
export async function undo(c, b, key) {
  const { db, shop, user } = c;
  return db.tx(async () => {
    const u = await db.get('SELECT * FROM undoable WHERE id=? AND at>? FOR UPDATE', id(Number(key)), fromNow({ hours: -config.undo.hours })) ?? fail('missing', 'That is too old to undo', 404);
    if (!may(c, u)) fail('not_allowed', 'Ask a manager to undo this', 403); if (u.undone_at) fail('done', 'That has already been undone', 409);
    await KINDS[u.kind].undo({ ...c, quiet: true }, u.data); await db.run('UPDATE undoable SET undone_at=now(),undone_by=? WHERE id=?', user.id, u.id);
    await audit(db, shop.id, user.id, 'undone', u.id, { what: u.label }); return { ok: true, label: u.label };
  });
}
