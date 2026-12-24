// npm run demo                                      sample shop with sample sales
// npm run setup -- --shop "Your Shop" --name "You" --email you@example.com
import { parseArgs } from 'node:util';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { openDb, hashSecret, sha, token, local } from '../src/core.js';
import { vatInside } from '../public/rules.js';

export function makeShop(db, { shop, name, email, password, pin }) {
  const agent = token();
  const shopId = Number(db.run('INSERT INTO shops (name,agent_token_hash) VALUES (?,?)', shop, sha(agent)).lastInsertRowid);
  const ownerId = Number(db.run(`INSERT INTO users (shop_id,name,email,role,password_hash,pin_hash,manual_limit) VALUES (?,?,?,'owner',?,?,100000)`, shopId, name, email, hashSecret(password), hashSecret(pin)).lastInsertRowid);
  return { shopId, ownerId, agent };
}

export function demo(db) {
  const made = makeShop(db, { shop: 'Corner Cellar (demo)', name: 'Priya Owner', email: 'owner@demo.test', password: 'demo-owner-1', pin: '1111' });
  const { shopId } = made;
  const add = (n, e, r, pw, pin, rate) => Number(db.run('INSERT INTO users (shop_id,name,email,role,password_hash,pin_hash,pay_rate) VALUES (?,?,?,?,?,?,?)', shopId, n, e, r, hashSecret(pw), hashSecret(pin), rate).lastInsertRowid);
  const mgr = add('Marcus Manager', 'manager@demo.test', 'manager', 'demo-manager-1', '2222', 1450);
  const staff = add('Ella Evening', 'staff@demo.test', 'staff', 'demo-staff-1', '3333', 1290);
  const sup = [['Demo Wholesale', 2], ['Demo Wine Merchant', 3]].map(([n, d]) => Number(db.run('INSERT INTO suppliers (shop_id,name,lead_days) VALUES (?,?,?)', shopId, n, d).lastInsertRowid));
  // name, category, price, cost, code, stock left, daily sales, case, spare, quick, key, supplier, offer
  const P = [
    ['House lager 4 x 440ml', 1, 625, 380, '5000000000012', 64, 6, 6, 6, 1, 1, 0], ['Pale ale 500ml', 1, 250, 135, '5000000000029', 96, 8, 12, 12, 1, 0, 0, 4, 900],
    ['Dry cider 500ml', 1, 220, 118, '5000000000036', 11, 4, 12, 6, 1, 0, 0], ['Merlot 75cl', 2, 899, 540, '5000000000043', 38, 3, 6, 4, 1, 0, 1],
    ['Sauvignon blanc 75cl', 2, 949, 575, '5000000000050', 9, 3, 6, 4, 1, 1, 1], ['Prosecco 75cl', 2, 1099, 690, '5000000000067', 31, 2, 6, 4, 1, 0, 1],
    ['London gin 70cl', 3, 1850, 1240, '5000000000074', 14, 1, 6, 2, 1, 0, 0], ['Blended whisky 70cl', 3, 1799, 1215, '5000000000081', 3, 1, 6, 2, 0, 0, 0],
    ['Cola 500ml', 6, 185, 92, '5000000000098', 140, 9, 24, 12, 1, 0, 0], ['Tonic water 1L', 6, 210, 105, '5000000000104', 44, 3, 8, 4, 0, 0, 0],
    ['Ready salted crisps 150g', 7, 225, 128, '5000000000111', 52, 5, 12, 6, 1, 0, 0], ['Bag of ice 2kg', 9, 250, 95, '5000000000128', 8, 2, 10, 5, 1, 1, 0], ['Milk 1L', 8, 145, 98, '5000000000135', 40, 3, 12, 4, 1, 0, 0],
  ];
  db.run(`INSERT INTO settings VALUES (?,'card','{"provider":"simulator"}')`, shopId); // practice card machine
  const DAYS = 28, start = Date.now() - DAYS * 864e5;
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const items = P.map(p => {
    const id = Number(db.run('INSERT INTO products (shop_id,name,category_id,price,cost,case_size,safety_stock,quick_key,key_item,supplier_id,offer_qty,offer_price) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', shopId, p[0], p[1], p[2], p[3], p[7], p[8], p[9], p[10], sup[p[11]], p[12] ?? null, p[13] ?? null).lastInsertRowid);
    db.run('INSERT INTO barcodes VALUES (?,?,?)', shopId, p[4], id);
    return { id, left: p[5], sold: 0, name: p[0], cat: p[1], price: p[2], cost: p[3], rate: p[6], vat: p[1] === 8 ? 0 : 20 };
  });
  for (let d = 0; d <= DAYS; d++) for (const it of items) for (let n = Math.round(it.rate * (0.6 + rnd() * 0.8)); n > 0; n--) {
    const t = new Date(start + d * 864e5); t.setUTCHours(10 + Math.floor(12 * Math.sqrt(rnd())), Math.floor(rnd() * 60));
    if (t > new Date()) continue;
    const id = randomUUID(), at = t.toISOString(), l = local('Europe/London', t), vat = vatInside(it.price, it.vat);
    db.run(`INSERT INTO sales (id,shop_id,user_id,kind,total,vat,age_check,created_at,received_at,local_date,local_hour) VALUES (?,?,?,'sale',?,?,?,?,?,?,?)`, id, shopId, rnd() > 0.4 ? staff : mgr, it.price, vat, it.cat <= 3 ? 'Looks 25 or over' : null, at, at, l.date, l.hour);
    db.run('INSERT INTO sale_lines (sale_id,product_id,category_id,name,qty,unit_price,line_total,vat_rate,vat,cost) VALUES (?,?,?,?,1,?,?,?,?,?)', id, it.id, it.cat, it.name, it.price, it.price, it.vat, vat, it.cost);
    db.run('INSERT INTO payments (sale_id,method,amount) VALUES (?,?,?)', id, rnd() > 0.3 ? 'card_unlinked' : 'cash', it.price);
    db.run(`INSERT INTO stock_movements (shop_id,product_id,qty,reason,ref,at) VALUES (?,?,-1,'sale',?,?)`, shopId, it.id, id, at);
    it.sold++;
  }
  for (const it of items) db.run(`INSERT INTO stock_movements (shop_id,product_id,qty,reason,at) VALUES (?,?,?,'opening',?)`, shopId, it.id, it.left + it.sold, new Date(start).toISOString());
  for (let d = 9; d > 1; d -= 2) { const s = new Date(Date.now() - d * 864e5); s.setUTCHours(16, 0, 0, 0); db.run('INSERT INTO time_entries (shop_id,user_id,started_at,ended_at,break_minutes,approved_by) VALUES (?,?,?,?,20,?)', shopId, staff, s.toISOString(), new Date(+s + 6 * 36e5).toISOString(), d > 4 ? made.ownerId : null); }
  return { ...made, mgr, staff, items };
}

