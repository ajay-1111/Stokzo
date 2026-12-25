// Shows or sends one of every email Stokzo writes, using a made-up shop, so the designs can be checked in a real inbox.
//   node scripts/sample-emails.js --save folder             makes one page to look through
//   node scripts/sample-emails.js --to me@example.com       sends them, with SMTP_URL and MAIL_FROM
//   node scripts/sample-emails.js --to me@example.com --gmail shop@gmail.com     sends them from a Gmail account; asks for its app password and does not keep it
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { message, renderEmail } from '../src/modules/mail.js';
import { openEmail } from '../src/integrations/email.js';

const args = process.argv.slice(2), after = name => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; }, appUrl = 'https://stokzo.example';
const samples = JSON.parse(readFileSync(new URL('../assets/email/samples.json', import.meta.url), 'utf8')), picture = k => `data:image/png;base64,${readFileSync(new URL(`../assets/email/${k}.png`, import.meta.url)).toString('base64')}`;
/** Make text safe inside a page. */
const safe = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/** Ask for something without showing it. */
const askHidden = text => new Promise(done => { const r = createInterface({ input: process.stdin, output: process.stdout, terminal: true }); r.question(text, a => { r.close(); console.log(); done(a.trim()); }); r._writeToOutput = () => {}; });

if (after('--save')) {
  const folder = after('--save'); mkdirSync(folder, { recursive: true });
  writeFileSync(`${folder}/stokzo-emails.html`, `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stokzo emails</title><style>body{margin:0;background:#fbf1f3;color:#1c1014;font:400 16px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif}main{max-width:660px;margin:auto;padding:24px 10px}h1{font-weight:400}section{margin:28px 0}h2{font-size:17px;font-weight:600;margin:0}p{margin:0 0 8px;color:#6d5b60;font-size:14px}iframe{width:100%;border:0;border-radius:14px;background:#fff;display:block}</style></head><body><main><h1>Every email Stokzo sends</h1><p>From a made-up shop. The buttons lead nowhere.</p>${samples.map(m => `<section><h2>${safe(m.subject)}</h2><p>Goes to: ${safe(m.for)}</p><iframe title="${safe(m.subject)}" sandbox="allow-same-origin" onload="this.style.height=this.contentDocument.documentElement.scrollHeight+'px'" srcdoc="${safe(renderEmail(m.view, { appUrl, picture }))}"></iframe></section>`).join('')}</main></body></html>`);
  console.log(`Saved ${samples.length} emails to ${folder}/stokzo-emails.html`);
} else if (after('--to')) {
  const to = after('--to'), from = after('--gmail'), env = { ...process.env };
  if (from) { const word = (await askHidden(`App password for ${from} (nothing shows as you type): `)).replace(/\s/g, ''); env.SMTP_URL = `smtps://${encodeURIComponent(from)}:${encodeURIComponent(word)}@smtp.gmail.com:465`; env.MAIL_FROM = `Stokzo <${from}>`; }
  const send = await openEmail({ ...env, EMAIL_PROVIDER: 'smtp' }, console.log);
  for (const [i, m] of samples.entries()) { await send(message({ recipient: to, subject: `[Sample ${i + 1} of ${samples.length}] ${m.subject}`, body: m.body, view: JSON.stringify(m.view) }, { appUrl })); console.log(`Sent ${i + 1} of ${samples.length}: ${m.subject}`); }
  console.log(`Done. Look in ${to}, and in Spam if they are not there.`); process.exit(0);
} else { console.log('Use --save folder, or --to address. The top of this file explains.'); process.exitCode = 1; }
