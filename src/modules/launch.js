// Is Stokzo running, who is watching it, and is the business behind it ready to open?
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { text } from '../shared/Validator.js';
import { legalReady } from './legal.js';
import { tellDeskPhones } from './push.js';

const W = config.watch, started = Date.now();
/** Read or write one small note about the whole system. */
const read = async (db, key) => db.get('SELECT value,at FROM system_state WHERE key=?', key), write = (db, key, value) => db.run('INSERT INTO system_state (key,value) VALUES (?,?) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,at=now()', key, value);
/** Minutes since a moment. */
const minutes = at => (Date.now() - Date.parse(at)) / 6e4;
let last = { at: 0 };
/** How things are, in words anybody may read. Kept for a few seconds, so many visitors cost nothing. */
export async function status(db, watcher = false) {
  if (Date.now() - last.at > 5000) { const parts = [{ name: 'Tills and sign-in', ok: true }]; try { const beat = await read(db, 'beat'), mail = await db.desk(() => db.get('SELECT * FROM desk_mail()')), fresh = Date.now() - started < W.jobsLateMinutes * 6e4; parts.push({ name: 'Records', ok: true }, { name: 'Emails and alerts', ok: !(mail.oldest && minutes(mail.oldest) > W.mailLateMinutes) }, { name: 'Daily jobs', ok: fresh || (!!beat && minutes(beat.at) < W.jobsLateMinutes) }); } catch { parts[0].ok = false; parts.push({ name: 'Records', ok: false }); } last = { at: Date.now(), ok: parts.every(p => p.ok), parts }; }
  if (watcher && last.ok) await write(db, 'watched', 'yes').catch(() => {}); return { ok: last.ok, parts: last.parts, at: new Date(last.at).toISOString() };
}
/** Show that the background jobs are alive, and tell the desk when emails have stopped. */
export async function heartbeat(db) { await write(db, 'beat', String(process.pid)); await db.desk(async () => { const m = await db.get('SELECT * FROM desk_mail()'); if (m.oldest && minutes(m.oldest) > W.mailLateMinutes) await tellDeskPhones(db, { title: 'Emails are stuck', body: `${m.waiting} emails and alerts are waiting. The oldest has waited ${Math.round(minutes(m.oldest))} minutes.`, view: 'desk' }, `stuck:${new Date().toISOString().slice(0, 13)}`); }); }

/** What only a person can say is done. docs/legal/launch-checklist.md explains each one. */
const BY_HAND = { company: 'The company is registered', bank: 'A business bank account is open', ico: 'The ICO data protection fee is paid', insurance: 'Professional, cyber and public liability insurance is in place', helpers: 'Data agreements with Google Cloud, email and Stripe are signed', dpia: 'The risk assessment is finished and signed', breach: 'The breach plan has been practised', security: 'Somebody independent has tested the security', accountant: 'An accountant has checked VAT and pay', name: 'The name has been searched on the trade mark register', devices: 'Tried with a real scanner, printer, drawer and card machine', languages: 'Native speakers have checked the translations', pilot: 'One friendly shop has run it for 4 weeks beside its old till' };
/** The list before opening: what the server can see, and what somebody has ticked. */
export async function launch({ db, mailOn, appUrl }) {
  const said = JSON.parse((await read(db, 'launch'))?.value ?? '{}'), seen = await read(db, 'watched'), c = config.company, ready = [
    ['The company’s details are filled in', !!(c.name && c.number && c.address && c.email), 'Fill in "company" in the settings file. They go into every legal page.'], ['A solicitor has approved the legal pages', legalReady(), 'Set legal.approvedBy and legal.approvedOn once a solicitor has read them.'], ['Emails really send', !!mailOn, 'Set SMTP_URL and MAIL_FROM.'], ['It has its own secure web address', /^https:\/\/(?!.*(?:run\.app|localhost))/.test(appUrl), 'Buy a web address and point it here.'],
    ['Shops can pay', config.plans.provider !== 'none' && !!process.env.STRIPE_KEY && !!process.env.STRIPE_WEBHOOK_SECRET, 'Choose your prices, then set plans.provider to stripe and add the two keys.'], ['Something outside is watching', !!seen && minutes(seen.at) < 30, 'Run "npm run watch" on another computer, or let google-cloud.sh make the check.'], ['Backups are made every day', config.backup.madeByHost || !!(await read(db, 'last_backup')), 'Google Cloud makes them. Elsewhere, run "npm run backup" every day.'], ['New shops can sign up', config.app.signup, 'Set app.signup to true when everything else is done.']];
  return { auto: ready.map(([title, ok, fix]) => ({ title, ok, fix })), hand: Object.entries(BY_HAND).map(([key, title]) => ({ key, title, ok: !!said[key], note: said[key]?.note ?? '', by: said[key]?.by ?? null, at: said[key]?.at ?? null })) };
}
/** Tick something, or take the tick away. */
export async function launchTick({ db, person }, b) { if (!Object.hasOwn(BY_HAND, b.key)) fail('invalid', 'Choose something on the list'); return db.tx(async () => { const said = JSON.parse((await db.get(`SELECT value FROM system_state WHERE key='launch' FOR UPDATE`))?.value ?? '{}'); if (b.done === true) said[b.key] = { by: person.name.split(' ')[0], at: new Date().toISOString(), note: text(b.note, 'Note', { max: 200, optional: true }) ?? '' }; else delete said[b.key]; await write(db, 'launch', JSON.stringify(said)); return { ok: true }; }); }
