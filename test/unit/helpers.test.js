// The pieces shared by the screens and the server: talking, trips, shelf photos, QR codes and the customer's view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figures, moneyIn, understand } from '../../shared/talk.js';
import { bestTrips, packsFor } from '../../shared/trip.js';
import { gaps, lightOf } from '../../shared/shelf.js';
import { nearOffers, roundUp, slides } from '../../shared/customer.js';
import { qr, qrPath } from '../../shared/qr.js';
import { readPrices } from '../../src/integrations/wholesale.js';

const P = [['Coca-Cola 330ml can', 'Soft drinks', 24], ['Pepsi Max 500ml', 'Soft drinks', 12], ['Merlot 75cl', 'Wine', 6], ['Salted crisps 150g', 'Snacks', 12], ['Semi-skimmed milk 2L', 'Milk', 1], ['Bananas', 'Fruit', 1, 'weight']].map(([name, category, caseSize, soldBy = 'each'], i) => ({ id: i + 1, name, category, caseSize, soldBy, codes: [] })), C = [{ id: 1, name: 'Drinks fridge', kind: 'temperature' }, { id: 2, name: 'Freezer', kind: 'temperature' }];
/** What was understood, in a shape that is easy to compare. */
const heard = w => { const u = understand(w, { products: P, checks: C }); return u.items ? [u.do, u.reason ?? u.price ?? null, ...u.items.map(i => (i.qty == null ? i.product.id : `${i.qty}x${i.product.id}`))] : u.ask ? [u.ask, u.about?.product.id ?? null, u.day ?? null] : u.go ? ['go', u.go] : u.check ? ['check', u.check.id, u.value] : u.do ? [u.do, u.name] : ['huh', u.huh]; };
test('number words and money are read the way people say them', () => {
  for (const [w, n] of [['twenty four cola', '24 cola'], ['a dozen milk', '12 milk'], ['two dozen', '24'], ['half a dozen eggs', '6 eggs'], ['one hundred and five', '105'], ['two hundred and thirty six', '236'], ['six merlot', '6 merlot'], ['sixty-two', '62']]) assert.equal(figures(w), n, w);
  for (const [w, p] of [['£1.50', 150], ['1.5', null], ['90p', 90], ['2 pounds 50', 250], ['3 pounds', 300], ['£4', 400], ['8.99', 899], ['twelve', null]]) assert.equal(moneyIn(w), p, w);
});
test('spoken jobs are understood, and a deliver, a count, a loss and a price never get mixed up', () => {
  for (const [w, want] of [['Add twenty four cola', ['in', null, '24x1']], ['add 24 coca cola and 12 crisps', ['in', null, '24x1', '12x4']], ['two cases of pepsi arrived', ['in', null, '24x2']], ['add 2 kilos of bananas', ['in', null, '2000x6']], ['add 6 pepsi 500ml', ['in', null, '6x2']], ['there are 30 crisps', ['count', null, '30x4']], ['set merlot to 30', ['count', null, '30x3']], ['three milk out of date', ['waste', 'expired', '3x5']], ['2 merlot stolen', ['waste', 'theft', '2x3']], ['a merlot got smashed', ['waste', 'breakage', '1x3']],
    ['change the price of merlot to 8.99', ['price', 899, 3]], ['make crisps 90p', ['price', 90, 4]], ['order 24 cola', ['order', null, '24x1']], ['sell 2 merlot', ['sell', null, '2x3']], ['add 2 merlot to the basket', ['sell', null, '2x3']], ['how many merlot are left?', ['stock', 3, null]], ['how much have we taken yesterday', ['takings', null, 'yesterday']], ['how many merlot did we sell this week', ['sold', 3, 'week']], ['what is running low', ['low', null, null]], ['who is working tomorrow', ['working', null, 'tomorrow']], ['which bills are due', ['bills', null, null]], ['what goes out of date', ['dates', null, null]], ['where should I buy', ['trip', null, null]], ['how much is merlot', ['price', 3, null]],
    ['drinks fridge is 4 degrees', ['check', 1, 4]], ['the freezer is minus twenty', ['check', 2, -20]], ['somebody asked for oat milk', ['wanted', 'oat milk']], ['open the rota', ['go', 'rota']], ['hey Stokzo, count 7 merlot please', ['count', null, '7x3']], ['blah', ['huh', 'meaning']], ['', ['huh', 'empty']], ['add 5 zzzqq', ['huh', 'items']], ['add cola', ['huh', 'items']]]) assert.deepEqual(heard(w), want, w);
});
test('the cheapest trip gets the whole list first, then counts what a stop is worth', () => {
  const needs = [{ id: 1, name: 'Cola', qty: 24 }, { id: 2, name: 'Wine', qty: 6 }], price = (supplierId, productId, pack, p) => ({ supplierId, productId, pack, price: p, seenOn: '2026-12-01' }), all = [price(1, 1, 24, 1000), price(1, 2, 6, 3000), price(2, 1, 24, 700), price(2, 2, 6, 3100), price(3, 2, 6, 2000)];
  assert.deepEqual(bestTrips(needs, all, { stopCost: 0 })[0].stops.sort(), [2, 3]); assert.deepEqual(bestTrips(needs, all, { stopCost: 5000 })[0].stops, [2], 'an expensive stop is not worth making'); assert.deepEqual(bestTrips([...needs, { id: 9, name: 'Rare', qty: 1 }], [...all, price(1, 9, 1, 50)], { stopCost: 0 })[0].missing, [], 'getting everything matters most');
  assert.deepEqual(packsFor(25, 24, 700), { packs: 2, get: 48, spend: 1400 }); assert.deepEqual(bestTrips(needs, []), []); assert.equal(bestTrips([needs[0]], [price(1, 1, 12, 600), price(2, 1, 100, 4000)], {})[0].stops[0], 2, 'compared for what is needed, not for the whole box'); const many = Array.from({ length: 30 }, (_, i) => price(i + 1, 1, 24, 900 + i)); assert.equal(bestTrips([needs[0]], many)[0].stops[0], 1);
});
/** A pretend photo: rows of stripy goods, with some places empty, in some light. */
function photo(empty = [], { light = 1, move = 0 } = {}) { const w = 300, h = 120, d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = x - move, k = Math.floor(sx / 20), bare = empty.includes(k) || k < 0, v = bare ? 205 : 40 + ((k * 53) % 90) + (Math.floor(y / 9) % 3) * 45 + (Math.floor(sx / 5) % 2) * 25; for (let c = 0; c < 3; c++) d[(y * w + x) * 4 + c] = v * light; } return lightOf(d, w, h); }
test('gaps on a shelf are found, in brighter light and when the camera moved a little', () => {
  const full = photo(), boxes = [{ id: 'a', x: 0, y: 0, w: 1 / 3, h: 1 }, { id: 'b', x: 1 / 3, y: 0, w: 1 / 3, h: 1 }, { id: 'c', x: 2 / 3, y: 0, w: 1 / 3, h: 1 }];
  assert.deepEqual(gaps(full, photo(), boxes).map(b => b.full), [1, 1, 1]); const some = gaps(full, photo([5, 6, 7, 8, 9]), boxes); assert.equal(some[0].full, 1); assert.equal(some[1].full, 0); assert.equal(some[2].full, 1);
  assert.deepEqual(gaps(full, photo([5, 6, 7, 8, 9], { light: .75, move: 3 }), boxes).map(b => b.full > .6), [true, false, true]); const half = gaps(full, photo([12, 13, 14]), boxes)[2].full; assert.ok(half > .2 && half < .7, `half empty looked ${half} full`);
});
test('the customer sees offers they are one away from, and never tobacco', () => {
  const list = [{ id: 1, name: 'Cola', price: 150, offerQty: 2, offerPrice: 250, stock: 9, rule: 'none', category: 'Soft drinks' }, { id: 2, name: 'Tobacco', price: 1500, offerQty: 2, offerPrice: 2000, stock: 9, rule: 'tobacco' }, { id: 3, name: 'Crisps', price: 200, stock: 9, rule: 'none', category: 'Snacks' }], deal = { name: 'Any 3 snacks', qty: 3, price: 500, productIds: [3] }, never = ['tobacco'];
  assert.deepEqual(nearOffers([{ productId: 1, qty: 1 }], list, [], never), [{ productId: 1, name: 'Cola', qty: 2, price: 250, save: 50 }]); assert.deepEqual(nearOffers([{ productId: 1, qty: 2 }, { productId: 2, qty: 1 }], list, [], never), []); assert.equal(nearOffers([{ productId: 3, qty: 2 }], list, [deal], never)[0].save, 100); assert.deepEqual(nearOffers([{ productId: 1, qty: 9 }], list, [], never), [], 'not when there is no more to sell');
  assert.deepEqual(slides(list, [deal], never).map(s => s.name), ['Cola', 'Any 3 snacks']); assert.equal(roundUp(463), 37); assert.equal(roundUp(500), 0); assert.equal(roundUp(-20), 0);
});
test('QR codes have the right shape, and refuse what would not scan', () => { const g = qr('https://stokzo.example'); assert.equal(g.length, 25); assert.deepEqual(g[0].slice(0, 8), [1, 1, 1, 1, 1, 1, 1, 0]); assert.equal(g[17][8], 1); assert.throws(() => qr('x'.repeat(230)), /too long/); assert.match(qrPath('hi').path, /^M4 4h7v1h-7z/); });
test('price lists are read from a spreadsheet or JSON, and odd rows are counted, not guessed', () => {
  assert.deepEqual(readPrices('Barcode,Description,Case size,Price\n5000112637922,Cola,24,£9.60\n,Mystery,,abc\n,Wine,6,"1,020.50"'), { good: [{ code: '5000112637922', name: 'Cola', pack: 24, price: 960 }, { code: '', name: 'Wine', pack: 6, price: 102050 }], bad: 1 });
  assert.deepEqual(readPrices('{"prices":[{"code":"1","pack":6,"price":3.5}]}').good, [{ code: '1', name: '', pack: 6, price: 350 }]); assert.throws(() => readPrices('Name,Colour\nCola,Red'), /price column/);
});
