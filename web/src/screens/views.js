// Which screens there are, who may open them, and the order of the menu.
import { S, can, rank } from '../lib/store.js';
/** Each screen: its name, and who may open it. */
export const VIEWS = {
  customers: ['Customers', u => rank(u) > 1],
  manage: ['Edit everything', u => rank(u) > 1], devices: ['Devices', u => rank(u) > 2],
  orders: ['Orders', u => rank(u) > 1], rota: ['Rota', () => true], shops: ['Shops', u => rank(u) > 2], privacy: ['Privacy', u => rank(u) > 2],
  home: ['Home', u => rank(u) < 3], dashboard: ['Today', u => u.reports], till: ['Till', () => can('sell')], stock: ['Stock', () => true], reports: ['Reports', u => u.reports],
  team: ['Team and pay', u => rank(u) > 2], fix: ['Manual sales', u => rank(u) > 1], log: ['Records', u => rank(u) > 1], setup: ['Set up', u => rank(u) > 2], mine: ['My work', () => true],
};
/** Owners and employees share the shop floor. The rest of the menu depends on the role. */
const MENU = {
  owner: [['', ['dashboard']], ['Shop floor', ['till', 'stock', 'orders']], ['Owner', ['manage', 'customers', 'reports', 'team', 'rota', 'fix', 'log', 'shops', 'privacy', 'devices', 'setup']], ['Me', ['mine']]],
  team: [['', ['home']], ['Shop floor', ['till', 'stock']], ['Me', ['rota', 'mine']], ['Manager', ['dashboard', 'orders', 'manage', 'customers', 'reports', 'fix', 'log']]],
};
/** The menu for this person's role. */
export const menu = () => MENU[rank(S.me.user) > 2 ? 'owner' : 'team'].map(([t, v]) => [t, v.filter(k => VIEWS[k][1](S.me.user))]).filter(g => g[1].length);
/** Where this person starts. */
export const firstView = () => (rank(S.me.user) > 2 ? 'dashboard' : 'home');
/** Their role in words. */
export const roleName = u => (u.auth === 'pin' ? 'Till PIN' : { owner: 'Owner', manager: 'Manager', staff: 'Employee' }[u.role]);
