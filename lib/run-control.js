function shouldStopAfterSettle(settled) {
  return !settled;
}

function shouldStopAfterTimeout(timeoutCount) {
  return timeoutCount >= 1;
}

const normalizeExact = (s) => (typeof s === 'string' ? s.normalize('NFKC').replace(/\s+/g, ' ').trim() : null);
const normalizeFold = (s) => {
  const e = normalizeExact(s);
  return e ? e.toLowerCase() : null;
};

function hasCaseConflict(list, target) {
  const fold = normalizeFold(target);
  if (!fold) return false;
  const distinct = new Set();
  for (const item of list || []) {
    const ie = normalizeExact(item);
    if (ie && ie.toLowerCase() === fold) distinct.add(ie);
  }
  return distinct.size > 1;
}

function validateTapAnswer({ picks, blanks, availableTokens, allTokens }) {
  const pending = (blanks || []).filter((b) => !b.filled);
  if (!Array.isArray(picks) || picks.length !== pending.length) return { ok: false, reason: 'pick-count-mismatch' };
  const strictUniverse = [
    ...(availableTokens || []),
    ...(allTokens || []),
    ...(blanks || []).flatMap((b) => b.options || []),
  ];
  const indices = consumeTokenIndices(availableTokens, picks, { strictUniverse });
  if (!indices) return { ok: false, reason: 'insufficient-token-occurrences' };
  for (let i = 0; i < picks.length; i++) {
    const rawOptions = pending[i].options || [];
    const exactOptions = rawOptions.map(normalizeExact);
    const foldOptions = rawOptions.map(normalizeFold);
    const pickExact = normalizeExact(picks[i]);
    const pickFold = normalizeFold(picks[i]);
    const caseSensitive = hasCaseConflict(strictUniverse, picks[i]);
    if (exactOptions.includes(pickExact)) {
      if (caseSensitive && normalizeExact(availableTokens[indices[i]]) !== pickExact) {
        return { ok: false, reason: `pick-case-mismatch-for-blank-${i + 1}` };
      }
      continue;
    }
    if (caseSensitive || !foldOptions.includes(pickFold)) {
      return { ok: false, reason: `pick-not-valid-for-blank-${i + 1}` };
    }
  }
  return { ok: true, indices };
}

function consumeTokenIndices(tokens, picks, { strictUniverse } = {}) {
  if (!Array.isArray(tokens) || !Array.isArray(picks) || picks.some((p) => !normalizeExact(p))) return null;
  const universe = strictUniverse ? [...tokens, ...strictUniverse] : tokens;
  const consumed = new Set();
  const indices = [];
  for (const pick of picks) {
    const pickExact = normalizeExact(pick);
    const pickFold = normalizeFold(pick);
    let index = tokens.findIndex((token, i) => !consumed.has(i) && normalizeExact(token) === pickExact);
    if (index < 0 && !hasCaseConflict(universe, pick)) {
      index = tokens.findIndex((token, i) => !consumed.has(i) && normalizeFold(token) === pickFold);
    }
    if (index < 0) return null;
    consumed.add(index);
    indices.push(index);
  }
  return indices;
}

// 字母/数字类按空格分词的字符（排除中/日/泰等无空格分词文字），用于防止英文前缀 "I" 误切 "in"。
const isSpacedWordChar = (ch) =>
  !!ch &&
  /[\p{L}\p{N}]/u.test(ch) &&
  !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(ch);

const TRAILING_PUNCT_RE = /[.,!?;:。，！？；：]+$/;

