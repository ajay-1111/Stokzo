// Makes the browser's Back and Forward buttons, and the back swipe on a phone, work like people expect: pop-ups close first, then the last screen comes back where you left it.
import { S, changed, toast } from './store.js';
import { VIEWS, firstView } from '../screens/views.js';

/** Which screen this is, and which part of it, such as "manage/people". It is what the address bar shows after "#/". */
const place = () => S.view + (S.view === 'devices' && S.step ? `/${S.step}` : S.view === 'manage' && S.tab ? `/${S.tab}` : '');
/** May this person open it? */
const allowed = view => Object.hasOwn(VIEWS, view) && VIEWS[view][1](S.me.user);
const seen = {}; let here = null, still = false;
/** Remember how far down somebody was, just before the screen changes under them. */
export function leaving() { if (here && !still) seen[here] = scrollY; still = true; setTimeout(() => { still = false; }, 400); }
/** Go to a place from the address bar or the history. A screen this person may not see sends them to their own first screen instead. */
function open(at) {
  const [view, part] = at.split('/');
  if (!allowed(view)) { if (Object.hasOwn(VIEWS, view)) toast('You do not have access to that screen'); S.view = firstView(); return false; }
  S.view = view; if (view === 'devices') S.step = Number(part) || 0; if (view === 'manage') S.tab = part; return true;
}
/** Where to begin after a reload or a sign-in. */
export function startAt() { const at = location.hash.match(/^#\/([a-z]+(?:\/\w+)?)$/)?.[1]; if (at) open(at); else S.view = firstView(); return S.view; }
/** Write the current screen into the history. Called after every draw, so any way of changing screen counts. */
export function noteMove() {
  if (still) requestAnimationFrame(() => requestAnimationFrame(() => { still = false; })); // the new screen is up, so scrolling is the person's again
  const at = place(); if (at === here) return;
  const first = here === null || history.state?.at === at; here = at; history[first ? 'replaceState' : 'pushState']({ at }, '', `#/${at}`);
}
/** Scroll back to where somebody was, as soon as the screen is long enough, unless they have already moved. */
function settle(y) { let tries = 40, held = 0, stop = false; const quit = () => { stop = true; }; addEventListener('wheel', quit, { once: true }); addEventListener('touchstart', quit, { once: true }); addEventListener('keydown', quit, { once: true }); const step = () => { if (stop || !tries--) return; scrollTo(0, y); held = Math.abs(scrollY - y) > 2 ? 0 : held + 1; if (held < 8) setTimeout(step, 50); }; // Safari may scroll by itself a moment later, so hold it briefly
  step(); }
/** Follow Back and Forward while somebody is signed in. Returns a function that stops. */
export function follow() {
  history.scrollRestoration = 'manual';
  const back = e => {
    if (!S.me) return;
    if (S.dialog || S.busy || S.attempt) { // Back closes a pop-up. It never walks away from a payment.
      history.pushState({ at: here }, '', `#/${here}`); document.querySelector('dialog[open]')?.dispatchEvent(new Event('cancel', { cancelable: true })); return;
    }
    leaving(); const at = e.state?.at ?? firstView(), ok = open(at); here = ok ? at : null; changed(); if (ok) settle(seen[at] ?? 0);
  }, watch = () => { if (here && !still) seen[here] = scrollY; };
  addEventListener('popstate', back); addEventListener('scroll', watch, { passive: true });
  return () => { removeEventListener('popstate', back); removeEventListener('scroll', watch); here = null; };
}
