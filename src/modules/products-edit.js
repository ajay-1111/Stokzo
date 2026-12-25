// Changing many products at once, where a price came from, and shelf labels.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { int, id, list } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { saveProduct, adjust, currentAs } from './stock.js';
import { canUndo } from './undo.js';
import { labelSheet } from './labels.js';

/** What may be changed from the big table, and the column each one is kept in. */
const FIELDS = { name: 'name', categoryId: 'category_id', supplierId: 'supplier_id', price: 'price', cost: 'cost', safety: 'safety_stock', caseSize: 'case_size' };
/**
 * Save changes to many products, all or nothing. items: [{ id, was: { price }, price, cost, stock, ... }].
 * `was` holds what the screen showed, so two people editing at once never undo each other's work without knowing.
 */
export async function changeProducts(ctx, b) {
  const { db, shop, user } = ctx, kept = {}, part = { ...ctx, kept }, items = list(b.items, 'Change something first', { max: config.stock.importRows });
  return db.tx(async () => {
    const keys = items.map(i => id(i.id)); if (new Set(keys).size !== keys.length) fail('invalid', 'A product is in the list twice');
    const now = new Map((await db.all('SELECT p.*,COALESCE((SELECT qty FROM stock_levels l WHERE l.product_id=p.id),0) AS stock FROM products p WHERE p.id=ANY(?) ORDER BY p.id FOR UPDATE OF p', keys)).map(p => [p.id, p]));
    for (const i of items) {
      const p = now.get(i.id) ?? fail('missing', 'Product not found', 404), next = Object.fromEntries(Object.keys(FIELDS).filter(k => i[k] !== undefined).map(k => [k, i[k]]));
      for (const [k, seen] of Object.entries(i.was ?? {})) if (FIELDS[k] && seen !== p[FIELDS[k]]) fail('changed', `Somebody else has just changed ${p.name}. Load the page again to see it.`, 409);
      try {
        if (Object.keys(next).length) await saveProduct(part, { ...currentAs(p), ...next });
        if (i.stock !== undefined && i.stock !== p.stock) { if (i.was?.stock !== undefined && i.was.stock !== p.stock) fail('changed', `${p.name} was sold or delivered while you were counting. Count it again.`, 409); await adjust(part, { productId: p.id, reason: 'count', qty: i.stock }); }
      } catch (e) { if (e.status && e.status < 500 && e.code !== 'changed') e.message = `${p.name}: ${e.message}`; throw e; }
    }
    await audit(db, shop.id, user.id, 'products_edited', '', { products: items.length }); return { saved: items.length, undo: await canUndo(ctx, 'edit', `Changes to ${items.length} product${items.length === 1 ? '' : 's'}`, kept) };
  });
}
/** Every price and cost a product has had, newest first, and who changed it. It comes from the sealed records, so it cannot be tidied up. */
export async function priceHistory({ db }, b, _, q) {
  const rows = await db.all(`SELECT a.at,a.action,a.detail,u.name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.action IN ('price_change','cost_change','product_added') AND a.entity=? ORDER BY a.id DESC LIMIT 100`, String(id(Number(q.id))));
  return rows.map(({ at, action, detail, name }) => { const d = JSON.parse(detail ?? '{}'); return { at, name, ...(action === 'cost_change' ? { costFrom: d.from, costTo: d.to } : action === 'product_added' ? { to: d.price } : d) }; });
}

/** A sheet of shelf labels as a PDF: the products asked for, or every one whose price is not on its label yet. */
export async function labels({ db, shop }, q) {
  const wanted = q.ids ? String(q.ids).split(',').map(x => id(Number(x))) : null, most = config.printing.labels.most;
  if (wanted && wanted.length > most) fail('invalid', `Print up to ${most} labels at a time`);
  const rows = await db.all(`SELECT p.id,p.name,p.sold_by,p.price,p.offer_qty,p.offer_price,c.rule,(SELECT MIN(code) FROM barcodes b WHERE b.product_id=p.id) AS code FROM products p JOIN categories c ON c.id=p.category_id WHERE p.active=1 AND ${wanted ? 'p.id=ANY(?)' : 'p.label_price IS DISTINCT FROM p.price AND ?::int IS NOT NULL'} ORDER BY p.name LIMIT ?`, wanted ?? 0, most);
  if (!rows.length) fail('empty', 'No labels are needed right now', 404);
  return labelSheet(rows, { shop, start: q.start ? int(Number(q.start), 'First label', { min: 1, max: config.printing.labels.columns * config.printing.labels.rows }) : 1 });
}
/** Say that new labels are on the shelf. Each one is noted at the price that was printed, so a change made since still asks for a new label. */
export async function labelsDone({ db, shop, user }, b) {
  const items = list(b.items, 'Choose the labels', { max: config.printing.labels.most });
  return db.tx(async () => {
    for (const i of items) await db.run('UPDATE products SET label_price=? WHERE id=?', int(i.price, 'Price'), id(i.id));
    await audit(db, shop.id, user.id, 'labels_done', '', { products: items.length }); return { ok: true };
  });
}
