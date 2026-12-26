// npm run watch -- --url https://your-address        watches Stokzo from another computer, and tells you when it is down and when it is back.
// It must not run on the same server, because a server that is down cannot say so. Set SMTP_URL, MAIL_FROM and WATCH_EMAIL to get an email. Set WATCH_WEBHOOK to also tell another system.
import { parseArgs } from 'node:util';
import { config } from '../src/shared/Config.js';
import { Watcher } from '../src/shared/Watcher.js';

const { values: v } = parseArgs({ options: { url: { type: 'string' }, once: { type: 'boolean' } } }), env = process.env, url = v.url ?? env.APP_URL;
if (!url) { console.error('Say what to watch: npm run watch -- --url https://your-address'); process.exit(1); }
/** Write a line with the time. */
const say = words => console.log(`${new Date().toISOString()} ${words}`);
/** Send an email, and a message to another system, if they are set up. One failing never stops the other. */
async function tell({ title, body }) {
  say(`${title}. ${body}`); const jobs = [];
  if (env.SMTP_URL && env.WATCH_EMAIL) jobs.push((async () => { const { createTransport } = (await import('nodemailer')).default; await createTransport(env.SMTP_URL).sendMail({ from: env.MAIL_FROM, to: env.WATCH_EMAIL, subject: title, text: `${body}\n\n${url}` }); })());
  if (env.WATCH_WEBHOOK) jobs.push(fetch(env.WATCH_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, body, url }), signal: AbortSignal.timeout(10_000) }));
  for (const r of await Promise.allSettled(jobs)) if (r.status === 'rejected') say(`Could not tell: ${r.reason.message}`);
}
const watcher = new Watcher({ url, tell });
if (v.once) { const r = await watcher.look(); say(r.ok ? 'Running' : `Not right: ${r.why}`); process.exit(r.ok ? 0 : 1); }
say(`Watching ${url} every ${config.watch.everySeconds} seconds`); await watcher.look(); setInterval(() => watcher.look(), config.watch.everySeconds * 1000);
