const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldStopAfterSettle, shouldStopAfterTimeout, consumeTokenIndices } = require('../lib/run-control');
const { cacheKey } = require('../lib/solver');

test('unsettled activity stops before starting another activity', () => {
  assert.equal(shouldStopAfterSettle(false), true);
  assert.equal(shouldStopAfterSettle(true), false);
});

test('first unchanged-question timeout stops retries', () => {
  assert.equal(shouldStopAfterTimeout(1), true);
  assert.equal(shouldStopAfterTimeout(2), true);
});

test('duplicate picks consume matching tokens in occurrence order', () => {
  assert.deepEqual(consumeTokenIndices(['why', 'why', 'where'], ['why', 'why']), [0, 1]);
  assert.equal(consumeTokenIndices(['why'], ['why', 'why']), null);
});

test('different blank/bank states do not share a cached answer', () => {
  const base = { kind: 'tapComplete', sentence: '___ ___', blankCount: 2, tokens: ['where'], bankState: ['where:available'] };
  assert.notEqual(cacheKey(base), cacheKey({ ...base, blankCount: 1 }));
  assert.notEqual(cacheKey(base), cacheKey({ ...base, bankState: ['where:used'] }));
});

test('model skip on non-audio question requires stop, not clicking generic skip', () => {
  const s = { type: 'tapComplete', skip: ['跳过'] };
  const allowedAutoSkip = /listen|speak|audio/i.test(s.type) && s.skip.length > 0;
  assert.equal(allowedAutoSkip, false);
});
