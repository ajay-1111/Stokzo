// Finding and correcting names. The search and the spelling help on every screen are these functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { find, correct, dictionary, simple, slips } from '../../shared/search.js';
const WORDS = JSON.parse(readFileSync(new URL('../../shared/words.json', import.meta.url), 'utf8'));
const SHELF = ['Merlot 75cl', 'Prosecco 75cl', 'Sauvignon blanc 75cl', 'Red Bull 250ml', 'Blended whisky 70cl', 'London gin 70cl', 'Pale ale 500ml', 'Bag of ice 2kg', 'Ready salted crisps 150g', 'Cola 500ml', 'Tonic water 1L', 'Rosé 75cl', 'Moët & Chandon 75cl', "Gordon's gin 70cl"].map((name, id) => ({ id, name, codes: [`50000000${1000 + id}`] }));
const names = q => find(q, SHELF, { codes: p => p.codes }).items.map(p => p.name);

test('capitals, accents, spaces and punctuation never matter', () => {
  for (const q of ['merlot', 'MERLOT', 'MeRLoT', '  merlot  ']) assert.deepEqual(names(q), ['Merlot 75cl'], q);
  assert.equal(names('rose')[0], 'Rosé 75cl'); assert.deepEqual(names('moet and chandon'), ['Moët & Chandon 75cl']); assert.deepEqual(names('gordons'), ["Gordon's gin 70cl"]); assert.deepEqual(names('redbull'), ['Red Bull 250ml']); assert.deepEqual(names('75 cl merlot'), ['Merlot 75cl']); assert.equal(simple('500 ML'), '500ml');
});
test('wrong spelling still finds it, and says it is a guess', () => {
  for (const [q, name] of [['merlott', 'Merlot 75cl'], ['mrelot', 'Merlot 75cl'], ['proseko', 'Prosecco 75cl'], ['sovinyon', 'Sauvignon blanc 75cl'], ['savignon blank', 'Sauvignon blanc 75cl'], ['wisky', 'Blended whisky 70cl'], ['whiskey', 'Blended whisky 70cl'], ['crips', 'Ready salted crisps 150g'], ['tonnic watter', 'Tonic water 1L'], ['lodnon gin', 'London gin 70cl']]) { const r = find(q, SHELF); assert.equal(r.items[0]?.name, name, q); assert.equal(r.guessed, true, q); }
  assert.equal(find('merl', SHELF).guessed, false, 'half a word is not a mistake');
});
test('a right spelling is never drowned in guesses, and sizes are never guessed', () => {
  assert.deepEqual(names('cola'), ['Cola 500ml']); assert.deepEqual(names('gin 75cl'), []); assert.deepEqual(names('gin 70cl').length, 2); assert.deepEqual(names('zzzz'), []); assert.deepEqual(names('500000001005'), ['London gin 70cl']); assert.equal(names('').length, SHELF.length); assert.deepEqual(names('.*'), SHELF.map(p => p.name), 'only marks is the same as nothing'); assert.deepEqual(names('(['), SHELF.map(p => p.name));
});
test('spelling is corrected, but real names are left alone', () => {
  const known = dictionary(SHELF.map(p => p.name), WORDS), fix = t => correct(t, known).text;
  for (const [a, b] of [['merlott 75cl', 'Merlot 75cl'], ['PROSECO', 'PROSECCO'], ['Choclate bisciuts', 'Chocolate Biscuits'], ['Strawbery cidre 500ml', 'Strawberry Cider 500ml'], ['Pringels', 'Pringles']]) assert.equal(fix(a), b);
  for (const t of ['Merlot 75cl', 'Corona Extra', 'Tesco Finest', 'beers', 'Mars bar', 'Zubrowka', 'A4 paper', '70cl', '']) assert.equal(fix(t), t, t);
  assert.deepEqual(correct('merlott', known).changes, [['merlott', 'Merlot']]); assert.equal(correct('merlott', dictionary(['merlott'], WORDS)).text, 'merlott', 'a word somebody asked to keep');
});
test('counting slips: a letter wrong, missing, extra or swapped', () => { for (const [a, b, n] of [['cider', 'cidre', 1], ['cola', 'cola', 0], ['cola', 'coal', 1], ['beer', 'bear', 1], ['wine', 'win', 1], ['abc', 'xyz', 3]]) assert.equal(slips(a, b), n, `${a} ${b}`); });
test('it stays quick in a shop with 20,000 products', () => { const many = Array.from({ length: 20000 }, (_, i) => ({ name: `${SHELF[i % SHELF.length].name.replace(/ \d.*/, '')} number ${i}` })); find('merlot', many); const t = performance.now(); find('merlott', many); assert.ok(performance.now() - t < 400, `${performance.now() - t} ms`); });
