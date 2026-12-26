import { config } from './Config.js';

/** Looks at Stokzo from outside, and tells somebody once when it is down and once when it is back. */
export class Watcher {
  #url; #tell; #ask; #fails = 0; #since = null; #told = false;
  /** `tell` gets { title, body }. `ask` can stand in for fetch in tests. */
  constructor({ url, tell, ask = fetch }) { this.#url = `${url.replace(/\/$/, '')}/api/status`; this.#tell = tell; this.#ask = ask; }
  /** One look. Returns { ok, why }. */
  async #see() {
    const start = Date.now(); try { const r = await this.#ask(this.#url, { headers: { 'User-Agent': 'stokzo-watch/1' }, signal: AbortSignal.timeout(config.watch.slowMs) }), s = await r.json().catch(() => null); if (r.ok && s?.ok) return { ok: true }; return { ok: false, why: s?.parts ? `${s.parts.filter(p => !p.ok).map(p => p.name).join(', ')} not working` : `It answered ${r.status}` }; }
    catch (e) { return { ok: false, why: Date.now() - start >= config.watch.slowMs ? 'It took too long to answer' : `It could not be reached (${e.cause?.code ?? e.message})` }; }
  }
  /** Look, and tell somebody if things changed. One bad answer is not enough, because the internet has hiccups. */
  async look() {
    const r = await this.#see(); if (r.ok) { if (this.#told) await this.#tell({ title: 'Stokzo is back', body: `It was down for about ${Math.max(1, Math.round((Date.now() - this.#since) / 6e4))} minutes.` }); this.#fails = 0; this.#since = null; this.#told = false; return r; }
    this.#since ??= Date.now(); this.#fails++; if (this.#fails >= config.watch.failsBefore && !this.#told) { this.#told = true; await this.#tell({ title: 'Stokzo is down', body: `${r.why}. It has failed ${this.#fails} times in a row since ${new Date(this.#since).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. Tills can still sell for cash.` }); } return r;
  }
}
