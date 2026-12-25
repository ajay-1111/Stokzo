// npm run reset -- --email you@example.com
// Run on the server when an owner is locked out and email is not working. Sets a new password, turns off two-step sign-in and signs them out.
import { parseArgs } from 'node:util';
import { randomBytes } from 'node:crypto';
import { Database } from '../src/shared/Database.js';
import { Vault } from '../src/shared/Vault.js';
import { audit } from '../src/shared/AuditTrail.js';

const { values: a } = parseArgs({ options: { email: { type: 'string' } } }), db = new Database(process.env.DATABASE_URL, { vault: new Vault(Vault.loadKeys()) });
let u; for (const f of db.vault.fingerprints(a.email ?? '')) u ??= await db.get('SELECT * FROM auth_by_email(?)', f);
if (!u) { console.error('No one has that email. Use: npm run reset -- --email you@example.com'); process.exitCode = 1; } else {
  const password = randomBytes(15).toString('base64url');
  await db.as({ org: u.org_id, shop: u.shop_id }, () => db.tx(async () => {
    await db.run('UPDATE users SET password_hash=?,password_at=now(),totp_on=0,totp_secret=NULL,recovery=NULL WHERE id=?', await db.vault.hash(password), u.id);
    await db.run('DELETE FROM sessions WHERE user_id=?', u.id); await audit(db, u.shop_id, null, 'password_reset_on_server', u.id);
  }));
  console.log(`New password: ${password}\nIt is shown once. Two-step sign-in is off, so turn it on again after signing in.`);
}
await db.close();
