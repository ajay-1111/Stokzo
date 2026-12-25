// Where to look up a barcode the shop has never sold. To add a source, write an object with find() and register it below, or load it with PLUGINS.
import { Registry } from '../shared/Registry.js';
import { SafeHttp } from '../shared/SafeHttp.js';

/** Look inside an answer with a path such as "data.items.0.title". */
const pick = (o, path) => path.split('.').reduce((v, k) => (v != null && Object.hasOwn(Object(v), k) ? v[k] : undefined), o);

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
for (const p of [none, openFoodFacts, http]) catalogue.register(p);
