// Everything an owner can change without touching code. Every change is recorded.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { int, id, text, oneOf, flag } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { Guard } from '../shared/Guard.js';
import { sha, token } from '../shared/tokens.js';
import { now } from '../shared/Clock.js';
import { KINDS } from '../integrations/index.js';
import { queuePrint, testPage, kickBytes } from './hardware.js';
import { printerProblem } from './printer-check.js';

/** What each shop starts with. */
export const DEFAULTS = {
  printer: { mode: 'none', address: '', port: 9100, name: '', width: 42, pound: 'cp858', cut: true },
  drawer: { openOnCard: false, pin: 0, pulse: 50 },
  receipt: { print: 'always', header: '', footer: 'Thank you' },
  stock: { coverDays: config.stock.coverDays, alertHour: config.stock.alertHour },
  daily: { summary: true },
  privacy: { contact: '', extra: '' },
  ...Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, { provider: v.start, values: {}, live: false, label: '' }])),
};
/** All of a shop's settings, with anything unset at its default. */
export async function settings(db, shopId) {
  const out = structuredClone(DEFAULTS);
  for (const r of await db.all('SELECT key,value FROM settings WHERE shop_id=?', shopId)) if (out[r.key]) Object.assign(out[r.key], JSON.parse(r.value));
  return out;
}
/** Store one group of settings. */
const save = (db, shopId, key, value) => db.run('INSERT INTO settings (shop_id,key,value) VALUES (?,?,?) ON CONFLICT (shop_id,key) DO UPDATE SET value=excluded.value', shopId, key, JSON.stringify(value));
/** Read a stored secret, or null. */
export async function secret(db, shopId, name) {
  const r = await db.get('SELECT value FROM secrets WHERE shop_id=? AND name=?', shopId, name);
  return r ? db.vault.unlock(r.value, `${shopId}:${name}`) : null;
}
/** Store a secret, encrypted and tied to this shop. */
const saveSecret = (db, shopId, name, value) => db.run('INSERT INTO secrets (shop_id,name,value) VALUES (?,?,?) ON CONFLICT (shop_id,name) DO UPDATE SET value=excluded.value', shopId, name, db.vault.lock(value, `${shopId}:${name}`));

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
    const p = { mode: oneOf(b.mode, 'Connection', ['none', 'network', 'windows', 'cups', 'device']), address: String(b.address ?? '').trim(), port: int(b.port ?? 9100, 'Port', { min: 1, max: 65535 }), name: String(b.name ?? '').trim(),
      width: oneOf(b.width, 'Paper width', [32, 42, 48]), pound: oneOf(b.pound, '£ sign', ['cp858', 'cp437', 'cp1252']), cut: flag(b.cut) };
    const bad = printerProblem(p); if (bad) fail('invalid', bad); return p;
  },
  /** When and how the drawer opens. */
  drawer: b => ({ openOnCard: flag(b.openOnCard), pin: oneOf(b.pin, 'Drawer socket', [0, 1]), pulse: int(b.pulse ?? 50, 'Signal length', { min: 20, max: 400 }) }),
  /** What receipts say. */
  receipt: b => ({ print: oneOf(b.print, 'When to print', ['always', 'ask']), header: text(b.header, 'Top line', { max: 160, optional: true }) ?? '', footer: text(b.footer, 'Bottom line', { max: 160, optional: true }) ?? '' }),
  /** How ordering is worked out. */
  stock: b => ({ coverDays: int(b.coverDays, 'Days each order should last', { min: 1, max: 60 }), alertHour: int(b.alertHour, 'Hour', { max: 23 }) }),
  /** The owner's morning email. */
  daily: b => ({ summary: flag(b.summary) }),
  /** What the privacy notice says about this shop. */
  privacy: b => ({ contact: text(b.contact, 'Contact', { max: 200, optional: true }) ?? '', extra: text(b.extra, 'Anything else', { max: 2000, optional: true }) ?? '' }),
};

