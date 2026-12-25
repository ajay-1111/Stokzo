// Runs on the computer the receipt printer is connected to.
//   SERVER_URL=https://... AGENT_TOKEN=... npm run agent
// How the printer is connected is chosen on the app's "Set up" screen, so nothing else is needed here.
import net from 'node:net';
import { execFile } from 'node:child_process';
import { writeFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { printerProblem } from '../src/modules/printer-check.js';
import { findAll } from '../src/modules/find-printers.js';
const run = promisify(execFile), wait = ms => new Promise(r => setTimeout(r, ms));
const { SERVER_URL = 'http://localhost:3000', AGENT_TOKEN } = process.env;
if (!AGENT_TOKEN) { console.error('Set AGENT_TOKEN. The owner can make one on the Set up screen.'); process.exit(1); }
if (!/^https:|^http:\/\/(localhost|127\.0\.0\.1)[:/]?/.test(SERVER_URL)) console.warn('Warning: this connection is not encrypted. Use https:// outside this computer.');
const headers = { Authorization: `Bearer ${AGENT_TOKEN}`, 'Content-Type': 'application/json' };

/** Write the job to a private file, use it, then delete it. */
const viaFile = async (data, fn) => { const dir = await mkdtemp(join(tmpdir(), 'till-')); try { const f = join(dir, 'job.bin'); await writeFile(f, data, { mode: 0o600 }); return await fn(f); } finally { await rm(dir, { recursive: true, force: true }); } };
const SEND = {
  none: async () => { throw new Error('No printer is set up'); },
  network: (d, p) => new Promise((ok, no) => {
    const s = net.connect(p.port, p.address);
    s.setTimeout(5000, () => s.destroy(new Error('The printer did not answer')));
    s.on('error', no); s.on('close', bad => bad || ok());
    // Many printers never close the connection, so finish shortly after everything has been sent.
    s.on('connect', () => s.end(d, () => setTimeout(() => { ok(); s.destroy(); }, 500)));
  }),
  windows: (d, p) => viaFile(d, f => run('cmd.exe', ['/d', '/c', 'copy', '/b', f, `\\\\localhost\\${p.name}`], { timeout: 10000 })),
  cups: (d, p) => viaFile(d, f => run('lp', ['-d', p.name, '-o', 'raw', f], { timeout: 10000 })),
  device: (d, p) => writeFile(p.name, d, { flag: 'r+' }),
};

console.log(`Print helper connected to ${SERVER_URL}`);
for (;;) {
  try {
    const r = await fetch(`${SERVER_URL}/api/print-jobs`, { headers, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(r.status === 401 ? 'The token is not right. Make a new one on the Set up screen.' : `Server said ${r.status}`);
    const { printer, jobs, find } = await r.json();
    if (find) { console.log('Looking for printers'); const found = await findAll(); console.log(`Found ${found.length}`); await fetch(`${SERVER_URL}/api/print-jobs`, { method: 'POST', headers, body: JSON.stringify({ found }) }); }
    for (const j of jobs) {
      let error = null;
      try { const bad = printerProblem(printer); if (bad) throw new Error(bad); await SEND[printer.mode](Buffer.from(j.data, 'base64'), printer); } // checked here too, in case the server is compromised
      catch (e) { error = String(e.message).slice(0, 200); console.error(`Job ${j.id}: ${error}`); }
      await fetch(`${SERVER_URL}/api/print-jobs`, { method: 'POST', headers, body: JSON.stringify({ id: j.id, ok: !error, error }) });
    }
    await wait(400);
  } catch (e) { console.error(e.message); await wait(3000); }
}