// 将文本做字符级规范化（保留每个规范化字符在原串中的起止偏移），统一撇号/空白/大小写。
function canonicalizeWithMap(str) {
  const s = String(str || '');
  const chars = [];
  const starts = [];
  const ends = [];
  let inSpace = false;
  for (let i = 0; i < s.length; ) {
    const cp = s.codePointAt(i);
    const len = cp > 0xffff ? 2 : 1;
    const rawCh = s.slice(i, i + len);
    const norm = rawCh.normalize('NFKC');
    if (/^\s+$/.test(norm)) {
      if (chars.length > 0 && !inSpace) {
        chars.push(' ');
        starts.push(i);
        ends.push(i + len);
        inSpace = true;
      } else if (inSpace && ends.length > 0) {
        ends[ends.length - 1] = i + len;
      }
    } else {
      inSpace = false;
      for (const ch of norm) {
        const mapped = /[’‘`´]/.test(ch) ? "'" : ch.toLowerCase();
        chars.push(mapped);
        starts.push(i);
        ends.push(i + len);
      }
    }
    i += len;
  }
  if (chars.length && chars[chars.length - 1] === ' ') {
    chars.pop();
    starts.pop();
    ends.pop();
  }
  return { text: chars.join(''), starts, ends };
}

function matchPrefix(ansMap, beforeText) {
  const bMap = canonicalizeWithMap(beforeText);
  if (!bMap.text) return null;
  const a = ansMap.text;
  const b = bMap.text;
  if (!a.startsWith(b)) return null;
  const lastB = b[b.length - 1];
  const nextA = a[b.length];
  if (nextA && isSpacedWordChar(lastB) && isSpacedWordChar(nextA)) return null;
  return ansMap.ends[b.length - 1];
}

function matchSuffix(ansMap, afterText) {
  const aMap = canonicalizeWithMap(afterText);
  if (!aMap.text) return null;
  const ansText = ansMap.text;
  const candidates = [aMap.text];
  const trimmedAfter = aMap.text.replace(TRAILING_PUNCT_RE, '').trim();
  if (trimmedAfter && trimmedAfter !== aMap.text) candidates.push(trimmedAfter);

  const ansVariants = [ansText];
  const trimmedAns = ansText.replace(TRAILING_PUNCT_RE, '').trim();
  if (trimmedAns && trimmedAns !== ansText) ansVariants.push(trimmedAns);

  for (const av of ansVariants) {
    for (const suf of candidates) {
      if (!av.endsWith(suf)) continue;
      const startPos = av.length - suf.length;
      const prevA = startPos > 0 ? av[startPos - 1] : '';
      const firstSuf = suf[0];
      if (prevA && isSpacedWordChar(prevA) && isSpacedWordChar(firstSuf)) continue;
      return ansMap.starts[startPos];
    }
  }
  return null;
}

// 半句翻译（contenteditable）：给定空位前后的已有文字与模型答案，抽出真正应填入空位的缺失部分。
// 字符级匹配，同时支持法语撇号、中文无空格粘连以及英文词边界，并支持模型返回完整句或直接返回缺失片段。
function extractPartialAnswer({ before = '', after = '', answer = '' }) {
  const rawAnswer = String(answer || '').trim();
  if (!rawAnswer) return { ok: false, text: '' };
  const hasBefore = canonicalizeWithMap(before).text.length > 0;
  const hasAfter = canonicalizeWithMap(after).text.length > 0;
  if (!hasBefore && !hasAfter) return { ok: true, text: rawAnswer, mode: 'direct' };

  const ansMap = canonicalizeWithMap(rawAnswer);
  const startIdx = hasBefore ? matchPrefix(ansMap, before) : null;
  const endIdx = hasAfter ? matchSuffix(ansMap, after) : null;

  // 1. 空位在中间：前后都有已有文字
  if (hasBefore && hasAfter) {
    if (startIdx !== null && endIdx !== null && startIdx < endIdx) {
      const mid = rawAnswer.slice(startIdx, endIdx).trim();
      if (mid) return { ok: true, text: mid, mode: 'stripped' };
    }
    if (startIdx === null && endIdx === null) {
      return { ok: true, text: rawAnswer, mode: 'direct' };
    }
    return { ok: false, text: rawAnswer };
  }

  // 2. 空位在句尾：只有 before
  if (hasBefore) {
    if (startIdx !== null && startIdx < rawAnswer.length) {
      const tail = rawAnswer.slice(startIdx).trim();
      if (tail) return { ok: true, text: tail, mode: 'stripped' };
    }
    if (startIdx === null) return { ok: true, text: rawAnswer, mode: 'direct' };
    return { ok: false, text: rawAnswer };
  }

  // 3. 空位在句首：只有 after
  if (endIdx !== null && endIdx > 0) {
    const head = rawAnswer.slice(0, endIdx).trim();
    if (head) return { ok: true, text: head, mode: 'stripped' };
  }
  if (endIdx === null) return { ok: true, text: rawAnswer, mode: 'direct' };
  return { ok: false, text: rawAnswer };
}

function shouldStopAfterListenQuit(attempts, url) {
  return attempts >= 2 && /\/lesson\b/.test(url);
}

function exitCodeForReport(report, runtimeError = false) {
  if (runtimeError) return 1;
  if (report.error === 'not-logged-in') return 2;
  if (!report.ok || report.stuckQuestion || report.storyStuck || report.unsettledActivity || report.enterFailed) return 3;
  return 0;
}


// 规则：听力 / 口语 / 音频题直接跳过（页面有跳过按钮就点跳过，不浪费模型调用）。
function isListenSpeakQuestion(type) {
  return /listen|speak|audio/i.test(String(type || ''));
}
function shouldSkipQuestion(s) {
  return !!s && isListenSpeakQuestion(s && s.type) && Array.isArray(s.skip) && s.skip.length > 0;
}

module.exports = {
  shouldStopAfterSettle,
  shouldStopAfterTimeout,
  validateTapAnswer,
  consumeTokenIndices,
  extractPartialAnswer,
  shouldStopAfterListenQuit,
  exitCodeForReport,
  isListenSpeakQuestion,
  shouldSkipQuestion,
};
