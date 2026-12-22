const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldStopAfterSettle, shouldStopAfterTimeout, consumeTokenIndices, validateTapAnswer, extractPartialAnswer, shouldStopAfterListenQuit, exitCodeForReport } = require('../lib/run-control');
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

test('consumeTokenIndices and validateTapAnswer prefer exact case match and protect case variants', () => {
  assert.deepEqual(consumeTokenIndices(['morgen', 'Morgen'], ['Morgen']), [1]);
  assert.deepEqual(consumeTokenIndices(['morgen', 'Morgen'], ['morgen']), [0]);
  // No case variant -> case-insensitive fallback still works
  assert.deepEqual(consumeTokenIndices(['Hello', 'world'], ['hello']), [0]);
  // Blank option only allows lowercase 'morgen' while bank has both -> 'Morgen' must be rejected
  const bad = validateTapAnswer({
    picks: ['Morgen'],
    blanks: [{ filled: '', options: ['morgen'] }],
    availableTokens: ['morgen', 'Morgen'],
  });
  assert.equal(bad.ok, false);
  const good = validateTapAnswer({
    picks: ['Morgen'],
    blanks: [{ filled: '', options: ['morgen', 'Morgen'] }],
    availableTokens: ['morgen', 'Morgen'],
  });
  assert.equal(good.ok, true);
  assert.deepEqual(good.indices, [1]);
});

test('extractPartialAnswer handles middle blanks, direct missing words, prefix/suffix, and conflicts', () => {
  assert.deepEqual(
    extractPartialAnswer({ before: 'I', after: 'coffee.', answer: 'I like coffee.' }),
    { ok: true, text: 'like', mode: 'stripped' }
  );
  assert.deepEqual(
    extractPartialAnswer({ before: 'I', after: 'coffee.', answer: 'like' }),
    { ok: true, text: 'like', mode: 'direct' }
  );
  assert.deepEqual(
    extractPartialAnswer({ before: 'She is', after: '', answer: 'She is happy.' }),
    { ok: true, text: 'happy.', mode: 'stripped' }
  );
  assert.deepEqual(
    extractPartialAnswer({ before: '', after: 'every day.', answer: 'I run every day.' }),
    { ok: true, text: 'I run', mode: 'stripped' }
  );
  assert.equal(
    extractPartialAnswer({ before: 'I', after: 'coffee.', answer: 'I drink tea' }).ok,
    false
  );
});

test('Rule 6: extractPartialAnswer handles spaceless languages (French apostrophe, Chinese) and word boundaries', () => {
  // French apostrophe middle blank (curly & straight)
  assert.deepEqual(
    extractPartialAnswer({ before: 'J’', after: 'le café.', answer: 'J’aime le café.' }),
    { ok: true, text: 'aime', mode: 'stripped' }
  );
  assert.deepEqual(
    extractPartialAnswer({ before: "J'", after: 'le café.', answer: 'J’aime le café' }),
    { ok: true, text: 'aime', mode: 'stripped' }
  );
  // Chinese spaceless middle blank: full sentence stripped vs direct missing fragment vs mismatch
  assert.deepEqual(
    extractPartialAnswer({ before: '我', after: '咖啡。', answer: '我喜欢咖啡。' }),
    { ok: true, text: '喜欢', mode: 'stripped' }
  );
  assert.deepEqual(
    extractPartialAnswer({ before: '我', after: '咖啡。', answer: '喜欢' }),
    { ok: true, text: '喜欢', mode: 'direct' }
  );
  assert.equal(
    extractPartialAnswer({ before: '我', after: '咖啡。', answer: '我喝茶。' }).ok,
    false
  );
  // Chinese start & end blanks
  assert.deepEqual(
    extractPartialAnswer({ before: '', after: '咖啡。', answer: '我喜欢咖啡。' }),
    { ok: true, text: '我喜欢', mode: 'stripped' }
  );
  assert.deepEqual(
    extractPartialAnswer({ before: '我喜欢', after: '', answer: '我喜欢咖啡。' }),
    { ok: true, text: '咖啡。', mode: 'stripped' }
  );
  // French start & end blanks
  assert.deepEqual(
    extractPartialAnswer({ before: 'J’', after: '', answer: 'J’aime' }),
    { ok: true, text: 'aime', mode: 'stripped' }
  );
  // English Latin word-boundary protection: direct answer "in" must NOT be stripped by prefix "I"
  assert.deepEqual(
    extractPartialAnswer({ before: 'I', after: 'coffee.', answer: 'in' }),
    { ok: true, text: 'in', mode: 'direct' }
  );
});

test('Rule 7: validateTapAnswer refuses case-folded fallback when options have case conflict even if only one variant remains in bank', () => {
  // Blank 1 already used "Morgen", so availableTokens only has ["morgen"], while blank 2 options still has ["morgen", "Morgen"].
  // Model picks "Morgen" -> MUST fail instead of consuming lowercase "morgen"!
  const res1 = validateTapAnswer({
    picks: ['Morgen'],
    blanks: [{ filled: '', options: ['morgen', 'Morgen'] }],
    availableTokens: ['morgen'],
  });
  assert.equal(res1.ok, false);

  // Symmetric: only "Morgen" remains in bank, model picks "morgen" -> MUST fail
  const res2 = validateTapAnswer({
    picks: ['morgen'],
    blanks: [{ filled: '', options: ['morgen', 'Morgen'] }],
    availableTokens: ['Morgen'],
  });
  assert.equal(res2.ok, false);

  // consumeTokenIndices with strictUniverse also rejects case-folded match
  assert.equal(
    consumeTokenIndices(['morgen'], ['Morgen'], { strictUniverse: ['morgen', 'Morgen'] }),
    null
  );
});

test('Rule 10: listening/speaking question types are skipped without a model call', () => {
  const { isListenSpeakQuestion, shouldSkipQuestion } = require('../lib/run-control');
  for (const type of ['listenMatch', 'listen', 'listenOnly', 'speak', 'speakTap', 'audio']) {
    assert.equal(isListenSpeakQuestion(type), true, type);
  }
  assert.equal(isListenSpeakQuestion('translate'), false);
  assert.equal(shouldSkipQuestion({ type: 'listenMatch', skip: ['跳过'] }), true);
  assert.equal(shouldSkipQuestion({ type: 'speak', skip: ['Skip'] }), true);
  assert.equal(shouldSkipQuestion({ type: 'speak', skip: [] }), false);
  assert.equal(shouldSkipQuestion({ type: 'translate', skip: ['跳过'] }), false);
  assert.equal(shouldSkipQuestion(null), false);
});
