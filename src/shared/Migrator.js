import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

/** Prepares the database: makes the limited app role and builds the tables. */
export class Migrator {
  /** Make the limited role the app signs in with, if it is not there yet, and set its password when one is given. */
  static async role(c, app = 'stokzo_app', password) {
    if (!/^[a-z_][a-z0-9_]{0,40}$/.test(app)) throw new Error('The app role name is not valid');
    if (!(await c.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [app])).rowCount) await c.query(`CREATE ROLE ${app} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`);
    if (password) await c.query(`ALTER ROLE ${app} PASSWORD ${pg.escapeLiteral(password)}`);
  }
  /** Run every migration that has not been run, in order. Changing an old one is refused. Uses the admin address, never the app's own. */
  static async migrate(adminUrl, { app = 'stokzo_app', appPassword, log = () => {} } = {}) {
    const c = new pg.Client({ connectionString: adminUrl }); await c.connect();
    try {
      await c.query('SELECT pg_advisory_lock(724001)');            // two servers starting together take turns
      await Migrator.role(c, app, appPassword);
      await c.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, sum text NOT NULL, at timestamptz NOT NULL DEFAULT now())');
      const dir = new URL('../../migrations/', import.meta.url), done = new Map((await c.query('SELECT name,sum FROM migrations')).rows.map(r => [r.name, r.sum]));
      for (const f of readdirSync(dir).filter(x => /^\d{3}_.*\.sql$/.test(x)).sort()) {
        const sql = readFileSync(new URL(f, dir), 'utf8'), sum = createHash('sha256').update(sql).digest('hex');
        if (done.has(f)) { if (done.get(f) !== sum) throw new Error(`Migration ${f} was changed after it ran. Add a new one instead.`); continue; }
        await c.query('BEGIN');
        try { await c.query(sql.replace(/:app\b/g, app)); await c.query('INSERT INTO migrations (name,sum) VALUES ($1,$2)', [f, sum]); await c.query('COMMIT'); } catch (e) { await c.query('ROLLBACK'); throw e; }
        log({ level: 'info', event: 'migrated', name: f });
      }
    } finally { await c.end(); }
  }
}
