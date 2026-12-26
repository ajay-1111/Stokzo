// Every query runs for one business and one shop, set by `db.as()`, and PostgreSQL enforces it.
import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config } from './Config.js';

const T = pg.types;
for (const t of [20, 1700]) T.setTypeParser(t, Number);          // counts and sums. Pence stay far inside the safe range.
T.setTypeParser(1082, v => v);                                   // dates stay as YYYY-MM-DD
T.setTypeParser(1184, v => new Date(v).toISOString());           // moments are ISO text, always UTC
const RETRY = new Set(['40001', '40P01']);                       // two people touched the same rows; safe to run again

/** The only way the app talks to PostgreSQL. Values are always sent apart from the SQL, so typed text can never become a command. */
export class Database {
  #here = new AsyncLocalStorage(); #texts = new Map(); #pool; #small; #log;
  /** `url` uses the limited app role. `vault` does the encryption. */
  constructor(url, { vault, log = () => {}, max = config.database.poolSize, name = config.app.name } = {}) {
    const c = config.database, base = { connectionString: url, connectionTimeoutMillis: 5000, statement_timeout: c.statementTimeoutMs };
    this.vault = vault; this.#log = log;
    this.#pool = new pg.Pool({ ...base, max, application_name: name, idleTimeoutMillis: 30000, idle_in_transaction_session_timeout: c.statementTimeoutMs + 5000, lock_timeout: c.lockTimeoutMs });
    // Counters and claims have their own connections, so they are saved even when the work around them is undone.
    this.#small = new pg.Pool({ ...base, max: c.sideConnections, application_name: `${name}-side` });
    for (const p of [this.#pool, this.#small]) p.on('error', e => log({ level: 'error', event: 'db_connection_lost', error: e.message }));
    // These are handed around on their own, so keep them tied to this object.
    for (const k of ['get', 'all', 'run', 'insert', 'tx', 'side', 'as', 'desk']) this[k] = this[k].bind(this);
  }
  /** Turn ? into $1, $2 and so on. */
  #convert(sql) { let s = this.#texts.get(sql); if (!s) { let i = 0; s = sql.replace(/\?/g, () => `$${++i}`); if (this.#texts.size > 2000) this.#texts.clear(); this.#texts.set(sql, s); } return s; }
  /** Point a connection at the current business and shop. A connection never keeps someone else's. */
  async #bind(c, { org = '', shop = '', support = '' } = {}) {
    const key = `${org}|${shop}|${support}`;
    if (c.scopeKey === key) return;
    c.scopeKey = null;
    await c.query({ name: 'bind', text: `SELECT set_config('app.org',$1,false), set_config('app.shop',$2,false), set_config('app.support',$3,false)`, values: [String(org), String(shop), support ? 'on' : ''] });
    c.scopeKey = key;
  }
  /** Use the transaction's connection if there is one, or borrow one for a single query. */
  async #using(fn) {
    const st = this.#here.getStore();
    if (st?.client) return fn(st.client);
    const c = await this.#pool.connect(); let bad;
    try { await this.#bind(c, st); return await fn(c); } catch (e) { if (!e.code || c.scopeKey === null) bad = e; throw e; } finally { c.release(bad); }
  }
  /** Run one query, and note it if it was slow. */
  async #query(sql, values) {
    const t = performance.now();
    try { return await this.#using(c => c.query(this.#convert(sql), values)); }
    finally { const ms = performance.now() - t; if (ms > config.database.slowQueryMs) this.#log({ level: 'warn', event: 'slow_query', ms: Math.round(ms), sql: sql.replace(/\s+/g, ' ').slice(0, 200) }); }
  }
  /** The first row, or undefined. */
  async get(sql, ...v) { return (await this.#query(sql, v)).rows[0]; }
  /** Every row. */
  async all(sql, ...v) { return (await this.#query(sql, v)).rows; }
  /** Change something. Returns how many rows changed. */
  async run(sql, ...v) { return (await this.#query(sql, v)).rowCount; }
  /** Add a row and return its new id. */
  async insert(sql, ...v) { return (await this.#query(`${sql} RETURNING id`, v)).rows[0].id; }
  /** Counters and claims only: saved straight away, whatever happens to the current transaction. */
  async side(sql, ...v) { return (await this.#small.query(this.#convert(sql), v)).rows; }
  /** Run something for one business and shop. */
  as({ org, shop }, fn) { return this.#here.run({ org, shop }, fn); }
  /** Run something for the support desk. It sees tickets and the desk's own tables, and no shop's records. */
  desk(fn) { return this.#here.run({ support: true }, fn); }
  /** The business and shop being worked for right now. */
  scope() { const s = this.#here.getStore(); return { org: s?.org, shop: s?.shop }; }
  /** Everything inside succeeds together or not at all. If two people collide it is run again. */
  async tx(fn) {
    const st = this.#here.getStore();
    if (st?.client) return fn();
    for (let n = 1; ; n++) {
      const c = await this.#pool.connect(); let bad;
      try {
        await this.#bind(c, st); await c.query('BEGIN');
        const r = await this.#here.run({ ...st, client: c }, fn);
        await c.query('COMMIT'); return r;
      } catch (e) {
        await c.query('ROLLBACK').catch(x => { bad = x; });
        if (!RETRY.has(e.code) || n >= config.database.retries) throw e;
        await new Promise(r => setTimeout(r, 15 * n + Math.random() * 40));
      } finally { c.release(bad); }
    }
  }
  /** Listen for messages from any server using this database. Reconnects by itself. Returns a function that stops. */
  async listen(channel, onMessage) {
    let client, stopped = false;
    const start = async () => {
      client = new pg.Client({ connectionString: this.#pool.options.connectionString, application_name: `${config.app.name}-listen`, keepAlive: true });
      client.on('error', () => {}); client.on('end', () => { if (!stopped) setTimeout(() => start().catch(() => {}), 2000).unref(); });
      client.on('notification', m => onMessage(m.payload));
      await client.connect(); await client.query(`LISTEN ${pg.escapeIdentifier(channel)}`);
    };
    await start();
    return async () => { stopped = true; await client.end().catch(() => {}); };
  }
  /** How busy the connections are, for monitoring. */
  stats() { return { total: this.#pool.totalCount, idle: this.#pool.idleCount, waiting: this.#pool.waitingCount }; }
  /** Close every connection. */
  close() { return Promise.all([this.#pool.end(), this.#small.end()]); }
}
