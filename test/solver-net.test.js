const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 缓存写到临时目录，不碰仓库里的 .cache/
process.env.DUO_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'duo-cache-'));
const { solve } = require('../lib/solver');

// 模拟 Alma 的 provider 接口和模型接口：replies 按顺序给出每次调模型的结果
function mockModel(replies) {
  const calls = [];
  global.fetch = async (url) => {
    if (url.endsWith('/api/providers')) return { ok: true, json: async () => [{ id: 'magpie', baseURL: 'http://model/', apiKey: 'k' }] };
    const r = replies[calls.length];
    calls.push(r);
    if (r === 'timeout') throw new Error('This operation was aborted');
    if (typeof r === 'number') return { ok: false, status: r };
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(r) } }] }) };
  };
  return calls;
}
const q = (sentence) => ({ kind: 'gapFill', sentence, choices: ['a', 'b'] });

test('model API hiccup (timeout, 503) is waited out, not treated as unavailable', async () => {
  const calls = mockModel(['timeout', 503, { action: 'pick', index: 1 }]);
  const d = await solve(q('hiccup'), { netWaits: [0, 0, 0] });
  assert.equal(d.action, 'pick');
  assert.equal(d.index, 1);
  assert.equal(d.netRetries, 2);
  assert.equal(d.error, undefined);
  assert.equal(calls.length, 3);
});

test('model API still down after all waits: error so the run stops', async () => {
  const calls = mockModel(['timeout', 'timeout', 'timeout', 'timeout']);
  const d = await solve(q('down'), { netWaits: [0, 0] });
  assert.equal(d.error, true);
  assert.equal(calls.length, 3, 'one try plus one per wait, no extra round');
});

test('errors waiting cannot fix (401) stop right away', async () => {
  const calls = mockModel([401, { action: 'pick', index: 0 }]);
  const d = await solve(q('auth'), { netWaits: [0, 0] });
  assert.equal(d.error, true);
  assert.equal(calls.length, 1);
});
