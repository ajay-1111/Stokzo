// Putting Stokzo on a till as an app. Chrome and Edge offer it to the page; everywhere else the guide says which buttons to press.
import { changed } from './store.js';

let offer = null;
/** Remember the browser's offer to install, so our own button can use it. */
export function watchInstall() { addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; changed(); }); addEventListener('appinstalled', () => { offer = null; changed(); }); }
/** Whether one press can install it here. */
export const canInstall = () => !!offer;
/** Whether it is already open as an app. */
export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
/** Install it. True when the person agreed. */
export async function install() { const e = offer; if (!e) return false; offer = null; e.prompt(); const { outcome } = await e.userChoice; changed(); return outcome === 'accepted'; }
/** What this device is, as named in shared/install.json. */
export const thisKind = () => { const u = navigator.userAgent, apple = /Mac/.test(u); return /iPad|iPhone/.test(u) || (apple && navigator.maxTouchPoints > 1) ? 'apple' : /Android/.test(u) ? 'android' : /Windows/.test(u) ? 'windows' : apple ? 'mac' : 'linux'; };
