// npm run backup       safe to run while the shop is open. Copy the result somewhere off-site.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
const dir = process.env.BACKUP_DIR ?? 'backups';
mkdirSync(dir, { recursive: true });
const file = `${dir}/shop-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
const db = new DatabaseSync(process.env.DB_PATH ?? 'data/shop.db');
db.prepare('VACUUM INTO ?').run(file);
db.close();
const copy = new DatabaseSync(file, { readOnly: true });
const ok = copy.prepare('PRAGMA integrity_check').get().integrity_check === 'ok';
copy.close();
if (!ok) { console.error('The backup is damaged. Try again.'); process.exit(1); }
console.log(`Backup saved and checked: ${file}`);
