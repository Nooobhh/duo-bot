'use strict';

const fs = require('fs');
const path = require('path');
const { allowedActions, validateDecision } = require('./solver');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}
function baseDir() { return path.resolve(process.env.DUO_AGENT_DIR || path.join(__dirname, '..', '.cache', 'agent')); }
function createSession(base = baseDir(), now = Date.now()) {
  fs.mkdirSync(base, { recursive: true });
  const dir = path.join(base, `session-${process.pid}-${now}`);
  fs.mkdirSync(dir, { recursive: true });
  atomicJson(path.join(base, 'current.json'), { dir, pid: process.pid, startedAt: new Date(now).toISOString() });
  return { base, dir };
}
function clearPointer(session) {
  try { const p = path.join(session.base, 'current.json'); if (JSON.parse(fs.readFileSync(p, 'utf8')).dir === session.dir) fs.unlinkSync(p); } catch {}
}
async function ask(session, q, id, options = {}) {
  const validate = options.validateDecision || validateDecision;
  const actions = (options.allowedActions || allowedActions)(q);
  const stem = String(id).padStart(4, '0');
  const req = path.join(session.dir, `req-${stem}.json`);
  const res = path.join(session.dir, `res-${stem}.json`);
  const reject = path.join(session.dir, `reject-${stem}.json`);
  atomicJson(req, { id: stem, question: q, allowedActions: actions, noSkip: !!q.noSkip, createdAt: new Date().toISOString(), instructions: 'Write a solver decision JSON object to the matching res file.' });
  (options.log || console.log)(`AGENT_QUESTION ${stem} ${req}`);
  const timeoutMs = Number(options.timeoutMs ?? Number(process.env.DUO_AGENT_TIMEOUT || 600) * 1000);
  const deadline = Date.now() + timeoutMs;
  let retried = false;
  while (Date.now() < deadline) {
    if (fs.existsSync(res)) {
      let decision;
      try { decision = JSON.parse(fs.readFileSync(res, 'utf8')); } catch { decision = null; }
      const check = validate(q, decision);
      if (check.ok) {
        try { fs.unlinkSync(reject); } catch {}
        if (options.cacheDecision) options.cacheDecision(q, decision);
        return decision;
      }
      if (!retried) {
        atomicJson(reject, { id: stem, reason: check.reason || 'invalid-json' });
        fs.unlinkSync(res);
        retried = true;
        (options.log || console.log)(`AGENT_REJECT ${stem} ${check.reason || 'invalid-json'}`);
      } else break;
    }
    await sleep(options.pollMs ?? 300);
  }
  (options.log || console.log)(`Agent answer unavailable for ${stem}; trying model fallback if configured.`);
  try { (options.modelConfig || require('./solver').modelConfig)(); }
  catch (e) { return { action: q.noSkip ? 'fail' : 'skip', reason: e.message, error: true, retry: false }; }
  return (options.solve || require('./solver').solve)(q);
}
module.exports = { atomicJson, baseDir, createSession, clearPointer, ask };
