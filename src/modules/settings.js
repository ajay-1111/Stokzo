// Everything an owner can change without touching code. Every change is recorded.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { canUndo, changesIn } from './undo.js';
import { date, int, id, text, oneOf, flag } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { Guard } from '../shared/Guard.js';
import { sha, token } from '../shared/tokens.js';
import { now } from '../shared/Clock.js';
import { KINDS } from '../integrations/index.js';
import { queuePrint, testPage, kickBytes } from './hardware.js';
import { printerProblem } from './printer-check.js';
import { setPage } from './weborders.js';
import { checkCameras } from './cameras.js';

/** What each shop starts with. */
export const DEFAULTS = {
  printer: { mode: 'none', address: '', port: 9100, name: '', width: 42, pound: 'cp858', cut: true },
  drawer: { openOnCard: false, pin: 0, pulse: 50 },
  receipt: { print: 'always', header: '', footer: 'Thank you', email: true },
  loyalty: { on: false, perPound: config.loyalty.perPound, worth: config.loyalty.worth, least: config.loyalty.least },
  gifts: { on: false, months: config.gifts.months },
  services: { on: [], commission: {} },
  stock: { coverDays: config.stock.coverDays, alertHour: config.stock.alertHour },
  daily: { summary: true },
  notices: { shifts: true, hours: true, leave: true },
  privacy: { contact: '', extra: '' },
  tabs: { on: false, most: config.tabs.most }, deposit: { returns: false, fee: 0 }, cash: { balance: null, asOf: null, vatMonth: 0 }, laws: { done: [] }, codes: { auto: false },
  web: { on: false, minutes: config.web.minutes, least: 0, about: '' }, kiosk: { on: false }, cameras: { address: '', list: [] }, screen: { offers: true, points: true, receipts: true, charity: false, words: '' },
  ...Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, { provider: v.start, values: {}, live: false, label: '' }])),
};
/** All of a shop's settings, with anything unset at its default. */
export async function settings(db, shopId) {
  const out = structuredClone(DEFAULTS);
  for (const r of await db.all('SELECT key,value FROM settings WHERE shop_id=?', shopId)) if (out[r.key]) Object.assign(out[r.key], JSON.parse(r.value));
  return out;
}
/** Store one group of settings. */
export const keep = (db, shopId, key, value) => db.run('INSERT INTO settings (shop_id,key,value) VALUES (?,?,?) ON CONFLICT (shop_id,key) DO UPDATE SET value=excluded.value', shopId, key, JSON.stringify(value));
/** Read a stored secret, or null. */
export async function secret(db, shopId, name) {
  const r = await db.get('SELECT value FROM secrets WHERE shop_id=? AND name=?', shopId, name);
  return r ? db.vault.unlock(r.value, `${shopId}:${name}`) : null;
}
/** Store a secret, encrypted and tied to this shop. */
export const saveSecret = (db, shopId, name, value) => db.run('INSERT INTO secrets (shop_id,name,value) VALUES (?,?,?) ON CONFLICT (shop_id,name) DO UPDATE SET value=excluded.value', shopId, name, db.vault.lock(value, `${shopId}:${name}`));

/** The plug-in a shop uses for something, with its values and secrets ready to use. `name` asks for a particular one, such as the machine an old payment was made on. */
export async function integration(db, shopId, kind, name) {
  const s = (await settings(db, shopId))[kind], provider = name ?? s.provider, plugin = KINDS[kind].registry.get(provider), options = { ...s.values };
  for (const f of plugin.fields ?? []) if (f.secret) options[f.name] = await secret(db, shopId, `${kind}:${provider}:${f.name}`);
  return { provider, plugin, options, live: s.live };
}

