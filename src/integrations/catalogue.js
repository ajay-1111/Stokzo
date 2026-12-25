// Where to look up a barcode the shop has never sold. To add a source, write an object with find() and register it below, or load it with PLUGINS.
import { config } from '../shared/Config.js';
import { validBarcode } from '../../shared/rules.js';
import { Registry } from '../shared/Registry.js';
import { pick } from './recipe.js';
import { SafeHttp } from '../shared/SafeHttp.js';

/** No lookup. New products are typed in or imported. */
const none = { name: 'none', title: 'No product lookup', about: 'Type new products in, or import a price file.', fields: [],
  /** Finds nothing. */
  async find() { return null; } };

/** Open Food Facts: free, public and written by volunteers, so names should be checked. */
const openFoodFacts = { name: 'openfoodfacts', title: 'Open Food Facts', about: 'Free and public. It knows many drinks and snacks. Names are written by volunteers, so check them. It has no prices.', fields: [],
  /** Look for a product name and size. */
  async find(code) {
    const r = await SafeHttp.json(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=product_name,brands,quantity`).catch(e => { if (e.status === 404) return null; throw e; });
    if (r?.status !== 1 || !r.product?.product_name) return null;
    return { name: [r.product.brands?.split(',')[0], r.product.product_name, r.product.quantity].filter(Boolean).join(' ').slice(0, 80) };
  } };

/** A barcode in one agreed shape, so 12 and 13 digit versions match. Null for a shop's own labels, which mean something different everywhere. */
const standard = code => (validBarcode(code) && !/^0{0,2}(2|0[24])\d{10,11}$/.test(code) ? code.padStart(14, '0') : null);
/** Save this business's names for some barcodes. */
const share = (db, org, pairs) => db.run('INSERT INTO shared_names (org_id,code,name) SELECT ?,x.code,min(x.name) FROM jsonb_to_recordset(?::jsonb) AS x(code text,name text) GROUP BY x.code ON CONFLICT (org_id,code) DO UPDATE SET name=excluded.name, at=now()', org, JSON.stringify(pairs.map(p => ({ code: standard(p.code), name: p.name })).filter(p => p.code)));
/** Stokzo's own list: files it may use, and names several different shops agree on. Prices are never shared. */
const stokzo = { name: 'stokzo', title: 'Stokzo shared list', about: 'Shops that choose this help each other. Your product names and barcodes are shared, never your prices, costs, sales or shop name. A name only appears once several businesses agree on it.', fields: [],
  /** Look in the shared list. */
  async find(code, o, { db }) { const key = standard(code), r = key && await db.get('SELECT * FROM catalogue_find(?,?)', [key], config.stock.sharedNamesNeeded); return r ? { name: r.name } : null; },
  /** Add this shop's name for a product, for the others. */
  learn: ({ db, org }, { name, codes }) => share(db, org, codes.map(c => ({ code: String(c), name }))),
  /** Add the names this shop already has, on the day it joins. */
  join: async ({ db, org }) => share(db, org, await db.all('SELECT b.code,p.name FROM barcodes b JOIN products p ON p.id=b.product_id WHERE p.active=1')),
  /** Take this business's names out again when it stops taking part. */
  leave: ({ db, org }) => db.run('DELETE FROM shared_names WHERE org_id=?', org) };

/** Any product or stock database with a web address. */
const http = { name: 'http', title: 'Another product database', about: 'Connect a wholesaler or product database that answers with JSON.',
  fields: [{ name: 'url', label: 'Address, with {code} where the barcode goes', type: 'url', pattern: '^https://.*\\{code\\}', hint: 'Start with https:// and include {code}' }, { name: 'header', label: 'Name of the key header', type: 'text', optional: true, pattern: '^[A-Za-z0-9-]{1,60}$', hint: 'For example Authorization' }, { name: 'key', label: 'Key', type: 'password', secret: true },
    { name: 'namePath', label: 'Where the name is in the answer', type: 'text', hint: 'For example data.title' }, { name: 'pricePath', label: 'Where the price is, in pence', type: 'text', optional: true }, { name: 'costPath', label: 'Where the cost is, in pence', type: 'text', optional: true }],
  /** Ask the database and read the parts the owner pointed to. */
  async find(code, o) {
    const r = await SafeHttp.json(o.url.replace('{code}', encodeURIComponent(code)), { headers: o.header && o.key ? { [o.header]: o.key } : {} }).catch(e => { if (e.status === 404) return null; throw e; });
    const name = r && pick(r, o.namePath), pence = p => { const v = p ? Number(pick(r, p)) : NaN; return Number.isInteger(v) && v >= 0 && v < 1e7 ? v : undefined; };
    return typeof name === 'string' && name.trim() ? { name: name.trim().slice(0, 80), price: pence(o.pricePath), cost: pence(o.costPath) } : null;
  } };

/** Every product source the app knows. */
export const catalogue = new Registry('Product lookup', ['find']);
for (const p of [none, stokzo, openFoodFacts, http]) catalogue.register(p);
