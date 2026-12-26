// npm run support -- --name "Your Name" --email you@example.com
// Adds the first lead to the support desk and prints a link to choose a password. Run it again for the same address if a lead is locked out:
// it prints a new link and turns their two-step sign-in off, so they set it up again.
import { parseArgs } from 'node:util';
import { Database } from '../src/shared/Database.js';
import { Vault } from '../src/shared/Vault.js';
import { emailAddress, text } from '../src/shared/Validator.js';
import { deskLink, deskLog } from '../src/modules/desk.js';

const { values: a } = parseArgs({ options: { name: { type: 'string' }, email: { type: 'string' } } }), db = new Database(process.env.DATABASE_URL, { vault: new Vault(Vault.loadKeys()) }), appUrl = (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
try {
  const mail = emailAddress(a.email), link = await db.desk(async () => {
    let p = await db.get('SELECT * FROM support_people WHERE email_hash=ANY(?)', db.vault.fingerprints(mail)); const again = !!p;
    if (p) { await db.run('UPDATE support_people SET active=1,totp_on=0,totp_secret=NULL,recovery=NULL WHERE id=?', p.id); await db.run('DELETE FROM support_sessions WHERE person_id=?', p.id); } else p = { id: await db.insert(`INSERT INTO support_people (name,email_hash,email_enc,role) VALUES (?,?,?,'lead')`, text(a.name, 'Name', { max: 80 }), db.vault.fingerprint(mail), db.vault.lock(mail, 'email')) };
    await deskLog(db, p.id, again ? 'let_back_in_on_server' : 'first_lead_on_server'); return deskLink(db, appUrl, p, true);
  });
  console.log(`Open this link to choose a password. It works once.\n\n${link}\n\nAfterwards, the support desk is at ${appUrl}/#desk`);
} catch (e) { console.error(`${e.message}\nUse: npm run support -- --name "Your Name" --email you@example.com`); process.exitCode = 1; }
await db.close();
