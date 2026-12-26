// Receipts and the cash drawer. The drawer plugs into the printer, and the printer opens it when told to.
import { gbp } from '../shared/Money.js';
import { now, fromNow } from '../shared/Clock.js';
import { config } from '../shared/Config.js';
import { amountText } from '../../shared/rules.js';
const ESC = '\x1b', GS = '\x1d';
// Printers keep the £ sign in different places. The test page prints all three so the owner can pick.
const PAGES = { cp858: [19, '\x9c'], cp437: [0, '\x9c'], cp1252: [16, '\xa3'] };

/** ESC p: send a pulse to drawer socket pin 2 (0) or pin 5 (1). Times are in 2 ms units. */
export const kickBytes = ({ pin = 0, pulse = 50 } = {}) => Buffer.from([0x1b, 0x70, pin, Math.round(pulse / 2), 0xfa]);

/** Text in the letters a receipt printer understands. */
function encode(s, pound) {
  const [page, sign] = PAGES[pound];
  const plain = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[‘’]/g, "'").replace(/[^\x00-\x7f£]/g, '?').replaceAll('£', sign);
  return Buffer.concat([Buffer.from([0x1b, 0x74, page]), Buffer.from(plain, 'latin1')]);
}
/** Names must not carry printer commands. */
const clean = s => String(s).replace(/[\x00-\x1f\x7f]/g, ' ');
/** The command that cuts the paper. */
const cut = p => (p.cut ? `${GS}V\x01` : '');

/** How each way of paying is written on a receipt. */
export const PAID = { cash: 'Cash', card: 'Card', card_unlinked: 'Card', gift: 'Gift card', tab: 'On a tab', app: 'Paid in the delivery app' };
/** A barcode that any scanner can read back, for letters and numbers. */
const barcode = code => { const body = `{B${code.replace(/[^A-Z0-9]/g, '')}`; return `${GS}h\x50${GS}w\x02${GS}k\x49${String.fromCharCode(body.length)}${body}`; };
/** A receipt or refund slip, ready for the printer. */
export function receiptBytes(shop, cfg, sale, lines, payments, { extras = [], points, codes = [] } = {}) {
  const W = cfg.printer.width;
  const row = (l, r) => clean(l).slice(0, W - r.length - 1).padEnd(W - r.length) + r + '\n';
  let s = `${ESC}a\x01${ESC}E\x01${clean(shop.name)}\n${ESC}E\x00`;
  if (cfg.receipt.header) s += clean(cfg.receipt.header) + '\n';
  if (shop.vat_number) s += `VAT No ${clean(shop.vat_number)}\n`;
  s += `${sale.kind === 'refund' ? 'REFUND\n' : ''}${sale.local_date} ${sale.id.slice(0, 8)}\n\n${ESC}a\x00`;
  for (const l of lines) { s += l.grams ? row(l.name, gbp(l.line_total + l.points_off)) + `  ${amountText(l.grams, 'weight')} at ${gbp(l.unit_price)} a kg\n` : row(`${l.qty} x ${l.name}`, gbp(l.line_total + (l.points_off ?? 0))); }
  for (const x of extras) s += row(x.name, gbp(x.amount));
  const off = lines.reduce((t, l) => t + (l.points_off ?? 0), 0); if (off) s += row('Points used', gbp(-off));
  s += '-'.repeat(W) + '\n' + row('TOTAL', gbp(sale.total + extras.reduce((t, x) => t + x.amount, 0))) + row('VAT included', gbp(sale.vat));
  for (const p of payments) { s += row(PAID[p.method], gbp(p.tendered ?? p.amount)); if (p.tendered > p.amount) s += row('Change', gbp(p.tendered - p.amount)); }
  if (points) s += `\nPoints earned: ${points.earned}\nPoints now: ${points.now}\n`;
  for (const g of codes) s += `\n${ESC}a\x01GIFT CARD  ${gbp(g.balance)}\n${barcode(g.code)}\n${g.code.replace(/(.{4})(?=.)/g, '$1 ')}\nUse by ${g.expiresOn}. Treat this like cash.\n`;
  s += `\n${ESC}a\x01${clean(cfg.receipt.footer)}\n\n\n\n${cut(cfg.printer)}`;
  return Buffer.concat([Buffer.from(`${ESC}@`), encode(s, cfg.printer.pound)]);
}
/** A page that shows whether the £ sign and paper width are right. */
export function testPage(shop, cfg) {
  const W = cfg.printer.width;
  return Buffer.concat([Buffer.from(`${ESC}@${clean(shop.name).replace(/[^\x20-\x7e]/g, '?')}\nPrinter test\n\n`),
    encode('A  £1.23\n', 'cp858'), encode('B  £1.23\n', 'cp437'), encode('C  £1.23\n', 'cp1252'),
    Buffer.from(`\nChoose the letter whose pound\nsign looks right.\n\nThis line should just fit:\n${'='.repeat(W - 1)}|\n\n\n\n${cut(cfg.printer)}`, 'latin1')]);
}

/** Queue a print and return its number. Jobs expire so a drawer never opens long after the sale. */
export async function queuePrint(db, shopId, data, kick) {
  const body = kick ? Buffer.concat([kick, data]) : data;
  if (!body.length) return null;
  await db.run(`UPDATE print_jobs SET status='expired', data=''::bytea WHERE status='queued' AND expires_at<?`, now());
  return await db.insert('INSERT INTO print_jobs (shop_id,data,kick,expires_at) VALUES (?,?,?,?)', shopId, body, kick ? 1 : 0, fromNow({ seconds: config.printing.jobSeconds }));
}
/** Print and/or open the drawer for a sale, following the shop's settings. */
export async function finishSale(db, shop, cfg, sale, lines, payments, { force = false, ...more } = {}) {
  if (cfg.printer.mode === 'none') return null;
  const open = !force && payments.some(p => p.method === 'cash' || cfg.drawer.openOnCard);
  const paper = force || more.codes?.length || cfg.receipt.print === 'always' ? receiptBytes(shop, cfg, sale, lines, payments, more) : Buffer.alloc(0);
  return await queuePrint(db, shop.id, paper, open ? kickBytes(cfg.drawer) : null);
}
