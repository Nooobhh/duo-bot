// 解题层：把页面结构交给模型，拿回确定的动作。
// 模型走本机 magpie（OpenAI 兼容），默认 DeepSeek Flash；密钥运行时从 Alma 本地 API 读，
// 不落盘、不进日志。题目原文做缓存，重复题不再花时间。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { validateTapAnswer } = require('./run-control');

const ROOT = path.resolve(__dirname, '..');
const CACHE_FILE = path.join(ROOT, '.cache', 'solve.json');
const MODEL = process.env.DUO_MODEL || 'auto/deepseek-v4.1-flash';
const ALMA_API = 'http://localhost:23001';

const SYSTEM = `你在帮用户完成多邻国（中文母语的英语课程）的练习。你只能依据给出的题面和选项作答，不要编造页面上不存在的内容。

严格只输出一个 JSON 对象，不要 Markdown 代码块，不要任何解释文字。

题目 JSON 的字段含义：
- sentence：页面上显示的句子，___ 按从左到右标记空位
- blankCount：当前还剩几个空需要填；多词词块（如 where does）仍只算一个词块，也只填一个空
- tapBlanks：每个空当前是否已填及该空允许的词块；已填空不要重复回答
- tokens：词库里当前仍可点的完整词块（如 “when does” 是一个整体选项，必须整体填入一个空；不要拆开，也不要因为空格里看起来缺词就臆造词块外的词）
- choices：可选项（选择题）
- blank / freeInput：有输入框
- header：页面题头，如「填空」「翻译」「听写」

动作类型：
1. 用词块作答（有 tokens）：{"action":"order","picks":["词块1","词块2"]}
   - picks 是点击顺序，每一项必须与 tokens 里的某个字符串完全一致
   - 词块必须按出现次数使用，每一项都对应一个当前未填空位；不能擅自重复或少答
   - tapComplete 多空题：picks 必须恰好等于 blankCount 项，按句子空位从左到右排列；每个词块必须是可用 tokens 中对应空位的完整词块，多词词块整体占一个空
   - 不能确定每个空的答案或数量时，返回 skip；禁止少给/多给 picks
2. 选择题（有 choices）：{"action":"pick","index":0}   // index 从 0 开始
3. 需要自己打字（有 freeInput 或没有 tokens）：{"action":"type","text":"要输入的答案"}
4. 无法可靠作答、或这是听力/口语/必须播放音频的题：{"action":"skip","reason":"简短原因"}

判断规则：
- 「填空」题：按空位从左到右，用 tapBlanks[i].options / tokens 中的完整词块填入每一个未填空。多空题优先用 grammar context 选择语法自然的完整词块；绝不把一个词块拆开，绝不要求词库外额外补词。
- 「翻译」题：中文→英文时答案必须是英文；英文→中文时用中文；要完整，冠词/时态/介词不能省。
- 有 tokens 就优先用词块作答，不要自己造词。
- 拿不准就 skip，不要瞎猜。`;

let cachedProvider = null;
async function provider() {
  if (cachedProvider) return cachedProvider;
  const r = await fetch(`${ALMA_API}/api/providers`);
  const list = await r.json();
  const mg = list.find((p) => p.id === 'magpie');
  if (!mg) throw new Error('magpie provider not found');
  cachedProvider = { baseURL: mg.baseURL.replace(/\/+$/, ''), apiKey: mg.apiKey };
  return cachedProvider;
}

function cacheKey(q) {
  return crypto.createHash('sha1').update(JSON.stringify(q)).digest('hex');
}
function readCache() {
  try { return JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')); } catch { return {}; }
}
function writeCache(c) {
  fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify(c, null, 1));
}

function invalidate(q) {
  const cache = readCache();
  delete cache[cacheKey(q)];
  writeCache(cache);
}

function parseJson(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

async function chat(messages, timeoutMs = 45000) {
  const { baseURL, apiKey } = await provider();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: MODEL, messages, temperature: 0 }),
      signal: ac.signal,
    });
    if (!r.ok) return { error: `HTTP ${r.status}` };
    const j = await r.json();
    return { text: j.choices?.[0]?.message?.content || '' };
  } catch (e) {
    return { error: String(e.message || e).slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

// q: { kind, prompt, tokens?, choices?, left?, right?, needInput? }
function validateDecision(q, d) {
  if (!d || !d.action) return { ok: false, reason: 'missing-action' };
  if (q.kind === 'tapComplete' && d.action === 'order') {
    const blanks = q.tapBlanks || [];
    const availableTokens = q.tokens || [];
    const v = validateTapAnswer({ picks: d.picks, blanks, availableTokens });
    return v.ok ? { ok: true } : v;
  }
  return { ok: true };
}

async function solve(q) {
  const key = cacheKey(q);
  const cache = readCache();
  const cached = cache[key];
  if (cached) {
    const v = validateDecision(q, cached);
    if (v.ok && !(q.kind === 'tapComplete' && cached.action === 'skip')) return { ...cached, cached: true };
    // tapComplete 的 skip 可能是模型对多空/语法的过度保守判断，不缓存为最终答案；强制重新判断一次。
    delete cache[key];
    writeCache(cache);
  }

  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: `题目结构（JSON）：\n${JSON.stringify(q, null, 1)}\n\n只输出那个 JSON 对象。` },
  ];
  if (q.kind === 'tapComplete') {
    messages.push({ role: 'user', content: '这是词块填空。先逐个阅读 tapBlanks 的 options；每个空都必须用其自身 options 中现有的完整词块填，尤其不可把 multiword 词块拆开。只要所有空都有可用词块，不要因不能额外插入词库外单词而 skip。按语法和上下文给出恰好 blankCount 个 picks。' });
  }

  let last = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await chat(messages);
    if (r.error) { last = r.error; continue; }
    const parsed = parseJson(r.text);
    if (parsed && parsed.action) {
      const v = validateDecision(q, parsed);
      if (v.ok) {
        cache[key] = parsed;
        writeCache(cache);
        return parsed;
      }
      last = v.reason;
      messages.push({ role: 'assistant', content: JSON.stringify(parsed) });
      messages.push({ role: 'user', content: `刚才的答案不合法：${v.reason}。请重新检查空位与词库。picks 必须恰好填完每一个未填空，且每项必须是该空 options 与当前 tokens 中都存在的词块。只输出修正后的 JSON。` });
      continue;
    }
    last = 'unparsable';
  }
  return { action: 'skip', reason: `solver failed: ${last}` };
}

module.exports = { solve, cacheKey, invalidate, validateDecision };
