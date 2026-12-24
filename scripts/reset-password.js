// npm run reset -- --email you@example.com
// Run on the server when someone is locked out. Sets a new password, turns off two-step sign-in and signs them out.
import { parseArgs } from 'node:util';
import { randomBytes } from 'node:crypto';
import { openDb, hashSecret, audit } from '../src/core.js';

const { values: a } = parseArgs({ options: { email: { type: 'string' } } });
const db = openDb(process.env.DB_PATH ?? 'data/shop.db');
const u = db.get('SELECT * FROM users WHERE email=?', a.email ?? '');
if (!u) { console.error('No one has that email. Use: npm run reset -- --email you@example.com'); process.exit(1); }
const password = randomBytes(12).toString('base64url');
db.tx(() => {
  db.run('UPDATE users SET password_hash=?,totp_on=0,totp_secret=NULL,recovery=NULL WHERE id=?', hashSecret(password), u.id);
  db.run('DELETE FROM sessions WHERE user_id=?', u.id);
  audit(db, u.shop_id, null, 'password_reset_on_server', u.id);
});
db.close();
console.log(`New password for ${u.email}: ${password}\nIt is shown once. Two-step sign-in is off, so turn it on again after signing in.`);
