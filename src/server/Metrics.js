/** Simple counts for a monitoring system, in the format Prometheus reads. No shop or person can be told from them. */
export class Metrics {
  #counts = new Map(); #times = [5, 25, 100, 250, 1000, 5000]; #buckets = new Map(); #sum = 0; #n = 0; started = Date.now();
  /** Count one finished request. */
  request(status, ms) { const k = `${Math.floor(status / 100)}xx`; this.#counts.set(k, (this.#counts.get(k) ?? 0) + 1); this.#n++; this.#sum += ms; for (const t of this.#times) if (ms <= t) this.#buckets.set(t, (this.#buckets.get(t) ?? 0) + 1); }
  /** The page a monitoring system reads. */
  page({ db, live }) {
    return [...[...this.#counts].map(([k, v]) => `stokzo_requests_total{status="${k}"} ${v}`), ...this.#times.map(t => `stokzo_request_ms_bucket{le="${t}"} ${this.#buckets.get(t) ?? 0}`), `stokzo_request_ms_bucket{le="+Inf"} ${this.#n}`, `stokzo_request_ms_sum ${Math.round(this.#sum)}`, `stokzo_request_ms_count ${this.#n}`,
      `stokzo_db_connections{state="open"} ${db.total}`, `stokzo_db_connections{state="idle"} ${db.idle}`, `stokzo_db_connections{state="waiting"} ${db.waiting}`, `stokzo_live_screens ${live}`, `stokzo_uptime_seconds ${Math.round((Date.now() - this.started) / 1e3)}`, `stokzo_memory_bytes ${process.memoryUsage().rss}`, ''].join('\n');
  }
}
