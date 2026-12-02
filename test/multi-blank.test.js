const test = require('node:test');
const assert = require('node:assert/strict');
const { parseChallenge } = require('../lib/dom');
const { validateTapAnswer } = require('../lib/run-control');
const { validateDecision } = require('../lib/solver');

// 夹具是真实页面的 snapNode 快照（2026-12-01 抓取）：多词词块 data-test 为 "does-challenge-tap-token why"
const fixture = (name) => require(`./fixtures/${name}.json`);

test('extracts ordered two tapComplete slots and multiword tokens', () => {
  const s = parseChallenge(fixture('tapComplete-two-blanks'), 'tapComplete');
  assert.equal(s.sentence, 'Do you know ___ that lecture is so boring? And ___ the lecture always finish late?');
  assert.equal(s.blankCount, 2);
  assert.equal(s.remainingBlankCount, 2);
  assert.deepEqual(s.tapBlanks.map((b) => b.options), [['why', 'why does'], ['why', 'why does']]);
});

test('filled slot is rendered and only remaining blank is requested', () => {
  const s = parseChallenge(fixture('tapComplete-two-blanks-first-filled'), 'tapComplete');
  assert.equal(s.sentence, 'Do you know why that lecture is so boring? And ___ the lecture always finish late?');
  assert.equal(s.blankCount, 1);
  assert.equal(s.tapBlanks[0].filled, 'why');
});

test('input blank is counted and hidden sizing text stays out of the sentence', () => {
  const s = parseChallenge(fixture('completeReverseTranslation'), 'completeReverseTranslation');
  assert.equal(s.sentence, "你听懂教授的讲座了吗？ Did you understand the professor's ___ ?");
  assert.equal(s.blankCount, 1);
  assert.equal(s.remainingBlankCount, 1);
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

test('mistake-review badge next to the header stays out of the sentence', () => {
  const s = parseChallenge(fixture('tapComplete-mistake-review'), 'tapComplete');
  assert.equal(s.sentence, 'Do you know ___ the laboratory is? And ___ Tom usually study?');
  assert.deepEqual(s.tapBlanks.map((b) => b.options), [['where does', 'where'], ['where does', 'where']]);
});

// 配对题词块取自 2026-12-01 真实页面
test('match pairs must use every remaining token exactly once', () => {
  const { validateDecision } = require('../lib/solver');
  const q = { kind: 'match', pairTokens: ['租', '类', '厨师', '甜椒', '松饼', 'cook', 'muffin', 'kind', 'rent', 'pepper'] };
  const good = [['租', 'rent'], ['类', 'kind'], ['厨师', 'cook'], ['甜椒', 'pepper'], ['松饼', 'muffin']];
  assert.equal(validateDecision(q, { action: 'pairs', pairs: good }).ok, true);
  assert.equal(validateDecision(q, { action: 'pairs', pairs: good.slice(0, 4) }).ok, false);
  assert.equal(validateDecision(q, { action: 'pairs', pairs: [...good.slice(0, 4), ['松饼', 'cook']] }).ok, false);
  assert.equal(validateDecision(q, { action: 'pairs', pairs: [...good.slice(0, 4), ['松饼', 'cupcake']] }).ok, false);
});

test('block-level text stays separated: passage and question do not run together', () => {
  const s = parseChallenge(fixture('readComprehension'), 'readComprehension');
  assert.match(s.sentence, /hungry! The speaker's talking about…$/);
});

test('patternTapComplete: example sentences kept, the inline blank is counted like tapComplete', () => {
  const s = parseChallenge(fixture('patternTapComplete'), 'patternTapComplete');
  assert.equal(s.sentence, "I've done this for ten years. I've been here since 2000. Have you lived here ___ 2020?");
  assert.equal(s.blankCount, 1);
  assert.deepEqual(s.tapBlanks, [{ filled: '', options: ['since', 'for'] }]);
  const q = { kind: 'patternTapComplete', tokens: ['since', 'for'], tapBlanks: s.tapBlanks };
  assert.equal(validateDecision(q, { action: 'order', picks: ['since'] }).ok, true);
  assert.equal(validateDecision(q, { action: 'order', picks: ['since', 'for'] }).ok, false, 'one blank, one pick');
});

test('the decision must be an action the page offers', () => {
  const bank = { kind: 'translate', tokens: ['不', '允许', '录', '音乐会'] };
  assert.equal(validateDecision(bank, { action: 'type', text: '不允许录音乐会！' }).ok, false);
  assert.equal(validateDecision(bank, { action: 'order', picks: ['不', '允许', '录', '音乐会'] }).ok, true);
  assert.equal(validateDecision({ kind: 'translate', freeInput: true }, { action: 'type', text: 'x' }).ok, true);
  assert.equal(validateDecision({ kind: 'gapFill', choices: ['a', 'b'] }, { action: 'type', text: 'a' }).ok, false);
  assert.equal(validateDecision({ kind: 'translate', tokens: ['a'] }, { action: 'skip' }).ok, true, 'skip stays allowed');
});

test('orderTapComplete: one gap takes several tokens in order, so it is marked in the sentence but is not a one-token tap blank', () => {
  const s = parseChallenge(fixture('orderTapComplete'), 'orderTapComplete');
  assert.equal(s.sentence, 'That sounds like a great place to work! Do you think it ___ a good job?');
  assert.equal(s.blankCount, 1);
  assert.deepEqual(s.tapBlanks, []);
  const q = { kind: 'orderTapComplete', tokens: ['like', 'sounds'], blankCount: 1 };
  assert.equal(validateDecision(q, { action: 'order', picks: ['sounds', 'like'] }).ok, true);
});
