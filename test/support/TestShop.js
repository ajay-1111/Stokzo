import pg from 'pg';
import { randomUUID, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
process.env.STOKZO__security__checkBreachedPasswords ??= 'false'; // tests never call the internet
const { Database } = await import('../../src/shared/Database.js'), { Migrator } = await import('../../src/shared/Migrator.js'), { Vault } = await import('../../src/shared/Vault.js');
const { App } = await import('../../src/server/App.js'), { demo } = await import('../../scripts/setup.js'), { flushOutbox } = await import('../../src/modules/notify.js');

const ADMIN = process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://postgres@localhost:5432';
export const uuid = randomUUID;
/** Cash for a basket. */
export const cash = (amount, tendered) => [{ method: 'cash', amount, tendered }];
/** The quick age check. */
export const age = { method: 'looks25' };

/** A whole shop for one test file: its own PostgreSQL database, a running server, a demo shop, and people already signed in. */
export class TestShop {
  jar = {}; sent = []; logs = []; site = 'https://shop.example';
  /** Build everything. */
  static async open({ days = 28, port = 0, app = {} } = {}) {
    const t = new TestShop(); t.name = `t_${process.pid}_${randomBytes(4).toString('hex')}`;
    t.root = new pg.Client({ connectionString: `${ADMIN}/postgres` }); await t.root.connect(); await t.root.query(`CREATE DATABASE ${t.name}`);
    t.adminUrl = `${ADMIN}/${t.name}`; await Migrator.migrate(t.adminUrl);
    const u = new URL(t.adminUrl); u.username = 'stokzo_app'; u.password = process.env.TEST_APP_PASSWORD ?? ''; t.url = u.href;
    t.key = randomBytes(32); t.vault = new Vault([t.key], { cost: { N: 1024, r: 8, p: 1 } });
    t.db = new Database(t.url, { vault: t.vault, log: e => t.logs.push(e) }); t.admin = new pg.Client({ connectionString: t.adminUrl }); await t.admin.connect();
    t.d = await demo(t.db, { days }); t.fake = async () => { throw new Error('No outside calls in tests'); };
    await t.admin.query(`UPDATE shops SET alcohol_from='00:00', alcohol_to='00:00'`); // tests can run at any hour
    await t.admin.query(`INSERT INTO settings VALUES (${t.d.shopId},'printer','{"mode":"network","address":"192.168.1.50"}')`);
    t.app = new App({ db: t.db, appUrl: app.appUrl, http: (...a) => t.fake(...a), cardTiming: { waitMs: 200, pollMs: 10 }, log: e => t.logs.push(e), metricsToken: 'metrics-token', ...app });
    t.base = `http://localhost:${await t.app.listen(port, '127.0.0.1')}`.replace('localhost', '127.0.0.1');
    for (const w of ['owner', 'manager', 'staff']) await t.login(w);
    return t;
  }
  /** Sign a person in under their own name. */
  async login(who, body = {}) { const r = await this.call(who, '/api/login', { email: `${who}@demo.test`, password: `demo-${who}-1`, ...body }); if (r.status !== 200) throw new Error(`${who} could not sign in: ${r.error}`); return r; }
  /** Call the server as somebody. Arrays come back as { list }. */
  async call(who, path, body, { raw = false, headers = {} } = {}) {
    const r = await fetch(this.base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Cookie: this.jar[who] ?? '', ...headers }, body: body && JSON.stringify(body) });
    const c = r.headers.get('set-cookie'); if (c) this.jar[who] = c.split(';')[0];
    if (raw) return r;
    const j = await r.json(); return { status: r.status, ...(Array.isArray(j) ? { list: j } : j) };
  }
  /** Work directly with the database as the demo shop. */
  in(fn, shop = this.d.shopId, org = this.d.orgId) { return this.db.as({ org, shop }, fn); }
  /** Run SQL as the administrator, going around every protection, to check or damage things. */
  async sql(q, ...v) { return (await this.admin.query(q, v)).rows; }
  /** A demo product by the start of its name. */
  item(n) { return this.d.items.find(i => i.name.startsWith(n)); }
  /** How many of a product are in stock. */
  async stock(id) { return (await this.sql('SELECT qty FROM stock_levels WHERE product_id=$1', id))[0]?.qty ?? 0; }
  /** Sell something as a person, starting their shift if needed. */
  async sell(who, lines, more = {}) { await this.call(who, '/api/shift/open', { float: 0 }); const c = await this.call(who, '/api/sales/check', { lines, age }); return this.call(who, '/api/sales', { id: uuid(), lines, age, payments: cash(c.total), ...more }); }
  /** Send every waiting email and return the new ones. */
  async mail() { const n = this.sent.length; while (await flushOutbox(this.db, { send: async m => { this.sent.push(m); return 'sent'; }, appUrl: this.site })); return this.sent.slice(n); }
  /** A little web server that stands in for another company. `answer(req, body)` returns [status, object]. */
  static async partner(answer) { const got = [], s = createServer(async (q, r) => { let b = ''; for await (const p of q) b += p; got.push({ method: q.method, url: q.url, headers: q.headers, body: b }); const [status, v] = answer(q, b, got) ?? [200, {}]; r.writeHead(status, { 'Content-Type': 'application/json' }); r.end(typeof v === 'string' ? v : JSON.stringify(v)); }); await new Promise(r => s.listen(0, '127.0.0.1', r)); return { url: `http://127.0.0.1:${s.address().port}`, got, close: () => new Promise(r => { s.closeAllConnections(); s.close(r); }) }; }
  /** Take everything apart. */
  async close() { await this.app.close(); await this.db.close(); await this.admin.end(); await this.root.query(`DROP DATABASE ${this.name} WITH (FORCE)`); await this.root.end(); }
}
