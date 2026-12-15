const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// 缓存写到临时目录，不碰仓库里的 .cache/
process.env.DUO_CACHE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'duo-cache-'));
const { solve, parseJson, validateDecision, modelConfig, allowedActions } = require('../lib/solver');

function withEnv(vars, fn) {
  const keys = ['DUO_API_BASE', 'OPENAI_BASE_URL', 'DUO_API_KEY', 'OPENAI_API_KEY', 'DUO_MODEL', 'OPENAI_MODEL'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  Object.assign(process.env, vars);
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    });
}

// 模拟 OpenAI 兼容模型接口：replies 按顺序给出每次调模型的结果
function mockModel(replies) {
  const calls = [];
  global.fetch = async (url, init) => {
    const body = init && init.body ? JSON.parse(init.body) : null;
    const headers = (init && init.headers) || {};
    const r = replies[calls.length];
    calls.push({ url, headers, body, reply: r });
    if (r === 'timeout') throw new Error('This operation was aborted');
    if (typeof r === 'number') return { ok: false, status: r, text: async () => '' };
    if (r && typeof r === 'object' && 'status' in r) {
      return { ok: false, status: r.status, text: async () => r.body || '' };
    }
    const content = typeof r === 'string' ? r : JSON.stringify(r);
    return { ok: true, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  return calls;
}

const q = (sentence) => ({ kind: 'gapFill', sentence, choices: ['a', 'b'] });
const BASE_ENV = {
  DUO_API_BASE: 'https://api.example.com/v1',
  DUO_API_KEY: 'sk-test',
  DUO_MODEL: 'test-model-base',
};

test('model API hiccup (timeout, 503) is waited out, not treated as unavailable', async () => {
  await withEnv(BASE_ENV, async () => {
    const calls = mockModel(['timeout', 503, { action: 'pick', index: 1 }]);
    const d = await solve(q('hiccup'), { netWaits: [0, 0, 0] });
    assert.equal(d.action, 'pick');
    assert.equal(d.index, 1);
    assert.equal(d.netRetries, 2);
    assert.equal(d.error, undefined);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].url, 'https://api.example.com/v1/chat/completions');
    assert.equal(calls[0].headers.Authorization, 'Bearer sk-test');
  });
});

test('model API still down after all waits: error so the run stops', async () => {
  await withEnv(BASE_ENV, async () => {
    const calls = mockModel(['timeout', 'timeout', 'timeout', 'timeout']);
    const d = await solve(q('down'), { netWaits: [0, 0] });
    assert.equal(d.error, true);
    assert.equal(calls.length, 3, 'one try plus one per wait, no extra round');
  });
});

test('errors waiting cannot fix (401) stop right away', async () => {
  await withEnv(BASE_ENV, async () => {
    const calls = mockModel([401, { action: 'pick', index: 0 }]);
    const d = await solve(q('auth'), { netWaits: [0, 0] });
    assert.equal(d.error, true);
    assert.equal(calls.length, 1);
  });
});

test('env precedence: DUO_* overrides OPENAI_*, and missing config fails fast without fetch', async () => {
  await withEnv(
    {
      OPENAI_BASE_URL: 'https://openai.example.com/v1',
      DUO_API_BASE: 'https://duo.example.com/v1/chat/completions/',
      OPENAI_API_KEY: 'sk-openai',
      DUO_API_KEY: 'sk-duo',
      OPENAI_MODEL: 'gpt-fallback',
      DUO_MODEL: 'duo-primary',
    },
    () => {
      const cfg = modelConfig();
      assert.equal(cfg.endpoint, 'https://duo.example.com/v1/chat/completions');
      assert.equal(cfg.apiKey, 'sk-duo');
      assert.equal(cfg.model, 'duo-primary');
    }
  );

  await withEnv({ DUO_API_BASE: 'http://127.0.0.1:11434/v1', DUO_MODEL: 'local-llm' }, () => {
    const cfg = modelConfig();
    assert.equal(cfg.endpoint, 'http://127.0.0.1:11434/v1/chat/completions');
    assert.equal(cfg.apiKey, undefined);
  });

  await withEnv({}, async () => {
    const calls = mockModel([{ action: 'pick', index: 0 }]);
    const d = await solve(q('missing-env'), { netWaits: [0, 0] });
    assert.equal(d.error, true);
    assert.equal(calls.length, 0);
  });
});

test('parseJson strips <think> blocks, markdown fences, and prose braces', () => {
  const raw = '<think>let me think {not json} and {"note":"ignore"}</think>\nHere is the answer:\n```json\n{"action":"pick","index":1}\n```';
  assert.deepEqual(parseJson(raw), { action: 'pick', index: 1 });
});

