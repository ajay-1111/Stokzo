// Receipts by email. An address is used for that receipt and nothing else, and goes when the email queue is emptied.
import { fail } from '../shared/errors.js';
import { emailAddress } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { limit } from '../shared/Guard.js';
import { gbp } from '../shared/Money.js';
import { niceDay } from '../shared/Clock.js';
import { amountText } from '../../shared/rules.js';
import { queueEmail } from './notify.js';
import { PAID } from './hardware.js';
import { settings } from './settings.js';
import { saleDetail } from './sales.js';
import { emailOf } from './customers.js';

/** Queue a receipt for one sale. The same receipt to the same address goes once. */
export async function sendReceipt({ db, shop }, saleId, to, member = false) {
  const { sale, lines, extras, payments } = await saleDetail({ db }, saleId), cfg = (await settings(db, shop.id)).receipt, refund = sale.kind === 'refund', title = refund ? 'Your refund' : 'Your receipt', all = sale.total + extras.reduce((t, x) => t + x.amount, 0);
  const items = [...lines.map(l => [l.name, l.grams ? amountText(Math.abs(l.grams), 'weight') : `${Math.abs(l.qty)}`, gbp(l.line_total + l.points_off)]), ...extras.map(x => [x.name, '', gbp(x.amount)])], off = lines.reduce((t, l) => t + l.points_off, 0); if (off) items.push(['Points used', '', gbp(-off)]);
  const paid = payments.map(p => [PAID[p.method], '', gbp(p.amount)]), foot = [shop.vat_number && `VAT No ${shop.vat_number}`, `Receipt ${sale.id.slice(0, 8)}`, cfg.footer].filter(Boolean).join('. '), text = [...items, ['Total', '', gbp(all)], ['VAT included', '', gbp(sale.vat)], ...paid];
  await queueEmail(db, shop.id, to, `${title} from ${shop.name}`, `${shop.name}, ${niceDay(sale.local_date)}\n\n${text.map(r => r.filter(Boolean).join('  ')).join('\n')}\n\n${foot}`, `receipt:${sale.id}:${db.vault.fingerprint(to).slice(0, 16)}`,
    { pic: 'receipt', shop: shop.name, title: `${title}: ${gbp(all)}`, lead: `${niceDay(sale.local_date)}. Thank you for shopping at ${shop.name}.`, groups: [{ title: 'What you bought', items }, { title: 'Paid by', items: paid }], stats: [['Total', gbp(all)], ['VAT included', gbp(sale.vat)]], note: member ? foot : `${foot}. Your address was only used to send this receipt.` });
}
/** Somebody at the till types an address, or uses the one a loyalty customer gave. */
export async function emailReceipt(ctx, b, saleId) {
  const { db, shop, user, mailOn } = ctx; if (!(await settings(db, shop.id)).receipt.email) fail('off', 'Emailed receipts are switched off in this shop', 409); await limit(db, 'receipt', user.id);
  const sale = await db.get('SELECT customer_id FROM sales WHERE id=?', saleId) ?? fail('missing', 'Sale not found', 404), to = b.email ? emailAddress(b.email) : await emailOf(db, sale.customer_id) ?? fail('invalid', 'Type an email address');
  await sendReceipt(ctx, saleId, to, !b.email); await audit(db, shop.id, user.id, 'receipt_emailed', saleId); return { ok: true, waiting: mailOn === false };
}
