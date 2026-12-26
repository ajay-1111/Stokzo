// Puts the drawings from art.js on the page. They are our own fixed shapes, so nothing typed by a person is ever treated as code.
import { memo } from 'react';
import { bit, scene, goodsArt } from '../art.js';

/** One drawing, given as SVG text. */
export const Art = memo(function Art({ svg, innerRef, ...more }) {
  const [, attrs, inner] = svg.match(/^\s*<svg([^>]*)>([\s\S]*)<\/svg>\s*$/), a = Object.fromEntries([...attrs.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1] === 'class' ? 'className' : m[1], m[2]]));
  return <svg ref={innerRef} {...a} {...more} dangerouslySetInnerHTML={{ __html: inner }} />;
});
/** A small picture by name. */
export const Bit = ({ name }) => <Art svg={bit(name)} />;
/** A wide picture for the top of a screen. */
export const Scene = ({ name }) => <Art svg={scene(name)} />;
/** The picture of a product. */
export const Goods = ({ p }) => (p ? <Art svg={goodsArt(p.category, p.name, p.id)} /> : <Bit name="basket" />);
/** Make a shop's name safe to put inside a drawing. */
export const inSvg = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** Thin line icons for the menu. */
const ICON = {
  plan: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>', mic: '<path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4M9 21h6"/>',
  support: '<path d="M5 13v-1a7 7 0 0 1 14 0v1M5 13h2.500v5H6a1 1 0 0 1-1-1zM19 13h-2.500v5H18a1 1 0 0 0 1-1zM18 18c0 2-2 3-5 3"/>',
  online: '<path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2M9 13l2 2 4-4"/>', care: '<path d="M10 4a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0zM12 9v7M17 6h3M17 10h2"/>', helpers: '<path d="M4 7h10v13H4zM7 7V4h10v13h-3M7 11h4M7 15h4"/>', money: '<circle cx="12" cy="12" r="9"/><path d="M15 9a3 3 0 0 0-5 2v5h5M8 13h5"/>', neighbours: '<path d="M2 20v-8l5-4 5 4v8zM12 20v-9l5-4 5 4v9M6 20v-4h2v4M16 20v-4h2v4"/>',
  customers: '<path d="M4 8h16v12H4zM2 8h20M12 8v12M12 8c-5 0-6-5-3-5 2 0 3 3 3 5zM12 8c5 0 6-5 3-5-2 0-3 3-3 5z"/>',
  manage: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>', devices: '<rect x="3" y="4" width="12" height="9" rx="1.500"/><path d="M6 17h6M9 13v4"/><rect x="17" y="9" width="5" height="11" rx="1.500"/><path d="M19 17h1"/>',
  orders: '<path d="M4 5h2l2 10h9l2-7H7"/><circle cx="9" cy="19" r="1.500"/><circle cx="16" cy="19" r="1.500"/>', rota: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4M8 14h3"/>', shops: '<path d="M4 9l2-5h12l2 5M4 9v11h16V9M4 9a3 3 0 0 0 5.300 1.500 3 3 0 0 0 5.400 0A3 3 0 0 0 20 9M10 20v-5h4v5"/>', privacy: '<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM9 12l2 2 4-4"/>',
  home: '<path d="M4 11l8-7 8 7v9H4zM10 20v-5h4v5"/>', truck: '<path d="M2 6h11v10H2zM13 10h4l4 3v3h-8"/><circle cx="6" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>', count: '<path d="M5 4h14v16H5zM9 9h6M9 13h6M9 17h3"/>', bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4"/>',
  till: '<rect x="3" y="10" width="18" height="10" rx="2"/><path d="M6 10V4h9v6M9 15h6"/>', stock: '<path d="M10 2h4v5c0 2 3 3 3 6v7a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-7c0-3 3-4 3-6zM7 15h10"/>', dashboard: '<path d="M5 3h14l-2 16a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2zM6 11h12"/>',
  reports: '<path d="M4 20V11M10 20V4M16 20v-7M21 20H3"/>', setup: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>', fix: '<path d="M4 6v12M8 6v12M11 6v5M15 6v4M19 6v3M12 20l1-4 6-6 3 3-6 6z"/>',
  team: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-5 3-7 7-7s7 2 7 7M16 4a4 4 0 0 1 0 8M19 14c2 1 3 3 3 7"/>', mine: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>', log: '<path d="M6 3h9l4 4v14H6zM10 12h5M10 16h5"/>', more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
};
/** A thin line icon. */
export const Icon = ({ name }) => <svg viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICON[name] }} />;
