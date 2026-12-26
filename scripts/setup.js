// npm run demo                                      sample shop with sample sales
// npm run setup -- --shop "Your Shop" --name "You" --email you@example.com          prints a password
//   add --link to print a one-use link instead, which is safer where the output is kept in a log
import { parseArgs } from 'node:util';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Database } from '../src/shared/Database.js';
import { Vault } from '../src/shared/Vault.js';
import { Migrator } from '../src/shared/Migrator.js';
import { local, fromNow } from '../src/shared/Clock.js';
import { sha, token } from '../src/shared/tokens.js';
import { audit } from '../src/shared/AuditTrail.js';
import { saleHash } from '../src/modules/records.js';
import { createBusiness } from '../src/modules/business.js';
import { vatInside, weighTotal } from '../shared/rules.js';

/** Create a business, its first shop and its owner, with a password and PIN. */
export async function makeShop(db, { password, pin, ...who }) {
  const m = await createBusiness(db, who);
  await db.as({ org: m.orgId, shop: m.shopId }, async () => { await db.run('UPDATE users SET password_hash=?,pin_hash=? WHERE id=?', await db.vault.hash(password), await db.vault.hash(pin, 'pin'), m.ownerId); await audit(db, m.shopId, m.ownerId, 'business_created', m.orgId); });
  return m;
}
/** Insert many rows at once, a thousand at a time. */
async function many(db, table, cols, rows) { for (let i = 0; i < rows.length; i += 1000) { const part = rows.slice(i, i + 1000); await db.run(`INSERT INTO ${table} (${cols.join(',')}) VALUES ${part.map(() => `(${cols.map(() => '?').join(',')})`).join(',')}`, ...part.flat()); } }

