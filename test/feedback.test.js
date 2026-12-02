const test = require('node:test');
const assert = require('node:assert/strict');
const { parseBlame } = require('../lib/dom');
const { hintKey } = require('../lib/solver');

// 结论栏原文取自 2026-12-01 真实页面
test('incorrect blame yields verdict and the correct answer', () => {
  const fb = parseBlame({ dt: 'blame blame-incorrect', text: '正确答案：\nWhose essay was the best?\n太简单\n太难\n报错', answer: 'Whose essay was the best?' });
  assert.equal(fb.verdict, 'wrong');
  assert.equal(fb.answer, 'Whose essay was the best?');
});

test('blame without an answer (skipped match) never turns a feedback button into the answer', () => {
  const fb = parseBlame({ dt: 'blame blame-incorrect', text: '正确答案：\n太简单\n太难\n报错', answer: '' });
  assert.equal(fb.verdict, 'wrong');
  assert.equal(fb.answer, null);
});

test('correct blame with varying praise text is still correct and carries no answer', () => {
  const fb = parseBlame({ dt: 'blame blame-correct', text: '泰裤辣！\n意思是： 你知道为什么那场讲座这么无聊吗？\n太简单\n太难\n报错' });
  assert.equal(fb.verdict, 'correct');
  assert.equal(fb.answer, null);
  assert.equal(parseBlame(null).verdict, 'unknown');
});

test('question fingerprint ignores token/choice order and bank state, not the question itself', () => {
  const q = { kind: 'translate', header: '翻译', sentence: '谁的作文最好？', tokens: ['Whose', 'essay', 'was'], bankState: ['Whose:available'] };
  assert.equal(hintKey(q), hintKey({ ...q, tokens: ['was', 'Whose', 'essay'], bankState: [] }));
  assert.notEqual(hintKey(q), hintKey({ ...q, sentence: '这是谁的笔？' }));
});

test('noSkip questions reject a skip decision', () => {
  const { validateDecision } = require('../lib/solver');
  const q = { kind: 'readComprehension', choices: ['a', 'b'], noSkip: true };
  assert.equal(validateDecision(q, { action: 'skip', reason: 'x' }).ok, false);
  assert.equal(validateDecision(q, { action: 'pick', index: 1 }).ok, true);
  assert.equal(validateDecision({ kind: 'translate' }, { action: 'skip' }).ok, true);
});
