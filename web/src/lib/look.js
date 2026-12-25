// How this device likes the app to look.
import { memory } from './store.js';
const root = document.documentElement, still = matchMedia('(prefers-reduced-motion:reduce)');
/** True when things should not move. */
export const calm = () => still.matches || root.dataset.motion === 'off';
/** Change one choice and remember it. */
export function setLook(kind, value) { if (kind === 'theme') { root.dataset.theme = value ? 'dark' : 'light'; memory.set('night', value); } if (kind === 'accent') { root.dataset.accent = value; memory.set('look', value); } if (kind === 'motion') { root.dataset.motion = value ? 'on' : 'off'; memory.set('motion', value); } }
/** Use what was chosen last time. White with Ember unless this device chose otherwise. */
export function startLook() { setLook('theme', memory.get('night', false)); setLook('accent', memory.get('look', 'ember').replace('mint', 'ember')); setLook('motion', memory.get('motion', true)); }
