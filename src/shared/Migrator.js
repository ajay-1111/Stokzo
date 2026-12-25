import pg from 'pg';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

/** Prepares the database: makes the limited roles and builds the tables. */
export class Migrator {
  /** The two limited roles and their passwords, from the environment. */
  static roles(env = process.env) { return { app: env.DATABASE_APP_ROLE || 'stokzo_app', appPassword: env.DATABASE_APP_PASSWORD, advice: env.DATABASE_ADVICE_ROLE || 'stokzo_advice', advicePassword: env.DATABASE_ADVICE_PASSWORD }; }
  /** Make the limited roles the app and the advice service sign in with, if they are not there yet, and set their passwords when given. */
  static async makeRoles(c, { app, appPassword, advice, advicePassword }) {
    for (const [role, password] of [[app, appPassword], [advice, advicePassword]]) {
      if (!/^[a-z_][a-z0-9_]{0,40}$/.test(role)) throw new Error('The name of a database role is not valid');
      if (!(await c.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount) await c.query(`CREATE ROLE ${role} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`).catch(e => { if (!['42710', '23505'].includes(e.code)) throw e; }); // another server may have made it a moment ago
      if (password) await c.query(`ALTER ROLE ${role} PASSWORD ${pg.escapeLiteral(password)}`);
    }
  }
  /** Run every migration that has not been run, in order. Changing an old one is refused. Uses the admin address, never the app's own. */
  static async migrate(adminUrl, { log = () => {}, ...given } = {}) {
    const roles = { ...Migrator.roles(), ...given };
    const c = new pg.Client({ connectionString: adminUrl }); await c.connect();
    try {
      await c.query('SELECT pg_advisory_lock(724001)');            // two servers starting together take turns
      await Migrator.makeRoles(c, roles);
      await c.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, sum text NOT NULL, at timestamptz NOT NULL DEFAULT now())');
      const dir = new URL('../../migrations/', import.meta.url), done = new Map((await c.query('SELECT name,sum FROM migrations')).rows.map(r => [r.name, r.sum]));
      for (const f of readdirSync(dir).filter(x => /^\d{3}_.*\.sql$/.test(x)).sort()) {
        const sql = readFileSync(new URL(f, dir), 'utf8'), sum = createHash('sha256').update(sql).digest('hex');
        if (done.has(f)) { if (done.get(f) !== sum) throw new Error(`Migration ${f} was changed after it ran. Add a new one instead.`); continue; }
        await c.query('BEGIN');
        try { await c.query(sql.replace(/:app\b/g, roles.app).replace(/:advice\b/g, roles.advice)); await c.query('INSERT INTO migrations (name,sum) VALUES ($1,$2)', [f, sum]); await c.query('COMMIT'); } catch (e) { await c.query('ROLLBACK'); throw e; }
        log({ level: 'info', event: 'migrated', name: f });
      }
    } finally { await c.end(); }
  }
}
