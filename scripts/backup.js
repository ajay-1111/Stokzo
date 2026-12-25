// npm run backup        safe while the shop is open. Makes one encrypted file, reads it back to check it, and deletes old ones.
// Needs DATABASE_ADMIN_URL and SECRET_KEY (or BACKUP_KEY for a separate key). BACKUP_DIR chooses the folder. Copy the file somewhere else.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { config } from '../src/shared/Config.js';
import { BackupFile } from '../src/shared/BackupFile.js';
import { Vault } from '../src/shared/Vault.js';

const env = process.env, url = env.DATABASE_ADMIN_URL, dir = env.BACKUP_DIR ?? 'backups';
if (!url) { console.error('Set DATABASE_ADMIN_URL'); process.exit(1); }
const keys = Vault.loadKeys({ SECRET_KEY: env.BACKUP_KEY ?? env.SECRET_KEY, SECRET_KEY_OLD: env.SECRET_KEY_OLD }), NAME = /^stokzo-\d{4}-\d{2}-\d{2}T[\d-]+Z\.dump\.enc$/;
/** Run a PostgreSQL tool and wait for it. The address goes in the environment, so it never shows in the list of running programs. */
export function tool(name, args, stdio, address) {
  const u = new URL(address), dir = env.PG_TOOLS, p = spawn(dir ? join(dir, name) : name, args, { stdio, env: { ...env, ...(dir ? { LD_LIBRARY_PATH: join(dir, 'lib') } : {}), PGHOST: u.searchParams.get('host') ?? u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: u.pathname.slice(1), PGSSLMODE: u.searchParams.get('sslmode') ?? 'prefer' } });
  return { p, done: new Promise((ok, no) => { p.on('error', () => no(new Error(`${name} is not installed on this computer`))); p.on('close', c => (c ? no(new Error(`${name} failed`)) : ok())); }) };
}
/** Make, check and tidy. */
async function backup() {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `stokzo-${new Date().toISOString().replace(/[:.]/g, '-')}.dump.enc`), part = `${file}.part`, work = await mkdtemp(join(tmpdir(), 'stokzo-'));
  try {
    const d = tool('pg_dump', ['--format=custom', '--no-owner'], ['ignore', 'pipe', 'inherit'], url);
    await Promise.all([BackupFile.write(d.p.stdout, part, keys[0]), d.done]);
    const plain = join(work, 'check.dump'); await BackupFile.read(part, plain, keys); await tool('pg_restore', ['--list', plain], ['ignore', 'ignore', 'inherit'], url).done;
    await rename(part, file);
  } finally { await rm(work, { recursive: true, force: true }); await rm(part, { force: true }); }
  const c = new pg.Client({ connectionString: url }); await c.connect(); await c.query(`INSERT INTO system_state (key,value,at) VALUES ('last_backup','ok',now()) ON CONFLICT (key) DO UPDATE SET at=now()`); await c.end();
  for (const f of await readdir(dir)) if (NAME.test(f) && Date.now() - (await stat(join(dir, f))).mtimeMs > config.retention.backupDays * 864e5) await rm(join(dir, f));
  console.log(`Backup saved, encrypted and checked: ${file}`);
}
if (process.argv[1]?.endsWith('backup.js')) await backup().catch(e => { console.error(e.message); process.exit(1); });
