// React's own way of making a page, with one step added: words are translated on their way to the screen.
import { Fragment, jsx as one, jsxs as many } from 'react/jsx-runtime';
import { inside } from '../../../shared/translate.js';
import { translating, words } from '../lib/language.js';

const SHOWN = ['placeholder', 'title', 'aria-label', 'alt'];
/** Swap the words in one part of a page. Only real page parts are changed, so each word is looked up once. */
export function swap(type, props) {
  if (!translating() || (typeof type !== 'string' && type !== Fragment) || !props || props.translate === 'no') return props;
  const next = { ...props }; if ('children' in props && type !== 'textarea' && type !== 'style') next.children = inside(props.children, words); for (const k of SHOWN) if (typeof props[k] === 'string') next[k] = words(props[k]); return next;
}
/** One part of a page with one thing inside. */
export const jsx = (type, props, key) => one(type, swap(type, props), key);
/** One part of a page with several things inside. */
export const jsxs = (type, props, key) => { const p = swap(type, props); return (Array.isArray(p?.children) ? many : one)(type, p, key); };
export { Fragment };
