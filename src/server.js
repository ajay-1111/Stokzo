import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, extname, join } from 'node:path';
import { openDb, AppError, fail, sha, token, now, local, checkSecret, hashSecret, limiter, text, oneOf, audit } from './core.js';
import * as sales from './sales.js';
import * as stock from './stock.js';
import * as people from './people.js';
import * as reports from './reports.js';
import * as setup from './settings.js';
import { sealOf } from './vault.js';
import { makeLog } from './log.js';
import { makeSender, flushOutbox, queueEmail } from './notify.js';

// Which shop-floor permission each action needs.
const NEEDS = { '/api/sales': 'sell', '/api/sales/check': 'sell', '/api/card': 'sell', '/api/refunds': 'sell', '/api/drawer': 'drawer', '/api/stock/receive': 'deliver', '/api/stock/adjust': 'adjust' };
const RANK = { staff: 1, manager: 2, owner: 3 };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const FILES = new Set(['/index.html', '/app.js', '/rules.js', '/art.js', '/style.css', '/sw.js', '/icon.svg', '/app.webmanifest', '/albert.woff2']);
const DUMMY = hashSecret('no-such-user');

export function createApp({ db, appUrl = 'http://localhost:3000', secureCookies = false, http: outbound = fetch, cardTiming, log = () => {}, mailOn = false, lastBackup = () => null, trustProxy = false }) {
  const agents = new Map(); // shop id -> when its print helper last called
  const live = new Map(); // shop id -> open dashboards
  const changed = shopId => { for (const r of live.get(shopId) ?? []) r.write('data: changed\n\n'); };

  function startSession(res, user, auth) {
    const t = token();
    db.run('DELETE FROM sessions WHERE expires_at<?', now());
    db.run('INSERT INTO sessions VALUES (?,?,?,?)', sha(t), user.id, auth, new Date(Date.now() + 14 * 36e5).toISOString());
    res.setHeader('Set-Cookie', `sid=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=50400${secureCookies ? '; Secure' : ''}`);
  }
  const cookie = req => req.headers.cookie?.match(/(?:^|;\s*)sid=([\w-]+)/)?.[1];
  const me = c => { const cfg = setup.settings(db, c.shop.id); return {
    user: { id: c.user.id, name: c.user.name, role: c.user.role, auth: c.auth, manualLimit: c.user.manual_limit, perms: people.permsOf(c.user), reports: c.level === 3 || (c.auth === 'password' && !!c.user.can_reports) },
    shop: { name: c.shop.name, timezone: c.shop.timezone, alcoholFrom: c.shop.alcohol_from, alcoholTo: c.shop.alcohol_to, linkedCard: cfg.card.provider !== 'separate', practice: cfg.card.provider === 'simulator' || (cfg.card.provider === 'stripe' && !cfg.card.live), printer: cfg.printer.mode !== 'none', askReceipt: cfg.receipt.print === 'ask' },
    categories: db.all('SELECT * FROM categories ORDER BY id'), suppliers: db.all('SELECT id,name,lead_days FROM suppliers WHERE shop_id=? ORDER BY name', c.shop.id),
    team: db.all('SELECT id,name,role FROM users WHERE shop_id=? AND active=1 ORDER BY name', c.shop.id),
    shift: db.get('SELECT id,opened_at,float_pence FROM shifts WHERE user_id=? AND closed_at IS NULL', c.user.id) ?? null,
    clockedIn: !!db.get('SELECT 1 FROM time_entries WHERE user_id=? AND ended_at IS NULL', c.user.id),
  }; };

  // [method, path, who, handler, does it change the dashboard?]
  // PIN sign-ins always act as staff: pay, reports and settings need a password.
  const routes = [
    ['GET', '/api/me', 'staff', me],
    ['POST', '/api/logout', 'staff', c => { db.run('DELETE FROM sessions WHERE token_hash=?', sha(c.sid)); audit(db, c.shop.id, c.user.id, 'signed_out'); return { ok: true }; }],
    ['POST', '/api/switch', 'staff', (c, b) => {
      const u = db.get('SELECT * FROM users WHERE id=? AND shop_id=? AND active=1', b.userId ?? 0, c.shop.id) ?? fail('missing', 'Not found', 404);
      const l = limiter(`pin:${u.id}`);
      if (!checkSecret(b.pin ?? '', u.pin_hash)) { l.bad(); fail('wrong', 'That PIN is not right', 403); }
      l.good(); db.run('DELETE FROM sessions WHERE token_hash=?', sha(c.sid)); startSession(c.res, u, 'pin'); audit(db, c.shop.id, u.id, 'signed_in', 'pin', { after: c.user.id });
      return { ok: true };
    }],
    ['POST', '/api/password', 'staff+', people.changePassword],
    ['GET', '/api/products', 'staff', stock.products],
    ['POST', '/api/products', 'manager', stock.saveProduct, true],
    ['POST', '/api/suppliers', 'manager', stock.addSupplier],
    ['POST', '/api/stock/receive', 'staff', stock.receive, true],
    ['POST', '/api/stock/adjust', 'staff', stock.adjust, true],
    ['GET', '/api/stock/order', 'manager', stock.orderList],
    ['GET', '/api/stock/expiring', 'staff', stock.expiringSoon],
    ['POST', '/api/stock/expiring', 'staff', stock.clearBatch, true],
    ['POST', '/api/sales/check', 'staff', (c, b) => { const s = sales.checkBasket(c, { ...b, offline: false }); return { total: s.total, vat: s.vat }; }],
    ['POST', '/api/sales', 'staff', sales.createSale, true],
    ['GET', '/api/sales', 'staff', sales.recentSales],
    ['GET', /^\/api\/sales\/([0-9a-f-]{36})$/, 'staff', (c, b, id) => sales.saleDetail(c, id)],
    ['POST', '/api/refunds', 'staff', sales.refund, true],
    ['GET', '/api/manual', 'manager', sales.toFix],
    ['POST', '/api/manual', 'manager', sales.fixManual, true],
    ['POST', '/api/card', 'staff', sales.takeCard],
    ['GET', /^\/api\/card\/([0-9a-f-]{36})$/, 'staff', (c, b, id) => sales.lookupCard(c, id)],
    ['POST', /^\/api\/card\/([0-9a-f-]{36})\/cancel$/, 'staff', (c, b, id) => sales.cancelCard(c, id)],
    ['POST', /^\/api\/sales\/([0-9a-f-]{36})\/print$/, 'staff', (c, b, id) => sales.reprint(c, id)],
    ['GET', /^\/api\/print\/(\d+)$/, 'staff', (c, b, id) => db.get('SELECT status,error FROM print_jobs WHERE id=? AND shop_id=?', Number(id), c.shop.id) ?? fail('missing', 'Not found', 404)],
    ['POST', '/api/shift/open', 'staff', sales.openShift, true],
    ['POST', '/api/shift/close', 'staff', sales.closeShift, true],
    ['POST', '/api/drawer', 'staff', sales.drawer, true],
    ['POST', '/api/log', 'staff', (c, b) => {
      const kind = oneOf(b.kind, 'Type', ['refusal', 'incident', 'empty_shelf']);
      db.run('INSERT INTO log_entries (shop_id,user_id,kind,detail,note,at) VALUES (?,?,?,?,?,?)', c.shop.id, c.user.id, kind, text(b.detail, 'What happened', { max: 500 }), text(b.note, 'Note', { max: 500, optional: true }), now());
      audit(db, c.shop.id, c.user.id, 'logged_' + kind);
      return { ok: true };
    }, true],
    ['GET', '/api/logs', 'manager', reports.logs],
    ['GET', '/api/dashboard', 'reports', reports.dashboard],
    ['GET', '/api/reports', 'reports', (c, b, _, q) => {
      const r = reports.report(c, q);
      if (q.format === 'csv') audit(db, c.shop.id, c.user.id, 'report_downloaded', r.group, { from: r.from, to: r.to });
      return q.format === 'csv' ? { raw: reports.toCsv(r), type: 'text/csv; charset=utf-8', name: `${r.group}-${r.from}-to-${r.to}.csv` } : r;
    }],
    ['GET', '/api/events', 'reports', c => {
      c.res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      c.res.write('retry: 3000\n\n');
      const set = live.get(c.shop.id) ?? new Set(); live.set(c.shop.id, set); set.add(c.res);
      const beat = setInterval(() => {
        // Stop streaming as soon as the person is signed out.
        if (!db.get('SELECT 1 FROM sessions WHERE token_hash=? AND expires_at>?', sha(c.sid), now())) return c.res.end();
        c.res.write(': still here\n\n');
      }, 20_000);
      c.res.on('close', () => { clearInterval(beat); set.delete(c.res); });
      return STREAM;
    }],
    ['POST', '/api/clock', 'staff', people.clock, true],
    ['GET', '/api/my/hours', 'staff', people.myHours],
    ['POST', '/api/my/hours/query', 'staff', people.queryHours],
    ['GET', '/api/my/payslips', 'staff+', people.myPayslips],
    ['GET', /^\/api\/payslips\/(\d+)\.pdf$/, 'staff+', (c, b, id) => ({ raw: people.payslipPdf(c, Number(id)), type: 'application/pdf', name: `payslip-${id}.pdf` })],
    ['GET', '/api/settings', 'owner', setup.getAll],
    ['POST', '/api/settings', 'owner', setup.saveSettings, true],
    ['POST', '/api/settings/card', 'owner', setup.saveCard, true],
    ['POST', '/api/settings/test', 'owner', setup.testPrinter],
    ['POST', '/api/settings/agent', 'owner', setup.newAgentToken],
    ['POST', '/api/categories', 'owner', setup.addCategory],
    ['GET', '/api/safety', 'owner', setup.safetyCheck],
    ['POST', '/api/two-step', 'staff+', setup.twoStep],
    ['POST', '/api/sign-out-everyone', 'owner', setup.signOutEverywhere],
    ['POST', '/api/records/check', 'owner', setup.checkRecords],
    ['GET', '/api/audit', 'owner', (c, b, _, q) => { if (q.format === 'csv') audit(db, c.shop.id, c.user.id, 'records_downloaded', '', { from: q.from, to: q.to }); return reports.auditSearch(c, q); }],
    ['GET', '/api/staff', 'owner', people.staffList],
    ['POST', '/api/staff', 'owner', people.saveStaff],
    ['GET', '/api/hours', 'owner', people.allHours],
    ['POST', '/api/hours', 'owner', people.editHours, true],
    ['GET', '/api/payslips', 'owner', people.allPayslips],
    ['POST', '/api/payslips/draft', 'owner', people.draftPayslip],
    ['POST', '/api/payslips/edit', 'owner', people.editPayslip],
    ['POST', '/api/payslips/discard', 'owner', people.discardPayslip],
    ['POST', '/api/payslips/issue', 'owner', people.issuePayslip],
    ['POST', '/api/payslips/sent', 'owner', people.wagesSent],
    ['POST', '/api/payslips/correct', 'owner', people.correctPayslip],
  ];

  async function body(req) {
    if (req.method !== 'POST') return {};
    if (!req.headers['content-type']?.startsWith('application/json')) fail('invalid', 'Send JSON', 415);
    let size = 0; const parts = [];
    for await (const p of req) { size += p.length; if (size > 1e6) fail('too_big', 'Too much data', 413); parts.push(p); }
    try { const v = JSON.parse(Buffer.concat(parts).toString() || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* handled below */ }
    fail('invalid', 'That request could not be read');
  }

  async function handle(req, res, trace) {
    const url = new URL(req.url, 'http://x'), path = url.pathname;
    trace.path = path;
    res.setHeader('X-Request-Id', trace.id);
    if (secureCookies) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    // Another website must not be able to use a signed-in browser.
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin && origin !== new URL(appUrl).origin && new URL(origin === 'null' ? 'http://null' : origin).host !== req.headers.host) fail('origin', 'This request came from another website', 403);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if (!path.startsWith('/api/')) {
      const f = path === '/' ? '/index.html' : path;
      if (!FILES.has(f)) fail('missing', 'Page not found', 404);
      res.setHeader('Content-Type', TYPES[extname(f)] + '; charset=utf-8'); res.setHeader('Cache-Control', 'no-cache');
      return res.end(await readFile(new URL('../public' + f, import.meta.url)));
    }
    res.setHeader('Cache-Control', 'no-store');
    const b = await body(req);
    if (path === '/api/login' && req.method === 'POST') {
      const l = limiter(`login:${String(b.email).toLowerCase()}`), byIp = limiter(`ip:${trace.ip}`, 30);
      const u = db.get('SELECT * FROM users WHERE email=? AND active=1', String(b.email ?? ''));
      if (!checkSecret(b.password ?? '', u?.password_hash ?? DUMMY) || !u) {
        l.bad(); byIp.bad(); audit(db, u?.shop_id ?? 0, u?.id ?? null, 'sign_in_failed', '', { ip: trace.ip });
        fail('wrong', 'Email or password is not right', 401);
      }
      // Owners and employees have separate doors. Only someone with the right password learns which is theirs.
      if (b.as && (b.as === 'owner') !== (u.role === 'owner')) { l.good(); fail('wrong_door', u.role === 'owner' ? 'This is an owner account. Use the owner sign-in.' : 'This is an employee account. Use the employee sign-in.', 403); }
      if (u.totp_on) {
        if (!b.code) return json(res, { needsCode: true });
        if (!setup.secondStep(db, u, b.code)) { l.bad(); audit(db, u.shop_id, u.id, 'sign_in_failed', 'code', { ip: trace.ip }); fail('wrong', 'That code is not right', 401); }
      }
      l.good(); startSession(res, u, 'password'); audit(db, u.shop_id, u.id, 'signed_in', 'password', { ip: trace.ip }); trace.user = u.id;
      return json(res, { ok: true });
    }
    if (path === '/api/print-jobs') return printJobs(req, res, b);
    const sid = cookie(req);
    const s = sid && db.get('SELECT * FROM sessions WHERE token_hash=? AND expires_at>?', sha(sid), now());
    const user = s && db.get('SELECT * FROM users WHERE id=? AND active=1', s.user_id);
    if (!user) fail('signed_out', 'Sign in first', 401);
    trace.user = user.id;
    let hit, args;
    for (const r of routes) if (r[0] === req.method && (args = typeof r[1] === 'string' ? r[1] === path && [] : path.match(r[1])?.slice(1))) { hit = r; break; }
    if (!hit) fail('missing', 'Not found', 404);
    const [, , who, fn, updates] = hit;
    const c = trace.c = { db, http: outbound, cardTiming, agents, mailOn, lastBackup, appUrl, user, auth: s.auth, sid, res, shop: db.get('SELECT * FROM shops WHERE id=?', user.shop_id), level: s.auth === 'pin' ? 1 : RANK[user.role] };
    const allowed = who === 'staff+' ? s.auth === 'password' : who === 'reports' ? c.level === 3 || (s.auth === 'password' && user.can_reports) : c.level >= RANK[who];
    if (!allowed) fail('not_allowed', s.auth === 'pin' ? 'Sign in with your password to see this' : 'You do not have access to this', 403);
    const need = req.method === 'POST' && NEEDS[path];
    if (need && !people.permsOf(user)[need]) fail('not_allowed', 'The owner has not switched this on for you', 403);
    // A PIN sign-in must not see manager-only product costs either.
    if (c.level === 1) c.user = { ...user, role: 'staff' };
    if (path === '/api/me') c.user = user;
    const out = await fn(c, b, args[0], Object.fromEntries(url.searchParams));
    if (updates) changed(c.shop.id);
    if (out === STREAM) return;
    if (out?.raw) { res.setHeader('Content-Type', out.type); res.setHeader('Content-Disposition', `attachment; filename="${out.name}"`); return res.end(out.raw); }
    json(res, out);
  }

  /** The print agent in the shop collects jobs here, so the server can live anywhere. */
  function printJobs(req, res, b) {
    const key = req.headers.authorization?.replace(/^Bearer /, '');
    const shop = key && db.get('SELECT * FROM shops WHERE agent_token_hash=?', sha(key));
    if (!shop) fail('signed_out', 'Agent token is not right', 401);
    agents.set(shop.id, Date.now());
    if (req.method === 'POST') { db.run(`UPDATE print_jobs SET status=?, error=?, data=x'' WHERE id=? AND shop_id=?`, b.ok ? 'printed' : 'failed', b.error ? String(b.error).slice(0, 200) : null, b.id ?? 0, shop.id); return json(res, { ok: true }); }
    const jobs = db.tx(() => {
      const j = db.all(`SELECT * FROM print_jobs WHERE shop_id=? AND status='queued' AND expires_at>? ORDER BY id LIMIT 10`, shop.id, now());
      for (const x of j) db.run(`UPDATE print_jobs SET status='taken' WHERE id=?`, x.id); // taken once, so a drawer never opens twice
      return j;
    });
    json(res, { printer: setup.settings(db, shop.id).printer, jobs: jobs.map(j => ({ id: j.id, data: Buffer.from(j.data).toString('base64') })) });
  }

  const json = (res, v, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v ?? null)); };
  const SUSPICIOUS = new Set(['not_allowed', 'approval', 'locked', 'too_young', 'origin']);
  return http.createServer((req, res) => {
    const ip = (trustProxy && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;
    const trace = { id: randomUUID().slice(0, 8), ip }, start = Date.now();
    if (req.url.startsWith('/api/') && req.url !== '/api/print-jobs') res.on('close', () => log({ id: trace.id, method: req.method, path: trace.path, status: res.statusCode, ms: Date.now() - start, user: trace.user, ip, error: trace.error }));
    handle(req, res, trace).catch(e => {
      const known = e instanceof AppError;
      trace.error = known ? e.code : String(e.stack).slice(0, 1500);
      if (!known) console.error(trace.id, e);
      if (trace.c && known && SUSPICIOUS.has(e.code)) audit(db, trace.c.shop.id, trace.c.user.id, 'blocked', e.code, { path: trace.path });
      if (res.headersSent) return res.end();
      json(res, { error: known ? e.message : `Something went wrong. Quote ${trace.id} to your support person.`, code: known ? e.code : 'server' }, known ? e.status : 500);
    });
  });
}
const STREAM = Symbol('stream');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env, path = env.DB_PATH ?? 'data/shop.db';
  mkdirSync(dirname(path), { recursive: true });
  const db = openDb(path), port = Number(env.PORT ?? 3000), appUrl = env.APP_URL ?? `http://localhost:${port}`;
  if (!db.get('SELECT 1 FROM shops')) { console.error('No shop yet. Run "npm run demo", or "npm run setup" for a real one.'); process.exit(1); }
  const send = await makeSender(env, appUrl), dir = dirname(path), backups = env.BACKUP_DIR ?? join(dir, 'backups');
  mkdirSync(backups, { recursive: true });
  const kept = () => readdirSync(backups).filter(f => /^auto-.*\.db$/.test(f)).sort();
  const lastBackup = () => { const f = kept().at(-1); return f ? statSync(join(backups, f)).mtimeMs : null; };
  /** One checked copy a day, keeping two weeks. Copy these somewhere else as well. */
  function backup() {
    const f = join(backups, `auto-${now().slice(0, 10)}.db`);
    if (kept().some(k => f.endsWith(k))) return;
    db.run('VACUUM INTO ?', f);
    for (const old of kept().slice(0, -14)) unlinkSync(join(backups, old));
  }
  function daily() {
    try {
      backup();
      for (const s of db.all('SELECT * FROM shops')) {
        const cfg = setup.settings(db, s.id);
        if (local(s.timezone).hour < cfg.stock.alertHour) continue;
        stock.morningList(db, s);
        if (!cfg.daily.summary) continue;
        const day = local(s.timezone).date;
        for (const o of db.all(`SELECT email FROM users WHERE shop_id=? AND role='owner' AND active=1`, s.id)) {
          if (db.get('SELECT 1 FROM outbox WHERE dedupe_key=?', `daily:${day}:${o.email}`)) continue;
          const last = db.get('SELECT id,mac FROM audit_log WHERE mac IS NOT NULL ORDER BY id DESC LIMIT 1'), d = reports.dailySummary(db, s, last && sealOf(last));
          queueEmail(db, s.id, o.email, `Yesterday at ${s.name}`, d.body, `daily:${day}:${o.email}`, d.view);
        }
      }
    } catch (e) { console.error('Daily jobs failed:', e); }
  }
  setInterval(() => flushOutbox(db, send), 10_000);
  setInterval(daily, 60_000); daily();
  createApp({ db, appUrl, secureCookies: appUrl.startsWith('https:'), log: makeLog(env.LOG_DIR ?? join(dir, 'logs')), mailOn: !!env.SMTP_URL, lastBackup, trustProxy: env.TRUST_PROXY === '1' })
    .listen(port, env.HOST ?? '0.0.0.0', () => console.log(`Stokzo is running at ${appUrl}`));
}
