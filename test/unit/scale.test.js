// What counter scales say, checked against the examples their makers publish. config/scales.json holds the patterns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readWeight } from '../../web/src/lib/scale.js';
const [toledo, nci, steady] = JSON.parse(readFileSync(new URL('../../config/scales.json', import.meta.url), 'utf8')).scales;
test('each kind of scale is understood, and a moving one is asked again', () => {
  assert.equal(readWeight('\u000212.345\r', toledo), 12345); assert.equal(readWeight('\u000200.45N\r', toledo), 450); assert.equal(readWeight('\u0002?a\r', toledo), null, 'still moving'); assert.equal(readWeight('\u000212.3', toledo), null, 'only half an answer');
  assert.equal(readWeight('\n01.234KG\r\nS00\r\u0003', nci), 1234); assert.equal(readWeight('\n01.234KG\r\nS10\r\u0003', nci), null); assert.equal(readWeight('\nS10\r\u0003', nci), null); assert.equal(readWeight('\n01.234LB\r\nS00\r\u0003', nci), null, 'pounds are never taken for kilograms');
  assert.equal(readWeight(' 0.120 kg\r\n 0.250 kg\r\n', steady), 250, 'the newest one');
});
