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

function validateTapAnswer({ picks, blanks, availableTokens }) {
  const pending = (blanks || []).filter((b) => !b.filled);
  if (!Array.isArray(picks) || picks.length !== pending.length) return { ok: false, reason: 'pick-count-mismatch' };
  const indices = consumeTokenIndices(availableTokens, picks);
  if (!indices) return { ok: false, reason: 'insufficient-token-occurrences' };
  for (let i = 0; i < picks.length; i++) {
    const rawOptions = pending[i].options || [];
    const exactOptions = rawOptions.map(normalizeExact);
    const foldOptions = rawOptions.map(normalizeFold);
    const pickExact = normalizeExact(picks[i]);
    const pickFold = normalizeFold(picks[i]);
    if (exactOptions.includes(pickExact)) continue;
    const caseSensitive = hasCaseConflict(rawOptions, picks[i]) || hasCaseConflict(availableTokens, picks[i]);
    if (caseSensitive || !foldOptions.includes(pickFold)) {
      return { ok: false, reason: `pick-not-valid-for-blank-${i + 1}` };
    }
  }
  return { ok: true, indices };
}

function consumeTokenIndices(tokens, picks) {
  if (!Array.isArray(tokens) || !Array.isArray(picks) || picks.some((p) => !normalizeExact(p))) return null;
  const consumed = new Set();
  const indices = [];
  for (const pick of picks) {
    const pickExact = normalizeExact(pick);
    const pickFold = normalizeFold(pick);
    let index = tokens.findIndex((token, i) => !consumed.has(i) && normalizeExact(token) === pickExact);
    if (index < 0 && !hasCaseConflict(tokens, pick)) {
      index = tokens.findIndex((token, i) => !consumed.has(i) && normalizeFold(token) === pickFold);
    }
    if (index < 0) return null;
    consumed.add(index);
    indices.push(index);
  }
  return indices;
}

// 半句翻译（contenteditable）：给定空位前后的已有文字与模型答案，抽出真正应填入空位的缺失部分。
// 同时支持模型返回完整句（前后缀剥离）或直接返回缺失词本身。
function extractPartialAnswer({ before = '', after = '', answer = '' }) {
  const rawAnswer = String(answer || '').trim();
  if (!rawAnswer) return { ok: false, text: '' };
  const stripPunct = (s) => String(s || '').replace(/\s+/g, ' ').trim().replace(/^[.,!?;:。，！？；：]+|[.,!?;:。，！？；：]+$/g, '').toLowerCase();
  const toWords = (s) => String(s || '').trim().split(/\s+/).filter(Boolean);
  const bWords = toWords(before).map(stripPunct).filter(Boolean);
  const aWords = toWords(after).map(stripPunct).filter(Boolean);
  const ansOrig = toWords(rawAnswer);
  const ansNorm = ansOrig.map(stripPunct);

  if (!bWords.length && !aWords.length) return { ok: true, text: rawAnswer, mode: 'direct' };

  const startsWithWords = (arr, prefix) =>
    prefix.length > 0 && arr.length >= prefix.length && prefix.every((w, i) => arr[i] === w);
  const endsWithWords = (arr, suffix) =>
    suffix.length > 0 && arr.length >= suffix.length && suffix.every((w, i) => arr[arr.length - suffix.length + i] === w);

  const hasPrefix = startsWithWords(ansNorm, bWords);
  const hasSuffix = endsWithWords(ansNorm, aWords);

  // 1. 空位在中间：前后都有已有文字
  if (bWords.length && aWords.length) {
    if (hasPrefix && hasSuffix && ansOrig.length > bWords.length + aWords.length) {
      const mid = ansOrig.slice(bWords.length, ansOrig.length - aWords.length).join(' ').trim();
      if (mid) return { ok: true, text: mid, mode: 'stripped' };
    }
    // 没带前缀也没带后缀：模型直接给了缺失词/短语
    if (!hasPrefix && !hasSuffix) {
      return { ok: true, text: rawAnswer, mode: 'direct' };
    }
    return { ok: false, text: rawAnswer };
  }

  // 2. 空位在句尾：只有 before
  if (bWords.length) {
    if (hasPrefix && ansOrig.length > bWords.length) {
      const tail = ansOrig.slice(bWords.length).join(' ').trim();
      if (tail) return { ok: true, text: tail, mode: 'stripped' };
    }
    if (!hasPrefix) return { ok: true, text: rawAnswer, mode: 'direct' };
    return { ok: false, text: rawAnswer };
  }

  // 3. 空位在句首：只有 after
  if (hasSuffix && ansOrig.length > aWords.length) {
    const head = ansOrig.slice(0, ansOrig.length - aWords.length).join(' ').trim();
    if (head) return { ok: true, text: head, mode: 'stripped' };
  }
  if (!hasSuffix) return { ok: true, text: rawAnswer, mode: 'direct' };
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

module.exports = {
  shouldStopAfterSettle,
  shouldStopAfterTimeout,
  validateTapAnswer,
  consumeTokenIndices,
  extractPartialAnswer,
  shouldStopAfterListenQuit,
  exitCodeForReport,
};