/** A sample shop with four weeks of sales, for trying things out and for tests. */
export async function demo(db, { name = 'Corner Cellar (demo)', mail = 'demo.test', days = 28 } = {}) {
  const made = await makeShop(db, { shop: name, name: 'Priya Owner', email: `owner@${mail}`, password: 'demo-owner-1', pin: '1111' }), { shopId, orgId } = made;
  return db.as({ org: orgId, shop: shopId }, () => db.tx(async () => {
    const add = async (n, e, r, pw, pin, rate) => db.insert('INSERT INTO users (org_id,shop_id,name,email_hash,email_enc,role,password_hash,pin_hash,pay_rate) VALUES (?,?,?,?,?,?,?,?,?)', orgId, shopId, n, db.vault.fingerprint(`${e}@${mail}`), db.vault.lock(`${e}@${mail}`, 'email'), r, await db.vault.hash(pw), await db.vault.hash(pin, 'pin'), rate);
    const mgr = await add('Marcus Manager', 'manager', 'manager', 'demo-manager-1', '2222', 1450), staff = await add('Ella Evening', 'staff', 'staff', 'demo-staff-1', '3333', 1290), sup = [];
    for (const [n, d] of [['Demo Wholesale', 2], ['Demo Wine Merchant', 3]]) sup.push(await db.insert('INSERT INTO suppliers (shop_id,name,lead_days) VALUES (?,?,?)', shopId, n, d));
    // name, category, price, cost, code, stock left, daily sales, case, spare, quick, key, supplier, offer
    const P = [
    ['House lager 4 x 440ml', 1, 625, 380, '5000000000012', 64, 6, 6, 6, 1, 1, 0], ['Pale ale 500ml', 1, 250, 135, '5000000000029', 96, 8, 12, 12, 1, 0, 0, 4, 900],
    ['Dry cider 500ml', 1, 220, 118, '5000000000036', 11, 4, 12, 6, 1, 0, 0], ['Merlot 75cl', 2, 899, 540, '5000000000043', 38, 3, 6, 4, 1, 0, 1],
    ['Sauvignon blanc 75cl', 2, 949, 575, '5000000000050', 9, 3, 6, 4, 1, 1, 1], ['Prosecco 75cl', 2, 1099, 690, '5000000000067', 31, 2, 6, 4, 1, 0, 1],
    ['London gin 70cl', 3, 1850, 1240, '5000000000074', 14, 1, 6, 2, 1, 0, 0], ['Blended whisky 70cl', 3, 1799, 1215, '5000000000081', 3, 1, 6, 2, 0, 0, 0],
    ['Cola 500ml', 6, 185, 92, '5000000000098', 140, 9, 24, 12, 1, 0, 0], ['Tonic water 1L', 6, 210, 105, '5000000000104', 44, 3, 8, 4, 0, 0, 0],
    ['Ready salted crisps 150g', 7, 225, 128, '5000000000111', 52, 5, 12, 6, 1, 0, 0], ['Bag of ice 2kg', 9, 250, 95, '5000000000128', 8, 2, 10, 5, 1, 1, 0], ['Milk 1L', 8, 145, 98, '5000000000135', 40, 3, 12, 4, 1, 0, 0],
    ['Pick and mix', 7, 1200, 520, 'PLU00042', 6400, 2, 5000, 1000, 1, 0, 0, null, null, 'weight'],
  ];
    await db.run(`INSERT INTO settings (shop_id,key,value) VALUES (?,'payments','{"provider":"simulator"}')`, shopId); // practice card machine
    for (const [k, v] of [['loyalty', { on: true }], ['gifts', { on: true }], ['services', { on: ['lottery', 'scratchcards', 'prizes', 'topups', 'bills'], commission: { lottery: 500, scratchcards: 600 } }]]) await db.run('INSERT INTO settings (shop_id,key,value) VALUES (?,?,?)', shopId, k, JSON.stringify(v));
    const start = Date.now() - days * 864e5, items = [], sales = [], lines = [], pays = [], moves = [];
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const p of P) {
      const id = await db.insert('INSERT INTO products (shop_id,name,category_id,price,cost,case_size,safety_stock,quick_key,key_item,supplier_id,offer_qty,offer_price,sold_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', shopId, p[0], p[1], p[2], p[3], p[7], p[8], p[9], p[10], sup[p[11]], p[12] ?? null, p[13] ?? null, p[14] ?? 'each');
      await db.run('INSERT INTO barcodes (shop_id,code,product_id) VALUES (?,?,?)', shopId, p[4], id);
      items.push({ id, left: p[5], sold: 0, name: p[0], cat: p[1], price: p[2], cost: p[3], rate: p[6], vat: p[1] === 8 ? 0 : 20, weighed: p[14] === 'weight' });
    }
    for (let d = 0; d <= days; d++) for (const it of items) for (let n = Math.round(it.rate * (0.6 + rnd() * 0.8)); n > 0; n--) {
      const t = new Date(start + d * 864e5); t.setUTCHours(10 + Math.floor(12 * Math.sqrt(rnd())), Math.floor(rnd() * 60));
      if (t > new Date()) continue;
      const id = randomUUID(), at = t.toISOString(), l = local('Europe/London', t), grams = it.weighed ? 100 + Math.floor(rnd() * 20) * 10 : null, price = grams ? weighTotal(it.price, grams) : it.price, cost = grams ? weighTotal(it.cost, grams) : it.cost, vat = vatInside(price, it.vat);
      sales.push([id, shopId, rnd() > 0.4 ? staff : mgr, 'sale', price, vat, it.cat <= 3 ? 'Looks 25 or over' : null, at, at, l.date, l.hour]);
      lines.push([shopId, id, it.id, it.cat, it.name, 1, it.price, price, it.vat, vat, cost, grams]); pays.push([shopId, id, rnd() > 0.3 ? 'card_unlinked' : 'cash', price]); moves.push([shopId, it.id, -(grams ?? 1), 'sale', id, at]); it.sold += grams ?? 1;
    }
    for (const it of items) moves.push([shopId, it.id, it.left + it.sold, 'opening', null, new Date(start).toISOString()]);
    await many(db, 'sales', ['id', 'shop_id', 'user_id', 'kind', 'total', 'vat', 'age_check', 'created_at', 'received_at', 'local_date', 'local_hour'], sales);
    await many(db, 'sale_lines', ['shop_id', 'sale_id', 'product_id', 'category_id', 'name', 'qty', 'unit_price', 'line_total', 'vat_rate', 'vat', 'cost', 'grams'], lines);
    await many(db, 'payments', ['shop_id', 'sale_id', 'method', 'amount'], pays); await many(db, 'stock_movements', ['shop_id', 'product_id', 'qty', 'reason', 'ref', 'at'], moves);
    for (const s of sales) await audit(db, shopId, s[2], 'sale', s[0], { total: s[4], hash: await saleHash(db, s[0]) });
    for (let d = 9; d > 1; d -= 2) { const s = new Date(Date.now() - d * 864e5); s.setUTCHours(16, 0, 0, 0); await db.run('INSERT INTO time_entries (shop_id,user_id,started_at,ended_at,break_minutes,approved_by) VALUES (?,?,?,?,20,?)', shopId, staff, s.toISOString(), new Date(+s + 6 * 36e5).toISOString(), d > 4 ? made.ownerId : null); }
    return { ...made, mgr, staff, items };
  }));
}

