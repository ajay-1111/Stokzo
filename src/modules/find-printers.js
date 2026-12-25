// Used by the print helper: looks for receipt printers that this computer can reach. It only looks, and prints nothing.
import net from 'node:net';
import { execFile } from 'node:child_process';
import { networkInterfaces, platform } from 'node:os';
import { readdir } from 'node:fs/promises';
import { promisify } from 'node:util';
const run = promisify(execFile);

/** Does something answer at this address on the port receipt printers use? */
export const answers = (address, port = 9100, ms = 500) => new Promise(done => {
  const s = net.connect({ host: address, port }), end = yes => { s.destroy(); done(yes); };
  s.setTimeout(ms, () => end(false)); s.on('connect', () => end(true)); s.on('error', () => end(false));
});
/** Every other address on the small home or shop networks this computer is on. */
export function neighbours(cards = networkInterfaces()) {
  const mine = Object.values(cards).flat().filter(a => a.family === 'IPv4' && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)).map(a => a.address);
  return [...new Set(mine.flatMap(a => Array.from({ length: 254 }, (_, i) => a.replace(/\d+$/, i + 1))))].filter(a => !mine.includes(a));
}
/** Network printers, asking 64 addresses at a time. */
export async function networkPrinters(addresses = neighbours(), port = 9100) {
  const found = [], left = [...addresses];
  await Promise.all(Array.from({ length: 64 }, async () => { for (let a = left.pop(); a; a = left.pop()) if (await answers(a, port)) found.push({ mode: 'network', address: a, label: `Network printer at ${a}` }); }));
  return found;
}
/** Printers installed on this computer. */
export async function installedPrinters(system = platform()) {
  if (system === 'win32') { const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', 'Get-Printer | Where-Object Shared | Select-Object Name,ShareName | ConvertTo-Json'], { timeout: 15000 }); return [JSON.parse(stdout || '[]')].flat().map(p => ({ mode: 'windows', name: p.ShareName, label: p.Name })); }
  const { stdout } = await run('lpstat', ['-e'], { timeout: 8000 }); return stdout.split('\n').filter(Boolean).map(n => ({ mode: 'cups', name: n.trim(), label: n.trim() }));
}
/** Printers plugged straight into a Linux till. */
export const usbPorts = async (folder = '/dev/usb') => (await readdir(folder)).filter(f => /^lp\d+$/.test(f)).map(f => ({ mode: 'device', name: `${folder}/${f}`, label: `USB printer ${f}` }));
/** Everything that can be found. One way failing never stops the others. */
export const findAll = async () => (await Promise.all([networkPrinters(), installedPrinters(), usbPorts()].map(p => p.catch(() => [])))).flat();
