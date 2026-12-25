import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineTotal, priceLines, vatInside, oldEnough, withinHours, validBarcode, normaliseScan, barcodeForms, isRealDate } from '../../shared/rules.js';
import { config } from '../../src/shared/Config.js';

test('"n for £x" on one product', () => { for (const [a, b] of [[[250, 1, 4, 900], 250], [[250, 4, 4, 900], 900], [[250, 5, 4, 900], 1150], [[250, 9, 4, 900], 2050], [[250, 3], 750]]) assert.equal(lineTotal(...a), b); });
test('offers across products never charge more, and always add up', () => {
  const l = (productId, qty, price, offerQty, offerPrice) => ({ productId, qty, price, offerQty, offerPrice }), d = [{ name: 'Any 3 for £5', qty: 3, price: 500, productIds: [1, 2] }], sum = r => r.reduce((s, x) => s + x.total, 0);
  assert.equal(sum(priceLines([l(1, 2, 200), l(2, 1, 180)], d)), 500); assert.equal(sum(priceLines([l(1, 1, 100), l(2, 2, 100)], d)), 300, 'a worse offer is ignored'); assert.equal(sum(priceLines([l(1, 3, 200, 3, 450)], d)), 450, 'the cheaper of two offers wins');
  for (let i = 0; i < 3000; i++) { const r = n => Math.floor(Math.random() * n), lines = Array.from({ length: 1 + r(5) }, (_, k) => l(k + 1, 1 + r(7), 1 + r(900), r(2) ? 2 + r(4) : null, r(2) ? 50 + r(1500) : null)), deals = Array.from({ length: r(3) }, (_, k) => ({ name: `d${k}`, qty: 2 + r(3), price: 1 + r(1200), productIds: [1 + r(5), 1 + r(5)] })), out = priceLines(lines, deals); assert.ok(out.every(x => Number.isInteger(x.total) && x.total >= 0)); assert.ok(sum(out) <= lines.reduce((s, x) => s + lineTotal(x.price, x.qty, x.offerQty, x.offerPrice), 0)); }
});
test('VAT inside a price', () => { assert.equal(vatInside(120, 20), 20); assert.equal(vatInside(105, 5), 5); assert.equal(vatInside(999, 0), 0); });
test('age: birthdays, leap days, the 2009 tobacco rule and nonsense', () => {
  const { alcohol, tobacco, none } = config.age.rules; assert.equal(oldEnough(alcohol, '2008-12-25', '2026-12-25'), true); assert.equal(oldEnough(alcohol, '2008-12-26', '2026-12-25'), false); assert.equal(oldEnough(alcohol, '2008-02-29', '2026-02-28'), false); assert.equal(oldEnough(alcohol, '2008-02-29', '2026-03-01'), true);
  assert.equal(oldEnough(tobacco, '2008-12-31', '2027-01-01'), true); assert.equal(oldEnough(tobacco, '2009-01-01', '2027-01-01'), false); assert.equal(oldEnough(tobacco, '2009-01-01', '2060-01-01'), false, 'never'); assert.equal(oldEnough(alcohol, '2009-01-01', '2027-01-01'), true); assert.equal(oldEnough(none, null, '2026-01-01'), true);
  for (const x of ['2099-01-01', '2000-02-30', 'x', '', null, undefined, 5]) assert.equal(oldEnough(alcohol, x, '2026-12-25'), false, String(x)); assert.equal(isRealDate('2024-02-29'), true); assert.equal(isRealDate('2023-02-29'), false);
});
test('licensed hours, including past midnight', () => { for (const [a, b] of [[['08:00', '23:00', '22:59'], true], [['08:00', '23:00', '23:00'], false], [['10:00', '02:00', '01:30'], true], [['10:00', '02:00', '03:00'], false], [['00:00', '00:00', '04:00'], true]]) assert.equal(withinHours(...a), b); });
test('barcodes: check digits, QR codes and the different ways to write one number', () => {
  assert.ok(validBarcode('5000000000098')); assert.ok(!validBarcode('5000000000097')); for (const x of ['', 'abc', '123', '50000000000980000']) assert.ok(!validBarcode(x));
  assert.equal(normaliseScan('https://id.gs1.org/01/05000000000098?x=1'), '5000000000098'); assert.equal(normaliseScan(']d2010500000000009817270101'), '5000000000098'); assert.equal(normaliseScan(' 5000000000098 '), '5000000000098'); assert.ok(barcodeForms('012345678905').includes('0012345678905')); assert.ok(barcodeForms('05000000000098').includes('5000000000098'));
});
