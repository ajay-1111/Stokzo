import { existsSync, readFileSync } from 'node:fs';

/**
 * All settings that are not a shop's own choice. Read once at start, from three places, each overriding the one before:
 * config/default.json, then config/local.json or the file named by CONFIG_FILE, then environment variables like STOKZO__stock__coverDays=10.
 */
export class Config {
  /** Load, merge and check every source. Throws a clear message if something is the wrong type. */
  static load(env = process.env, root = new URL('../../config/', import.meta.url)) {
    const read = f => JSON.parse(readFileSync(f, 'utf8'));
    let c = read(new URL('default.json', root));
    const local = env.CONFIG_FILE ?? new URL('local.json', root);
    if (existsSync(local)) c = Config.merge(c, read(local));
    for (const [k, v] of Object.entries(env)) if (k.startsWith('STOKZO__')) c = Config.merge(c, Config.nest(k.split('__').slice(1), Config.parse(v)));
    return Config.freeze(c);
  }
  /** Put one configuration on top of another. Unknown names and wrong types are refused, so a typing mistake cannot go unnoticed. */
  static merge(base, over, path = '') {
    const out = { ...base };
    for (const [k, v] of Object.entries(over)) {
      if (k === '//') continue;
      const at = path ? `${path}.${k}` : k, open = Config.OPEN.some(p => at.startsWith(p));
      if (!(k in base) && !open) throw new Error(`Unknown setting "${at}"`);
      const was = base[k];
      if (was !== undefined && (Array.isArray(was) !== Array.isArray(v) || typeof was !== typeof v)) throw new Error(`Setting "${at}" must be ${Array.isArray(was) ? 'a list' : `a ${typeof was}`}`);
      out[k] = was && typeof was === 'object' && !Array.isArray(was) ? Config.merge(was, v, at) : v;
    }
    return out;
  }
  /** Sections where new names may be added, such as another age rule. */
  static OPEN = ['digitalId.rules', 'age.rules.', 'age.multibuyBanned.', 'till.reasons.', 'security.limits.'];
  /** Turn ['stock','coverDays'], 10 into { stock: { coverDays: 10 } }. */
  static nest(keys, value) { return keys.reduceRight((v, k) => ({ [k]: v }), value); }
  /** Read an environment value as a number, true, false or JSON when it looks like one. */
  static parse(v) { try { return JSON.parse(v); } catch { return v; } }
  /** Make the result read-only all the way down. */
  static freeze(o) { for (const v of Object.values(o)) if (v && typeof v === 'object') Config.freeze(v); return Object.freeze(o); }
}
/** The configuration used by the whole server. */
export const config = Config.load();
