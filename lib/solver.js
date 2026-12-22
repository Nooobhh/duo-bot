// 解题层：把页面结构交给模型，拿回确定的动作。
// 使用标准 OpenAI 兼容环境变量；密钥不落盘、不进日志。题目原文做缓存。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateTapAnswer, consumeTokenIndices } = require('./run-control');

const ROOT = path.resolve(__dirname, '..');
const CACHE_DIR = process.env.DUO_CACHE_DIR || path.join(ROOT, '.cache'); // 测试指到临时目录
const CACHE_FILE = path.join(CACHE_DIR, 'solve.json');
const HINT_FILE = path.join(CACHE_DIR, 'hints.json'); // 答错后页面给出的正确答案
// 接口一时不通（超时、连不上、429、5xx）就等一会儿再问：2026-12-01 实测上游整段卡过约 90 秒，马上再问照样超时
const NET_WAITS = [5, 15, 30, 60, 60].map((s) => s * 1000);
const downgraded = new Map();

const SYSTEM = `你在帮用户完成多邻国（Duolingo）的练习。你只能依据给出的题面和选项作答，不要编造页面上不存在的内容。

严格只输出一个 JSON 对象，不要 Markdown 代码块，不要任何解释文字。

题目 JSON 的字段含义：
- sentence：页面上显示的句子，___ 按从左到右标记空位
- blankCount：当前还剩几个空需要填；多词词块（如 where does）仍只算一个词块，也只填一个空
- tapBlanks：每个空当前是否已填及该空允许的词块；已填空不要重复回答
- tokens：词库里当前仍可点的完整词块（如 “when does” 是一个整体选项，必须整体填入一个空；不要拆开，也不要因为空格里看起来缺词就臆造词块外的词）
- choices：可选项（选择题）
- pairTokens：配对题里还没配上的词块（两种语言，顺序打乱）
- blank / freeInput：有输入框
- header：页面题头，如「填空」「翻译」「听写」
- noSkip：页面没有跳过按钮，不能返回 skip，必须给出最可能的答案（答错页面会给出正确答案）

动作类型：
1. 用词块作答（有 tokens）：{"action":"order","picks":["词块1","词块2"]}
   - picks 是点击顺序，每一项必须与 tokens 里的某个字符串完全一致
   - 词块必须按出现次数使用，每一项都对应一个当前未填空位；不能擅自重复或少答
   - tapComplete 多空题：picks 必须恰好等于 blankCount 项，按句子空位从左到右排列；每个词块必须是可用 tokens 中对应空位的完整词块，多词词块整体占一个空
   - 不能确定每个空的答案或数量时，返回 skip；禁止少给/多给 picks
2. 选择题（有 choices）：{"action":"pick","index":0}   // index 从 0 开始
3. 需要自己打字（有 blank 或 freeInput）：{"action":"type","text":"要输入的答案"}
4. 配对题（有 pairTokens）：{"action":"pairs","pairs":[["中文词块","对应英文词块"],...]}
   - 每个词块恰好用一次，每一项都必须与 pairTokens 里的字符串完全一致
5. 无法可靠作答、或这是听力/口语/必须播放音频的题：{"action":"skip","reason":"简短原因"}

判断规则：
- 「填空」题：按空位从左到右，用 tapBlanks[i].options / tokens 中的完整词块填入每一个未填空。多空题优先用 grammar context 选择语法自然的完整词块；绝不把一个词块拆开，绝不要求词库外额外补词。
- 「翻译」题：根据题干要求和目标语言作答；要完整，冠词/时态/介词不能省。
- 有 tokens 就优先用词块作答，不要自己造词。
- 拿不准就 skip，不要瞎猜。`;

function modelConfig() {
  const rawBase = (process.env.DUO_API_BASE || process.env.OPENAI_BASE_URL || '').trim();
  const apiKey = process.env.DUO_API_KEY || process.env.OPENAI_API_KEY;
  const model = process.env.DUO_MODEL || process.env.OPENAI_MODEL;
  if (!rawBase) throw new Error('Missing DUO_API_BASE / OPENAI_BASE_URL');
  const url = new URL(rawBase);
  if (!/^https?:$/.test(url.protocol)) throw new Error('Model base URL must use HTTP(S)');
  if (!apiKey && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('Missing DUO_API_KEY / OPENAI_API_KEY for remote endpoint');
  }
  if (!model) throw new Error('Missing DUO_MODEL / OPENAI_MODEL');
  const cleanPath = url.pathname.replace(/\/+$/, '');
  url.pathname = cleanPath.endsWith('/chat/completions') ? cleanPath : cleanPath + '/chat/completions';
  const endpoint = url.toString();
  const baseURL = url.origin + cleanPath;
  return { baseURL, apiKey, model, endpoint };
}

