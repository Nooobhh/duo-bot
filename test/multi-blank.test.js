const test = require('node:test');
const assert = require('node:assert/strict');
const { parseChallenge } = require('../lib/dom');
const { validateTapAnswer, shouldStopAfterSettle, shouldStopAfterTimeout } = require('../lib/run-control');
const { cacheKey, validateDecision } = require('../lib/solver');

const tap = (value, shown = '') => ({
  tag: 'button', dt: `${value.split(' ').at(-1)}-challenge-tap-token`, shown,
  kids: [{ tag: 'span', dt: 'challenge-tap-token-text', kids: [value] }],
});
const blank = (words, shown = '') => ({ tag: 'span', kids: words.map((word) => tap(word, shown === word ? word : '')) });
function twoBlankTree(filled = []) {
  return { tag: 'div', dt: 'challenge challenge-tapComplete', kids: [
    { tag: 'h1', dt: 'challenge-header', kids: ['填空'] },
    { tag: 'span', kids: ['Do you know '] }, blank(['where does', 'where'], filled[0] || ''),
    { tag: 'span', kids: [' the laboratory is? And '] }, blank(['where does', 'where'], filled[1] || ''),
    { tag: 'span', kids: [' Tom usually study?'] },
    { tag: 'div', dt: 'word-bank', kids: [tap('where does'), tap('where')] },
  ]};
}

test('extracts ordered two tapComplete slots and multiword tokens', () => {
  const s = parseChallenge(twoBlankTree(), 'tapComplete');
  assert.equal(s.sentence, 'Do you know ___ the laboratory is? And ___ Tom usually study?');
  assert.equal(s.blankCount, 2);
  assert.equal(s.remainingBlankCount, 2);
  assert.deepEqual(s.tapBlanks.map((b) => b.options), [['where does','where'],['where does','where']]);
});

test('filled slot is rendered and only remaining blank is requested', () => {
  const s = parseChallenge(twoBlankTree(['where does','']), 'tapComplete');
  assert.equal(s.sentence, 'Do you know where does the laboratory is? And ___ Tom usually study?');
  assert.equal(s.blankCount, 1);
  assert.equal(s.tapBlanks[0].filled, 'where does');
});

test('rejects incomplete, duplicate, or per-slot-invalid answer before clicks', () => {
  const blanks = [{filled:'',options:['where does','where']},{filled:'',options:['where does','where']}];
  assert.equal(validateTapAnswer({picks:['where'],blanks,availableTokens:['where does','where']}).ok, false);
  assert.equal(validateTapAnswer({picks:['where does','where'],blanks,availableTokens:['where does','where']}).ok, true);
  assert.equal(validateTapAnswer({picks:['where','where'],blanks,availableTokens:['where does','where']}).ok, false);
  assert.equal(validateTapAnswer({picks:['where does','where does'],blanks,availableTokens:['where does','where']}).ok, false);
  assert.equal(validateDecision({kind:'tapComplete',tapBlanks:blanks,tokens:['where does','where']},{action:'order',picks:['where']}).ok,false);
});

test('a cached conservative skip for tapComplete is reconsidered instead of returned', () => {
  const q = { kind: 'tapComplete', sentence: '___ ___', blankCount: 2, remainingBlankCount: 2,
    tapBlanks: [{ filled: '', options: ['when does', 'when'] }, { filled: '', options: ['when does', 'when'] }],
    tokens: ['when does', 'when'], bankState: ['when does:available', 'when:available'] };
  const { validateDecision } = require('../lib/solver');
  assert.equal(validateDecision(q, { action: 'skip', reason: 'too conservative' }).ok, true);
  assert.equal(validateDecision(q, { action: 'order', picks: ['when', 'when does'] }).ok, true);
});

test('cache key differs for different blank shapes and token-bank states', () => {
  const q = {kind:'tapComplete',sentence:'___ ___',blankCount:2,tokens:['where does','where'],tapBlanks:[{filled:'',options:['where does','where']},{filled:'',options:['where does','where']}],bankState:['where does:available','where:available']};
  assert.notEqual(cacheKey(q),cacheKey({...q,blankCount:1}));
  assert.notEqual(cacheKey(q),cacheKey({...q,bankState:['where does:used','where:available']}));
});

test('unsettled/stuck rounds stop instead of navigating', () => {
  assert.equal(shouldStopAfterSettle(false), true);
  assert.equal(shouldStopAfterSettle(true), false);
  assert.equal(shouldStopAfterTimeout(1), true);
});
