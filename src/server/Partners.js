import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { Validator } from '../shared/Validator.js';
import { sha } from '../shared/tokens.js';
import { limit } from '../shared/Guard.js';
import { settings } from '../modules/settings.js';
import { printDone, savePrinters } from '../modules/devices.js';
import { appOrder } from '../modules/weborders.js';
import { reading } from '../modules/sensors.js';
import { demandList, receive, adjust, findByBarcode } from '../modules/stock.js';

/** Programs that sign in with a key instead of a person: the print helper in the shop, and other systems through /api/v1. */
export class Partners {
  #db;
  /** Uses the same database rules as everyone else, so a key only ever sees its own shop. */
  constructor(db) { this.#db = db; }
  /** The key in the Authorization header. */
  #key(req) { return req.headers.authorization?.match(/^Bearer ([\w-]{20,100})$/)?.[1] ?? fail('signed_out', 'Send your key in the Authorization header', 401); }

  /** The print helper collects receipts here, so the server can live anywhere. A job is handed out once, so a drawer never opens twice. */
  async print(req, b) {
    const db = this.#db, s = await db.get('SELECT * FROM agent_shop(?)', sha(this.#key(req))) ?? fail('signed_out', 'Agent token is not right', 401);
    return db.as({ org: s.org_id, shop: s.id }, async () => {
      if (req.method === 'POST') { if (b.found) { await savePrinters(db, s.id, b.found); return { ok: true }; } return printDone({ db }, b.id, b); }
      const { printer } = await settings(db, s.id), find = !!(await db.get('SELECT 1 FROM shops WHERE id=? AND agent_find_at>now()-interval \'2 minutes\'', s.id));
      if (printer.mode === 'till') return { printer, jobs: [], find }; // each till prints its own
      const jobs = await db.all(`UPDATE print_jobs SET status='taken' WHERE id IN (SELECT id FROM print_jobs WHERE status='queued' AND expires_at>now() ORDER BY id LIMIT ? FOR UPDATE SKIP LOCKED) RETURNING id,data`, config.printing.jobsAtOnce);
      return { printer, find, jobs: jobs.sort((x, y) => x.id - y.id).map(j => ({ id: j.id, data: Buffer.from(j.data).toString('base64') })) };
    });
  }
  /** Requests from other systems, such as a stock database. See docs/integrations.md. */
  async handle(req, path, q, body, trace, changed) {
    const db = this.#db, k = await db.get('SELECT * FROM key_shop(?)', sha(this.#key(req))) ?? fail('signed_out', 'That key is not right', 401);
    await limit(db, 'apiKey', k.id); trace.shop = k.shop_id;
    const may = scope => k.scopes.split(' ').includes(scope) || fail('not_allowed', `This key cannot do that. It needs ${scope}.`, 403);
    return db.as({ org: k.org_id, shop: k.shop_id }, async () => {
      const shop = await db.get('SELECT * FROM shops WHERE id=?', k.shop_id), maker = await db.get('SELECT created_by FROM api_keys WHERE id=?', k.id), ctx = { db, shop, user: { id: maker.created_by, role: 'manager' } };
      const product = async l => ({ ...l, productId: Validator.id(l.productId) || await findByBarcode(db, String(l.code ?? '')) || fail('invalid', `Unknown product ${String(l.code ?? '').slice(0, 60)}`) });
      switch (`${req.method} ${path}`) {
        case 'GET /api/v1/products': { may('products:read'); const codes = await db.all('SELECT code,product_id FROM barcodes'); return { products: (await demandList(db, shop.id)).map(p => ({ id: p.id, name: p.name, category: p.category, soldBy: p.sold_by, price: p.price, cost: p.cost, stock: p.stock, reorderAt: p.reorderAt, suggest: p.suggest, codes: codes.filter(c => c.product_id === p.id).map(c => c.code) })) }; }
        case 'GET /api/v1/sales': { may('sales:read'); const from = Validator.date(q.get('from'), 'from'), to = Validator.date(q.get('to'), 'to'), after = q.get('after') ? Validator.uuid(q.get('after')) : null;
          const rows = await db.all(`SELECT s.id,s.kind,s.refund_of AS "refundOf",s.total,s.vat,s.created_at AS at,s.local_date AS date,(SELECT jsonb_agg(jsonb_build_object('productId',l.product_id,'name',l.name,'qty',l.qty,'grams',l.grams,'total',l.line_total,'vat',l.vat) ORDER BY l.id) FROM sale_lines l WHERE l.sale_id=s.id) AS lines,(SELECT jsonb_agg(jsonb_build_object('method',p.method,'amount',p.amount)) FROM payments p WHERE p.sale_id=s.id) AS payments FROM sales s WHERE s.local_date BETWEEN ? AND ? AND (?::uuid IS NULL OR s.id>?::uuid) ORDER BY s.id LIMIT 500`, from, to, after, after);
          return { sales: rows, next: rows.length === 500 ? rows.at(-1).id : null }; }
        case 'POST /api/v1/stock/deliveries': { may('stock:write'); const b = await body(), lines = []; for (const l of Validator.list(b.lines, 'lines')) lines.push(await product(l)); const r = await receive(ctx, { ...b, lines }); changed(shop.id); return r; }
        case 'POST /api/v1/stock/counts': { may('stock:write'); const b = await body(), out = []; await db.tx(async () => { for (const l of Validator.list(b.lines, 'lines')) out.push(await adjust(ctx, { ...await product(l), reason: 'count' })); }); changed(shop.id); return { counts: out }; }
        case 'POST /api/v1/orders': { may('orders:write'); const b = await body(), key = await appOrder(ctx, 'partner', { ref: Validator.text(b.reference, 'reference', { max: 60 }), remote: null, name: Validator.text(b.name, 'name', { max: 80 }), phone: Validator.text(b.phone, 'phone', { max: 30, optional: true }), note: Validator.text(b.note, 'note', { max: 300, optional: true }), accepted: false, total: Validator.int(b.total, 'total'), lines: Validator.list(b.lines, 'lines', { max: 100 }).map(l => ({ code: String(l.code ?? ''), name: Validator.text(l.name, 'name', { max: 80 }), qty: Validator.int(l.qty, 'qty', { min: 1, max: 999 }), price: Validator.int(l.price, 'price') })) }); changed(shop.id); return { id: key }; }
        case 'POST /api/v1/temperatures': { may('temperatures:write'); const b = await body(), out = []; for (const r of Validator.list(b.readings, 'readings', { max: 200 })) out.push(await reading(ctx, r)); changed(shop.id); return { readings: out }; }
        default: return fail('missing', 'Not found', 404);
      }
    });
  }
}