function cacheKey(q) {
  return crypto.createHash('sha1').update(JSON.stringify(q)).digest('hex');
}
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}
function writeJson(file, c) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(c, null, 1));
}
const readCache = () => readJson(CACHE_FILE);
const writeCache = (c) => writeJson(CACHE_FILE, c);

// 同一道题的稳定指纹：只看题面，不看词块/选项顺序和已用状态——多邻国把题排到后面再出时会打乱顺序
function hintKey(q) {
  const sorted = (a) => a && [...a].sort();
  return cacheKey([q.kind, q.header, q.sentence, q.question, sorted(q.tokens), sorted(q.choices)]);
}

// 答错（或跳过）后：删掉缓存里的错答案，记下页面给出的正确答案，这题再出现时带着它重新问模型
function learn(q, answer) {
  invalidate(q);
  if (!answer) return;
  const hints = readJson(HINT_FILE);
  hints[hintKey(q)] = answer;
  writeJson(HINT_FILE, hints);
}

function invalidate(q) {
  const cache = readCache();
  delete cache[cacheKey(q)];
  writeCache(cache);
}

function cacheDecision(q, decision) {
  if (!decision || decision.action === 'skip') return;
  const cache = readCache();
  cache[cacheKey(q)] = decision;
  writeCache(cache);
}

