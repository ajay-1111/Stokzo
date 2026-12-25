// What is happening now, shared by every screen. Change S, then call changed() to draw again.
import { useSyncExternalStore } from 'react';

/** Small things this device remembers. Never a password or anybody's details. */
export const memory = {
  /** Read something, or a stand-in. */
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  /** Remember something. False when the device has no room. */
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  /** Forget something. */
  drop(k) { try { localStorage.removeItem(k); } catch { /* nothing to forget */ } },
};
/** The state itself. */
export const S = { ready: false, starting: true, me: null, products: [], view: 'till', online: true, find: '', tap: 0, data: null, dialog: null, toast: '', toasts: 0, sold: null, tick: 0, week: null, report: null, basket: memory.get('basket', []), parked: memory.get('parked', []), queue: memory.get('queue', []), age: null, attempt: null, saleId: null, approver: null, busy: false, undo: null, last: null, edits: {}, pages: {} };
let version = 0; const watchers = new Set();
/** Something in S changed, so draw what depends on it. */
export function changed() { version++; watchers.forEach(f => f()); }
/** Fetch the current screen's figures again. */
export function refresh() { S.tick++; changed(); }
/** Draw this component again whenever S changes. */
export function useStore() { useSyncExternalStore(f => { watchers.add(f); return () => watchers.delete(f); }, () => version); return S; }

/** One product. */
export const byId = id => S.products.find(p => p.id === Number(id));
/** One category. */
export const cat = id => S.me.categories.find(c => c.id === Number(id));
/** Today at the shop. */
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: S.me.shop.timezone }).format(new Date());
/** A date some days before today. */
export const daysAgo = n => new Date(Date.parse(today()) - n * 864e5).toISOString().slice(0, 10);
/** The hour at the shop. */
export const shopHour = () => Number(new Date().toLocaleTimeString('en-GB', { timeZone: S.me.shop.timezone, hour: '2-digit', hour12: false }).slice(0, 2)) % 24;
/** Hello, for the time of day. */
export const greeting = () => { const h = shopHour(); return `Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}, ${S.me.user.name.split(' ')[0]}`; };
/** How senior somebody is on this device. A PIN sign-in always counts as an employee. */
export const rank = u => (u.auth === 'pin' ? 1 : { staff: 1, manager: 2, owner: 3 }[u.role]);
/** Whether this person may do something on the shop floor. */
export const can = p => !S.me.user.perms || S.me.user.perms[p];
/** How full the shelf is: stock against what is needed until a week after the next delivery. */
export const level = (p, taken = 0) => { const full = Math.max(1, p.reorderAt + p.perDay * 7); return Math.max(0, Math.min(1, (p.stock - taken) / full)); };
let toastTimer;
/** What can be undone from the next message: a number from the server, or a function for something still only on this till. */
export const undoable = { next: null, /** Offer it with the next message. */ offer(x) { this.next = x; } };
/** A short message at the bottom of the screen, with an Undo button when the thing just done can be undone. */
export function toast(t) { S.toast = t; S.undo = undoable.next; undoable.next = null; S.toasts++; changed(); clearTimeout(toastTimer); toastTimer = setTimeout(() => { S.toast = ''; S.undo = null; changed(); }, S.undo ? 9000 : 4500); }
