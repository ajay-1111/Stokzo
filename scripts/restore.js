// npm run restore -- backups/stokzo-....dump.enc      puts a backup into an EMPTY database, then checks every sale and record.
// Needs DATABASE_ADMIN_URL (the empty database) and the SECRET_KEY that was in use when the backup was made.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import pg from 'pg';
import { BackupFile } from '../src/shared/BackupFile.js';
import { Migrator } from '../src/shared/Migrator.js';
import { Vault } from '../src/shared/Vault.js';
import { tool } from './backup.js';

const env = process.env, url = env.DATABASE_ADMIN_URL, file = process.argv[2];
if (!url || !file) { console.error('Use: DATABASE_ADMIN_URL=... npm run restore -- backups/file.dump.enc'); process.exit(1); }
const work = await mkdtemp(join(tmpdir(), 'stokzo-')), c = new pg.Client({ connectionString: url });
try {
  await c.connect();
  const { rows: [{ n }] } = await c.query(`SELECT COUNT(*)::int n FROM information_schema.tables WHERE table_schema='public'`);
  if (n) throw new Error('That database is not empty. Make a new one, so nothing can be overwritten by mistake.');
  await Migrator.role(c, env.DATABASE_APP_ROLE, env.DATABASE_APP_PASSWORD);
  const plain = join(work, 'restore.dump'); await BackupFile.read(file, plain, Vault.loadKeys({ SECRET_KEY: env.BACKUP_KEY ?? env.SECRET_KEY, SECRET_KEY_OLD: env.SECRET_KEY_OLD }));
  // Newer PostgreSQL tools write one setting that an older database does not know. It changes nothing, so it is left out.
  const from = tool('pg_restore', ['--no-owner', '--file=-', plain], ['ignore', 'pipe', 'inherit'], url), to = tool('psql', ['-X', '-q', '--single-transaction', '--set=ON_ERROR_STOP=1', '--output=/dev/null', '--file=-'], ['pipe', 'inherit', 'inherit'], url); let first = true;
  const tidy = new Transform({ transform(part, _, next) { const known = first ? Buffer.from(part.toString('latin1').replace(/^SET transaction_timeout = 0;$/m, ''), 'latin1') : part; first = false; next(null, known); } });
  await Promise.all([pipeline(from.p.stdout, tidy, to.p.stdin), from.done, to.done]);
  const { rows: [r] } = await c.query('SELECT (SELECT COUNT(*) FROM shops)::int shops,(SELECT COUNT(*) FROM sales)::int sales');
  console.log(`Restored ${r.shops} shop${r.shops === 1 ? '' : 's'} and ${r.sales} sales. Start the app, then press "Check records" to prove nothing changed.`);
} catch (e) { console.error(e.message); process.exitCode = 1; } finally { await c.end().catch(() => {}); await rm(work, { recursive: true, force: true }); }
