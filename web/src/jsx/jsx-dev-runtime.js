// The same step, for when the app is run while it is being changed.
import { Fragment, jsxDEV as make } from 'react/jsx-dev-runtime';
import { swap } from './jsx-runtime.js';

/** One part of a page. */
export const jsxDEV = (type, props, key, several, ...more) => { const p = swap(type, props); return make(type, p, key, several && Array.isArray(p?.children), ...more); };
export { Fragment };