/** The checks for each group of settings. */
const CHECK = {
  /** How receipts are printed. */
  printer: b => {
    const p = { mode: oneOf(b.mode, 'Connection', ['none', 'till', 'network', 'windows', 'cups', 'device']), address: String(b.address ?? '').trim(), port: int(b.port ?? 9100, 'Port', { min: 1, max: 65535 }), name: String(b.name ?? '').trim(),
      width: oneOf(b.width, 'Paper width', [32, 42, 48]), pound: oneOf(b.pound, '£ sign', ['cp858', 'cp437', 'cp1252']), cut: flag(b.cut) };
    const bad = printerProblem(p); if (bad) fail('invalid', bad); return p;
  },
  /** When and how the drawer opens. */
  drawer: b => ({ openOnCard: flag(b.openOnCard), pin: oneOf(b.pin, 'Drawer socket', [0, 1]), pulse: int(b.pulse ?? 50, 'Signal length', { min: 20, max: 400 }) }),
  /** What receipts say. */
  receipt: b => ({ print: oneOf(b.print, 'When to print', ['always', 'ask']), header: text(b.header, 'Top line', { max: 160, optional: true }) ?? '', footer: text(b.footer, 'Bottom line', { max: 160, optional: true }) ?? '', email: b.email !== false }),
  /** How points are earned and what they are worth. */
  loyalty: b => ({ on: flag(b.on), perPound: int(b.perPound, 'Points for each pound', { min: 1, max: 100 }), worth: int(b.worth, 'Pence for each point', { min: 1, max: 100 }), least: int(b.least, 'Fewest points to spend', { min: 1, max: 100000 }) }),
  /** Gift cards, and how long they last. */
  gifts: b => ({ on: flag(b.on), months: int(b.months, 'Months a gift card lasts', { min: 12, max: 120 }) }),
  /** Which services the shop offers, and its share of each in hundredths of a percent. */
  services: b => ({ on: [...new Set((Array.isArray(b.on) ? b.on : []).map(k => oneOf(k, 'Service', Object.keys(config.services))))], commission: Object.fromEntries(Object.keys(config.services).filter(k => b.commission?.[k]).map(k => [k, int(b.commission[k], 'Commission', { max: 10000 })])) }),
  /** How ordering is worked out. */
  stock: b => ({ coverDays: int(b.coverDays, 'Days each order should last', { min: 1, max: 60 }), alertHour: int(b.alertHour, 'Hour', { max: 23 }) }),
  /** The owner's morning email. */
  daily: b => ({ summary: flag(b.summary) }),
  /** Which emails the team gets about their own work. */
  notices: b => ({ shifts: flag(b.shifts), hours: flag(b.hours), leave: flag(b.leave) }),
  /** What the privacy notice says about this shop. */
  privacy: b => ({ contact: text(b.contact, 'Contact', { max: 200, optional: true }) ?? '', extra: text(b.extra, 'Anything else', { max: 2000, optional: true }) ?? '' }),
  /** Whether customers may owe money, and how much. */
  tabs: b => ({ on: flag(b.on), most: int(b.most, 'Most a new customer can owe', { max: config.tabs.ceiling }) }),
  /** Whether the shop takes empty containers back, and what it is paid for each hundred, in pence. */
  deposit: b => ({ returns: flag(b.returns), fee: int(b.fee ?? 0, 'Fee for each 100 containers', { max: 10000 }) }),
  /** Money in the bank, for looking ahead. vatMonth is 1, 2 or 3 for which month VAT quarters end in, or 0. */
  cash: b => ({ balance: int(b.balance, 'Money in the bank', { min: -100_000_000 }), asOf: date(b.asOf, 'Date'), vatMonth: int(b.vatMonth ?? 0, 'VAT months', { max: 3 }) }),
  /** Which code each kind of money has in the shop's accounts, and whether to send every day by itself. */
  codes: b => ({ auto: flag(b.auto), ...Object.fromEntries(Object.entries(b).filter(([k, v]) => k !== 'auto' && /^[a-z_0-9]{3,20}$/.test(k) && v).map(([k, v]) => [k, text(v, 'Account code', { max: 20 })])) }),
  /** The order page. */
  web: b => ({ on: flag(b.on), minutes: int(b.minutes, 'Minutes to get an order ready', { min: 1, max: 1440 }), least: int(b.least ?? 0, 'Smallest order'), about: text(b.about, 'Words for customers', { max: 300, optional: true }) ?? '' }),
  /** Whether a till may be used by customers themselves. */
  kiosk: b => ({ on: flag(b.on) }),
  /** The shop's own cameras, and how to open them at a moment. */
  cameras: checkCameras,
  /** What the customer's screen offers. Rounding up for charity needs the charity service switched on. */
  screen: b => ({ offers: flag(b.offers), points: flag(b.points), receipts: flag(b.receipts), charity: flag(b.charity), words: text(b.words, 'Welcome words', { max: 80, optional: true }) ?? '' }),
};

