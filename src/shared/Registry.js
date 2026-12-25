import { fail } from './errors.js';
import { text, oneOf } from './Validator.js';

/**
 * A list of interchangeable plug-ins, such as card machines. A plug-in is one object:
 *   { name, title, about, fields: [{ name, label, type, secret, optional, pattern, hint, options }], ...its own methods }
 * The set-up screen draws its form from `fields`, and saves secret ones encrypted, so adding a plug-in needs no other change.
 */
export class Registry {
  #items = new Map();
  /** `kind` names the group, `methods` lists what every plug-in in it must be able to do. */
  constructor(kind, methods = []) { this.kind = kind; this.methods = methods; }
  /** Add a plug-in. One that is missing something is refused when the server starts, not when a customer is waiting. */
  register(plugin) {
    for (const m of this.methods) if (typeof plugin[m] !== 'function') throw new Error(`${this.kind} plug-in "${plugin.name}" has no ${m}()`);
    if (this.#items.has(plugin.name)) throw new Error(`${this.kind} plug-in "${plugin.name}" is registered twice`);
    this.#items.set(plugin.name, plugin); return this;
  }
  /** Get one by name. */
  get(name) { return this.#items.get(name) ?? fail('invalid', `Unknown ${this.kind} "${name}"`); }
  /** True when a plug-in exists. */
  has(name) { return this.#items.has(name); }
  /** What the set-up screen needs to know. Never includes code or values. */
  describe() { return [...this.#items.values()].map(({ name, title, about, fields = [], test }) => ({ name, title, about, fields, canTest: typeof test === 'function' })); }
  /** Check a filled-in form against a plug-in's fields, and split it into plain values and secrets. A blank secret means "keep the saved one". */
  check(name, values = {}) {
    const plain = {}, secret = {};
    for (const f of this.get(name).fields ?? []) {
      const v = values[f.name];
      if (f.type === 'checkbox') { plain[f.name] = v === true; continue; }
      if (f.type === 'select') { plain[f.name] = oneOf(v, f.label, f.options.map(o => o[0])); continue; }
      const t = text(v, f.label, { max: f.max ?? 500, optional: f.optional || f.secret });
      if (t && f.pattern && !new RegExp(f.pattern).test(t)) fail('invalid', f.hint ?? `${f.label} does not look right`);
      if (f.secret) { if (t) secret[f.name] = t; } else plain[f.name] = t ?? '';
    }
    return { plain, secret };
  }
}