if (process.argv[1]?.endsWith('setup.js')) {
  const { values: a } = parseArgs({ options: { demo: { type: 'boolean' }, shop: { type: 'string' }, name: { type: 'string' }, email: { type: 'string' } } });
  const path = process.env.DB_PATH ?? 'data/shop.db'; mkdirSync(dirname(path), { recursive: true });
  const db = openDb(path);
  if (db.get('SELECT 1 FROM shops')) console.log('A shop already exists in this database; nothing was changed.');
  else if (a.demo) { const m = db.tx(() => demo(db)); console.log(`Demo shop ready. Sign-ins:\n  owner@demo.test / demo-owner-1 (PIN 1111)\n  manager@demo.test / demo-manager-1 (PIN 2222)\n  staff@demo.test / demo-staff-1 (PIN 3333)\nPrint agent token: ${m.agent}`); }
  else {
    if (!a.shop || !a.name || !a.email) { console.error('Use: npm run setup -- --shop "Your Shop" --name "Your Name" --email you@example.com'); process.exit(1); }
    const password = randomBytes(12).toString('base64url'), pin = String(randomInt(1000, 1000000)).padStart(6, '0');
    const m = makeShop(db, { ...a, password, pin });
    console.log(`Shop created. Save these now; they are not shown again.\n  Password: ${password}\n  PIN: ${pin}\n  Print agent token: ${m.agent}`);
  }
  db.close();
}