/** More for the sample shop: bills, checks, a staff file, tabs, an order page, newspapers and things customers asked for. */
async function demoMore(db, { orgId, shopId, ownerId, mgr, staff, items }) {
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), find = name => items.find(i => i.name.startsWith(name));
  await db.as({ org: orgId, shop: shopId }, () => db.tx(async () => {
    for (const [k, v] of [['tabs', { on: true }], ['web', { on: true }], ['kiosk', { on: true }], ['cash', { balance: 640000, asOf: day(0), vatMonth: 0 }]]) await db.run('INSERT INTO settings (shop_id,key,value) VALUES (?,?,?)', shopId, k, JSON.stringify(v));
    await db.run('INSERT INTO shop_links (slug,org_id,shop_id) VALUES (?,?,?)', 'corner-cellar', orgId, shopId);
    await many(db, 'bills', ['shop_id', 'category', 'name', 'amount', 'vat', 'bill_date', 'due_on', 'paid_on', 'repeats', 'user_id'], [['rent', 'Shop rent', 120000, 0, -20, -6, day(-6), 'none'], ['rent', 'Shop rent', 120000, 0, 5, 24, null, 'monthly'], ['power', 'Electricity', 48250, 8042, -12, 9, null, 'monthly'], ['insurance', 'Shop insurance', 31000, 0, -30, -2, null, 'yearly']].map(([c, n, a, v, b, u, paid, r]) => [shopId, c, n, a, v, day(b), day(u), paid, r, ownerId]));
    for (const [name, phone, most, balance] of [['Tom Baker', '07700900111', 5000, 1840], ['Asha Verma', '07700900112', 3000, 0]]) { const id = await db.insert('INSERT INTO tabs (shop_id,name_enc,phone_enc,most,balance) VALUES (?,?,?,?,?)', shopId, db.vault.lock(name, 'tab'), db.vault.lock(phone, 'tab'), most, balance); if (balance) await db.run("INSERT INTO tab_moves (shop_id,tab_id,amount,reason,user_id) VALUES (?,?,?,'bought',?)", shopId, id, balance, mgr); }
    await many(db, 'staff_records', ['shop_id', 'user_id', 'kind', 'name', 'done_on', 'expires_on', 'added_by'], [[shopId, staff, 'training', 'Age checks', day(-350), day(12), ownerId], [shopId, mgr, 'right_to_work', 'British passport seen', day(-400), null, ownerId]]);
    for (const [n, k] of [['Cola', 'plastic'], ['Tonic', 'plastic'], ['Dry cider', 'glass']]) await db.run('UPDATE products SET container=? WHERE id=?', k, find(n).id);
    const paper = await db.insert('INSERT INTO products (shop_id,name,category_id,price,cost,case_size,safety_stock,daily,online) VALUES (?,?,?,?,?,1,0,1,0)', shopId, 'Daily Example', 9, 130, 104); await db.run("INSERT INTO stock_movements (shop_id,product_id,qty,reason,at) VALUES (?,?,20,'opening',now())", shopId, paper);
    await many(db, 'asks', ['shop_id', 'name', 'day', 'times'], [[shopId, 'oat milk', day(0), 4], [shopId, 'gluten free bread', day(-2), 2]]);
    const crisps = find('Ready salted'); await db.run('INSERT INTO batches (shop_id,product_id,qty,expires_on) VALUES (?,?,?,?)', shopId, crisps.id, 24, day(3));
  }));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values: a } = parseArgs({ options: { demo: { type: 'boolean' }, shop: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' }, link: { type: 'boolean' } } }), env = process.env;
  if (env.DATABASE_ADMIN_URL) await Migrator.migrate(env.DATABASE_ADMIN_URL);
  const db = new Database(env.DATABASE_URL, { vault: new Vault(Vault.loadKeys()) });
  if ((await db.all('SELECT * FROM all_shops()')).length) console.log('This database already has a shop; nothing was changed.');
  else if (a.demo) { const m = await demo(db); await demoMore(db, m); console.log(`Demo shop ready. Sign-ins:\n  owner@demo.test / demo-owner-1 (PIN 1111)\n  manager@demo.test / demo-manager-1 (PIN 2222)\n  staff@demo.test / demo-staff-1 (PIN 3333)\nPrint helper token: ${m.agent}`); }
  else if (!a.shop || !a.name || !a.email) { console.error('Use: npm run setup -- --shop "Your Shop" --name "Your Name" --email you@example.com'); process.exitCode = 1; }
  else if (a.link) {
    const m = await createBusiness(db, { shop: a.shop, name: a.name, email: a.email.toLowerCase() }), t = token();
    await db.as({ org: m.orgId, shop: m.shopId }, () => db.run('INSERT INTO user_tokens (token_hash,user_id,org_id,kind,expires_at) VALUES (?,?,?,?,?)', sha(t), m.ownerId, m.orgId, 'invite', fromNow({ hours: 24 })));
    console.log(`Shop created. Open this link within 24 hours to choose your password. It works once.\n  ${(env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/#set=${t}`);
  } else {
    const password = randomBytes(15).toString('base64url'), pin = String(randomInt(1e7, 1e8)), m = await makeShop(db, { ...a, email: a.email.toLowerCase(), password, pin });
    console.log(`Shop created. Save these now; they are not shown again.\n  Password: ${password}\n  PIN: ${pin}\n  Print helper token: ${m.agent}`);
  }
  await db.close();
}
