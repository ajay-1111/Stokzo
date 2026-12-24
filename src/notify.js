import { now } from './core.js';
import { message } from './mail.js';

/** Emails are saved first and sent afterwards, so a mail failure never affects a sale or a payslip. */
export const queueEmail = (db, shopId, to, subject, body, dedupe = null, view = null) =>
  db.run('INSERT OR IGNORE INTO outbox (shop_id,recipient,subject,body,dedupe_key,created_at,view) VALUES (?,?,?,?,?,?,?)', shopId, to, subject.replace(/[\r\n]+/g, ' '), body, dedupe, now(), view && JSON.stringify(view));

export async function makeSender(env, appUrl) {
  if (!env.SMTP_URL) return async m => { console.log(`[email not sent: SMTP_URL is not set] to ${m.recipient}: ${m.subject}`); return 'not_sent'; };
  const { default: nodemailer } = await import('nodemailer');
  const transport = nodemailer.createTransport(env.SMTP_URL);
  return async m => { await transport.sendMail(message(m, { from: env.MAIL_FROM, appUrl })); return 'sent'; };
}

let busy = false;
export async function flushOutbox(db, send) {
  if (busy) return;
  busy = true;
  try {
    for (const m of db.all(`SELECT * FROM outbox WHERE status='queued' AND attempts<6 ORDER BY id LIMIT 25`)) {
      try { db.run('UPDATE outbox SET status=? WHERE id=?', await send(m), m.id); }
      catch (e) { db.run(`UPDATE outbox SET attempts=attempts+1, last_error=?, status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'queued' END WHERE id=?`, String(e.message).slice(0, 300), m.id); }
    }
  } finally { busy = false; }
}