test('auto-downgrades response_format and temperature on HTTP 400 and caches per model', async () => {
  await withEnv({ ...BASE_ENV, DUO_MODEL: 'reasoning-no-rf-temp' }, async () => {
    const calls = mockModel([
      { status: 400, body: 'response_format is not supported' },
      { status: 400, body: 'temperature must be default' },
      { action: 'pick', index: 0 },
      { action: 'pick', index: 1 },
    ]);
    const d1 = await solve(q('downgrade-1'), { netWaits: [0] });
    assert.equal(d1.action, 'pick');
    assert.equal(d1.index, 0);
    assert.equal(calls.length, 3);
    assert.ok(calls[0].body.response_format);
    assert.equal(calls[0].body.temperature, 0);
    assert.equal(calls[1].body.response_format, undefined);
    assert.equal(calls[1].body.temperature, 0);
    assert.equal(calls[2].body.response_format, undefined);
    assert.equal(calls[2].body.temperature, undefined);

    // Second question reuses cached downgrade: only 1 request, no response_format or temperature
    const d2 = await solve(q('downgrade-2'), { netWaits: [0] });
    assert.equal(d2.action, 'pick');
    assert.equal(d2.index, 1);
    assert.equal(calls.length, 4);
    assert.equal(calls[3].body.response_format, undefined);
    assert.equal(calls[3].body.temperature, undefined);
  });
});

test('unparsable model output triggers correction retry and succeeds', async () => {
  await withEnv({ ...BASE_ENV, DUO_MODEL: 'retry-unparsable' }, async () => {
    const calls = mockModel(['Sorry, I think the answer is b.', { action: 'pick', index: 1 }]);
    const d = await solve(q('unparsable-retry'), { netWaits: [0] });
    assert.equal(d.action, 'pick');
    assert.equal(d.index, 1);
    assert.equal(calls.length, 2);
    const secondPrompt = calls[1].body.messages.at(-1).content;
    assert.match(secondPrompt, /无法解析/);
  });
});

test('validateDecision checks pick range/string index, order tokens, and non-empty type text', () => {
  const pickStr = { action: 'pick', index: '1' };
  assert.equal(validateDecision({ choices: ['a', 'b'] }, pickStr).ok, true);
  assert.equal(pickStr.index, 1);
  assert.equal(validateDecision({ choices: ['a', 'b'] }, { action: 'pick', index: 2 }).ok, false);

  assert.equal(validateDecision({ tokens: ['hello', 'world'] }, { action: 'order', picks: ['hello', 'world'] }).ok, true);
  assert.equal(validateDecision({ tokens: ['hello'] }, { action: 'order', picks: ['hello', 'hello'] }).ok, false);

  assert.equal(validateDecision({ freeInput: true }, { action: 'type', text: '   ' }).ok, false);
  assert.equal(validateDecision({ freeInput: true }, { action: 'type', text: 'hello' }).ok, true);
});

test('modelConfig preserves query parameters when appending or keeping /chat/completions', async () => {
  await withEnv(
    {
      DUO_API_BASE: 'https://my-res.openai.azure.com/openai/deployments/gpt4/chat/completions?api-version=2024-10-21',
      DUO_API_KEY: 'sk-azure',
      DUO_MODEL: 'gpt4',
    },
    () => {
      const cfg = modelConfig();
      assert.equal(
        cfg.endpoint,
        'https://my-res.openai.azure.com/openai/deployments/gpt4/chat/completions?api-version=2024-10-21'
      );
    }
  );

  await withEnv(
    {
      DUO_API_BASE: 'https://my-res.openai.azure.com/openai/deployments/gpt4?api-version=2024-10-21',
      DUO_API_KEY: 'sk-azure',
      DUO_MODEL: 'gpt4',
    },
    () => {
      const cfg = modelConfig();
      assert.equal(
        cfg.endpoint,
        'https://my-res.openai.azure.com/openai/deployments/gpt4/chat/completions?api-version=2024-10-21'
      );
    }
  );
});

test('blank-only question allows type action and validates it', () => {
  const blankQ = { kind: 'partialReverseTranslate', sentence: 'I ___ coffee.', blank: true, noSkip: true };
  assert.deepEqual(allowedActions(blankQ), ['type']);
  assert.equal(validateDecision(blankQ, { action: 'type', text: 'like' }).ok, true);
});

test('noSkip question returns action fail instead of skip when retries are exhausted', async () => {
  await withEnv({ ...BASE_ENV, DUO_MODEL: 'noskip-exhausted' }, async () => {
    const calls = mockModel(['not json 1', 'not json 2', 'not json 3']);
    const d = await solve({ kind: 'select', sentence: 'Pick one', choices: ['a', 'b'], noSkip: true }, { netWaits: [0] });
    assert.equal(d.action, 'fail');
    assert.equal(d.unsolvable, true);
    assert.equal(calls.length, 3);
  });
});
