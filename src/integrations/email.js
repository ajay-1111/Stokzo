// How emails leave the server. Chosen by EMAIL_PROVIDER, or by whether SMTP_URL is set.
import { Registry } from '../shared/Registry.js';

/** Emails are written to the log by subject only. For trying things out. */
const none = { name: 'none', title: 'Do not send',
  /** Note that an email was not sent. */
  async open({ log }) { return async m => { log({ level: 'info', event: 'email_not_sent', subject: m.subject }); return 'not_sent'; }; } };

/** Any email company: they all offer an SMTP address. */
const smtp = { name: 'smtp', title: 'SMTP',
  /** Connect to the address in SMTP_URL. Certificates are always checked. */
  async open({ env }) {
    if (!env.SMTP_URL || !env.MAIL_FROM) throw new Error('Set SMTP_URL and MAIL_FROM to send email');
    const { default: nodemailer } = await import('nodemailer'), transport = nodemailer.createTransport(env.SMTP_URL, { pool: true, disableFileAccess: true, disableUrlAccess: true });
    return async m => { await transport.sendMail({ from: env.MAIL_FROM, ...m }); return 'sent'; };
  } };

/** Every way of sending email. */
export const email = new Registry('Email', ['open']);
for (const p of [none, smtp]) email.register(p);
/** Get the sender this server should use. */
export const openEmail = (env, log) => email.get(env.EMAIL_PROVIDER ?? (env.SMTP_URL ? 'smtp' : 'none')).open({ env, log });