/** Everything the Set up screen shows. Secrets are only ever shown as "saved". */
export async function getAll({ db, shop }) {
  const all = await settings(db, shop.id), seen = shop.agent_seen_at, saved = new Set((await db.all('SELECT name FROM secrets')).map(r => r.name));
  const lastJob = await db.get(`SELECT status,error FROM print_jobs WHERE status IN ('printed','failed') ORDER BY id DESC LIMIT 1`) ?? null;
  return { ...Object.fromEntries(Object.keys(CHECK).map(k => [k, all[k]])), shop: { name: shop.name, vatNumber: shop.vat_number ?? '', alcoholFrom: shop.alcohol_from, alcoholTo: shop.alcohol_to, nation: shop.nation },
    integrations: Object.entries(KINDS).map(([kind, k]) => ({ kind, title: k.title, chosen: all[kind].provider, values: all[kind].values, live: all[kind].live, label: all[kind].label, plugins: k.registry.describe().map(p => ({ ...p, fields: p.fields.map(f => (f.secret ? { ...f, saved: saved.has(`${kind}:${p.name}:${f.name}`) } : f)) })) })),
    keys: await db.all('SELECT id,name,scopes,created_at,last_used_at FROM api_keys WHERE revoked_at IS NULL ORDER BY id'),
    agent: { seenAt: seen, online: !!seen && Date.now() - Date.parse(seen) < config.printing.agentOnlineSeconds * 1e3, looking: !!shop.agent_find_at && Date.now() - Date.parse(shop.agent_find_at) < 120_000, found: shop.agent_found ? JSON.parse(shop.agent_found) : null }, lastJob };
}
/** Change one group of settings. */
export async function saveSettings({ db, shop, org, user }, b) {
  return db.tx(async () => {
    if (b.key === 'shop') {
      const v = b.value ?? {}, time = t => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t ?? '') ? t : fail('invalid', 'Times should look like 08:00'));
      const next = [text(v.name, 'Shop name', { max: 80 }), text(v.vatNumber, 'VAT number', { max: 20, optional: true }), time(v.alcoholFrom), time(v.alcoholTo), oneOf(v.nation ?? shop.nation, 'Nation', NATIONS)];
      await db.run('UPDATE shops SET name=?,vat_number=?,alcohol_from=?,alcohol_to=?,nation=? WHERE id=?', ...next, shop.id);
      await audit(db, shop.id, user.id, 'settings_changed', 'shop', { from: [shop.name, shop.vat_number, shop.alcohol_from, shop.alcohol_to, shop.nation], to: next });
      return { ok: true };
    }
    const check = Object.hasOwn(CHECK, b.key) ? CHECK[b.key] : fail('invalid', 'Unknown setting');
    const from = (await settings(db, shop.id))[b.key], to = check(b.value ?? {});
    await keep(db, shop.id, b.key, to); if (b.key === 'web' && b.value.slug) await setPage({ db, shop, org }, b.value.slug);
    await audit(db, shop.id, user.id, 'settings_changed', b.key, b.key === 'privacy' ? null : { from, to });
    return { ok: true };
  });
}
/** The parts of the UK, which have different alcohol rules. */
export const NATIONS = ['england', 'wales', 'scotland', 'northern_ireland'];

/** Choose and set up a plug-in. It is only switched on once it has answered. */
export async function saveIntegration({ db, shop, org, user, http }, b) {
  await Guard.password(db, user, b.password);
  const kind = oneOf(b.kind, 'Kind', Object.keys(KINDS)), { registry } = KINDS[kind], plugin = registry.get(b.provider), { plain, secret: typed } = registry.check(b.provider, b.values ?? {});
  const secrets = {};
  for (const f of plugin.fields ?? []) if (f.secret) { const v = typed[f.name] ?? await secret(db, shop.id, `${kind}:${b.provider}:${f.name}`); if (v) secrets[f.name] = v; else if (!f.optional) { if (kind !== 'catalogue') fail('invalid', `${f.label} is needed`); } }
  let live = false, label = '';
  if (plugin.setup) { const r = await plugin.setup({ ...plain, ...secrets, http }); if (r.choose) return r; live = r.live; label = r.label ?? ''; }
  await db.tx(async () => {
    const from = (await settings(db, shop.id))[kind];
    if (from.provider !== b.provider) await registry.get(from.provider).leave?.({ db, org });
    await db.run('DELETE FROM secrets WHERE shop_id=? AND name LIKE ?', shop.id, `${kind.replaceAll('_', '\\_')}:%`);
    for (const [k, v] of Object.entries(secrets)) await saveSecret(db, shop.id, `${kind}:${b.provider}:${k}`, v);
    await keep(db, shop.id, kind, { provider: b.provider, values: plain, live, label }); await plugin.join?.({ db, org });
    await audit(db, shop.id, user.id, 'settings_changed', kind, { from: from.provider, to: b.provider, live });
  });
  return { ok: true };
}
/** Try out the chosen plug-in, where it has a test. */
export async function testIntegration({ db, shop, user }, b) {
  const kind = oneOf(b.kind, 'Kind', Object.keys(KINDS)), i = await integration(db, shop.id, kind);
  if (typeof i.plugin.test !== 'function') fail('invalid', 'There is nothing to test for this one');
  try { await i.plugin.test(i.options); } catch (e) { fail('test_failed', `It did not work: ${e.message}`, 409); }
  await audit(db, shop.id, user.id, 'integration_test', kind);
  return { ok: true };
}

