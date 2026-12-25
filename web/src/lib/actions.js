// Every button names an action. Each file in actions/ adds its own here.
import { toast } from './store.js';
/** All the actions, by name. */
export const A = {};
/** Run one. If it cannot be done, say why. */
export const run = async (name, data = {}) => { try { return await A[name](data); } catch (e) { toast(e.message); } };
