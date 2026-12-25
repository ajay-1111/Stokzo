// A plain list of what is and is not safe yet, for the owner.
import { config } from '../shared/Config.js';
import { settings } from './settings.js';
import { KINDS } from '../integrations/index.js';
import { addressOf } from './notify.js';

/** Each line says whether it is done, and how to fix it if not. */
export async function safetyCheck({ db, shop, appUrl, mailOn }) {
  const s = await settings(db, shop.id), owners = await db.all(`SELECT totp_on,email_enc FROM people WHERE role='owner' AND active=1`), backup = await db.get(`SELECT at FROM system_state WHERE key='last_backup'`);
  const late = (await db.get('SELECT COUNT(*) n FROM privacy_requests WHERE closed_at IS NULL AND due_at<now()')).n;
  return [
    { ok: owners.every(o => o.totp_on), text: 'Every owner uses two-step sign-in', fix: 'Turn it on below' },
    { ok: appUrl.startsWith('https:'), text: 'The connection is encrypted (HTTPS)', fix: 'Ask your developer to put the server behind HTTPS and set APP_URL' },
    { ok: mailOn, text: 'Emails can be sent', fix: 'Ask your developer to set SMTP_URL and MAIL_FROM' },
    { ok: config.backup.madeByHost || !!backup && Date.now() - Date.parse(backup.at) < 36 * 36e5, text: 'A backup was made in the last day and a half', fix: 'Ask your developer to schedule backups' },
    { ok: !KINDS.payments.registry.get(s.payments.provider).linked || s.payments.live, text: 'Card payments are real, not practice', fix: 'Choose your real card machine above' },
    { ok: !!s.privacy.contact, text: 'The privacy notice says who to contact', fix: 'Add a contact on the Privacy screen' },
    { ok: !late, text: 'No data protection request is overdue', fix: 'Answer it on the Privacy screen' },
    { ok: !owners.some(o => addressOf(db, o)?.endsWith('@demo.test')), text: 'No demo accounts', fix: 'Start a fresh database for the real shop' },
  ];
}
