import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { AppError, fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { sha } from '../shared/tokens.js';
import { securityEvent } from '../shared/AuditTrail.js';
import { limit } from '../shared/Guard.js';
import { StaticFiles } from './StaticFiles.js';
import { Live } from './Live.js';
import { Metrics } from './Metrics.js';
import { Partners } from './Partners.js';
import { Desk } from './Desk.js';
import { routes, NEEDS, RANK, STREAM } from './routes.js';
import { signIn, startSession, askReset, useLink, deviceName } from '../modules/account.js';
import { signUp } from '../modules/business.js';
import { permsOf } from '../modules/people.js';
import { devices } from '../modules/devices.js';
import { useAdvice } from '../modules/advice.js';
import { notice } from '../modules/privacy.js';
import { contact, helpFor, ticketLink } from '../modules/tickets.js';
import { appGone, appOrder, dropOrder, forPage, orderPage, orderState, placeOrder } from '../modules/weborders.js';
import { APPS } from '../integrations/delivery.js';
import { integration } from '../modules/settings.js';
import { joinScreen, watchScreen } from '../modules/screens.js';
import { reading } from '../modules/sensors.js';
import { planEvent } from '../modules/plans.js';
import { legalList, legalPage } from '../modules/legal.js';
import { status } from '../modules/launch.js';

/** Problems worth remembering in the security log. */
const SUSPICIOUS = new Set(['not_allowed', 'approval', 'locked', 'too_young', 'origin']);
/** Sent with every answer. */
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Permitted-Cross-Domain-Policies': 'none', 'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=(self), serial=(self), interest-cohort=()',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; manifest-src 'self'; worker-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

/** The web server. Every request passes through the same checks, in the same order, before any feature sees it. */
export class App {
  #db; #o; #static = new StaticFiles(); #rates = new Map(); #exact = new Map(); #patterns = []; #partners; #desk; #cookieName; #screenCookie;
  /** options: { db, appUrl, log, mailOn, http, cardTiming, metricsToken }. The last few exist so tests can stand in for the outside world. */
  constructor({ db, appUrl = `http://localhost:${config.server.port}`, log = () => {}, mailOn = false, http: outbound, cardTiming, metricsToken = '', jobsToken = '', runJobs = null, advice = {} }) {
    this.#db = db; this.#o = { appUrl, log, mailOn, http: outbound, cardTiming, metricsToken, jobsToken, runJobs, secure: appUrl.startsWith('https:'), origin: new URL(appUrl).origin };
    useAdvice({ ...advice, log });
    this.#cookieName = this.#o.secure ? '__Host-sid' : 'sid'; this.#screenCookie = this.#o.secure ? '__Host-screen' : 'screen';
    this.live = new Live(db); this.metrics = new Metrics(); this.#partners = new Partners(db); this.#desk = new Desk({ db, options: this.#o, send: (res, v) => this.#json(res, v) });
    for (const r of routes({ live: this.live, cookies: { set: (res, t) => this.#setCookie(res, t), clear: res => this.#setCookie(res, '', 0) } })) if (typeof r[1] === 'string') this.#exact.set(`${r[0]} ${r[1]}`, r); else this.#patterns.push(r);
    this.server = http.createServer({ maxHeaderSize: 16384 }, (req, res) => this.#receive(req, res));
    Object.assign(this.server, { requestTimeout: config.server.requestTimeoutMs, headersTimeout: config.server.headersTimeoutMs, keepAliveTimeout: 65000, maxRequestsPerSocket: 1000 });
  }
  /** Start answering. Port 0 picks a free one. */
  async listen(port = config.server.port, host = config.server.host) { await this.live.start(); await new Promise((ok, no) => this.server.once('error', no).listen(port, host, ok)); return this.server.address().port; }
  /** Stop taking new work, finish what is running, then close. */
  async close() { const done = new Promise(r => this.server.close(r)); await this.live.stop(); this.server.closeIdleConnections(); const t = setTimeout(() => this.server.closeAllConnections(), 5000); await done; clearTimeout(t); }

  /** The first stop for every request: give it a number, time it, log it, and turn any failure into a safe answer. */
  #receive(req, res) {
    const ip = (config.server.trustProxy && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;
    const trace = { id: randomUUID().slice(0, 13), ip, device: deviceName(req.headers['user-agent']) }, start = performance.now();
    res.setHeader('X-Request-Id', trace.id); for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    if (this.#o.secure) res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    res.on('close', () => {
      const ms = Math.round(performance.now() - start); if (trace.path === '/api/events') return;
      this.metrics.request(res.statusCode, ms);
      if (trace.path?.startsWith('/api/') && trace.path !== '/api/print-jobs' || trace.error) this.#o.log({ level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', event: 'request', id: trace.id, method: req.method, path: trace.path, status: res.statusCode, ms, shop: trace.shop, user: trace.user, ip, reason: trace.error });
    });
    this.#handle(req, res, trace).catch(e => this.#failed(e, req, res, trace));
  }
  /** Answer a failure. People see a plain message; details of a fault stay in the log under the same number. */
  #failed(e, req, res, trace) {
    if (e.busy) e = new AppError(503, 'busy', 'Very busy. Try again in a moment.');
    if (e.code === '22P02' || e.code === '22003' || e.code === '22021') e = new AppError(400, 'invalid', 'Something in that request is not valid');
    if (e.code === '23505') e = new AppError(409, 'exists', 'That already exists');
    const known = e instanceof AppError; trace.error = known ? e.code : String(e.stack);
    if (trace.c && known && SUSPICIOUS.has(e.code)) { const { org, shop, person } = trace.c; securityEvent(this.#db, { org, shop: shop.id, user: person.id, event: 'blocked', detail: `${e.code} ${trace.path}`, ip: trace.ip, device: trace.device }).catch(() => {}); }
    if (res.headersSent) return res.end();
    if (e.status === 429) res.setHeader('Retry-After', '60');
    if (e.status === 413) res.setHeader('Connection', 'close');
    this.#json(res, { error: known ? e.message : `Something went wrong. Ask for help and quote ${trace.id}.`, code: known ? e.code : 'server' }, known ? e.status : 500);
  }
  /** Send JSON. */
  #json(res, v, status = 200) { const b = Buffer.from(JSON.stringify(v ?? null)); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length }); res.end(b); }
  /** Set the one cookie. Scripts cannot read it, and other sites cannot use it. */
  #setCookie(res, value, age = config.security.session.hours * 3600, name = this.#cookieName) { res.setHeader('Set-Cookie', `${name}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${this.#o.secure ? '; Secure' : ''}`); }
  /** Read the cookie. */
  #cookie(req, name = this.#cookieName) { return req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(`${name}=`))?.slice(name.length + 1).match(/^[\w-]{40,50}$/)?.[0]; }
  /** Stop one address from flooding the server. */
  #meter(ip) {
    const minute = Math.floor(Date.now() / 6e4); if (this.#rates.minute !== minute) { this.#rates.clear(); this.#rates.minute = minute; }
    const n = (this.#rates.get(ip) ?? 0) + 1; this.#rates.set(ip, n); if (n > config.server.maxRequestsPerMinute) fail('locked', 'Too many requests. Wait a minute.', 429);
  }
  /** Another website must not be able to use a signed-in browser. */
  #sameSite(req) {
    if (req.method === 'GET' || req.method === 'HEAD') return;
    const { origin, 'sec-fetch-site': site } = req.headers;
    if ((origin && origin !== this.#o.origin && !(!this.#o.secure && origin === `http://${req.headers.host}`)) || (site && !['same-origin', 'none'].includes(site))) fail('origin', 'This request came from another website', 403);
  }
  /** Read everything that was sent, up to a size limit. */
  async #raw(req) {
    if (!req.headers['content-type']?.startsWith('application/json')) fail('invalid', 'Send JSON', 415);
    let size = 0; const parts = [];
    for await (const p of req) { size += p.length; if (size > config.server.bodyLimit) fail('too_big', 'Too much data', 413); parts.push(p); } return Buffer.concat(parts).toString();
  }
  /** Read a JSON object. */
  async #body(req) {
    if (req.method !== 'POST') return {};
    const words = await this.#raw(req); return this.#object(words);
  }
  /** Turn text into an object. */
  #object(words) {
    try { const v = JSON.parse(words || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* answered below */ }
    fail('invalid', 'That request could not be read');
  }

  /** Addresses for other machines: they need their own token, and look like a missing page without it. */
  #machine(req, token) { const want = Buffer.from(sha(token)), got = Buffer.from(sha(req.headers.authorization?.replace(/^Bearer /, '') ?? '')); if (!token || !timingSafeEqual(want, got)) fail('missing', 'Page not found', 404); }
  /** A temperature from a sensor. Many can only open an address, so the key is in the address and can do nothing else. */
  async #sensor(req, res, trace, key, q) {
    trace.path = '/api/hooks/temperature'; const db = this.#db, k = await db.get('SELECT * FROM key_shop(?)', sha(key)); if (!k || !k.scopes.split(' ').includes('temperatures:write')) fail('missing', 'Not found', 404); await limit(db, 'apiKey', k.id); trace.shop = k.shop_id;
    const b = req.method === 'POST' && req.headers['content-type']?.startsWith('application/json') ? this.#object(await this.#raw(req)) : {}, r = await db.as({ org: k.org_id, shop: k.shop_id }, async () => reading({ db, shop: await db.get('SELECT * FROM shops WHERE id=?', k.shop_id) }, { sensor: b.sensor ?? q.get('sensor'), value: b.value ?? b.temperature ?? q.get('value') ?? q.get('temp'), at: b.at ?? null })); this.live.changed(k.shop_id); return this.#json(res, r);
  }
  /** A message from a delivery app. The address holds a key for one shop, and the message must also be signed by the app. */
  async #appMessage(req, res, trace, app, key) {
    trace.path = `/api/hooks/${app}`; const db = this.#db, k = Object.hasOwn(APPS, app) && await db.get('SELECT * FROM key_shop(?)', sha(key)); if (!k || !k.scopes.split(' ').includes('orders:write')) fail('missing', 'Not found', 404); const body = await this.#raw(req); trace.shop = k.shop_id;
    const out = await db.as({ org: k.org_id, shop: k.shop_id }, async () => {
      const i = await integration(db, k.shop_id, app), shop = await db.get('SELECT * FROM shops WHERE id=?', k.shop_id), o = { ...i.options, http: this.#o.http }; if (i.provider === 'none' || !i.plugin.real(req.headers, body, o)) fail('signed_out', 'That message is not signed correctly', 401);
      const m = await i.plugin.read(this.#object(body), o); if (m.kind === 'gone') { await appGone({ db }, app, m.remote); return { ok: true }; } return m.kind === 'new' ? i.plugin.reply(await appOrder({ db, shop }, app, m.order)) : { ok: true };
    }); this.live.changed(k.shop_id); return this.#json(res, out);
  }
  /** The page where a shop's customers order ahead. Nobody signs in. */
  async #orderPage(req, res, trace, slug, rest, b) {
    const out = await forPage(this.#db, slug, trace.ip, async c => { trace.shop = c.shop.id; const key = rest?.match(/^\/orders\/([0-9a-f-]{36})(\/cancel)?$/); if (!rest && req.method === 'GET') return orderPage(c); if (rest === '/orders' && req.method === 'POST') return placeOrder(c, b, trace.ip); if (key && !key[2] && req.method === 'GET') return orderState(c, key[1]); if (key?.[2] && req.method === 'POST') return dropOrder(c, key[1]); return fail('missing', 'Not found', 404); });
    if (req.method === 'POST') this.live.changed(trace.shop); return this.#json(res, out);
  }
  /** Decide what a request is for. */
  async #handle(req, res, trace) {
    const url = new URL(req.url, 'http://x'), path = trace.path = url.pathname, { log, appUrl } = this.#o;
    if (!['GET', 'POST', 'HEAD'].includes(req.method)) fail('method', 'Not allowed', 405);
    if (path === '/healthz') return this.#json(res, { ok: true });
    if (path === '/readyz' || path === '/ready') { await this.#db.side('SELECT 1'); return this.#json(res, { ok: true }); }
    if (path === '/tasks') { this.#machine(req, this.#o.jobsToken); await this.#o.runJobs(); return this.#json(res, { ok: true }); }
    if (path === '/metrics') { this.#machine(req, this.#o.metricsToken); res.setHeader('Content-Type', 'text/plain; version=0.0.4'); return res.end(this.metrics.page({ db: this.#db.stats(), live: this.live.count })); }
    if (path !== '/api/print-jobs') this.#meter(trace.ip);
    if (!path.startsWith('/api/')) { if (req.method === 'POST' || !this.#static.send(req, res, path)) fail('missing', 'Page not found', 404); return; }
    res.setHeader('Cache-Control', 'no-store');
    if (path.startsWith('/api/v1/')) return this.#json(res, await this.#partners.handle(req, path, url.searchParams, () => this.#body(req), trace, shop => this.live.changed(shop)));
    const sensor = path.match(/^\/api\/hooks\/temperature\/([\w-]{20,100})$/); if (sensor) return this.#sensor(req, res, trace, sensor[1], url.searchParams);
    const hook = req.method === 'POST' && path.match(/^\/api\/hooks\/([a-z]{3,20})\/([\w-]{20,100})$/); if (hook) return this.#appMessage(req, res, trace, hook[1], hook[2]);
    if (path === '/api/plan-events' && req.method === 'POST') { const raw = await this.#raw(req); return this.#json(res, await planEvent(this.#db, raw, req.headers['stripe-signature'], this.#o.http)); }
    this.#sameSite(req);
    const b = await this.#body(req), from = { ip: trace.ip, device: trace.device }, open = { db: this.#db, appUrl, log };
    if (path.startsWith('/api/desk/')) { const name = this.#o.secure ? '__Host-desk' : 'desk'; return this.#desk.handle(req, res, trace, url, b, { sid: this.#cookie(req, name), setCookie: (v, age) => this.#setCookie(res, v, age, name) }); }
    if (req.method === 'POST') switch (path) {
      case '/api/login': { const r = await signIn(this.#db, b, from); if (r.needsCode) return this.#json(res, r); trace.user = r.user.id; this.#setCookie(res, await this.#db.as({ org: r.user.org_id, shop: r.user.shop_id }, () => startSession(this.#db, r.user, 'password', from))); return this.#json(res, { ok: true }); }
      case '/api/reset': return this.#json(res, await askReset(open, b, from));
      case '/api/use-link': return this.#json(res, await useLink(open, b, from));
      case '/api/contact': return this.#json(res, await contact(open, b, from));
      case '/api/ticket': return this.#json(res, await ticketLink(open, b, from));
      case '/api/screen/join': this.#setCookie(res, await joinScreen(this.#db, b, trace.ip), config.customerScreen.joinedDays * 86400, this.#screenCookie); return this.#json(res, { ok: true });
      case '/api/screen': return this.#json(res, await watchScreen(this.#db, this.#cookie(req, this.#screenCookie), b));
      case '/api/signup': return this.#json(res, await signUp(open, b, from));
    }
    const page = path.match(/^\/api\/shop\/([a-z0-9-]{1,40})(\/.*)?$/); if (page) return this.#orderPage(req, res, trace, page[1], page[2], b);
    if (path === '/api/public') return this.#json(res, { signup: config.app.signup, privacy: await notice(), passwordMin: config.security.passwordMin });
    if (path === '/api/status') { const s = await status(this.#db, /stokzo-watch|GoogleStackdriverMonitoring/.test(req.headers['user-agent'] ?? '')); return this.#json(res, s, s.ok ? 200 : 503); }
    if (path === '/api/legal') return this.#json(res, url.searchParams.get('page') ? legalPage(url.searchParams.get('page')) : legalList());
    if (path === '/api/help') return this.#json(res, await helpFor(this.#db));
    if (path === '/api/devices') return this.#json(res, devices());
    if (path === '/api/print-jobs') return this.#json(res, await this.#partners.print(req, b));
    return this.#signedIn(req, res, url, b, trace);
  }
  /** Everything that needs somebody to be signed in. */
  async #signedIn(req, res, url, b, trace) {
    const db = this.#db, { path } = trace, sid = this.#cookie(req);
    const s = sid && await db.get('SELECT * FROM session_get(?,make_interval(mins=>?))', sha(sid), config.security.session.idleMinutes);
    if (!s) fail('signed_out', 'Sign in first', 401);
    trace.user = s.user_id; trace.shop = s.shop_id;
    let hit = this.#exact.get(`${req.method} ${path}`), args = [];
    if (!hit) for (const r of this.#patterns) if (r[0] === req.method && (args = path.match(r[1])?.slice(1))) { hit = r; break; }
    if (!hit) fail('missing', 'Not found', 404);
    return db.as({ org: s.org_id, shop: s.shop_id }, async () => {
      const [, , who, fn, updates] = hit, person = await db.get('SELECT * FROM users WHERE id=?', s.user_id), shop = await db.get('SELECT * FROM shops WHERE id=?', s.shop_id), pin = s.auth === 'pin';
      // A PIN sign-in always acts as an employee: pay, costs, reports and settings need a password.
      const c = trace.c = { db, person, user: pin ? { ...person, role: 'staff' } : person, shop, org: s.org_id, auth: s.auth, level: pin ? 1 : RANK[person.role], sid, res, device: trace.device, live: this.live, ...this.#o };
      const allowed = who === 'staff+' ? !pin : who === 'reports' ? c.level === 3 || (!pin && !!person.can_reports) : c.level >= RANK[who];
      if (!allowed) fail('not_allowed', pin ? 'Sign in with your password to see this' : 'You do not have access to this', 403);
      const need = req.method === 'POST' && NEEDS[path];
      if (need && !permsOf(person)[need]) fail('not_allowed', 'The owner has not switched this on for you', 403);
      if (config.security.ownersNeedTwoStep && person.role === 'owner' && !person.totp_on && !['/api/me', '/api/two-step', '/api/logout'].includes(path)) fail('two_step', 'Turn on two-step sign-in first', 403);
      const out = await fn(c, b, args[0], Object.fromEntries(url.searchParams));
      if (updates) this.live.changed(shop.id);
      if (out === STREAM) return;
      if (out?.raw !== undefined) { res.setHeader('Content-Type', out.type); res.setHeader('Content-Disposition', `attachment; filename="${out.name}"`); return res.end(out.raw); }
      this.#json(res, out);
    });
  }
}
