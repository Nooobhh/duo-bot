// 把解出来的动作落到页面上。每次点击前重新查询 DOM，不复用旧元素引用。
const SEL = {
  token: '[data-test="word-bank"] [data-test*="-challenge-tap-token"]',
  choice: '[data-test="challenge-choice"]',
  input: 'textarea:visible, input[type="text"]:visible', // 页面上有隐藏的 recaptcha textarea
  next: '[data-test="player-next"]',
  skip: '[data-test="player-skip"], [data-test="challenge-skip"]',
};

const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
const { consumeTokenIndices, validateTapAnswer } = require('./run-control');

// 点词库里第一个未禁用的、文字匹配的词块
async function tapToken(p, wanted) {
  // 页面可能把同名词块拆成多个 token；每次根据当前 DOM 重查，且优先词库，
  // 若点过一次后词块被移动出 word-bank，则再从当前挑战中的全部 tap-token 找可用项。
  return p.evaluate(
    ({ sel, want }) => {
      const candidates = Array.from(document.querySelectorAll(sel)).filter((el) => {
        const text = (el.querySelector('[data-test="challenge-tap-token-text"]')?.textContent || el.textContent || '')
          .replace(/\s+/g, ' ').trim().toLowerCase();
        const disabled = el.disabled || el.getAttribute('aria-disabled') === 'true' || getComputedStyle(el).pointerEvents === 'none';
        const r = el.getBoundingClientRect();
        return text === want && !disabled && r.width > 0 && r.height > 0;
      });
      const hit = candidates[0];
      if (!hit) return false;
      hit.click();
      return true;
    },
    { sel: SEL.token, want: norm(wanted) }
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
      const available = await p.evaluate((sel) => Array.from(document.querySelectorAll(sel))
        .filter((el) => el.getAttribute('aria-disabled') !== 'true')
        .filter((el) => !el.disabled && getComputedStyle(el).pointerEvents !== 'none')
        .map((el) => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase()), SEL.token);
      const tokenIndices = consumeTokenIndices(available, picks.map(norm));
      if (!tokenIndices) return { ok: false, log: '词块不足以安全匹配重复答案' };
      if ((context.tapBlanks || []).length) {
        const validation = validateTapAnswer({
          picks: picks.map((x) => String(x).replace(/\s+/g, ' ').trim().toLowerCase()),
          blanks: context.tapBlanks || [],
          availableTokens: available,
        });
        if (!validation.ok) return { ok: false, log: `多空答案校验失败：${validation.reason}` };
      }
      for (let i = 0; i < picks.length; i++) {
        const ok = await tapToken(p, picks[i]);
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
      // 只能把「缺的那部分」填进去。2026-12-02 / 12-07 实录：整句填进去必错。
      const edit = p.locator('[contenteditable="true"]').first();
      if (!(await edit.count())) return { ok: false, log: `no-input type:${d.text}` };
      const text = String(d.text || '');
      const missing = await edit.evaluate((el, full) => {
        const norm = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const scope = el.closest('label') || el.parentElement;
        // 容器里常混着题干行（中文或英文指令），先尽量剔掉中文行，若结果为空则回退原文本
        const raw = scope ? scope.innerText : '';
        const nonZh = raw.split('\n').filter((l) => !/[\u4e00-\u9fff]/.test(l)).join(' ').trim();
        const shown = nonZh || raw;
        const sNorm = norm(shown).replace(/[.。!！?？]+$/, '');
        const wordCount = sNorm ? sNorm.split(' ').filter(Boolean).length : 0;
        const words = String(full || '').trim().split(/\s+/).filter(Boolean);
        if (!sNorm || wordCount === 0 || wordCount >= words.length) return String(full || '');
        const fNorm = norm(full);
        if (fNorm.endsWith(sNorm)) return words.slice(0, words.length - wordCount).join(' ');
        if (fNorm.startsWith(sNorm)) return words.slice(wordCount).join(' ');
        return String(full || '');
      }, text).catch(() => text);
      // 算不出缺哪一段时，宁可跳过也不整句塞进去——整句填必错，还会把这一轮拖死
      if (missing === text) {
        const skipEl = await p.$(SEL.skip);
        if (skipEl) {
          await skipEl.click().catch(() => {});
          return { ok: true, log: `skip:填空算不出缺哪段（原文 ${text}）` };
        }
        return { ok: false, log: `type-unresolved:${text}` };
      }
      await edit.click({ timeout: 5000 }).catch(() => {});
      const ok2 = await edit.fill(missing, { timeout: 5000 }).then(() => true, () => false);
      return { ok: ok2, log: `type:${missing}（原文 ${text}，按空位只填缺的部分）` };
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
      ({ want }) => {
        const all = Array.from(document.querySelectorAll('[data-test*="-challenge-tap-token"]'));
        const hit = all.find(
          (el) =>
            el.getAttribute('aria-disabled') !== 'true' &&
            ((el.querySelector('[data-test="challenge-tap-token-text"]') || el).textContent || '')
              .replace(/\s+/g, ' ').trim().toLowerCase() === want
        );
        if (!hit) return false;
        hit.click();
        return true;
      },
      { want: norm(want) }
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
