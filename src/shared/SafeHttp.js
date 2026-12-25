import https from 'node:https';
import http from 'node:http';
import dns from 'node:dns';
import { BlockList, isIP } from 'node:net';
import { config } from './Config.js';

/** Addresses inside a private network. A shop's own settings must never be able to reach these through our server. */
const inside = new BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) inside.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) inside.addSubnet(a, n, 'ipv6');

/** Calls other companies' systems at an address a shop typed in, without letting that address be used to attack us. */
export class SafeHttp {
  /** True for any address that is not on the public internet. */
  static isPrivate(ip) { const v = isIP(ip); if (!v) return true; const m = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i); return m ? inside.check(m[1], 'ipv4') : /^::ffff:/i.test(ip) || inside.check(ip, v === 6 ? 'ipv6' : 'ipv4'); }
  /** Look a name up, and refuse it if any answer is private. The checked answer is the one connected to, so it cannot change in between. */
  static #lookup(host, o, done) {
    dns.lookup(host, { all: true }, (e, list) => {
      if (e) return done(e);
      if (!config.integrations.allowPrivateHosts && list.some(x => SafeHttp.isPrivate(x.address))) return done(Object.assign(new Error('That address is not on the public internet'), { code: 'PRIVATE' }));
      if (o.all) done(null, list); else done(null, list[0].address, list[0].family);
    });
  }
  /** Check the shape of an address without calling it. Returns null when it is fine. */
  static problem(url) {
    let u; try { u = new URL(url); } catch { return 'That is not a web address'; }
    if (u.protocol !== 'https:' && !config.integrations.allowPrivateHosts) return 'The address must start with https://';
    if (u.username || u.password) return 'Do not put a password in the address';
    if (isIP(u.hostname.replace(/^\[|\]$/g, '')) && SafeHttp.isPrivate(u.hostname.replace(/^\[|\]$/g, '')) && !config.integrations.allowPrivateHosts) return 'That address is not on the public internet';
    return null;
  }
  /** Send a request. Redirects are not followed, and slow or huge answers are cut off. Returns { status, headers, body }. */
  static request(url, { method = 'GET', headers = {}, body = null } = {}) {
    const bad = SafeHttp.problem(url); if (bad) return Promise.reject(new Error(bad));
    return new Promise((ok, no) => {
      const req = (url.startsWith('https:') ? https : http).request(url, { method, headers: { 'User-Agent': `${config.app.title}/1`, ...headers }, lookup: SafeHttp.#lookup, signal: AbortSignal.timeout(config.integrations.timeoutMs) }, res => {
        const parts = []; let size = 0;
        res.on('data', p => { size += p.length; if (size > config.integrations.maxResponseBytes) res.destroy(new Error('The answer was too large')); else parts.push(p); });
        res.on('error', no); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString('utf8') }));
      });
      req.on('error', no); req.end(body);
    });
  }
  /** Send and read JSON. Throws when the other side says no. */
  static async json(url, { method = 'GET', headers = {}, data } = {}) {
    const r = await SafeHttp.request(url, { method, headers: { Accept: 'application/json', ...(data ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: data ? JSON.stringify(data) : null });
    if (r.status < 200 || r.status > 299) throw Object.assign(new Error(`The other system answered ${r.status}`), { status: r.status });
    try { return r.body ? JSON.parse(r.body) : null; } catch { throw new Error('The other system did not answer with JSON'); }
  }
}
