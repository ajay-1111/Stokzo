import { config } from '../shared/Config.js';
import { local } from '../shared/Clock.js';
import { Guard } from '../shared/Guard.js';
import { settings } from '../modules/settings.js';
import { morningList } from '../modules/stock.js';
import { dailySummary } from '../modules/reports.js';
import { flushOutbox, queueEmail, addressOf } from '../modules/notify.js';
import { sendNotices } from '../modules/notices.js';
import { sealOf } from '../modules/records.js';
import { careReminders } from '../modules/care.js';
import { deskJobs } from '../modules/desk.js';
import { sendYesterday } from '../modules/accounts.js';
import { quietSensors } from '../modules/sensors.js';
import { dailyPrices } from '../modules/trips.js';
import { heartbeat } from '../modules/launch.js';

/** Work that happens by itself: sending emails and events, morning emails, and deleting what is past its date. Safe to run on several servers. */
export class Jobs {
  #timers = []; #db; #send; #appUrl; #log; #busy = false; #running = new Set();
  /** `send` hands an email to the chosen provider. */
  constructor({ db, send, appUrl, log }) { this.#db = db; this.#send = send; this.#appUrl = appUrl; this.#log = log; }
  /** Begin, and repeat. */
  start() { this.#timers = [setInterval(() => this.#track(this.sendWaiting()), config.email.everyMs), setInterval(() => this.#track(this.everyMinute()), 60_000)]; this.#track(this.everyMinute()); }
  /** Remember work until it is done, so the server never closes the database under it. */
  #track(work) { this.#running.add(work); work.finally(() => this.#running.delete(work)); }
  /** The jobs that look for work once a minute. */
  async everyMinute() { await this.tellPeople().catch(e => this.#log({ level: 'error', event: 'notices_failed', reason: String(e.stack) })); await deskJobs(this.#db, this.#appUrl).catch(e => this.#log({ level: 'error', event: 'desk_failed', reason: String(e.stack) })); await this.daily(); await heartbeat(this.#db).catch(e => this.#log({ level: 'error', event: 'heartbeat_failed', reason: String(e.stack) })); }
  /** Send what is waiting, one batch at a time. */
  async sendWaiting() {
    if (this.#busy) return; this.#busy = true;
    try { while (await flushOutbox(this.#db, { send: this.#send, appUrl: this.#appUrl, log: this.#log }) === config.email.batch); }
    catch (e) { this.#log({ level: 'error', event: 'outbox_failed', reason: String(e.stack) }); } finally { this.#busy = false; }
  }
  /** Morning emails for each shop once its chosen hour has passed, and the daily clean-up. */
  async daily() {
    await Guard.claim(this.#db, 'daily-jobs', 600, async () => {
      for (const s of await this.#db.all('SELECT * FROM all_shops()')) await this.#db.as({ org: s.org_id, shop: s.id }, () => this.#morning(s.id)).catch(e => this.#log({ level: 'error', event: 'morning_failed', shop: s.id, reason: String(e.stack) }));
      await this.#tidy();
    }).catch(e => this.#log({ level: 'error', event: 'daily_failed', reason: String(e.stack) }));
  }
  /** Tell people about changed shifts, checked hours and answered holidays, and about sensors that went quiet. */
  async tellPeople() {
    for (const s of await this.#db.all('SELECT * FROM all_shops()')) await this.#db.as({ org: s.org_id, shop: s.id }, async () => { const shop = await this.#db.get('SELECT * FROM shops WHERE id=?', s.id); await sendNotices(this.#db, shop); await quietSensors({ db: this.#db, shop }); }).catch(e => this.#log({ level: 'error', event: 'notices_failed', shop: s.id, reason: String(e.stack) }));
  }
  /** One shop's morning emails. Each goes out once a day however often this runs. */
  async #morning(id) {
    const db = this.#db, shop = await db.get('SELECT * FROM shops WHERE id=?', id), cfg = await settings(db, id), at = local(shop.timezone); await dailyPrices({ db, shop }).catch(e => this.#log({ level: 'warn', event: 'prices_failed', shop: id, reason: String(e.message) }));
    if (at.hour < cfg.stock.alertHour || await db.get('SELECT 1 FROM outbox WHERE dedupe_key=?', `${id}:morning:${at.date}`)) return;
    await morningList(db, shop); await careReminders(db, shop); await sendYesterday({ db, shop }).catch(e => this.#log({ level: 'warn', event: 'accounts_failed', shop: id, reason: String(e.message) }));
    if (cfg.daily.summary) {
      const head = await db.get('SELECT seq,mac FROM audit_heads'), d = await dailySummary(db, shop, head?.mac && sealOf(head));
      for (const o of await db.all(`SELECT id,email_enc FROM people WHERE role='owner' AND active=1 AND email_enc IS NOT NULL`)) await queueEmail(db, id, addressOf(db, o), `Yesterday at ${shop.name}`, d.body, `daily:${at.date}:${o.id}`, d.view);
    }
    // A marker, so the work above is not repeated all day.
    await db.run(`INSERT INTO outbox (shop_id,recipient,subject,body,dedupe_key,status,created_at) VALUES (?,'','','',?,'sent',now()) ON CONFLICT DO NOTHING`, id, `${id}:morning:${at.date}`);
  }
  /** Delete what is past its date, once a day. */
  async #tidy() {
    const db = this.#db, today = new Date().toISOString().slice(0, 10), last = await db.get(`SELECT value FROM system_state WHERE key='last_tidy'`);
    if (last?.value === today) return;
    const r = config.retention, gone = (await db.get('SELECT retention(?::jsonb) AS r', JSON.stringify({ pay_years: r.payYears, sales_years: r.salesYears, security_days: r.securityDays, incident_months: r.incidentMonths }))).r; gone.customers = (await db.get('SELECT forget_customers(?) AS n', r.customerMonths)).n; gone.shoppers = (await db.get('SELECT forget_shoppers(?) AS n', r.shopperDays)).n; gone.tickets = (await db.get('SELECT forget_tickets(?) AS n', r.ticketMonths)).n; gone.readings = (await db.get('SELECT forget_small(?) AS n', r.sensorDays)).n;
    await db.run(`INSERT INTO system_state (key,value) VALUES ('last_tidy',?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, at=now()`, today);
    this.#log({ event: 'tidied', gone });
  }
  /** Stop repeating, and let work that has begun finish, for a few seconds at most. */
  async stop() { this.#timers.forEach(clearInterval); await Promise.race([Promise.allSettled(this.#running), new Promise(r => setTimeout(r, config.server.stopSeconds * 1000).unref())]); }
}
