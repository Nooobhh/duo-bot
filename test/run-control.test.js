const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldStopAfterSettle, shouldStopAfterTimeout, consumeTokenIndices, shouldStopAfterListenQuit, exitCodeForReport } = require('../lib/run-control');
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

test('listen-only quit stops after 2 failed attempts while still on /lesson', () => {
  assert.equal(shouldStopAfterListenQuit(1, 'https://www.duolingo.com/lesson'), false);
  assert.equal(shouldStopAfterListenQuit(2, 'https://www.duolingo.com/lesson'), true);
  assert.equal(shouldStopAfterListenQuit(2, 'https://www.duolingo.com/learn'), false);
});

test('exitCodeForReport maps outcomes to 0 / 1 / 2 / 3', () => {
  assert.equal(exitCodeForReport({ ok: true }), 0);
  assert.equal(exitCodeForReport({ ok: false, error: 'not-logged-in' }), 2);
  assert.equal(exitCodeForReport({ ok: false, stuckQuestion: { reason: 'timeout' } }), 3);
  assert.equal(exitCodeForReport({ ok: true, enterFailed: { reason: 'no-start-bubble' } }), 3);
  assert.equal(exitCodeForReport({ ok: false }, true), 1);
});
