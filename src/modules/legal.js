// The legal pages: reading them, filling in the company's details, and remembering who accepted which version.
import { readFileSync, readdirSync } from 'node:fs';
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { audit } from '../shared/AuditTrail.js';
import { sha } from '../shared/tokens.js';

const AT = new URL('../../legal/', import.meta.url), ORDER = ['terms', 'data-agreement', 'privacy', 'cookies', 'helpers', 'acceptable-use', 'service-levels', 'shop-notices'];
/** Every page as it was written, read once. */
const PAGES = new Map(readdirSync(AT).filter(f => f.endsWith('.md')).map(f => { const [title, about, ...body] = readFileSync(new URL(f, AT), 'utf8').trim().split('\n'); return [f.slice(0, -3), { title: title.replace(/^# /, ''), about, body: body.join('\n').trim() }]; }));
/** True once a solicitor has approved the words and the company's details are filled in. */
export const legalReady = () => !!(config.legal.approvedBy && config.legal.approvedOn && config.company.name && config.company.address && config.company.email);
/** Put a setting in place of {{its.name}}. A missing company detail is shown as a gap, never left out quietly. */
const filled = s => s.replace(/\{\{([\w.]+)\}\}/g, (_, path) => { const v = path.split('.').reduce((o, k) => o?.[k], config); return v === '' || v == null ? `[${path.replaceAll('.', ' ')}]` : String(v); });
/** The list of pages. The privacy notice has its own page, made from what is really kept. */
export const legalList = () => ({ version: config.legal.version, draft: !legalReady(), approvedOn: config.legal.approvedOn || null, company: config.company, pages: ORDER.map(key => (key === 'privacy' ? { key, title: 'Privacy notice', about: 'What personal data is kept, why, and for how long.' } : { key, title: PAGES.get(key).title, about: PAGES.get(key).about })) });
/** One page, in full. */
export function legalPage(key) { const p = PAGES.get(key) ?? fail('missing', 'Page not found', 404); return { key, title: p.title, about: p.about, body: filled(p.body), version: config.legal.version, draft: !legalReady(), approvedOn: config.legal.approvedOn || null }; }
/** The fingerprint of the exact words shown. */
const wordsOf = key => sha(filled(PAGES.get(key).body));
/** Pages this business still has to accept. Nobody is asked to accept a draft. */
export async function legalDue(db) { if (!legalReady()) return []; const have = new Set((await db.all('SELECT doc FROM legal_accepts WHERE version=?', config.legal.version)).map(r => r.doc)); return config.legal.mustAccept.filter(k => !have.has(k)).map(key => ({ key, title: PAGES.get(key).title })); }
/** Remember that a business accepted some pages. */
export async function rememberAccept(db, org, shopId, userId) { for (const k of config.legal.mustAccept) await db.run('INSERT INTO legal_accepts (org_id,user_id,doc,version,words_hash) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING', org, userId, k, config.legal.version, wordsOf(k)); await audit(db, shopId, userId, 'terms_accepted', config.legal.version); }
/** The owner accepts, for the whole business. */
export async function acceptLegal({ db, shop, org, user }, b) { if (!legalReady()) fail('draft', 'These are still drafts, so there is nothing to accept yet', 409); if (b.version !== config.legal.version) fail('changed', 'The words have changed. Read them again.', 409); if (b.agree !== true) fail('agree', 'Tick the box to accept'); await db.tx(() => rememberAccept(db, org, shop.id, user.id)); return { ok: true }; }
/** What this business has accepted, and when. */
export const accepted = async ({ db }) => ({ due: await legalDue(db), ...legalList(), list: (await db.all('SELECT l.doc,l.version,l.at,u.name FROM legal_accepts l JOIN users u ON u.id=l.user_id ORDER BY l.id DESC')).map(r => ({ ...r, title: PAGES.get(r.doc)?.title ?? r.doc })) });
