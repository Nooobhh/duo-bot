'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const bridge = require('../lib/agent-bridge');
const solver = require('../lib/solver');
const q = { choices: ['yes', 'no'] };
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'duo-agent-'));
const waitFor = async (fn) => { for (let i = 0; i < 100; i++) { const x = fn(); if (x) return x; await new Promise(r => setTimeout(r, 10)); } throw Error('timed out waiting'); };
function cli(dir, ...args) { return new Promise((resolve, reject) => { const p = spawn(process.execPath, [path.join(__dirname, '..', 'agent.js'), ...args], { env: { ...process.env, DUO_AGENT_DIR: dir } }); let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d); p.on('error', reject); p.on('close', code => resolve({ code, out })); }); }

test('writes pending request and accepts valid answer', async () => {
  const s = bridge.createSession(temp()); const pending = bridge.ask(s, q, 1, { timeoutMs: 500, pollMs: 5, log() {} });
  const req = path.join(s.dir, 'req-0001.json'); await waitFor(() => fs.existsSync(req));
  assert.deepEqual(JSON.parse(fs.readFileSync(req)).allowedActions, ['pick', 'skip']);
  fs.writeFileSync(path.join(s.dir, 'res-0001.json'), JSON.stringify({ action: 'pick', index: 1 }));
  assert.deepEqual(await pending, { action: 'pick', index: 1 });
});
test('rejects invalid answer and accepts one retry', async () => {
  const s = bridge.createSession(temp()); const pending = bridge.ask(s, q, 1, { timeoutMs: 500, pollMs: 5, log() {} });
  await waitFor(() => fs.existsSync(path.join(s.dir, 'req-0001.json')));
  fs.writeFileSync(path.join(s.dir, 'res-0001.json'), JSON.stringify({ action: 'pick', index: 8 }));
  await waitFor(() => fs.existsSync(path.join(s.dir, 'reject-0001.json')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.dir, 'reject-0001.json'))).reason, 'pick-index-out-of-range');
  fs.writeFileSync(path.join(s.dir, 'res-0001.json'), JSON.stringify({ action: 'pick', index: 0 }));
  assert.equal((await pending).index, 0);
});
test('timeout without model config is unavailable', async () => {
  const s = bridge.createSession(temp()); const env = { ...process.env }; delete process.env.DUO_API_BASE; delete process.env.OPENAI_BASE_URL; delete process.env.DUO_MODEL; delete process.env.OPENAI_MODEL;
  try { const d = await bridge.ask(s, q, 2, { timeoutMs: 1, pollMs: 1, log() {} }); assert.equal(d.error, true); assert.equal(d.reason, 'Missing DUO_API_BASE / OPENAI_BASE_URL'); }
  finally { process.env = env; }
});
test('timeout with model config invokes injected fallback', async () => {
  const s = bridge.createSession(temp()); let invoked = false;
  const d = await bridge.ask(s, q, 3, { timeoutMs: 1, pollMs: 1, log() {}, modelConfig: () => ({}), solve: async () => { invoked = true; return { action: 'pick', index: 0 }; } });
  assert.equal(invoked, true); assert.equal(d.index, 0);
});
test('helper wait/answer round trip', async () => {
  const dir = temp(); const s = bridge.createSession(dir); bridge.atomicJson(path.join(s.dir, 'req-0001.json'), { id: '0001', question: q, allowedActions: ['pick'] });
  const waiting = cli(dir, 'wait'); await new Promise(r => setTimeout(r, 30));
  const answer = await cli(dir, 'answer', '{"action":"pick","index":1}'); assert.equal(answer.code, 0);
  // The helper emits the question immediately; stop it after answer exists if its process was still polling.
  const out = await waiting; assert.equal(out.code, 0); assert.match(out.out, /AGENT_QUESTION 0001/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(s.dir, 'res-0001.json'))), { action: 'pick', index: 1 });
});
