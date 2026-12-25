import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from './Config.js';

/** Names of values that must never reach a log, wherever they appear. */
const PRIVATE = /pass|pin$|secret|token|key$|code|cookie|authorization|email|dob|phone|address$|recipient/i;
/** Patterns that look like private values inside a longer text. */
const HIDE = [[/[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}/gi, '[email]'], [/\b(?:sk|rk|stk|whsec)_[A-Za-z0-9_-]+/g, '[key]'], [/\bBearer\s+\S+/gi, 'Bearer [key]'], [/postgres(?:ql)?:\/\/\S+/gi, '[database address]'], [/\b(?:\d[ -]?){13,19}\b/g, '[number]'], [/#set=[\w-]+/g, '#set=[link]']];

/** One line of JSON for everything that happens, to the screen and, if LOG_DIR is set, to a daily file. Private values are removed first. */
export class Logger {
  #dir; #ready = Promise.resolve(); #day = ''; #quiet;
  /** `dir` is where files go. `quiet` turns off the screen, for tests. */
  constructor({ dir = null, quiet = false } = {}) { this.#dir = dir; this.#quiet = quiet; if (dir) this.#ready = mkdir(dir, { recursive: true, mode: 0o700 }); this.write = this.write.bind(this); }
  /** Remove anything private from a value. */
  static clean(v, name = '', depth = 0) {
    if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
    if (name && PRIVATE.test(name)) return '[hidden]';
    if (typeof v === 'string') return HIDE.reduce((s, [r, to]) => s.replace(r, to), v.replace(/[\r\n]+/g, ' | ')).slice(0, 2000);
    if (depth > 4) return '[more]';
    if (Array.isArray(v)) return v.slice(0, 20).map(x => Logger.clean(x, '', depth + 1));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Logger.clean(x, k, depth + 1)]));
  }
  /** Write one entry: { level, event, ...details }. Never throws, so logging can never break a sale. */
  write(entry) {
    const at = new Date().toISOString(), line = JSON.stringify({ at, level: 'info', ...Logger.clean(entry) });
    if (!this.#quiet) (entry.level === 'error' ? process.stderr : process.stdout).write(line + '\n');
    if (!this.#dir) return;
    const day = at.slice(0, 10); if (day !== this.#day) { this.#day = day; this.#ready = this.#ready.then(() => this.#tidy()).catch(() => {}); }
    this.#ready = this.#ready.then(() => appendFile(join(this.#dir, `app-${day}.log`), line + '\n', { mode: 0o600 })).catch(e => process.stderr.write(`Log could not be written: ${e.message}\n`));
  }
  /** Delete log files past their date. */
  async #tidy() {
    const oldest = new Date(Date.now() - config.retention.logDays * 864e5).toISOString().slice(0, 10);
    for (const f of await readdir(this.#dir)) if (/^app-\d{4}-\d{2}-\d{2}\.log$/.test(f) && f.slice(4, 14) < oldest) await unlink(join(this.#dir, f));
  }
  /** Wait until everything has been written. */
  flush() { return this.#ready; }
}