/** Everything the Set up screen shows. Secrets are only ever shown as "saved". */
export async function getAll({ db, shop }) {
  const all = await settings(db, shop.id), seen = shop.agent_seen_at, saved = new Set((await db.all('SELECT name FROM secrets')).map(r => r.name));
  const lastJob = await db.get(`SELECT status,error FROM print_jobs WHERE status IN ('printed','failed') ORDER BY id DESC LIMIT 1`) ?? null;
  return { ...Object.fromEntries(Object.keys(CHECK).map(k => [k, all[k]])), shop: { name: shop.name, vatNumber: shop.vat_number ?? '', alcoholFrom: shop.alcohol_from, alcoholTo: shop.alcohol_to, nation: shop.nation },
    integrations: Object.entries(KINDS).map(([kind, k]) => ({ kind, title: k.title, chosen: all[kind].provider, values: all[kind].values, live: all[kind].live, label: all[kind].label, plugins: k.registry.describe().map(p => ({ ...p, fields: p.fields.map(f => (f.secret ? { ...f, saved: saved.has(`${kind}:${p.name}:${f.name}`) } : f)) })) })),
    keys: await db.all('SELECT id,name,scopes,created_at,last_used_at FROM api_keys WHERE revoked_at IS NULL ORDER BY id'),
    agent: { seenAt: seen, online: !!seen && Date.now() - Date.parse(seen) < config.printing.agentOnlineSeconds * 1e3 }, lastJob };
}
/** Change one group of settings. */
export async function saveSettings({ db, shop, user }, b) {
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
    await save(db, shop.id, b.key, to);
    await audit(db, shop.id, user.id, 'settings_changed', b.key, b.key === 'privacy' ? null : { from, to });
    return { ok: true };
  });
}
/** The parts of the UK, which have different alcohol rules. */
export const NATIONS = ['england', 'wales', 'scotland', 'northern_ireland'];

/** Choose and set up a plug-in. It is only switched on once it has answered. */
export async function saveIntegration({ db, shop, user, http }, b) {
  await Guard.password(db, user, b.password);
  const kind = oneOf(b.kind, 'Kind', Object.keys(KINDS)), { registry } = KINDS[kind], plugin = registry.get(b.provider), { plain, secret: typed } = registry.check(b.provider, b.values ?? {});
  const secrets = {};
  for (const f of plugin.fields ?? []) if (f.secret) { const v = typed[f.name] ?? await secret(db, shop.id, `${kind}:${b.provider}:${f.name}`); if (v) secrets[f.name] = v; else if (!f.optional) { if (kind !== 'catalogue') fail('invalid', `${f.label} is needed`); } }
  let live = false, label = '';
  if (plugin.setup) { const r = await plugin.setup({ ...plain, ...secrets, http }); if (r.choose) return r; live = r.live; label = r.label ?? ''; }
  await db.tx(async () => {
    const from = (await settings(db, shop.id))[kind];
    await db.run('DELETE FROM secrets WHERE shop_id=? AND name LIKE ?', shop.id, `${kind}:%`);
    for (const [k, v] of Object.entries(secrets)) await saveSecret(db, shop.id, `${kind}:${b.provider}:${k}`, v);
    await save(db, shop.id, kind, { provider: b.provider, values: plain, live, label });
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
export const SCOPES = { 'products:read': 'Read products and stock', 'stock:write': 'Book in and count stock', 'sales:read': 'Read sales, without names' };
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
/** Add a category for this shop only. */
export async function addCategory({ db, shop, user }, b) {
  const name = text(b.name, 'Name', { max: 40 });
  if (await db.get('SELECT 1 FROM categories WHERE lower(name)=lower(?)', name)) fail('exists', 'That category already exists', 409);
  const n = await db.insert('INSERT INTO categories (shop_id,name,vat_rate,rule) VALUES (?,?,?,?)', shop.id, name, oneOf(b.vatRate, 'VAT rate', config.tax.vatRates), oneOf(b.rule, 'Age rule', Object.keys(config.age.rules)));
  await audit(db, shop.id, user.id, 'category_added', n, { name, vatRate: b.vatRate, rule: b.rule });
  return { id: n };
}
