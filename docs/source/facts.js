// Reads the code, so the design document always matches it.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** Read one file of the project. */
const read = f => readFileSync(root + f, 'utf8');
/** Every change to the database, in order, as one text. */
const MIGRATIONS = readdirSync(root + 'migrations').filter(f => f.endsWith('.sql')).sort().map(f => read(`migrations/${f}`)).join('\n');
/** Every .js file in a folder. */
const js = d => readdirSync(root + d).filter(f => f.endsWith('.js')).map(f => `${d}/${f}`);
/** The simple comment above something, without the comment marks. */
const above = (src, at) => { const m = src.slice(0, at).trimEnd().match(/\/\*\*((?:(?!\*\/)[\s\S])*)\*\/$/); return m ? m[1].replace(/^\s*\* ?/gm, ' ').replace(/\s+/g, ' ').trim() : ''; };

/** What each class is for, with its methods. */
export const classes = ['src/shared', 'src/server', 'src/integrations'].flatMap(js).flatMap(f => { const s = read(f); return [...s.matchAll(/^export class (\w+)/gm)].map(m => { const body = s.slice(m.index, s.indexOf('\n}', m.index)); return { name: m[1], file: f, about: above(s, m.index), methods: [...body.matchAll(/^ {2}(?:static )?(?:async )?(?:get )?(\w+)\(.*\{/gm)].map(x => ({ name: x[1], about: above(body, x.index) })).filter(x => x.name !== 'constructor') }; }); });
/** What each feature file is for, with its functions. */
export const modules = js('src/modules').map(f => { const s = read(f); return { file: f, about: s.match(/^\/\/ (.*)/)?.[1] ?? '', functions: [...s.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm)].map(m => ({ name: m[1], about: above(s, m.index) })).filter(x => x.about) }; });
/** Every address the screens call, who may, and what it does. */
export const addresses = (() => {
  const s = read('src/server/routes.js'), files = { edit: 'products-edit', devices: 'devices', undoing: 'undo', sales: 'sales', stock: 'stock', orders: 'orders', imports: 'products-import', people: 'people', payroll: 'payroll', rota: 'rota', reports: 'reports', setup: 'settings', account: 'account', business: 'business', privacy: 'privacy', customers: 'customers', gifts: 'gifts', receipts: 'receipts', services: 'services' };
  const inline = { '/api/logout': 'Sign out.', '/api/switch': 'Another person takes over the till with their PIN.', '/api/me': 'Who is signed in, and the rules the till needs offline.', '/api/sales/check': 'Price a basket and check every rule, without saving.', '/api/safety': 'What is and is not safe yet.', '/api/records/check': 'Check that nothing was altered.', '/api/events': 'A live stream that says when something changed.', '/api/print/{id}': 'How a print job went.', '/api/card/{id}': 'Ask the card company what happened to a payment.', '/api/card/{id}/cancel': 'Stop a card payment, and wait for a clear answer.' };
  return [...s.matchAll(/\['(GET|POST)', (?:'([^']+)'|\/\^(.+?)\$\/), '([\w+]+)', (.+?)(?=, true\]|\](?:,|$))/gm)].map(([, method, plain, pattern, who, call]) => {
    const path = plain ?? pattern.replaceAll('\\/', '/').replaceAll('\\.', '.').replace(/\([^)]*\)/, '{id}'), ref = call.match(/\b(edit|devices|undoing|sales|stock|orders|imports|people|payroll|rota|reports|setup|account|business|privacy|customers|gifts|receipts|services)\.(\w+)/); let about = inline[path] ?? '';
    if (!about && ref) { const src = read(`src/modules/${files[ref[1]]}.js`), at = src.search(new RegExp(`^export (?:async )?(?:function|const) ${ref[2]}\\b`, 'm')); about = above(src, at); }
    return { method, path, who, about };
  });
})();
/** Every table, with each column, its type and the rules the database itself keeps. */
export const tables = (() => { const s = MIGRATIONS, later = Object.groupBy([...s.matchAll(/^ALTER TABLE (\w+) (ADD COLUMN [^;]+);/gm)].flatMap(([, t, adds]) => adds.split(/,\s*(?=ADD COLUMN)/).map(a => ({ t, col: a.replace('ADD COLUMN ', '') }))), x => x.t); return [...s.matchAll(/^CREATE (?:UNLOGGED )?TABLE (\w+) \(([\s\S]*?)\);/gm)].map(([, name, first]) => {
  const raw = [first, ...(later[name] ?? []).map(x => x.col)].join(',\n'), parts = raw.replace(/--.*$/gm, '').split(/,(?![^(]*\))/).map(c => c.trim().replace(/\s+/g, ' ')).filter(Boolean), columns = parts.filter(c => /^[a-z_]+ /.test(c)).map(c => { const [, col, type, rest] = c.match(/^(\w+) (\w+(?:\[\])?)(.*)$/); return { name: col, type, needed: /NOT NULL|PRIMARY KEY/.test(rest), rule: [...(rest.match(/REFERENCES (\w+)/) ? [`links to ${rest.match(/REFERENCES (\w+)/)[1]}`] : []), ...(/PRIMARY KEY/.test(rest) ? ['identifies the row'] : []), ...(/UNIQUE/.test(rest) ? ['never repeated'] : []), ...(rest.match(/CHECK \((.*)\)$/) ? [rest.match(/CHECK \((.*)\)$/)[1]] : [])].join('; ') }; });
  return { name, columns, rules: parts.filter(c => /^(PRIMARY|UNIQUE|FOREIGN|CHECK)/.test(c)) };
}); })();
/** Every way the server says no: the code, what the person sees, and the web status. */
export const refusals = ['src/modules', 'src/server', 'src/shared', 'src/integrations'].flatMap(js).flatMap(f => [...read(f).matchAll(/(?:(?:fail|broken)\(|new AppError\((\d{3}), )'(\w+)', (['`])((?:(?!\3)[^\\]|\\.)*)\3(?:, (\d{3}))?/g)].map(m => ({ code: m[2], file: f, status: Number(m[1] ?? m[5] ?? 400), message: m[4].replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '…') })));
/** Every setting, flattened, with its starting value. */
export const settings = (() => { const out = [], walk = (o, p) => { for (const [k, v] of Object.entries(o)) if (k !== '//') { if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, [...p, k]); else out.push([[...p, k].join('.'), Array.isArray(v) ? JSON.stringify(v) : String(v)]); } }; walk(JSON.parse(read('config/default.json')), []); return out; })();
/** The advice service, written in Python: each file, what it is for, and its functions. */
export const python = readdirSync(root + 'advice').filter(f => f.endsWith('.py')).map(f => { const s = read(`advice/${f}`); return { file: `advice/${f}`, about: s.match(/^"{3}([^\n]*?)(?:"{3})?\n/)?.[1] ?? '', functions: [...s.matchAll(/^ {0,4}(?:async )?def (\w+)\([\s\S]*?\n {4,8}"{3}([\s\S]*?)"{3}/gm)].filter(m => !m[1].startsWith('_')).map(m => ({ name: m[1], about: m[2].replace(/\s+/g, ' ') })) }; });
/** The screens, written in React: each file, what it is for, and its components and functions. */
export const screens = ['web/src', 'web/src/screens', 'web/src/ui', 'web/src/lib', 'web/src/actions'].flatMap(d => readdirSync(root + d).filter(f => /\.jsx?$/.test(f)).map(f => `${d}/${f}`)).map(f => { const s = read(f); return { file: f, about: s.match(/^\/\/ (.*)/)?.[1] ?? '', functions: [...s.matchAll(/^(?:export )?(?:async )?(?:function|const) ([A-Z]?\w+)/gm)].map(m => ({ name: m[1], about: above(s, m.index) })).filter(x => x.about) }; });
/** Every test, by file: Node.js, then Python. */
const node = ['test/unit', 'test/features', 'test/security'].flatMap(js).map(f => ({ file: f, names: [...read(f).matchAll(/^test\((['"`])(.+?)\1, /gm)].map(m => m[2].replaceAll("\\'", "'")) }));
export const tests = [...node, ...['test/advice', 'test/browser'].flatMap(d => readdirSync(root + d).filter(f => /^test_.*\.py$/.test(f)).map(f => ({ file: `${d}/${f}`, names: [...read(`${d}/${f}`).matchAll(/^def test_\w+\([\s\S]*?\n {4}"{3}([\s\S]*?)"{3}/gm)].map(m => m[1].replace(/\s+/g, ' ').replace(/\.$/, '')) })))];
/** The version being described. */
export const version = JSON.parse(read('package.json')).version;
export { read };
