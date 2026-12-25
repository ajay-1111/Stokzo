import { createCipheriv, createDecipheriv, createHmac, createHash, hkdfSync, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { config } from './Config.js';

/** Ways to store passwords. To add one, such as Argon2, give it a name here and choose it in config security.hashing.algorithm. Older ones keep working. */
export const HASHERS = {
  scrypt: { settings: c => [c.N, c.r, c.p], run: (key, salt, [N, r, p]) => new Promise((ok, no) => scrypt(key, salt, 32, { N, r, p, maxmem: 200 * N * r }, (e, h) => (e ? no(e) : ok(h)))) },
};

/** Encrypts personal details and stored secrets, and protects passwords. The master key lives outside the database, so a stolen database reveals none of them. */
export class Vault {
  #keys; #running = 0; #waiting = []; #cost;
  /** The first key is in use now; the rest only open older data. `cost` overrides the password settings, for tests. */
  constructor(masters, { cost } = {}) {
    this.#keys = masters.map(m => { const d = use => Buffer.from(hkdfSync('sha256', m, '', use, 32)); return { id: createHash('sha256').update(d('id')).digest('hex').slice(0, 8), enc: d('secrets'), mac: d('audit'), pepper: d('passwords'), find: d('lookup') }; });
    this.#cost = cost;
  }
  /** SECRET_KEY is in use now. SECRET_KEY_OLD holds earlier keys, separated by commas. */
  static loadKeys(env = process.env) {
    if (!env.SECRET_KEY) throw new Error('Set SECRET_KEY. Make one with: npm run key');
    return [env.SECRET_KEY, ...(env.SECRET_KEY_OLD ?? '').split(',').filter(Boolean)].map(k => { const b = Buffer.from(k, 'base64'); if (b.length !== 32) throw new Error('SECRET_KEY must be 32 bytes in base64'); return b; });
  }
  /** The short name of the key in use. */
  get keyId() { return this.#keys[0].id; }
  /** Find a key by its short name. */
  #key(id) { return this.#keys.find(k => k.id === id) ?? (() => { throw new Error('This was encrypted with a key that is not configured'); })(); }
  /** Encrypt some text. `label` ties it to its place, so it cannot be copied into another record. */
  lock(plain, label) {
    const k = this.#keys[0], iv = randomBytes(12), c = createCipheriv('aes-256-gcm', k.enc, iv).setAAD(Buffer.from(label)), data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
    return [k.id, ...[iv, c.getAuthTag(), data].map(b => b.toString('base64url'))].join('.');
  }
  /** Decrypt text made by lock(). Throws if it was changed or moved. */
  unlock(sealed, label) {
    const [kid, ...rest] = sealed.split('.'), [iv, tag, data] = rest.map(p => Buffer.from(p, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', this.#key(kid).enc, iv, { authTagLength: 16 }).setAAD(Buffer.from(label)).setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  }
  /** Keyed fingerprints, for finding an address without storing it readably. The first is current; the rest are from older keys. */
  fingerprints(v) { return this.#keys.map(k => createHmac('sha256', k.find).update(String(v).trim().toLowerCase()).digest('hex')); }
  /** The current fingerprint of an address. */
  fingerprint(v) { return this.fingerprints(v)[0]; }
  /** Seal a record in the permanent chain. */
  mac(parts) { return createHmac('sha256', this.#keys[0].mac).update(JSON.stringify(parts)).digest('hex'); }
  /** Check a seal, including ones made with an older key. */
  macOk(parts, mac) { return this.#keys.some(k => createHmac('sha256', k.mac).update(JSON.stringify(parts)).digest('hex') === mac); }
  /** The settings for a new password or PIN. */
  #settings(kind) { return this.#cost ?? config.security.hashing[kind]; }
  /** Mix in the secret key, then run the slow hash. Each one uses a lot of memory, so only a few run at once. */
  async #slow(name, secret, key, salt, settings) {
    if (this.#running >= config.security.hashing.atOnce) { if (this.#waiting.length > 200) throw Object.assign(new Error('Too many sign-ins at once'), { busy: true }); await new Promise(r => this.#waiting.push(r)); }
    this.#running++;
    try { return await HASHERS[name].run(createHmac('sha256', key.pepper).update(String(secret)).digest(), salt, settings); } finally { this.#running--; this.#waiting.shift()?.(); }
  }
  /** Turn a password or PIN into something safe to store. */
  async hash(secret, kind = 'password') {
    const name = config.security.hashing.algorithm, c = HASHERS[name].settings(this.#settings(kind)), salt = randomBytes(16), k = this.#keys[0];
    return [name, k.id, c.join(','), salt.toString('base64url'), (await this.#slow(name, secret, k, salt, c)).toString('base64url')].join('$');
  }
  /** Compare a password or PIN with what was stored. */
  async check(secret, stored) {
    const real = typeof secret === 'string' && secret !== '' && secret.length <= config.security.passwordMax, [name, kid, c, salt, hash] = stored.split('$');
    const got = await this.#slow(name, real ? secret : '', this.#key(kid), Buffer.from(salt, 'base64url'), c.split(',').map(Number));
    return timingSafeEqual(got, Buffer.from(hash, 'base64url')) && real;
  }
  /** True when a stored password uses an older key or settings, so it can be renewed at the next sign-in. */
  outdated(stored, kind = 'password') { const [name, kid, c] = stored.split('$'), n = config.security.hashing.algorithm; return name !== n || kid !== this.keyId || c !== HASHERS[n].settings(this.#settings(kind)).join(','); }
}
