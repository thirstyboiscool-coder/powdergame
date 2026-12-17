import test from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, EL, ELEMENTS, STATE, getElementsByCategory } from '../src/elements.js';

test('all elements have unique ids, codes, and valid categories', () => {
  const categoryIds = new Set(CATEGORIES.map((c) => c.id));
  const seenCodes = new Set();

  assert.equal(EL.EMPT, 0, 'EMPT must be ID 0');
  assert.ok(ELEMENTS.length >= 60, `Expected >= 60 elements, got ${ELEMENTS.length}`);

  ELEMENTS.forEach((el, idx) => {
    assert.equal(el.id, idx, `Element ${el.code} has mismatched index`);
    assert.ok(!seenCodes.has(el.code), `Duplicate code ${el.code}`);
    seenCodes.add(el.code);
    assert.ok(categoryIds.has(el.category), `Invalid category ${el.category} for ${el.code}`);
    assert.ok(el.name.length > 0, `Missing name for ${el.code}`);
    assert.ok(el.description.length > 10, `Missing description for ${el.code}`);
    assert.ok(Object.values(STATE).includes(el.state), `Invalid state for ${el.code}`);
  });
});

test('every category contains at least 5 elements', () => {
  for (const cat of CATEGORIES) {
    const items = getElementsByCategory(cat.id);
    assert.ok(items.length >= 5, `Category ${cat.id} only has ${items.length} elements`);
  }
});
