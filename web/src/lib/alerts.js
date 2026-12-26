// Turning on alerts for this phone or computer.
import { api } from './api.js';

/** Whether this device can get alerts. An iPhone or iPad can only once Stokzo is on its Home Screen. */
export const canAlert = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
/** The alerts already on for this device, or nothing. */
export async function alertNow() { if (!canAlert()) return null; const r = await navigator.serviceWorker.getRegistration(); return r?.pushManager.getSubscription() ?? null; }
/** Ask the person, then give the browser our key. Returns the address the server needs. */
export async function alertAddress(key) {
  if (await Notification.requestPermission() !== 'granted') throw new Error('Alerts are blocked for Stokzo. Allow notifications in this device’s settings, then try again.'); const r = await navigator.serviceWorker.ready, old = await r.pushManager.getSubscription(), bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), same = old && old.options.applicationServerKey && new Uint8Array(old.options.applicationServerKey).join() === bytes.join();
  if (old && !same) await old.unsubscribe(); return (same ? old : await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes })).toJSON();
}
/** Stop alerts on this device. */
export async function alertStop(path = '/alerts/off', more = {}) { const s = await alertNow(); if (!s) return; await api(path, { endpoint: s.endpoint, ...more }).catch(() => {}); await s.unsubscribe(); }
