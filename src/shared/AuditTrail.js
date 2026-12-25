import { now } from './Clock.js';
/** The permanent record of who did what. Each entry is sealed to the one before with a key kept outside the database. */
export class AuditTrail {
  /** Add one entry. Never put names, addresses or other personal details in `detail`: entries cannot be erased. */
  static record(db, shopId, userId, action, entity, detail) {
    return db.tx(async () => {
      await db.run(`INSERT INTO audit_heads (shop_id,seq,mac) VALUES (?,0,'') ON CONFLICT DO NOTHING`, shopId);
      const head = await db.get('SELECT seq,mac FROM audit_heads WHERE shop_id=? FOR UPDATE', shopId);
      const row = [head.seq + 1, shopId, userId ?? null, action, String(entity ?? ''), detail == null ? null : JSON.stringify(detail), now()], mac = db.vault.mac([head.mac, ...row]);
      await db.run('INSERT INTO audit_log (id,shop_id,user_id,action,entity,detail,at,mac) VALUES (?,?,?,?,?,?,?,?)', ...row, mac);
      await db.run('UPDATE audit_heads SET seq=?, mac=? WHERE shop_id=?', row[0], mac, shopId);
    });
  }
  /** Sign-ins and blocked attempts. These hold network addresses, so they live apart from the permanent chain and are deleted in time. */
  static security(db, e) { return db.side('INSERT INTO security_events (org_id,shop_id,user_id,event,detail,ip,device) VALUES (?,?,?,?,?,?,?)', e.org ?? null, e.shop ?? null, e.user ?? null, e.event, e.detail ?? null, e.ip ?? null, e.device ?? null); }
}
export const audit = AuditTrail.record, securityEvent = AuditTrail.security;
