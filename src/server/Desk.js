// Every address of the support desk, under /api/desk. It has its own sign-in and its own cookie, apart from the shops.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { sha } from '../shared/tokens.js';
import * as desk from '../modules/desk.js';
import * as shops from '../modules/deskshops.js';
import * as push from '../modules/push.js';
import * as ready from '../modules/launch.js';

/** [method, address, who may, what answers it]. Everybody here has already used two-step sign-in. */
export const deskRoutes = [
  ['GET', '/api/desk/me', 'agent', desk.deskMe], ['POST', '/api/desk/ready', 'agent', desk.deskReady], ['GET', '/api/desk/today', 'agent', desk.deskToday],
  ['GET', '/api/desk/tickets', 'agent', desk.deskTickets], ['POST', '/api/desk/tickets', 'agent', desk.deskMakes], ['GET', '/api/desk/ticket', 'agent', desk.deskTicket], ['GET', '/api/desk/file', 'agent', desk.deskFile], ['POST', '/api/desk/say', 'agent', desk.deskSays], ['POST', '/api/desk/change', 'agent', desk.deskChanges],
  ['GET', '/api/desk/shops', 'agent', shops.deskShops], ['GET', '/api/desk/shop', 'agent', shops.deskShop], ['POST', '/api/desk/visit', 'agent', shops.startVisit], ['GET', '/api/desk/look', 'agent', shops.lookInside], ['POST', '/api/desk/fix', 'agent', shops.fixShop],
  ['POST', '/api/desk/account', 'lead', shops.saveAccount], ['POST', '/api/desk/pause', 'lead', shops.pauseShop],
  ['GET', '/api/desk/answers', 'agent', desk.answersAndNews], ['POST', '/api/desk/answers', 'agent', desk.saveAnswer], ['POST', '/api/desk/news', 'lead', desk.saveNews],
  ['POST', '/api/desk/team', 'lead', desk.saveDeskPerson], ['GET', '/api/desk/report', 'agent', desk.deskReport], ['GET', '/api/desk/history', 'lead', desk.deskHistory],
  ['POST', '/api/desk/alerts', 'agent', push.deskPush], ['GET', '/api/desk/launch', 'lead', ready.launch], ['POST', '/api/desk/launch', 'lead', ready.launchTick],
];

/** Answers the support desk. */
export class Desk {
  #db; #o; #send; #routes = new Map(deskRoutes.map(r => [`${r[0]} ${r[1]}`, r]));
  /** `options` are the server's own. `send` writes JSON. */
  constructor({ db, options, send }) { this.#db = db; this.#o = options; this.#send = send; }
  /** One request. */
  async handle(req, res, trace, url, b, { sid, setCookie }) {
    const db = this.#db, { path } = trace, from = { ip: trace.ip, device: trace.device }, open = { db, ...this.#o };
    if (req.method === 'POST') switch (path) {
      case '/api/desk/login': { const r = await desk.deskIn(db, b, from); if (r.session) setCookie(r.session, config.support.sessionHours * 3600); return this.#send(res, r.session ? { ok: true } : r); }
      case '/api/desk/reset': return this.#send(res, await desk.deskReset(open, b, from));
      case '/api/desk/join': return this.#send(res, await desk.deskJoin(db, b, from));
    }
    const person = await desk.deskPerson(db, sid); trace.user = `desk ${person.id}`;
    if (path === '/api/desk/logout' && req.method === 'POST') { await db.desk(() => db.run('DELETE FROM support_sessions WHERE token_hash=?', sha(sid))); setCookie('', 0); return this.#send(res, { ok: true }); }
    if (path === '/api/desk/two-step' && req.method === 'POST') return this.#send(res, await db.desk(() => desk.deskTwoStep({ ...open, person }, b)));
    const [, , who, fn] = this.#routes.get(`${req.method} ${path}`) ?? fail('missing', 'Not found', 404);
    if (!person.totp_on && path !== '/api/desk/me') fail('two_step', 'Turn on two-step sign-in first', 403); if (who === 'lead' && person.role !== 'lead') fail('not_allowed', 'Only a lead can do this', 403);
    const out = await db.desk(() => fn({ ...open, person }, b, null, Object.fromEntries(url.searchParams)));
    if (out?.raw !== undefined) { res.setHeader('Content-Type', out.type); res.setHeader('Content-Disposition', `attachment; filename="${out.name}"`); return res.end(out.raw); } return this.#send(res, out);
  }
}
