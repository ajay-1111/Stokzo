// npm run load -- --url http://localhost:3000 --tills 40 --seconds 15
// Many tills selling at the same moment. Only for a demo database on a computer you own: it makes real sales in it.
// Start that server with STOKZO__server__maxRequestsPerMinute=1000000, or the flood protection will stop the test.
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';

const { values: a } = parseArgs({ options: { url: { type: 'string', default: 'http://localhost:3000' }, tills: { type: 'string', default: '40' }, seconds: { type: 'string', default: '15' }, email: { type: 'string', default: 'staff@demo.test' }, password: { type: 'string', default: 'demo-staff-1' } } });
let cookie = ''; const times = { sale: [], read: [] }; let bad = 0;
/** One request, timed. */
async function call(path, body, kind) {
  const t = performance.now(), r = await fetch(a.url + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) }), j = await r.json();
  if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
  if (kind) { if (r.ok) times[kind].push(performance.now() - t); else bad++; } return j;
}
await call('/api/login', { email: a.email, password: a.password }); if (!cookie) { console.error('Could not sign in'); process.exit(1); }
await call('/api/shift/open', { float: 0 }); const items = (await call('/api/products')).filter(p => p.category !== 'Beer & cider' && !p.offerQty), end = Date.now() + Number(a.seconds) * 1000;
/** One till, selling until time is up. */
async function till() { while (Date.now() < end) { const p = items[Math.floor(Math.random() * items.length)]; await call('/api/sales', { id: randomUUID(), age: { method: 'looks25' }, lines: [{ productId: p.id, qty: 1 }], payments: [{ method: 'cash', amount: p.price, tendered: p.price }] }, 'sale'); await call('/api/products', null, 'read'); } }
await Promise.all(Array.from({ length: Number(a.tills) }, till));
/** The time that this share of requests finished within. */
const within = (l, q) => Math.round(l.sort((x, y) => x - y)[Math.floor(l.length * q)] ?? 0);
for (const [k, l] of Object.entries(times)) console.log(`${k}: ${Math.round(l.length / Number(a.seconds))} a second, half within ${within(l, .5)} ms, 95% within ${within(l, .95)} ms, 99% within ${within(l, .99)} ms`);
console.log(`${bad} failed`);
