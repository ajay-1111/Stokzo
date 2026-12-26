// What customers ask for that the shop does not sell. Only the thing is kept, never who asked.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { text } from '../shared/Validator.js';
import { addDays, local } from '../shared/Clock.js';
import { correct, dictionary, find, simple } from '../../shared/search.js';

/** Count one more person asking. Spelling differences count as the same thing. */
export async function askedFor({ db, shop }, b) {
  const said = text(b.name, 'What they asked for', { max: 60 }), today = local(shop.timezone).date, known = await db.all('SELECT DISTINCT name FROM asks WHERE done_at IS NULL'), near = find(said, known).items[0]?.name, name = near && Math.abs(near.length - said.length) < 4 ? near : correct(said, dictionary(known.map(k => k.name))).text;
  const sold = find(said, await db.all('SELECT name FROM products WHERE active=1')), same = sold.items.find(p => simple(p.name) === simple(said)); await db.run('INSERT INTO asks AS a (shop_id,name,day) VALUES (?,?,?) ON CONFLICT (shop_id,name,day) DO UPDATE SET times=a.times+1', shop.id, name, today);
  return { name, times: (await db.get('SELECT SUM(times) n FROM asks WHERE name=? AND day>=?', name, addDays(today, -config.asks.days))).n, stocked: same?.name ?? null };
}
/** What was asked for most, and what is worth trying. */
export async function askedList({ db, shop }) {
  const today = local(shop.timezone).date, A = config.asks; return { days: A.days, worth: A.worth, list: (await db.all('SELECT name,SUM(times) AS times,MAX(day) AS last FROM asks WHERE done_at IS NULL AND day>=? GROUP BY 1 ORDER BY 2 DESC,1 LIMIT 100', addDays(today, -A.days))).map(a => ({ ...a, times: Number(a.times), worth: Number(a.times) >= A.worth })) };
}
/** Take something off the list, because it is stocked now or never will be. */
export async function askDone({ db }, b) { if (!await db.run('UPDATE asks SET done_at=now() WHERE name=? AND done_at IS NULL', text(b.name, 'Name', { max: 60 }))) fail('missing', 'Not found', 404); return { ok: true }; }
