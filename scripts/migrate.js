// npm run migrate   builds or updates the tables. Needs DATABASE_ADMIN_URL. Set DATABASE_APP_PASSWORD the first time to give the app role its password.
import { Migrator } from '../src/shared/Migrator.js';
const env = process.env;
if (!env.DATABASE_ADMIN_URL) { console.error('Set DATABASE_ADMIN_URL'); process.exit(1); }
await Migrator.migrate(env.DATABASE_ADMIN_URL, { app: env.DATABASE_APP_ROLE, appPassword: env.DATABASE_APP_PASSWORD, log: e => console.log(`Ran ${e.name}`) });
console.log('The database is up to date.');