/** What a key for another system may do. */
export const SCOPES = { 'products:read': 'Read products and stock', 'stock:write': 'Book in and count stock', 'sales:read': 'Read sales, without names', 'orders:write': 'Send in customer orders, such as from a delivery app', 'temperatures:write': 'Send in fridge temperatures' };
/** Make a key for another system. It is shown once. */
export async function newKey({ db, shop, org, user }, b) {
  await Guard.password(db, user, b.password);
  const scopes = Object.keys(SCOPES).filter(s => b.scopes?.includes?.(s)); if (!scopes.length) fail('invalid', 'Choose what the key can do');
  const t = `stk_${token()}`, key = await db.insert('INSERT INTO api_keys (shop_id,org_id,name,key_hash,scopes,created_by,created_at) VALUES (?,?,?,?,?,?,?)', shop.id, org, text(b.name, 'Name', { max: 60 }), sha(t), scopes.join(' '), user.id, now());
  await audit(db, shop.id, user.id, 'key_made', key, { scopes });
  return { key: t };
}
/** Switch a key off for good. */
export async function revokeKey({ db, shop, user }, b) {
  if (!await db.run('UPDATE api_keys SET revoked_at=? WHERE id=? AND revoked_at IS NULL', now(), id(b.id))) fail('missing', 'Key not found', 404);
  await audit(db, shop.id, user.id, 'key_revoked', id(b.id)); return { ok: true };
}

/** Print a test page or open the drawer from the Set up screen. */
export async function testPrinter({ db, shop, user }, b) {
  const s = await settings(db, shop.id);
  if (s.printer.mode === 'none') fail('no_printer', 'Save how the printer is connected first', 409);
  const what = oneOf(b.what, 'Test', ['page', 'drawer0', 'drawer1']);
  const job = await queuePrint(db, shop.id, what === 'page' ? testPage(shop, s) : kickBytes({ pin: what === 'drawer1' ? 1 : 0, pulse: s.drawer.pulse }), null);
  await audit(db, shop.id, user.id, 'equipment_test', what);
  return { job };
}
/** Make a new token for the print helper. The old one stops working. */
export async function newAgentToken({ db, shop, user }, b) {
  await Guard.password(db, user, b.password);
  const t = token();
  await db.run('UPDATE shops SET agent_token_hash=? WHERE id=?', sha(t), shop.id);
  await audit(db, shop.id, user.id, 'agent_token_changed', shop.id);
  return { token: t };
}
/** Add a category for this shop only, or change one it added. */
export async function saveCategory(ctx, b) {
  const { db, shop, user } = ctx;
  const name = text(b.name, 'Name', { max: 40 });
  const have = b.id == null ? null : id(b.id), v = [name, oneOf(b.vatRate, 'VAT rate', config.tax.vatRates), oneOf(b.rule, 'Age rule', Object.keys(config.age.rules))];
  if (await db.get('SELECT 1 FROM categories WHERE lower(name)=lower(?) AND id IS DISTINCT FROM ?', name, have)) fail('exists', 'That category already exists', 409);
  if (have) {
    const old = await db.get('SELECT name,vat_rate,rule FROM categories WHERE id=? AND shop_id=?', have, shop.id) ?? fail('standard', 'The standard categories cannot be changed. Add your own instead.', 409);
    await db.run('UPDATE categories SET name=?,vat_rate=?,rule=? WHERE id=?', ...v, have); await audit(db, shop.id, user.id, 'category_changed', have, { from: old, to: v }); return { id: have, undo: await canUndo(ctx, 'edit', `Change to ${name}`, { rows: [{ table: 'categories', id: have, name, changes: changesIn(old, { name: v[0], vat_rate: v[1], rule: v[2] }) }] }) };
  }
  const n = await db.insert('INSERT INTO categories (shop_id,name,vat_rate,rule) VALUES (?,?,?,?)', shop.id, ...v);
  await audit(db, shop.id, user.id, 'category_added', n, { name, vatRate: b.vatRate, rule: b.rule });
  return { id: n };
}
