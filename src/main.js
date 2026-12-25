// Starts the server. Settings: DATABASE_URL, SECRET_KEY, APP_URL, and optionally DATABASE_ADMIN_URL, SMTP_URL, MAIL_FROM, LOG_DIR, METRICS_TOKEN, JOBS_TOKEN, ADVICE_KEY, ADVICE_URL, WORKERS, PLUGINS.
import cluster from 'node:cluster';
import { config } from './shared/Config.js';
import { Logger } from './shared/Logger.js';
import { Vault } from './shared/Vault.js';
import { Database } from './shared/Database.js';
import { Migrator } from './shared/Migrator.js';
import { openEmail } from './integrations/email.js';
import { loadPlugins } from './integrations/index.js';
import { App } from './server/App.js';
import { Jobs } from './server/Jobs.js';

const env = process.env, logger = new Logger({ dir: env.LOG_DIR }), log = logger.write;
/** Write down why we are stopping, then stop. A process in an unknown state must not take money. */
const crash = async (what, e) => { log({ level: 'error', event: what, reason: String(e?.stack ?? e) }); await logger.flush(); process.exit(1); };
process.on('uncaughtException', e => crash('crash', e)); process.on('unhandledRejection', e => crash('crash', e));

/** Build everything one worker needs, and take it apart tidily when asked to stop. */
async function work() {
  for (const k of ['DATABASE_URL', 'SECRET_KEY']) if (!env[k]) throw new Error(`Set ${k}. See .env.example`);
  await loadPlugins();
  const appUrl = (env.APP_URL ?? `http://localhost:${config.server.port}`).replace(/\/$/, ''), db = new Database(env.DATABASE_URL, { vault: new Vault(Vault.loadKeys(env)), log });
  const role = await db.get('SELECT rolsuper OR rolbypassrls AS too_strong FROM pg_roles WHERE rolname=current_user');
  if (role.too_strong) throw new Error('DATABASE_URL uses an administrator. Use the limited role made by "npm run migrate", so shops stay separated.');
  const jobs = new Jobs({ db, send: await openEmail(env, log), appUrl, log });
  // POST /tasks lets a scheduler do the waiting work on hosts that put an idle server to sleep.
  const app = new App({ db, appUrl, log, mailOn: !!env.SMTP_URL || !!env.EMAIL_PROVIDER, advice: { key: env.ADVICE_KEY, url: env.ADVICE_URL }, metricsToken: env.METRICS_TOKEN, jobsToken: env.JOBS_TOKEN, runJobs: async () => { await jobs.daily(); await jobs.sendWaiting(); } });
  await app.listen(Number(env.PORT ?? config.server.port)); jobs.start(); log({ event: 'started', url: appUrl, worker: cluster.worker?.id });
  let stopping = false;
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { if (stopping) return; stopping = true; await Promise.all([jobs.stop(), app.close()]); await db.close(); log({ event: 'stopped' }); await logger.flush(); process.exit(0); });
}
if (cluster.isPrimary && env.DATABASE_ADMIN_URL) await Migrator.migrate(env.DATABASE_ADMIN_URL, { log });
const workers = Number(env.WORKERS ?? 1);
if (cluster.isPrimary && workers > 1) {
  for (let i = 0; i < workers; i++) cluster.fork();
  let stopping = false; for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { stopping = true; for (const w of Object.values(cluster.workers)) w.kill(s); });
  cluster.on('exit', () => { if (!stopping) setTimeout(() => cluster.fork(), 1000); else if (!Object.keys(cluster.workers).length) process.exit(0); });
} else await work();
