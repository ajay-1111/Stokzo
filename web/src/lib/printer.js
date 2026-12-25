// Prints from this till itself, when the receipt printer is plugged into it. Chrome and Edge show their own list to pick from, like pairing headphones.
import { api } from './api.js';
import { S, memory } from './store.js';
import { findPort, rememberPort } from './scale.js';

/** The two ways a browser can reach a printer. */
const WAYS = {
  usb: {
    /** Can this browser do it? */
    can: () => !!navigator.usb,
    /** Show the browser's list of USB printers. */
    pick: () => navigator.usb.requestDevice({ filters: [{ classCode: 7 }, { classCode: 255 }] }),
    /** The one allowed earlier. */
    known: async () => (await navigator.usb.getDevices())[0],
    /** Send bytes to it. */
    async write(d, bytes) {
      if (!d.opened) await d.open(); if (!d.configuration) await d.selectConfiguration(1);
      const i = d.configuration.interfaces.find(x => x.alternate.endpoints.some(e => e.direction === 'out' && e.type === 'bulk')); if (!i) throw new Error('That device is not a receipt printer');
      if (!i.claimed) await d.claimInterface(i.interfaceNumber);
      await d.transferOut(i.alternate.endpoints.find(e => e.direction === 'out' && e.type === 'bulk').endpointNumber, bytes);
    },
  },
  serial: {
    /** Can this browser do it? */
    can: () => !!navigator.serial,
    /** Show the browser's list of Bluetooth and serial printers. */
    pick: async () => rememberPort('serialPrinter', await navigator.serial.requestPort()),
    /** The one allowed earlier. */
    known: () => findPort('serialPrinter', 'scale'),
    /** Send bytes to it. */
    async write(p, bytes) { if (!p.writable) await p.open({ baudRate: memory.get('printerSpeed', 9600) }); const w = p.writable.getWriter(); try { await w.write(bytes); } finally { w.releaseLock(); } },
  },
};
/** Can this till print by itself, in this way? */
export const canPrint = way => WAYS[way].can();
/** Let the person pick their printer. False when they close the list without choosing. */
export async function pickPrinter(way) {
  try { await WAYS[way].pick(); memory.set('printer', way); return true; } catch (e) { if (e.name === 'NotFoundError') return false; throw new Error('This browser is not allowed to use the printer. Try the print helper instead.'); }
}
let queue = Promise.resolve();
/** Print a job that is waiting on the server, one at a time, then say how it went. */
export function printHere(job) {
  queue = queue.then(async () => {
    const way = memory.get('printer'), device = way && await WAYS[way].known().catch(() => null); if (!device) return; // another till may have the printer
    const { data } = await api(`/print/${job}/take`, {}); let error;
    try { await WAYS[way].write(device, Uint8Array.from(atob(data), c => c.charCodeAt(0))); }
    catch (e) { error = e.name === 'SecurityError' || e.name === 'NetworkError' ? 'The printer is switched off, or another program is using it' : e.message; }
    await api(`/print/${job}/done`, { ok: !error, error });
  }).catch(() => {});
  return queue;
}
/** Send a job on its way. When the printer belongs to this till it prints now; otherwise the print helper collects it. */
export const deliver = job => (job && S.me.shop.printsHere ? printHere(job) : Promise.resolve());
