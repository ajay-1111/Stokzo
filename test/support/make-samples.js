// Does one of everything that sends an email in a made-up shop, and keeps the emails in assets/email/samples.json, for scripts/sample-emails.js to show or send.
// Run it after changing what an email says: TEST_DATABASE_ADMIN_URL=postgres://... node test/support/make-samples.js
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { TestShop } from './TestShop.js';
import { local, addDays } from '../../src/shared/Clock.js';
import { sendNotices } from '../../src/modules/notices.js';
import { alertIfLow } from '../../src/modules/stock.js';
import { Jobs } from '../../src/server/Jobs.js';

const t = await TestShop.open(), site = 'https://stokzo.example', today = local('Europe/London').date, kept = new Map(), hour = h => new Date(Math.ceil(Date.now() / 36e5) * 36e5 + h * 36e5).toISOString();
/** Look at what is waiting to be sent, and keep the first email of each kind. */
async function keep(who) { for (const m of await t.sql(`SELECT * FROM outbox WHERE channel='email' AND view IS NOT NULL ORDER BY id`)) { const open = v => t.vault.unlock(v, 'outbox'), subject = m.subject.replace(/\d+/g, '#'); if (!kept.has(subject)) kept.set(subject, { for: who, subject: m.subject, body: open(m.body).replaceAll('http://localhost:3000', site), view: JSON.parse(open(m.view).replace(/http:\/\/localhost:3000/g, site)) }); } }
const call = async (who, path, body) => { const r = await t.call(who, path, body); if (r.status >= 400 && typeof r.status === 'number') throw new Error(`${path}: ${r.error}`); return r; };

await call('owner', '/api/staff', { name: 'Sam Reed', email: 'sam@demo.test', role: 'staff', payType: 'hourly', payRate: 1290, wageBand: '21+', manualLimit: 2000, leaveDays: 28, stockAlerts: true, perms: { sell: true, drawer: false, deliver: true, adjust: true } }); await keep('A new employee');
await call('x', '/api/reset', { email: 'staff@demo.test' }); await new Promise(r => setTimeout(r, 200)); await keep('Anyone who forgets their password');
await call('owner', '/api/rota', { userId: t.d.staff, startsAt: hour(20), endsAt: hour(26) }); await call('owner', '/api/rota', { userId: t.d.staff, startsAt: hour(44), endsAt: hour(50) });
const h = (await call('owner', '/api/hours')).list.find(x => x.endedAt && x.name.startsWith('Ella')) ?? (await call('owner', '/api/hours')).list.find(x => x.endedAt); await call('owner', '/api/hours', { id: h.id, startedAt: h.startedAt, endedAt: h.endedAt, breakMinutes: h.breakMinutes, approve: true });
await call('staff', '/api/my/leave', { from: addDays(today, 40), to: addDays(today, 44), note: 'Family trip' }); const ask = (await call('owner', '/api/leave')).list.find(l => l.status === 'asked'); await call('owner', '/api/leave', { id: ask.id, approve: true });
await t.in(async () => sendNotices(t.db, await t.db.get('SELECT * FROM shops WHERE id=?', t.d.shopId), 0)); await keep('Staff');
const m = (await call('owner', '/api/staff')).list.find(x => x.id === t.d.mgr); await call('owner', '/api/staff', { ...m, payType: 'salaried', payRate: 2700000 });
for (const [who, beforeTax] of [[t.d.staff, true], [t.d.mgr, false]]) { const p = await call('owner', '/api/payslips/draft', { userId: who, from: addDays(today, -27), to: today, payDate: today, beforeTax }); await call('owner', '/api/payslips/issue', { id: p.id, figuresChecked: true }); await call('owner', '/api/payslips/sent', { id: p.id }); await keep('Staff'); }
await t.sql('UPDATE products SET key_item=1 WHERE id=$1', t.item('Merlot').id); await call('owner', '/api/stock/adjust', { productId: t.item('Merlot').id, reason: 'count', qty: 2 }); await t.in(async () => alertIfLow({ db: t.db, shop: await t.db.get('SELECT * FROM shops WHERE id=?', t.d.shopId) }, [t.item('Merlot').id])); await keep('Owners and anyone who gets stock alerts');
await t.sql(`INSERT INTO settings VALUES (${t.d.shopId},'stock','{"coverDays":7,"alertHour":0}') ON CONFLICT DO NOTHING`); await new Jobs({ db: t.db, send: async () => 'sent', appUrl: site, log: e => { if (e.level === 'error') console.log(e); } }).daily(); await keep('Owners, each morning');
const [sup] = (await call('owner', '/api/suppliers')).list; await call('owner', '/api/suppliers', { ...sup, email: 'orders@demo.test' });
const order = await call('owner', '/api/orders', { supplierId: sup.id, lines: [{ productId: t.item('Merlot').id, qty: 24 }, { productId: t.item('Cola').id, qty: 48 }] }); await call('owner', '/api/orders/send', { id: order.id, email: true }); await keep('A supplier');
await call('staff', '/api/shift/open', { float: 5000 }); const wine = { id: randomUUID(), age: { method: 'looks25' }, lines: [{ productId: t.item('Merlot').id, qty: 2 }, { productId: t.item('Pick and mix').id, qty: 1, grams: 350 }], extras: [{ kind: 'service', service: 'lottery', amount: 400 }] }; await call('staff', '/api/sales', { ...wine, payments: [{ method: 'card_unlinked', amount: (await call('staff', '/api/sales/check', wine)).due }] }); await call('staff', `/api/sales/${wine.id}/email`, { email: 'customer@example.com' }); await keep('A customer who asks');
await call('staff', '/api/my/privacy', { kind: 'access', detail: 'Please send me a copy' }); await keep('Owners');
await t.call('owner', '/api/login', { email: 'owner@demo.test', password: 'demo-owner-1' }, { headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Safari/604.1' } }); await keep('Anyone signing in on a new device');
writeFileSync(new URL('../../assets/email/samples.json', import.meta.url), JSON.stringify([...kept.values()], null, 1)); console.log([...kept.values()].map(m => `${m.view.pic}: ${m.subject}`).join('\n')); await t.close();
