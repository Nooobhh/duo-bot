function shouldStopAfterSettle(settled) {
  return !settled;
}

function shouldStopAfterTimeout(timeoutCount) {
  return timeoutCount >= 1;
}

function validateTapAnswer({ picks, blanks, availableTokens }) {
  const pending = (blanks || []).filter((b) => !b.filled);
  if (!Array.isArray(picks) || picks.length !== pending.length) return { ok: false, reason: 'pick-count-mismatch' };
  const indices = consumeTokenIndices(availableTokens, picks);
  if (!indices) return { ok: false, reason: 'insufficient-token-occurrences' };
  for (let i = 0; i < picks.length; i++) {
    const options = (pending[i].options || []).map(normalizeToken);
    if (!options.includes(normalizeToken(picks[i]))) {
      return { ok: false, reason: `pick-not-valid-for-blank-${i + 1}` };
    }
  }
  return { ok: true, indices };
}

const normalizeToken = (s) => typeof s === 'string' ? s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase() : null;

function consumeTokenIndices(tokens, picks) {
  if (!Array.isArray(tokens) || !Array.isArray(picks) || picks.some((p) => !normalizeToken(p))) return null;
  const consumed = new Set();
  const indices = [];
  for (const pick of picks) {
    const index = tokens.findIndex((token, i) => !consumed.has(i) && normalizeToken(token) === normalizeToken(pick));
    if (index < 0) return null;
    consumed.add(index);
    indices.push(index);
  }
  return indices;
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

module.exports = { shouldStopAfterSettle, shouldStopAfterTimeout, validateTapAnswer, consumeTokenIndices, shouldStopAfterListenQuit, exitCodeForReport };
