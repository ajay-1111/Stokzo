// Camera jump: the moments worth watching, each with a way to open the shop's own camera recorder at that second. Video never comes to Stokzo.
import { config } from '../shared/Config.js';
import { fail } from '../shared/errors.js';
import { fromNow } from '../shared/Clock.js';
import { list, oneOf, text } from '../shared/Validator.js';
import { audit } from '../shared/AuditTrail.js';
import { settings } from './settings.js';

const C = config.cameras, SEES = ['till', 'door', 'shelves', 'stockroom'];
/** Check the owner's list of cameras. In the address, {camera} is the name the recorder uses, and the times are filled in when it is opened. */
export function checkCameras(b) {
  const address = text(b.address, 'Address', { max: 500, optional: true }) ?? ''; if (address && (!/^https?:\/\/[^\s<>"']+$/.test(address) || !/\{(start|time|iso)\}/.test(address))) fail('invalid', 'The address should start with http, and say where the time goes, such as {start}');
  return { address, list: list(b.list ?? [], 'Cameras', { min: 0, max: C.most }).map(c => ({ name: text(c.name, 'Name', { max: 40 }), id: text(c.id, 'Name in the recorder', { max: 60, optional: true }) ?? '', sees: oneOf(c.sees, 'What it sees', SEES) })) };
}
const WHAT = { refund: 'Refund', no_sale: 'Drawer opened, no sale', pay_out: 'Cash taken out', theft: 'Written off as stolen', manual: 'Typed in by hand', help: 'Call for help', incident: 'Incident' };
/** The last few days, newest first. Who did it is shown, because the owner needs to ask them. */
export async function moments({ db, shop, user }) {
  const from = fromNow({ days: -C.daysBack }), rows = await db.all(`SELECT * FROM (
    SELECT 'refund' AS what,s.created_at AS at,-(SELECT SUM(amount) FROM payments WHERE sale_id=s.id)::int AS amount,s.note AS note,u.name AS by,'till' AS sees FROM sales s JOIN users u ON u.id=s.user_id WHERE s.kind='refund' AND s.created_at>?
    UNION ALL SELECT d.kind,d.at,NULLIF(d.amount,0),d.reason,u.name,'till' FROM drawer_events d JOIN users u ON u.id=d.user_id WHERE d.kind IN ('no_sale','pay_out') AND d.at>?
    UNION ALL SELECT 'theft',m.at,NULL,-m.qty||' '||p.name,u.name,'shelves' FROM stock_movements m JOIN products p ON p.id=m.product_id LEFT JOIN users u ON u.id=m.user_id WHERE m.reason='theft' AND m.qty<0 AND m.at>?
    UNION ALL SELECT 'manual',s.created_at,l.line_total,l.name,u.name,'till' FROM sale_lines l JOIN sales s ON s.id=l.sale_id JOIN users u ON u.id=s.user_id WHERE l.manual_reason IS NOT NULL AND s.kind='sale' AND l.line_total>=? AND s.created_at>?
    UNION ALL SELECT 'help',a.at,NULL,'',u.name,'till' FROM audit_log a JOIN users u ON u.id=a.user_id WHERE a.action='help_called' AND a.at>?
    UNION ALL SELECT 'incident',e.at,NULL,'',u.name,'door' FROM log_entries e JOIN users u ON u.id=e.user_id WHERE e.kind='incident' AND e.at>?) x ORDER BY at DESC LIMIT 200`, from, from, from, config.push.refundOver, from, from, from);
  return { days: C.daysBack, before: C.beforeSeconds, after: C.afterSeconds, cameras: (await settings(db, shop.id)).cameras, list: rows.filter(r => r.what !== 'help' || user.role !== 'staff').map(r => ({ ...r, title: WHAT[r.what] })) };
}
/** Write down that somebody opened the cameras and why, as good practice for CCTV asks. */
export async function cameraLooked({ db, shop, user }, b) { await audit(db, shop.id, user.id, 'camera_opened', text(b.camera, 'Camera', { max: 60 }), { why: text(b.why, 'Why', { max: 120 }), at: text(b.at, 'Time', { max: 40 }) }); return { ok: true }; }