function parseJson(raw) {
  const s = String(raw || '').replace(/<think\b[^>]*>[\s\S]*?<\/think\s*>/gi, '').replace(/```(?:json)?/gi, '').trim();
  // 从每个左括号尝试配平，忽略字符串中的括号和转义引号；前面的废话不能吞掉后面的答案。
  let fallback = null;
  for (let start = 0; start < s.length; start++) {
    if (s[start] !== '{') continue;
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quoted = false;
        continue;
      }
      if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try {
          const obj = JSON.parse(s.slice(start, i + 1));
          if (obj.action) return obj;
          fallback = fallback || obj;
        } catch { /* 继续扫描下一个对象 */ }
        break;
      }
    }
  }
  return fallback;
}

async function chat(messages, timeoutMs = 25000) {
  let config;
  try { config = modelConfig(); } catch (e) { return { error: e.message, retry: false }; }
  const { baseURL, endpoint, apiKey, model } = config;
  const key = JSON.stringify([baseURL, model]);
  const disabled = new Set(downgraded.get(key) || []);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    for (;;) {
      const body = { model, messages };
      if (!disabled.has('response_format')) body.response_format = { type: 'json_object' };
      if (!disabled.has('temperature')) body.temperature = 0;
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) },
        body: JSON.stringify(body),
        signal: ac.signal,
      });
      if (r.ok) {
        downgraded.set(key, [...disabled]);
        const j = await r.json();
        return { text: j.choices?.[0]?.message?.content || '' };
      }
      if (r.status === 400 || r.status === 422) {
        const detail = typeof r.text === 'function' ? await r.text() : '';
        const options = ['response_format', 'temperature'].filter((x) => !disabled.has(x));
        const option = options.find((x) => detail.toLowerCase().includes(x)) || options[0];
        if (option) {
          disabled.add(option);
          continue;
        }
      }
      return { error: 'HTTP ' + r.status, retry: r.status === 429 || r.status >= 500 };
    }
  } catch (e) {
    return { error: String(e.message || e).slice(0, 200), retry: true };
  } finally {
    clearTimeout(timer);
  }
}

// 问一次模型；接口一时不通就按 waits 等着再问，返回最后一次的结果和重试了几次
async function ask(messages, waits) {
  let r = await chat(messages);
  let retried = 0;
  for (const w of waits) {
    if (!r.error || !r.retry) break;
    await new Promise((res) => setTimeout(res, w));
    r = await chat(messages);
    retried += 1;
  }
  return { ...r, retried };
}

const hasTapBlanks = (q) => (q.tapBlanks || []).length > 0;

function allowedActions(q) {
  return [
    (q.tokens || []).length && 'order',
    (q.choices || []).length && 'pick',
    (q.pairTokens || []).length && 'pairs',
    (q.freeInput || q.blank) && 'type',
    !q.noSkip && 'skip',
  ].filter(Boolean);
}

function validateDecision(q, d) {
  if (!d || !d.action) return { ok: false, reason: 'missing-action' };
  if (!allowedActions(q).includes(d.action)) return { ok: false, reason: 'action-not-available' };
  if (d.action === 'pick') {
    if (typeof d.index === 'string' && /^\d+$/.test(d.index.trim())) d.index = Number(d.index);
    if (!Number.isInteger(d.index) || d.index < 0 || d.index >= q.choices.length) {
      return { ok: false, reason: 'pick-index-out-of-range' };
    }
  }
  if (d.action === 'type' && (typeof d.text !== 'string' || !d.text.trim())) {
    return { ok: false, reason: 'text-must-be-nonempty' };
  }
  if (d.action === 'order') {
    const allTokens = (q.bankState || []).map((s) => String(s).replace(/:(used|available)$/, ''));
    const strictUniverse = [...(q.tokens || []), ...allTokens, ...(q.tapBlanks || []).flatMap((b) => b.options || [])];
    if (!Array.isArray(d.picks) || !d.picks.length || !consumeTokenIndices(q.tokens, d.picks, { strictUniverse })) {
      return { ok: false, reason: 'insufficient-token-occurrences' };
    }
    if (hasTapBlanks(q)) {
      return validateTapAnswer({ picks: d.picks, blanks: q.tapBlanks, availableTokens: q.tokens, allTokens });
    }
  }
  if (d.action === 'pairs') {
    const tokens = q.pairTokens || [];
    const okShape = Array.isArray(d.pairs) && d.pairs.length > 0 && d.pairs.every((x) => Array.isArray(x) && x.length === 2);
    const used = okShape ? d.pairs.flat() : [];
    if (!okShape || used.length !== tokens.length || !consumeTokenIndices(tokens, used)) {
      return { ok: false, reason: 'pairs-must-use-each-token-once' };
    }
  }
  return { ok: true };
}

async function solve(q, { netWaits = NET_WAITS } = {}) {
  try { modelConfig(); } catch (e) { return { action: q.noSkip ? 'fail' : 'skip', reason: e.message, error: true, retry: false }; }
  const key = cacheKey(q);
  const cache = readCache();
  const cached = cache[key];
  const hint = readJson(HINT_FILE)[hintKey(q)];
  // 有正确答案提示时不信缓存（可能是以前打乱顺序时存下的错答案）；skip 从不当最终答案
  if (!hint && cached && cached.action !== 'skip' && validateDecision(q, cached).ok) return { ...cached, cached: true };

  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `题目结构（JSON）：\n${JSON.stringify(q, null, 1)}\n\n本题只允许以下 action：${allowedActions(q).join(", ") || "无可用动作"}。只输出那个 JSON 对象。` },
  ];
  if (q.kind === 'orderTapComplete') {
    messages.push({ role: 'user', content: '这是「找规律，跟着练」：仿照前面的例句，把词块按顺序填进句子里唯一的空位 ___。这一个空要放几个词块就给几个 picks（不是一空一个词块），按点击顺序排列。' });
  }
  if (hasTapBlanks(q)) {
    messages.push({ role: 'user', content: '这是词块填空。先逐个阅读 tapBlanks 的 options；每个空都必须用其自身 options 中现有的完整词块填，尤其不可把 multiword 词块拆开。只要所有空都有可用词块，不要因不能额外插入词库外单词而 skip。按语法和上下文给出恰好 blankCount 个 picks。' });
  }

  if (hint) {
    messages.push({ role: 'user', content: `这道题之前答错过，页面给出的正确答案是：「${hint}」。照它作答，换算成上面规定的 JSON 动作（选项序号 / 词块 / 要输入的词）。` });
  }

  let last = null;
  let reached = false; // 模型至少回过一次话；一次都没回就是接口不可用，交给上层停下
  let netRetries = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await ask(messages, netWaits);
    netRetries += r.retried;
    if (r.error) { last = r.error; break; } // 等过了还不通，再问也一样
    reached = true;
    const parsed = parseJson(r.text);
    if (parsed && parsed.action) {
      const v = validateDecision(q, parsed);
      if (v.ok) {
        if (parsed.action !== 'skip') {
          cache[key] = parsed;
          writeCache(cache);
        }
        return netRetries ? { ...parsed, netRetries } : parsed;
      }
      last = v.reason;
      messages.push({ role: 'assistant', content: JSON.stringify(parsed) });
      const fix = hasTapBlanks(q)
        ? '请重新检查空位与词库。picks 必须恰好填完每一个未填空，且每项必须是该空 options 与当前 tokens 中都存在的词块。'
        : '请对照题目结构重新作答。';
      messages.push({ role: 'user', content: `刚才的答案不合法：${v.reason}。${fix}只输出修正后的 JSON。` });
      continue;
    }
    last = 'unparsable';
    messages.push({ role: 'assistant', content: String(r.text || '').slice(0, 4000) });
    messages.push({ role: 'user', content: '无法解析刚才的输出。请只返回一个合法 JSON 对象，必须包含本题允许的 action，不要思考过程、代码围栏或解释。' });
  }
  if (q.noSkip) {
    return { action: 'fail', reason: `solver failed: ${last}`, ...(reached ? { unsolvable: true } : { error: true }) };
  }
  return { action: 'skip', reason: `solver failed: ${last}`, ...(reached ? {} : { error: true }) };
}

module.exports = { solve, cacheKey, hintKey, invalidate, learn, validateDecision, parseJson, chat, modelConfig, allowedActions };
