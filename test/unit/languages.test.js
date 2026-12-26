// The words in other languages: every list is complete, keeps the numbers, and is used the right way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { inside, translator } from '../../shared/translate.js';
const at = new URL('../../shared/languages/', import.meta.url), read = f => JSON.parse(readFileSync(new URL(f, at), 'utf8')), names = read('names.json'), lists = Object.fromEntries(readdirSync(at).filter(f => f !== 'names.json').map(f => [f.slice(0, 2), read(f)]));

test('every language in the menu has its words, and every list has the same ones', () => {
  assert.deepEqual(Object.keys(lists).sort(), Object.keys(names).filter(k => k !== 'en').sort()); const keys = Object.keys(lists.hi).sort(); assert.ok(keys.length > 150);
  for (const [k, list] of Object.entries(lists)) { assert.deepEqual(Object.keys(list).sort(), keys, k); for (const [en, there] of Object.entries(list)) { assert.ok(there.trim(), `${k}: ${en}`); assert.equal(there.split('#').length, en.split('#').length, `${k}: ${en}`); } }
});
test('each translated phrase is one the screens really use', () => {
  const src = readdirSync(new URL('../../web/src/', import.meta.url), { recursive: true }).filter(f => /\.jsx?$/.test(f)).map(f => readFileSync(new URL(`../../web/src/${f}`, import.meta.url), 'utf8')).join('\n') + readFileSync(new URL('../../config/default.json', import.meta.url), 'utf8');
  const lost = Object.keys(lists.hi).filter(k => !src.includes(k.split('#')[0].replace(/£$/, '').trim() || k.split('#')[1].replace(/£$/, '').trim())); assert.deepEqual(lost, []);
});
test('words, numbers, spaces and pound signs', () => {
  const say = translator({ Cash: 'Gotówka', 'If they look under #, ask for ID.': 'Jeśli wygląda na mniej niż # lat, poproś o dowód.', 'Cash given': 'Otrzymana gotówka' });
  assert.equal(say('Cash'), 'Gotówka'); assert.equal(say(' Cash '), ' Gotówka '); assert.equal(say('Cash given (£)'), 'Otrzymana gotówka (£)'); assert.equal(say('If they look under 25, ask for ID.'), 'Jeśli wygląda na mniej niż 25 lat, poproś o dowód.');
  for (const v of ['Merlot 75cl', 'Cashew nuts', '', '  ', '12', 7, null, undefined]) assert.equal(say(v), v);
});
test('pieces of one sentence are joined, and parts of a page are left alone', () => {
  const say = translator({ 'Clearly # or over': 'Wyraźnie # lat lub więcej', Card: 'Karta' }), part = { type: 'b' };
  assert.equal(inside(['Clearly ', 25, ' or over'], say), 'Wyraźnie 25 lat lub więcej'); assert.deepEqual(inside(['Card', part, false], say), ['Karta', part, false]); assert.deepEqual(inside(['Milk ', 1], say), ['Milk ', 1]); assert.equal(inside('Card', say), 'Karta'); assert.equal(inside(part, say), part);
});
