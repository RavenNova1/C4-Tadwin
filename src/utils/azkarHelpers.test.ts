import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cloneDefaultAzkarItems,
  DEFAULT_AZKAR_ITEMS,
  normalizeAzkarItems,
} from './azkarHelpers';

test('DEFAULT_AZKAR_ITEMS provides the 6 classic Adhkar in primary and secondary tiers', () => {
  const items = cloneDefaultAzkarItems();
  assert.equal(items.length, DEFAULT_AZKAR_ITEMS.length);
  assert.equal(items[0].title, 'آية الكرسي');
  assert.equal(items.filter((i) => i.tier === 'primary').length, 4);
  assert.equal(items.filter((i) => i.tier === 'secondary').length, 2);
});

test('normalizeAzkarItems sanitizes empty texts, clamps targets, and keeps custom order', () => {
  const cleaned = normalizeAzkarItems([
    { id: 'c1', num: '1', title: 'ذكر صباحي', text: 'سبحان الله وبحمده', target: 100, tier: 'primary' },
    { id: 'bad', num: '2', text: '   ', target: 3, tier: 'primary' },
    { id: 'c2', num: '2', text: 'أستغفر الله', target: 5000, tier: 'secondary' },
  ]);

  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].target, 100);
  assert.equal(cleaned[1].target, 1000);
  assert.equal(cleaned[1].tier, 'secondary');
});
