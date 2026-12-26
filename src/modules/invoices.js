// Checks a delivery against its invoice. The invoice can be a photo, a spreadsheet file or pasted text. The photo is read on this server, sent nowhere, and not kept.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { flag, id, int, list, oneOf, text } from '../shared/Validator.js';
import { gbp } from '../shared/Money.js';
import { audit } from '../shared/AuditTrail.js';
import { claim, limit } from '../shared/Guard.js';
import { barcodeForms, normaliseScan } from '../../shared/rules.js';
import { find } from '../../shared/search.js';
import { queueEmail } from './notify.js';
import { receive } from './stock.js';

const C = config.invoice, need = createRequire(import.meta.url);
/** Read the words in a photo. Loaded only when somebody needs it, because it is large. */
async function readPhoto(photo) {
  const bytes = Buffer.from(String(photo).replace(/^data:image\/\w+;base64,/, ''), 'base64'), jpg = bytes[0] === 0xff && bytes[1] === 0xd8, png = bytes.subarray(1, 4).toString() === 'PNG'; if (!jpg && !png) fail('invalid', 'Send a photo'); if (bytes.length > C.photoBytes) fail('too_big', 'That photo is too large', 413);
  const { createWorker } = await import('tesseract.js'), langPath = join(dirname(need.resolve(`@tesseract.js-data/${C.language}/package.json`)), '4.0.0_best_int'), worker = await createWorker(C.language, 1, { langPath, cacheMethod: 'none', gzip: true, errorHandler: () => {} }); let timer;
  try { await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }); return (await Promise.race([worker.recognize(bytes), new Promise((_, no) => { timer = setTimeout(() => no(new Error('slow')), C.seconds * 1000); })])).data.text; } catch { return fail('unread', 'That photo could not be read. Try again in better light, or paste the text.', 409); } finally { clearTimeout(timer); await worker.terminate(); }
}
/** Pence from "12.34", or null. */
const money = t => (/^£?\d{1,5}[.,]\d{2}$/.test(t) ? Math.round(Number(t.replace('£', '').replace(',', '.')) * 100) : null);
/** One line of an invoice as { code, name, qty, unit, total }, or null when it is not about a product. */
export function invoiceLine(line) {
  const parts = line.replace(/[|"]/g, ' ').trim().split(/\s+/), code = parts.find(p => /^\d{8,14}$/.test(p)) ?? null, amounts = parts.map(money).filter(m => m != null); if (!amounts.length || /\b(sub.?total|total|vat|balance|amount due|carriage|delivery charge|invoice|paid)\b/i.test(line)) return null;
  const whole = parts.map((p, i) => ({ i, n: /^\d{1,4}$/.test(p) ? Number(p) : 0 })).filter(x => x.n), words = parts.filter((p, i) => money(p) == null && p !== code && !(whole.some(w => w.i === i) && (i === 0 || i > parts.findLastIndex(x => /[a-z]{2}/i.test(x)))) && !/^\d{5,7}$/.test(p) && !/^\d+(\.\d+)?%$/.test(p)).join(' ').replace(/\s+[A-Z]$/, '').trim(); if (!/[a-z]{3}/i.test(words) && !code) return null;
  const total = amounts.at(-1); for (const w of [...whole].reverse()) for (const unit of amounts) if (Math.abs(unit * w.n - total) <= Math.max(1, w.n / 2)) return { code, name: words, qty: w.n, unit, total }; // the numbers agree with each other
  const qty = whole.at(-1)?.n ?? 1, unit = amounts.length > 1 ? amounts[0] : Math.round(total / qty); return { code, name: words, qty, unit, total, unsure: true };
}
/** Match what was read to products, and turn cases into single items. */
export async function readInvoice({ db, shop, user }, b) {
  await limit(db, 'invoice', user.id); let words = b.text; if (b.photo) { const r = await claim(db, `photo:${shop.id}`, C.seconds, () => readPhoto(b.photo)); words = r ? r.value : fail('busy', 'Another photo is being read. Try again in a moment.', 409); } words = text(words, 'The invoice', { max: 60000 });
  const products = await db.all('SELECT p.id,p.name,p.cost,p.case_size,p.sold_by,p.supplier_id FROM products p WHERE p.active=1'), codes = await db.all('SELECT code,product_id FROM barcodes'), lines = [];
  for (const l of words.split(/\r?\n/).slice(0, 600).map(x => invoiceLine(x.replace(/[,;\t](?=\S)(?!\d{2}\b)/g, ' '))).filter(Boolean)) {
    const forms = l.code && barcodeForms(normaliseScan(l.code)), exact = l.code && products.find(p => p.id === codes.find(c => forms.includes(c.code))?.product_id), near = exact ? null : find(l.name, products), p = exact ?? near?.items[0] ?? null;
    // An invoice may charge for a case. If the price fits a case better than one item, count the items inside.
    const byCase = p && p.case_size > 1 && p.sold_by === 'each' && p.cost > 0 && Math.abs(l.unit / p.case_size - p.cost) < Math.abs(l.unit - p.cost); const billed = byCase ? l.qty * p.case_size : l.qty, cost = byCase ? Math.round(l.unit / p.case_size) : l.unit;
    lines.push({ said: l.name || l.code, productId: p?.id ?? null, name: p?.name ?? null, guessed: !exact && !!near?.guessed, unsure: !!l.unsure, billed, cases: byCase ? l.qty : null, cost, was: p?.cost ?? null, dearer: p && p.cost > 0 && cost - p.cost >= C.priceSlack ? cost - p.cost : 0, soldBy: p?.sold_by ?? 'each' });
  }
  const from = lines.map(l => products.find(p => p.id === l.productId)?.supplier_id).filter(Boolean), supplierId = [...new Set(from)].sort((a, c) => from.filter(x => x === c).length - from.filter(x => x === a).length)[0] ?? null; return { lines, supplierId, words: b.photo ? words : undefined };
}
/** Book in what really arrived, and write a claim for what was short or dearer than before. */
export async function bookInvoice(ctx, b) {
  const { db, shop, user } = ctx, ref = text(b.reference, 'Invoice number', { max: 60, optional: true });
  return db.tx(async () => {
    const wrong = [], got = []; for (const l of list(b.lines, 'Add what was delivered')) {
      const p = await db.get('SELECT id,name,cost FROM products WHERE id=?', id(l.productId)) ?? fail('invalid', 'Choose a product for every line, or take the line out'), billed = int(l.billed, 'Charged for'), came = int(l.got, 'Arrived'), cost = int(l.cost, 'Cost each');
      if (came < billed) wrong.push({ name: p.name, why: 'missing', qty: billed - came, each: cost, amount: (billed - came) * cost }); if (flag(l.claimPrice) && cost > p.cost && came) wrong.push({ name: p.name, why: 'price', qty: came, each: cost - p.cost, amount: came * (cost - p.cost) }); if (came) got.push({ productId: p.id, qty: came, cost, expiresOn: l.expiresOn });
    }
    const done = got.length ? await receive(ctx, { supplierId: b.supplierId, reference: ref, lines: got }) : { warnings: [] }, amount = wrong.reduce((t, w) => t + w.amount, 0), supplier = b.supplierId ? await db.get('SELECT id FROM suppliers WHERE id=?', id(b.supplierId)) ?? fail('invalid', 'Supplier not found') : null; let claimId = null;
    if (amount) { claimId = await db.insert('INSERT INTO supplier_claims (shop_id,supplier_id,reference,lines,amount,user_id) VALUES (?,?,?,?::jsonb,?,?)', shop.id, supplier?.id ?? null, ref, JSON.stringify(wrong), amount, user.id); await audit(db, shop.id, user.id, 'claim_made', claimId, { amount }); }
    return { ...done, claimId, claim: amount };
  });
}
/** The letter to a supplier, in plain words. */
const letter = (shop, c) => `Hello,\n\nPlease refund ${gbp(c.amount)}${c.reference ? ` for delivery ${c.reference}` : ''} to ${shop.name}.\n\n${c.lines.map(l => (l.why === 'missing' ? `- ${l.name}: ${l.qty} charged for but not delivered, ${gbp(l.each)} each, ${gbp(l.amount)}` : `- ${l.name}: ${gbp(l.each)} more each than last time, ${l.qty} of them, ${gbp(l.amount)}`)).join('\n')}\n\nPlease reply to confirm the credit.\n\n${shop.name}`;
/** Claims, newest first, with the letter for each. */
export const claims = async ({ db, shop }) => (await db.all('SELECT c.*,s.name AS supplier,s.email FROM supplier_claims c LEFT JOIN suppliers s ON s.id=c.supplier_id ORDER BY c.id DESC LIMIT ?', config.lists.most)).map(c => ({ id: c.id, supplier: c.supplier, canEmail: !!c.email, reference: c.reference, lines: c.lines, amount: c.amount, status: c.status, at: c.at, letter: letter(shop, c) }));
/** Email a claim, or say what the supplier answered. */
export async function updateClaim({ db, shop, user }, b) {
  const status = oneOf(b.status, 'Status', ['sent', 'credited', 'refused', 'open']); return db.tx(async () => {
    const c = await db.get('SELECT c.*,s.email,s.name AS supplier FROM supplier_claims c LEFT JOIN suppliers s ON s.id=c.supplier_id WHERE c.id=? FOR UPDATE OF c', id(b.id)) ?? fail('missing', 'Claim not found', 404);
    if (flag(b.email)) { if (!c.email) fail('invalid', 'Add the supplier’s email first', 409); await queueEmail(db, shop.id, c.email, `Refund request from ${shop.name}${c.reference ? `, ${c.reference}` : ''}`, letter(shop, c), `claim:${c.id}`); }
    await db.run('UPDATE supplier_claims SET status=?,closed_at=CASE WHEN ? THEN now() END WHERE id=?', status, ['credited', 'refused'].includes(status), c.id); await audit(db, shop.id, user.id, `claim_${status}`, c.id, { amount: c.amount }); return { ok: true };
  });
}
