// Tells people about their shifts, hours and holidays. Changes wait a few minutes, so a whole week planned at once is one email.
import { tellPhones } from './push.js';
import { config } from '../shared/Config.js';
import { local, niceDay } from '../shared/Clock.js';
import { settings } from './settings.js';
import { queueEmail, addressOf } from './notify.js';

/** Remember that somebody should be told. The last person to change something is never emailed about their own change. */
export async function tell({ db, shop, user }, userId, kind, detail = '') {
  if (userId !== user.id && (await settings(db, shop.id)).notices[kind]) await db.run('INSERT INTO notices (shop_id,user_id,kind,detail) VALUES (?,?,?,?)', shop.id, userId, kind, detail);
}
/** What each kind of email says. Amounts of pay are never included. */
const SAY = {
  /** The shifts ahead, as they are now. */
  shifts: async (db, shop, u) => {
    const ahead = await db.all('SELECT starts_at,ends_at,note FROM rota WHERE user_id=? AND ends_at>now() ORDER BY starts_at LIMIT 21', u.id), t = d => local(shop.timezone, d);
    return { pic: 'shifts', title: 'Your shifts have changed', lead: ahead.length ? `these are your next shifts at ${shop.name}.` : `you have no shifts planned at ${shop.name} right now.`, button: 'See my shifts', items: ahead.map(s => [niceDay(t(s.starts_at).date), `${t(s.starts_at).time} to ${t(s.ends_at).time}`, s.note ?? '']) };
  },
  /** Hours that were checked. */
  hours: async (db, shop, u, details) => ({ pic: 'hours', title: 'Your hours were checked', lead: `these hours at ${shop.name} were approved or corrected.`, button: 'See my hours', note: 'If something looks wrong, open My work and press "Something wrong?".', items: details.map(d => d.split('|')) }),
  /** Answers to holiday requests. */
  leave: async (db, shop, u, details) => ({ pic: 'shifts', title: 'Your time off', lead: `${shop.name} has answered your request.`, button: 'See my holidays', items: details.map(d => d.split('|')) }),
};
/** Send one shop's waiting notices, once nothing new has been added for a few minutes. Several servers can do this together. */
export async function sendNotices(db, shop, quietMinutes = config.email.quietMinutes) {
  const ready = await db.all('SELECT user_id,kind FROM notices GROUP BY user_id,kind HAVING MAX(at) <= now()-make_interval(mins=>?)', quietMinutes); let sent = 0;
  for (const { user_id, kind } of ready) sent += await db.tx(async () => {
    const rows = await db.all('DELETE FROM notices WHERE user_id=? AND kind=? RETURNING id,detail', user_id, kind); if (!rows.length) return 0; // another server was first
    const u = await db.get('SELECT * FROM users WHERE id=? AND active=1', user_id); if (!u) return 0;
    const { items, title, lead, ...v } = await SAY[kind](db, shop, u, [...new Set(rows.sort((a, b) => a.id - b.id).map(r => r.detail))]), hello = `Hi ${u.name.split(' ')[0]}, ${lead}`; await tellPhones({ db, shop }, 'rota', { title, body: lead, view: 'mine' }, `notice:${kind}:${user_id}:${rows.at(-1).id}`, { only: user_id }); if (!u.email_enc) return 0;
    await queueEmail(db, shop.id, addressOf(db, u), title, `${hello}\n\n${items.map(i => i.filter(Boolean).join('  ')).join('\n')}\n\n${shop.name}`, `notice:${kind}:${user_id}:${rows.at(-1).id}`, { ...v, shop: shop.name, title, lead: hello, groups: items.length ? [{ title: shop.name, items }] : [] });
    return 1;
  });
  return sent;
}
