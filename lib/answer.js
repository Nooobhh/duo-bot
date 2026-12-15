// 把解出来的动作落到页面上。每次点击前重新查询 DOM，不复用旧元素引用。
const SEL = {
  token: '[data-test="word-bank"] [data-test*="-challenge-tap-token"]',
  choice: '[data-test="challenge-choice"]',
  input: 'textarea:visible, input[type="text"]:visible', // 页面上有隐藏的 recaptcha textarea
  next: '[data-test="player-next"]',
  skip: '[data-test="player-skip"], [data-test="challenge-skip"]',
};

const normExact = (s) => (s || '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const normFold = (s) => normExact(s).toLowerCase();
const { consumeTokenIndices, validateTapAnswer, extractPartialAnswer } = require('./run-control');

// 点词库里第一个未禁用的、文字匹配的词块：优先区分大小写精确匹配，存在大小写变体冲突时绝不降级忽略大小写
async function tapToken(p, wanted, { strictCase = false } = {}) {
  return p.evaluate(
    ({ sel, wantExact, wantFold, strictCase }) => {
      const all = Array.from(document.querySelectorAll(sel)).map((el) => {
        const text = (el.querySelector('[data-test="challenge-tap-token-text"]')?.textContent || el.textContent || '')
          .normalize('NFKC').replace(/\s+/g, ' ').trim();
        const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true' || getComputedStyle(el).pointerEvents === 'none';
        const r = el.getBoundingClientRect();
        return { el, text, disabled, vis: r.width > 0 && r.height > 0 };
      });
      const variants = new Set(all.filter((x) => x.text.toLowerCase() === wantFold).map((x) => x.text));
      const mustExact = strictCase || variants.size > 1;
      const enabled = all.filter((x) => !x.disabled && x.vis);
      const exactHit = enabled.find((x) => x.text === wantExact);
      const hit = exactHit || (mustExact ? null : enabled.find((x) => x.text.toLowerCase() === wantFold));
      if (!hit) return false;
      hit.el.click();
      return true;
    },
    { sel: SEL.token, wantExact: normExact(wanted), wantFold: normFold(wanted), strictCase }
  );
}

async function clickIndex(p, sel, index) {
  return p.evaluate(
    ({ sel, index }) => {
      const all = Array.from(document.querySelectorAll(sel)).filter(
        (el) => el.getAttribute('aria-disabled') !== 'true'
      );
      const el = all[index];
      if (!el) return false;
      el.click();
      return true;
    },
    { sel, index }
  );
}

async function apply(p, d, context = {}) {
  const log = [];
  switch (d.action) {
    case 'order': {
      const picks = d.picks || [];
      const bankSnapshot = await p.evaluate((sel) => Array.from(document.querySelectorAll(sel)).map((el) => ({
        text: (el.querySelector('[data-test="challenge-tap-token-text"]')?.textContent || el.innerText || el.textContent || '').normalize('NFKC').replace(/\s+/g, ' ').trim(),
        disabled: el.getAttribute('aria-disabled') === 'true' || !!el.disabled || getComputedStyle(el).pointerEvents === 'none',
      })), SEL.token);
      const available = bankSnapshot.filter((x) => !x.disabled).map((x) => x.text);
      const allTokens = bankSnapshot.map((x) => x.text);
      const blankOptions = (context.tapBlanks || []).flatMap((b) => b.options || []);
      const strictUniverse = [...allTokens, ...blankOptions];
      const tokenIndices = consumeTokenIndices(available, picks, { strictUniverse });
      if (!tokenIndices) return { ok: false, log: '词块不足以安全匹配重复答案' };
      if ((context.tapBlanks || []).length) {
        const validation = validateTapAnswer({
          picks,
          blanks: context.tapBlanks || [],
          availableTokens: available,
          allTokens,
        });
        if (!validation.ok) return { ok: false, log: `多空答案校验失败：${validation.reason}` };
      }
      const optionConflict = (pick) => {
        const fold = normFold(pick);
        return new Set(strictUniverse.filter((t) => normFold(t) === fold).map(normExact)).size > 1;
      };
      for (let i = 0; i < picks.length; i++) {
        const ok = await tapToken(p, picks[i], { strictCase: optionConflict(picks[i]) });
        log.push(`${ok ? '✓' : '✗'}${picks[i]}#${i + 1}`);
        await p.waitForTimeout(260);
        if (!ok) return { ok: false, log: log.join(' ') };
      }
      return { ok: true, log: log.join(' ') };
    }
    case 'pick': {
      const ok = await clickIndex(p, SEL.choice, d.index ?? 0);
      return { ok, log: `pick#${d.index}` };
    }
    case 'type': {
      // 普通填空：textarea / input[type=text]
      const std = p.locator(SEL.input).first();
      if (await std.count()) {
        await std.click({ timeout: 5000 }).catch(() => {});
        const ok = await std.fill(String(d.text || ''), { timeout: 5000 }).then(() => true, () => false);
        if (ok) return { ok, log: `type:${d.text}` };
      }
      // 半句翻译（partialReverseTranslate）：空位是 span[contenteditable]，句子前后已有文字，
      // 分别读取空位前后的已有文本，既支持模型返回完整句（前后缀剥离），也支持模型直接返回缺失词本身。
      const edit = p.locator('[contenteditable="true"]').first();
      if (!(await edit.count())) return { ok: false, log: `no-input type:${d.text}` };
      const text = String(d.text || '');
      const parts = await edit.evaluate((el) => {
        const scope = el.closest('label') || el.parentElement;
        if (!scope) return { before: '', after: '' };
        const clean = (raw) => {
          const nonZh = String(raw || '').split('\n').filter((l) => !/[\u4e00-\u9fff]/.test(l)).join(' ').trim();
          return nonZh || String(raw || '').trim();
        };
        const rBefore = document.createRange();
        rBefore.selectNodeContents(scope);
        rBefore.setEndBefore(el);
        const rAfter = document.createRange();
        rAfter.selectNodeContents(scope);
        rAfter.setStartAfter(el);
        return { before: clean(rBefore.toString()), after: clean(rAfter.toString()) };
      }).catch(() => ({ before: '', after: '' }));
      const extracted = extractPartialAnswer({ before: parts.before, after: parts.after, answer: text });
      // 算不出缺哪一段时，宁可跳过也不整句塞进去——整句填必错，还会把这一轮拖死
      if (!extracted.ok) {
        const skipEl = await p.$(SEL.skip);
        if (skipEl) {
          await skipEl.click().catch(() => {});
          return { ok: true, log: `skip:填空算不出缺哪段（原文 ${text}）` };
        }
        return { ok: false, log: `type-unresolved:${text}` };
      }
      await edit.click({ timeout: 5000 }).catch(() => {});
      const ok2 = await edit.fill(extracted.text, { timeout: 5000 }).then(() => true, () => false);
      return { ok: ok2, log: `type:${extracted.text}（原文 ${text}，${extracted.mode === 'stripped' ? '按空位剥离前后缀' : '直接填入缺失部分'}）` };
    }
    case 'pairs': {
      for (const [a, b] of d.pairs || []) {
        const ok = await orderPairClicks(p, a, b);
        log.push(`${ok ? '✓' : '✗'}${a}-${b}`);
        await p.waitForTimeout(300);
        if (!ok) return { ok: false, log: log.join(' ') };
      }
      return { ok: true, log: log.join(' ') };
    }
    case 'skip': {
      const el = await p.$(SEL.skip);
      if (!el) return { ok: false, log: 'no-skip' };
      await el.click().catch(() => {});
      return { ok: true, log: `skip:${d.reason || ''}` };
    }
    default:
      return { ok: false, log: 'unknown-action' };
  }
}

// 配对题：依次点两个文字匹配的可点条目。文字取 challenge-tap-token-text——按钮 innerText 里还带着快捷键数字
async function orderPairClicks(p, a, b) {
  const clickByText = (want) =>
    p.evaluate(
      ({ wantExact, wantFold }) => {
        const enabled = Array.from(document.querySelectorAll('[data-test*="-challenge-tap-token"]'))
          .filter((el) => el.getAttribute('aria-disabled') !== 'true')
          .map((el) => ({
            el,
            text: ((el.querySelector('[data-test="challenge-tap-token-text"]') || el).textContent || '')
              .normalize('NFKC').replace(/\s+/g, ' ').trim(),
          }));
        const hit = enabled.find((x) => x.text === wantExact) || enabled.find((x) => x.text.toLowerCase() === wantFold);
        if (!hit) return false;
        hit.el.click();
        return true;
      },
      { wantExact: normExact(want), wantFold: normFold(want) }
    );
  const l = await clickByText(a);
  await p.waitForTimeout(300);
  const r = await clickByText(b);
  return l && r;
}

// 提交：player-next 最可靠（文案会在「检查」和「继续」之间切换）
async function submit(p) {
  const ok = await clickIndex(p, SEL.next, 0);
  if (ok) return 'player-next';
  const fb = await p.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) =>
      /^\s*(检查|继续|下一个|CHECK|CONTINUE|NEXT)\s*$/i.test((x.innerText || '').trim())
    );
    if (!b) return false;
    b.click();
    return true;
  });
  return fb ? 'text-button' : null;
}

module.exports = { apply, submit, clickIndex, SEL };
