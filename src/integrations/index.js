// Every kind of plug-in. Extra ones are loaded from files named in PLUGINS, separated by commas, without changing this code.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { payments } from './payments.js';
import { catalogue } from './catalogue.js';
import { events } from './events.js';
import { email } from './email.js';
import { accounts } from './accounts.js';
import { alerts, shelf } from './shopside.js';
import { idcheck } from './idcheck.js';
import { APPS } from './delivery.js';

/** The kinds an owner chooses on the Set up screen, and what each starts as. */
export const KINDS = { payments: { registry: payments, start: 'separate', title: 'Card payments' }, catalogue: { registry: catalogue, start: 'none', title: 'Product lookup' }, events: { registry: events, start: 'none', title: 'Send events to another system' },
  accounts: { registry: accounts, start: 'none', title: 'Accounts package' }, alerts: { registry: alerts, start: 'none', title: 'Calls for help' }, shelf: { registry: shelf, start: 'none', title: 'Shelf labels' }, idcheck: { registry: idcheck, start: 'none', title: 'Digital proof of age' }, ...APPS };
/** Load extra plug-ins. Each file exports a default function that receives the registries. */
export async function loadPlugins(list = process.env.PLUGINS ?? '') {
  for (const f of list.split(',').map(x => x.trim()).filter(Boolean)) (await import(pathToFileURL(resolve(f)).href)).default({ payments, catalogue, events, email, accounts, alerts, shelf, idcheck });
}
