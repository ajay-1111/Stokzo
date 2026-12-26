// npm run rotate        encrypts everything again with a new master key.
// 1. Make a key with "npm run key". 2. Put it in SECRET_KEY and move the previous one to SECRET_KEY_OLD. 3. Restart the app. 4. Run this.
// Keep the old key in SECRET_KEY_OLD afterwards: it still proves records made before today, and opens passwords until each person next signs in.
import pg from 'pg';
import { Vault } from '../src/shared/Vault.js';

/** Every encrypted column, and the label each value was tied to. The key that signs phone alerts stays under the key it was made with, so phones do not have to join again. Add a line here when a new one is added. */
const SEALED = [
  ['support_people', 'email_enc', () => 'email', ['id']], ['support_people', 'totp_secret', r => `desk:${r.id}`, ['id']], ...['token_enc', 'subject_enc', 'name_enc', 'email_enc'].map(c => ['tickets', c, () => 'ticket', ['id']]), ...['body_enc', 'name_enc'].map(c => ['ticket_lines', c, () => 'ticket', ['id']]), ['ticket_files', 'data_enc', () => 'ticket', ['id']], ['support_accounts', 'notes_enc', () => 'ticket', ['org_id']],
  ['users', 'email_enc', () => 'email', ['id']], ['users', 'totp_secret', r => `totp:${r.id}`, ['id']], ['secrets', 'value', r => `${r.shop_id}:${r.name}`, ['shop_id', 'name']],
  ['log_entries', 'detail', () => 'log', ['id']], ['log_entries', 'note', () => 'log', ['id']], ['retained_people', 'data_enc', () => 'retained', ['user_id']],
  ...['person_enc', 'detail_enc', 'outcome_enc'].map(c => ['privacy_requests', c, () => 'privacy', ['id']]), ...['name_enc', 'email_enc', 'phone_enc'].map(c => ['customers', c, () => 'customer', ['id']]), ['staff_records', 'note_enc', () => 'staff', ['id']],
  ['push_devices', 'address_enc', () => 'push', ['id']], ['supplier_links', 'key_enc', r => `wholesale:${r.supplier_id}`, ['supplier_id']], ['shelf_photos', 'photo_enc', () => 'shelf', ['id']], ...['show_enc', 'said_enc'].map(c => ['till_screens', c, () => 'screen', ['id']]), ['id_checks', 'remote', () => 'id', ['id']], ...['name_enc', 'phone_enc'].map(c => ['tabs', c, () => 'tab', ['id']]), ...['name_enc', 'phone_enc', 'note_enc'].map(c => ['web_orders', c, () => 'web', ['id']]), ...['recipient', 'body', 'view'].map(c => ['outbox', c, () => 'outbox', ['id']]),
];
/** Columns that are also found by a fingerprint, which has to be made again with the new key. Gift and loyalty card numbers are not kept, so SECRET_KEY_OLD must stay for those. */
const FOUND = { email_enc: 'email_hash', phone_enc: 'phone_hash' }, FOUND_IN = ['users', 'customers', 'support_people', 'tickets'];
const env = process.env; if (!env.DATABASE_ADMIN_URL || !env.SECRET_KEY_OLD) { console.error('Set DATABASE_ADMIN_URL, SECRET_KEY (new) and SECRET_KEY_OLD (previous)'); process.exit(1); }
const vault = new Vault(Vault.loadKeys()), c = new pg.Client({ connectionString: env.DATABASE_ADMIN_URL }); let n = 0;
await c.connect();
try {
  await c.query('BEGIN');
  for (const [table, column, label, keys] of SEALED) for (const r of (await c.query(`SELECT ${[...keys, column].join(',')} FROM ${table} WHERE ${column} IS NOT NULL AND ${column}<>'' AND ${column} NOT LIKE $1 FOR UPDATE`, [`${vault.keyId}.%`])).rows) {
    const plain = vault.unlock(r[column], label(r)); n++;
    await c.query(`UPDATE ${table} SET ${column}=$1${FOUND[column] && FOUND_IN.includes(table) ? `,${FOUND[column]}='${vault.fingerprint(plain)}'` : ''} WHERE ${keys.map((k, i) => `${k}=$${i + 2}`).join(' AND ')}`, [vault.lock(plain, label(r)), ...keys.map(k => r[k])]);
  }
  await c.query('COMMIT'); console.log(`Done. ${n} values now use the new key. Keep the old key in SECRET_KEY_OLD.`);
} catch (e) { await c.query('ROLLBACK'); console.error(`Nothing was changed: ${e.message}`); process.exitCode = 1; } finally { await c.end(); }
