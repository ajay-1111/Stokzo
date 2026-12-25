import { config } from '../shared/Config.js';
/** Keeps open dashboards up to date. A sale on any server reaches every screen, through the database. */
export class Live {
  #open = new Map(); #db; #stop;
  /** `db` is used to pass messages between servers. */
  constructor(db) { this.#db = db; }
  /** Start listening for changes. */
  async start() { this.#stop = await this.#db.listen('shop_changed', shop => { for (const r of this.#open.get(Number(shop)) ?? []) r.write('data: changed\n\n'); }); }
  /** Say that something changed in a shop. */
  changed(shop) { return this.#db.side(`SELECT pg_notify('shop_changed',?)`, String(shop)).catch(() => {}); }
  /** Keep one screen connected. `stillAllowed` is asked regularly, so signing out ends it. */
  add(shop, res, stillAllowed) {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }); res.write('retry: 3000\n\n');
    const set = this.#open.get(shop) ?? new Set(); this.#open.set(shop, set); set.add(res);
    const beat = setInterval(async () => { if (await stillAllowed().catch(() => true)) res.write(': still here\n\n'); else res.end(); }, config.server.liveHeartbeatMs);
    res.on('close', () => { clearInterval(beat); set.delete(res); if (!set.size) this.#open.delete(shop); });
  }
  /** How many screens are connected. */
  get count() { return [...this.#open.values()].reduce((t, s) => t + s.size, 0); }
  /** Stop listening and close every screen. */
  async stop() { for (const s of this.#open.values()) for (const r of s) r.end(); await this.#stop?.(); }
}
