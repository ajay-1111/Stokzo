// The inspection pack: everything Trading Standards, licensing or food safety officers usually ask to see, in one file.
import { fail } from '../shared/errors.js';
import { config } from '../shared/Config.js';
import { date } from '../shared/Validator.js';
import { local, niceDay } from '../shared/Clock.js';
import { audit } from '../shared/AuditTrail.js';
import { pdfPages, pdfText } from './pdf.js';
import { recalls, staffRecords } from './care.js';

/** Turn headings and lines into pages. Each line is wrapped to fit. */
export function pagesOf(title, sections, foot) {
  const pages = []; let c = '', y = 0; const start = () => { if (c) pages.push(c); c = pages.length ? '' : `BT /B 20 Tf 56 780 Td (${pdfText(title)}) Tj ET\n`; y = pages.length ? 790 : 745; }, put = (t, font, size, x) => { if (y < 70) start(); c += `BT /${font} ${size} Tf ${x} ${y} Td (${pdfText(t)}) Tj ET\n`; y -= size + 5; }; start();
  for (const [head, lines, none] of sections) { if (y < 120) start(); y -= 10; put(head, 'B', 13, 56); for (const l of lines.length ? lines : [none]) { let left = String(l); while (left) { const cut = left.length <= 95 ? left.length : Math.max(left.lastIndexOf(' ', 95), 40); put(left.slice(0, cut), 'R', 10, 56); left = left.slice(cut).trim(); } } }
  pages.push(c); return pdfPages(pages.map((p, i) => `${p}BT /R 8 Tf 56 36 Td (${pdfText(`${foot}. Page ${i + 1} of ${pages.length}`)}) Tj ET\n`));
}
/** Make the pack for some dates. Names of customers are never in it. */
export async function inspectionPack({ db, shop, user }, b, _, q) {
  const from = date(q.from, 'From'), to = date(q.to, 'To'); if (from > to) fail('invalid', 'Check the dates'); const today = local(shop.timezone), open = v => v && db.vault.unlock(v, 'log'), at = t => { const l = local(shop.timezone, new Date(t)); return `${l.date} ${l.time}`; };
  const ages = await db.all(`SELECT age_check AS how,COUNT(*) n FROM sales WHERE kind='sale' AND age_check IS NOT NULL AND local_date BETWEEN ? AND ? GROUP BY 1 ORDER BY 2 DESC`, from, to), entries = await db.all(`SELECT e.kind,e.detail,e.note,e.at,u.name FROM log_entries e JOIN users u ON u.id=e.user_id WHERE e.kind IN ('refusal','incident') AND (e.at AT TIME ZONE ?)::date BETWEEN ? AND ? ORDER BY e.id`, shop.timezone, from, to);
  const staff = await staffRecords({ db, shop }), done = await db.all(`SELECT day,COUNT(*) n,COUNT(*) FILTER (WHERE NOT ok) bad FROM check_results WHERE day BETWEEN ? AND ? GROUP BY 1 ORDER BY 1`, from, to), failed = await db.all('SELECT r.day,r.name,r.value::float8,r.note,u.name AS by FROM check_results r JOIN users u ON u.id=r.user_id WHERE NOT r.ok AND r.day BETWEEN ? AND ? ORDER BY r.id', from, to), stops = await recalls({ db });
  const line = e => `${at(e.at)}  ${open(e.detail)}${e.note ? `. ${open(e.note)}` : ''} (${e.name})`, look = config.age.looksOver;
  const raw = pagesOf(`Inspection pack: ${shop.name}`, [
    ['About this shop', [`${niceDay(from)} to ${niceDay(to)}, made ${niceDay(today.date)} at ${today.time}`, `Alcohol is sold from ${shop.alcohol_from} to ${shop.alcohol_to}. The till refuses it outside these hours.`, `The till asks for an age check on every restricted item, and staff ask for ID from anyone who looks under ${look}.`]],
    ['Age checks', ages.map(a => `${a.how}: ${a.n}`), 'No restricted items were sold.'], ['Refused sales', entries.filter(e => e.kind === 'refusal').map(line), 'None written down.'], ['Incidents', entries.filter(e => e.kind === 'incident').map(line), 'None written down.'],
    ['Staff training and licences', staff.list.map(r => `${r.person}: ${staff.kinds[r.kind]}, ${r.name}, done ${r.doneOn}${r.expiresOn ? `, until ${r.expiresOn}` : ''}`), 'Nothing in the staff file yet.'], ['Daily checks', done.map(d => `${d.day}: ${d.n} done${Number(d.bad) ? `, ${d.bad} needed action` : ''}`), 'No checks written down.'], ['Checks that needed action', failed.map(f => `${f.day}  ${f.name}${f.value == null ? '' : ` ${f.value} C`}: ${f.note} (${f.by})`), 'None.'],
    ['Recalled products', stops.map(r => `${r.name}: ${r.reason}. Stopped ${at(r.at)}${r.endedAt ? `, ended ${at(r.endedAt)}` : ', still stopped'}`), 'None.']], `${shop.name}. Made by ${config.app.title} from records that cannot be edited afterwards`);
  await audit(db, shop.id, user.id, 'inspection_pack', `${from} to ${to}`); return { raw, type: 'application/pdf', name: `inspection-${from}-to-${to}.pdf` };
}
