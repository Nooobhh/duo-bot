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
    const options = (pending[i].options || []).map((x) => String(x).replace(/\s+/g, ' ').trim().toLowerCase());
    if (!options.includes(String(picks[i]).replace(/\s+/g, ' ').trim().toLowerCase())) {
      return { ok: false, reason: `pick-not-valid-for-blank-${i + 1}` };
    }
  }
  return { ok: true, indices };
}

function consumeTokenIndices(tokens, picks) {
  const consumed = new Set();
  const indices = [];
  for (const pick of picks) {
    const index = tokens.findIndex((token, i) => i > -1 && !consumed.has(i) && token === pick);
    if (index < 0) return null;
    consumed.add(index);
    indices.push(index);
  }
  return indices;
}

module.exports = { shouldStopAfterSettle, shouldStopAfterTimeout, validateTapAnswer, consumeTokenIndices };
