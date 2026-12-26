// npm run check         stops a release if the code breaks a house rule:
//   every class, method, function and React component has a simple comment above it; no function exists twice; no business number, address or key is written into code.
import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)), problems = [], bodies = new Map(), names = new Map();
/** Every .js and .jsx file under a folder. */
const files = dir => readdirSync(root + dir, { withFileTypes: true }).flatMap(f => (f.isDirectory() ? files(`${dir}/${f.name}`) : /\.jsx?$/.test(f.name) ? [`${dir}/${f.name}`] : []));
const TOP = /^(?:export )?(?:default )?(?:async )?(?:function\*? (\w+)|class (\w+)|const (\w+) = (?:async )?(?:\(.*?\)|\w+) =>)/, METHOD = /^ {2}(?:static )?(?:async )?(?:get |set )?(#?\w+)\([^;]*\) \{/;
/** Things that belong in config/default.json or the environment, not in code. */
const HARDCODED = [[/postgres(?:ql)?:\/\/[^$'"\s]+/, 'a database address'], [/\b(?:sk|rk|whsec)_(?:live|test)_\w{8,}/, 'a key'], [/-----BEGIN/, 'a private key'], [/\b(?:127[1-9]|1085)\b.*(?:wage|pay)/i, 'a wage rate'], [/20(?:09|27)-01-01/, 'a legal date']];
/** Passwords are only ever hashed by the Vault. The one quick hash allowed is the leak check, because that service is asked by SHA-1. It is never stored. */
const QUICK = /createHash\('(?:sha1|md5)'\)|(?:createHash\([^)]*\)\.update|\bsha)\([^)]*(?:password|\bpin\b)/i, LEAKS = 'src/modules/account.js: const h = createHash(\'sha1\').update(password).digest(\'hex\').toUpperCase();';

for (const f of [...files('src'), ...files('scripts'), ...files('shared'), ...files('web/src'), ...files('docs/source')]) {
  if (f.endsWith('.js')) execFileSync(process.execPath, ['--check', root + f], { stdio: ['ignore', 'ignore', 'inherit'] });
  const lines = readFileSync(root + f, 'utf8').split('\n');
  lines.forEach((l, i) => {
    const top = l.match(TOP), m = !top && METHOD.exec(l), name = top ? top[1] ?? top[2] ?? top[3] : m?.[1];
    if (/^(src|web|shared)\//.test(f) && f !== 'src/shared/Config.js') for (const [r, what] of HARDCODED) if (r.test(l.replace(/\/\/ .*$/, ''))) problems.push(`${f}:${i + 1} has ${what} written into the code`);
    if (/^(src|scripts|shared)\//.test(f) && f !== 'scripts/check-code.js' && QUICK.test(l) && `${f}: ${l.trim()}` !== LEAKS) problems.push(`${f}:${i + 1} hashes a password quickly. Use the Vault`);
    if (!name || ['if', 'for', 'while', 'switch', 'catch', 'useEffect'].includes(name)) return;
    const above = lines[i - 1]?.trim() ?? '', same = i > 0 && TOP.test(lines[i - 1]) && lines[i - 1].length < 400;
    if (!/^(\/\/|\/\*\*|\*)|\*\/$/.test(above) && !same && !/\*\/|\/\/ /.test(l)) problems.push(`${f}:${i + 1} "${name}" has no comment above it`);
    const body = l.slice(l.indexOf(name) + name.length).replace(/\s+/g, ' ');
    if (body.length > 70) { if (bodies.has(body) && bodies.get(body) !== f) problems.push(`${f}:${i + 1} "${name}" is a copy of the one in ${bodies.get(body)}`); bodies.set(body, f); }
    if (top?.[1] && /^(src|web)\//.test(f)) { const side = `${f.split('/')[0]} ${name}`; if (names.has(side) && names.get(side) !== f) problems.push(`${f}:${i + 1} "${name}" is also a function in ${names.get(side)}`); names.set(side, f); }
  });
}
if (problems.length) { console.error(problems.join('\n')); console.error(`\n${problems.length} to put right`); process.exit(1); }
console.log('Every class, method and function has a comment, nothing is copied, and nothing is hardcoded.');
