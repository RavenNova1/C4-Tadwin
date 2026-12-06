import test from 'node:test';
import assert from 'node:assert/strict';
import { expandSallallahuShorthand, SALLALLAHU_SYMBOL } from './sallallahuRule';

test(';s expands immediately to ﷺ at start of line or after whitespace', () => {
  assert.deepEqual(expandSallallahuShorthand(';s'), {
    expanded: true,
    result: SALLALLAHU_SYMBOL,
  });

  assert.deepEqual(expandSallallahuShorthand('قال النبي ;s'), {
    expanded: true,
    result: `قال النبي ${SALLALLAHU_SYMBOL}`,
  });

  assert.deepEqual(expandSallallahuShorthand('النبي\t;s'), {
    expanded: true,
    result: `النبي\t${SALLALLAHU_SYMBOL}`,
  });

  assert.deepEqual(expandSallallahuShorthand('رسول الله\u00A0;s'), {
    expanded: true,
    result: `رسول الله\u00A0${SALLALLAHU_SYMBOL}`,
  });
});

test(';s does NOT expand inside words, CSS, URLs, or other text', () => {
  const untouched = [
    'color:red;s',
    'foo;s',
    'النبي;s',
    ';S',
    ';sa',
    'hello world',
    'https://example.com/?a=1;s',
  ];
  for (const sample of untouched) {
    assert.deepEqual(expandSallallahuShorthand(sample), {
      expanded: false,
      result: sample,
    });
  }
});
