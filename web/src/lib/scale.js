// Reads a counter scale plugged into this till. Chrome and Edge only. What each scale says is described in config/scales.json, so a new one needs no code.
import { memory } from './store.js';

/** Can this browser do it? */
export const canWeigh = () => !!navigator.serial;
/** Which serial device is which, because a till can have a printer and a scale on the same kind of socket. */
const mark = p => JSON.stringify(p.getInfo());
/** Remember a serial device under a name. */
export async function rememberPort(name, port) { memory.set(name, { mark: mark(port), at: (await navigator.serial.getPorts()).indexOf(port) }); }
/** Find it again after a restart. Never hands back the one that belongs to another job. */
export async function findPort(name, other) {
  const all = await navigator.serial.getPorts(), mine = memory.get(name), taken = memory.get(other), is = (m, p, i) => m && m.mark === mark(p) && (all.filter(x => mark(x) === m.mark).length === 1 || m.at === i);
  return all.find((p, i) => is(mine, p, i)) ?? (mine ? undefined : all.find((p, i) => !is(taken, p, i)));
}
/** Find the weight in what a scale said, in grams. Null when there is none, or it is still moving. */
export function readWeight(said, kind) {
  if (kind.steady && !said.includes(kind.steady)) return null;
  const m = [...said.matchAll(new RegExp(kind.weight, 'gi'))].at(-1); return m ? Math.round(Number(m[1]) * (kind.unit === 'g' ? 1 : 1000)) : null;
}
/** Let the person pick their scale from the browser's own list. False when they close it. */
export async function pickScale(kind) { try { await rememberPort('scale', await navigator.serial.requestPort()); memory.set('scaleKind', kind); return true; } catch (e) { if (e.name === 'NotFoundError') return false; throw new Error('This browser is not allowed to use the scale'); } }
/** Whether this till has a scale. */
export const hasScale = () => canWeigh() && !!memory.get('scaleKind') && !!memory.get('scale');
/** Ask for the weight now. Tries for a few seconds while the scale settles. Returns grams. */
export async function weigh(seconds = 4) {
  const kind = memory.get('scaleKind'), port = await findPort('scale', 'serialPrinter'); if (!port) throw new Error('The scale is not plugged in');
  try { await port.open({ baudRate: kind.baud, dataBits: kind.bits, parity: kind.parity }); } catch { throw new Error('Another program is using the scale, or it is switched off'); }
  const reader = port.readable.getReader(), until = Date.now() + seconds * 1000, words = new TextDecoder(); let said = '', next = null; // an answer that comes late must not be lost
  try {
    while (Date.now() < until) {
      if (kind.ask) { const w = port.writable.getWriter(); await w.write(new TextEncoder().encode(kind.ask)); w.releaseLock(); said = ''; }
      for (const stop = Date.now() + 500; Date.now() < stop;) { const r = await Promise.race([next ??= reader.read(), new Promise(done => setTimeout(done, 250))]); if (!r) continue; next = null; if (r.done) throw new Error('The scale stopped answering'); said = (said + words.decode(r.value)).slice(-200); const g = readWeight(said, kind); if (g) return g; }
    }
    throw new Error('No steady weight yet. Put it on the scale, wait a moment and try again.');
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); await port.close().catch(() => {}); }
}
