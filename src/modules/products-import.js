// Adds and updates many products at once from a wholesaler's price file, and looks up unknown barcodes.
import { canUndo } from './undo.js';
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { int, id, text, list } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { normaliseScan, validBarcode } from '../../shared/rules.js';
import { currentAs, findByBarcode, saveProduct } from './stock.js';
import { integration } from './settings.js';

/** Read one row, or say what is wrong with it. */
function readRow(r, n) {
  try { return { n, code: normaliseScan(text(r.code, 'Barcode', { max: 60 })), name: text(r.name, 'Name', { max: 80 }), cost: r.cost == null ? null : int(r.cost, 'Cost', { max: 10_000_000 }), price: r.price == null ? null : int(r.price, 'Price', { max: 10_000_000 }), caseSize: r.caseSize == null ? null : int(r.caseSize, 'Case size', { min: 1, max: 999 }) }; }
  catch (e) { return { n, problem: e.message }; }
}
/** Check a file and say what would change. Nothing is saved until `apply` is true, and then it is all or nothing. Prices already set by the shop only change when `prices` is true. */
export async function importProducts(ctx, b) {
  const { db, shop, user } = ctx;
  const rows = list(b.rows, 'The file', { max: config.stock.importRows }).map((r, i) => readRow(r, i + 1)), problems = rows.filter(r => r.problem), seen = new Set(), add = [], change = [];
  const category = await db.get('SELECT id FROM categories WHERE id=?', id(b.categoryId)) ?? fail('invalid', 'Choose a category for new products');
  const supplier = b.supplierId ? await db.get('SELECT id FROM suppliers WHERE id=?', id(b.supplierId)) ?? fail('invalid', 'Supplier not found') : null;
  for (const r of rows.filter(x => !x.problem)) {
    if (/^\d{8,14}$/.test(r.code) && !validBarcode(r.code)) { problems.push({ n: r.n, problem: `Barcode ${r.code} has a wrong digit` }); continue; }
    if (seen.has(r.code)) { problems.push({ n: r.n, problem: `Barcode ${r.code} is in the file twice` }); continue; }
    seen.add(r.code);
    const have = await findByBarcode(db, r.code), p = have && await db.get('SELECT * FROM products WHERE id=?', have);
    if (!p) { if (r.price == null) problems.push({ n: r.n, problem: `${r.name} is new and needs a price` }); else add.push(r); }
    else if ((r.cost != null && r.cost !== p.cost) || (b.prices && r.price != null && r.price !== p.price) || (r.caseSize && r.caseSize !== p.case_size)) change.push({ ...r, p });
  }
  const summary = { add: add.length, change: change.length, same: rows.length - add.length - change.length - problems.length, problems: problems.slice(0, 50), problemCount: problems.length, examples: [...add.slice(0, 5).map(r => `New: ${r.name}`), ...change.slice(0, 5).map(r => `Change: ${r.p.name}`)] };
  if (!b.apply) return summary;
  const kept = {}, part = { ...ctx, kept }; let undo;
  await db.tx(async () => {
    for (const r of add) await saveProduct(part, { name: r.name, categoryId: category.id, supplierId: supplier?.id, price: r.price, cost: r.cost ?? 0, caseSize: r.caseSize ?? 1, codes: [r.code] });
    for (const { p, ...r } of change) await saveProduct(part, { ...currentAs(p), price: b.prices && r.price != null ? r.price : p.price, cost: r.cost ?? p.cost, caseSize: r.caseSize ?? p.case_size });
    await audit(db, shop.id, user.id, 'products_imported', '', { add: add.length, change: change.length }); undo = await canUndo(ctx, 'edit', `Price file: ${add.length} new, ${change.length} changed`, kept);
  });
  return { ...summary, saved: true, undo };
}
/** Ask the shop's chosen product database about a barcode. */
export async function lookupBarcode({ db, shop }, b) {
  const code = normaliseScan(text(b.code, 'Barcode', { max: 60 })), have = await findByBarcode(db, code);
  if (have) return { productId: have };
  const i = await integration(db, shop.id, 'catalogue');
  try { return { found: await i.plugin.find(code, i.options, { db }), source: i.plugin.title }; } catch { fail('lookup', 'The product database did not answer. Type the details in.', 409); }
}
