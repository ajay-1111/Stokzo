// One line of JSON per request, for finding faults. Never contains passwords, PINs, card details or request bodies.
import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';

export function makeLog(dir, keepDays = 30) {
  if (!dir) return () => {};
  let ready = mkdir(dir, { recursive: true }), day = '';
  return entry => {
    const at = new Date().toISOString(), today = at.slice(0, 10);
    if (today !== day) {
      day = today; const oldest = new Date(Date.now() - keepDays * 864e5).toISOString().slice(0, 10);
      ready = ready.then(() => readdir(dir)).then(f => Promise.all(f.filter(x => /^app-\d{4}-\d{2}-\d{2}\.log$/.test(x) && x.slice(4, 14) < oldest).map(x => unlink(join(dir, x))))).catch(() => {});
    }
    ready = ready.then(() => appendFile(join(dir, `app-${today}.log`), JSON.stringify({ at, ...entry }) + '\n', { mode: 0o600 })).catch(e => console.error('Log could not be written:', e.message));
  };
}
