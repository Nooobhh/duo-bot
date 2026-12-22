'use strict';
const fs = require('fs');
const path = require('path');
const { baseDir, atomicJson } = require('./lib/agent-bridge');

const base = baseDir();
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const active = () => read(path.join(base, 'current.json'));
const sessionDir = (p) => path.resolve(p.dir);
const reqs = (dir) => fs.readdirSync(dir).filter((x) => /^req-\d+\.json$/.test(x)).sort();

async function wait() {
  let ptr = active();
  if (!ptr) {
    const sessions = fs.existsSync(base) ? fs.readdirSync(base).filter((x) => /^session-/.test(x)).sort().reverse() : [];
    const finished = sessions.map((x) => path.join(base, x)).find((d) => fs.existsSync(path.join(d, 'result.json')));
    if (finished) { const result = read(path.join(finished, 'result.json')); console.log(`RESULT ${JSON.stringify(result)}`); process.exitCode = result.exitCode || 0; return; }
    console.error('No active agent session.'); process.exitCode = 2; return;
  }
  const dir = sessionDir(ptr);
  for (;;) {
    if (!active() && fs.existsSync(path.join(dir, 'result.json'))) {
      const result = read(path.join(dir, 'result.json')); console.log(`RESULT ${JSON.stringify(result)}`); process.exitCode = result.exitCode || 0; return;
    }
    for (const name of reqs(dir)) {
      const id = name.slice(4, -5), res = path.join(dir, `res-${id}.json`), rejection = read(path.join(dir, `reject-${id}.json`));
      if (fs.existsSync(res) && !rejection) continue;
      const req = read(path.join(dir, name));
      console.log(`AGENT_QUESTION ${id}${rejection ? `\nPrevious answer rejected: ${rejection.reason}` : ''}\nAllowed actions: ${req.allowedActions.join(', ')}\nQuestion:\n${JSON.stringify(req.question, null, 2)}\nAnswer with: node agent.js answer '<decision JSON>'`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
}
function payload(args) {
  if (args[0] === '--file') return fs.readFileSync(args[1], 'utf8');
  if (args[0] === '-') return fs.readFileSync(0, 'utf8');
  return args.join(' ');
}
function answer(args) {
  const ptr = active();
  if (!ptr) { console.error('No active agent session.'); process.exitCode = 2; return; }
  const dir = sessionDir(ptr);
  if (fs.existsSync(path.join(dir, 'result.json'))) { console.error('Run has already finished.'); process.exitCode = 2; return; }
  const request = reqs(dir).find((n) => {
    const id = n.slice(4, -5), rejection = read(path.join(dir, `reject-${id}.json`));
    return !fs.existsSync(path.join(dir, `res-${id}.json`)) || (rejection && !rejection.retried);
  });
  if (!request) { console.error('No unanswered question.'); process.exitCode = 2; return; }
  let decision;
  try { decision = JSON.parse(payload(args)); } catch (e) { console.error(`Invalid JSON: ${e.message}`); process.exitCode = 2; return; }
  const id = request.slice(4, -5);
  const rejection = read(path.join(dir, `reject-${id}.json`));
  if (rejection) console.log(`Previous answer rejected: ${rejection.reason}`);
  if (!active() || fs.existsSync(path.join(dir, 'result.json'))) { console.error('Run has already finished.'); process.exitCode = 2; return; }
  atomicJson(path.join(dir, `res-${id}.json`), decision);
  console.log(`Answer written for question ${id}.`);
}
const [command, ...args] = process.argv.slice(2);
if (command === 'wait') wait().catch((e) => { console.error(e.message); process.exitCode = 1; });
else if (command === 'answer') answer(args);
else { console.error('Usage: node agent.js wait | answer <json|--file path|->'); process.exitCode = 2; }
