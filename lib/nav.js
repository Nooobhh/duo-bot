// 页面导航：从学习路径进入当前可学课程。
// 多邻国的节点气泡是嵌套 div，真正的入口是卡片里的按钮或链接（如「开始 +40 经验」「Start lesson」）。
const fs = require('fs');
const path = require('path');
const { BASE, SHOT_DIR } = require('./browser');

// 滚动搜索序列：相对起点累计位移覆盖 +700/+1400/+2100 与 -700/-1400/-2100（上下各 3 屏）
const SCROLL_DELTAS = [700, 700, 700, -2800, -700, -700, 1400];

// 单一规则源：所有卡片识别、电台延期、推广弹窗排除与课程入口匹配共享同一组正则与判断
const RADIO_ENTRY_RE = /^(听力练习|Listening|Listen(\s*[+＋]\s*\d+\s*(经验|XP))?|Duo Radio)/i;
const RADIO_DEFER_RE = /^(稍后选择|稍后再说|Not now|Maybe later|Skip|No thanks)$/i;
const REVIEW_ENTRY_RE = /复习该部分|Practice this section|Review this section/i;
const START_ENTRY_RE = /^\s*(开始|Start)(\s*[+＋]\s*\d+\s*(经验|XP))?\s*$/i;
const NAMED_ENTRY_RE =
  /^\s*(开始这节课|Start lesson|量身定制练习|Personalized practice|听力练习|Listening|口语练习|Speaking|Duo Radio|Unit review)(\s*[+＋]\s*\d+\s*(经验|XP))?\s*$/i;
const XP_ENTRY_RE =
  /(听力|口语|练习|课程|测试|故事|Practice|Lesson|Story|Unit|Test|Review|Listening|Listen|Speaking)\s*[+＋]\s*\d+\s*(经验|XP)/i;
const CARD_TEXT_RE =
  /听力练习|Listening|Listen\s*[+＋]\s*\d+\s*(经验|XP)|Duo Radio|开始\s*[+＋]\s*\d+\s*经验|Start\s*[+＋]\s*\d+\s*XP|Start lesson|开始这节课|量身定制练习|Personalized practice|复习该部分|Practice this section|Review this section/i;
const PROMO_COPY_RE =
  /下载应用|Get the app|Super Duolingo|Duolingo Max|free trial|免费试用|升级|upgrade|通知|notifications/i;
const PROMO_STRICT_BTN_RE =
  /^(不，谢谢|不,谢谢|以后再说|暂不需要|关闭|No thanks|No, thanks|Maybe later|Close|Dismiss)$/i;
const PROMO_BTN_RE =
  /^(不，谢谢|不,谢谢|稍后选择|稍后再说|以后再说|暂不需要|关闭|No thanks|No, thanks|Not now|Maybe later|Close|Dismiss)$/i;

const cleanText = (s) => String(s || '').replace(/\s+/g, ' ').trim();
// 规则：页面上的弹窗 / 广告 / 卡片，能关就关。只点弹窗范围内的关闭类按钮，绝不点课程入口。
// 题型/故事本体即使在 dialog 里也跳过（OVERLAY_KEEP_SEL）。
const OVERLAY_SEL =
  '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-test*="modal"], [data-test*="promo"], [data-test*="upsell"], [data-test*="overlay"]';
const OVERLAY_CLOSE_SRC =
  '^(关闭|不[，,]?\\s?谢谢|以后再说|暂不需要|稍后|稍后再说|稍后选择|知道了|好的|Got it|OK|Okay|Close|Dismiss|No thanks|No, thanks|Maybe later|Not now|Later|Continue|继续|领取|Claim|Awesome|太棒了)$';
const OVERLAY_KEEP_SEL = '[data-test^="challenge challenge-"], [data-test="stories-player-continue"], [data-test="stories-choice"]';
const overlayCloseRe = new RegExp(OVERLAY_CLOSE_SRC, 'i');
function isOverlayCloseText(text) {
  return overlayCloseRe.test(cleanText(text));
}

// 兜底：不少推广弹窗没有 role=dialog / data-test，只能按「推广文案 + 不，谢谢 / 关闭」在页面里找。
// 按钮文案要严格（不含 稍后选择 / Not now 这类电台卡片的延期按钮），且容器里不能是课程/电台卡片。
const PROMO_POPUP_CLOSE_RE = /^(不[，,]?\s?谢谢|No thanks|No, thanks|Close|关闭|Dismiss|以后再说|暂不需要)$/i;
function isPromoCloseCandidate(buttonText, scopeText) {
  const b = cleanText(buttonText);
  const s = cleanText(scopeText);
  if (!b || !s) return false;
  if (!PROMO_POPUP_CLOSE_RE.test(b)) return false;
  if (!PROMO_COPY_RE.test(s)) return false;
  if (isLessonOrRadioCardText(s)) return false;
  return true;
}

// 学习路径太长，页面可能停在旧的部分：有「前往当前部分」按钮就点它跳回当前位置
const JUMP_CURRENT_RE = /^(前往当前部分|Go to current section|Jump to current)$/i;
function isJumpToCurrentText(text) {
  return JUMP_CURRENT_RE.test(cleanText(text));
}
async function jumpToCurrentSection(p) {
  const clicked = await p
    .evaluate(() => {
      const isVisible = (el) => {
        if (!el || el.isConnected === false) return false;
        const cs = getComputedStyle(el);
        if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };
      const re = /^(前往当前部分|Go to current section|Jump to current)$/i;
      const hit = Array.from(document.querySelectorAll('button, [role="button"], a'))
        .filter(isVisible)
        .find((b) => re.test((b.innerText || '').replace(/\s+/g, ' ').trim()));
      if (!hit) return false;
      hit.click();
      return true;
    })
    .catch(() => false);
  if (!clicked) return false;
  await p.waitForTimeout(1500);
  return true;
}


// 自包含可见性判断：不依赖 offsetParent（Chrome 中 position: fixed 元素 offsetParent 为 null）。
// 可直接在 Node 单测运行，也可作为函数源码注入浏览器端使用。
function isElementVisible(el, getStyle) {
  if (!el || el.isConnected === false) return false;
  const styleFn = getStyle || ((node) => getComputedStyle(node));
  const cs = styleFn(el);
  if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) {
    return false;
  }
  let cur = el.parentElement;
  for (let hops = 0; cur && hops < 50; hops += 1) {
    const pcs = styleFn(cur);
    if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
    cur = cur.parentElement;
  }
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function isRadioEntryText(text) {
  return RADIO_ENTRY_RE.test(cleanText(text));
}

function isCardEntryText(text) {
  const t = cleanText(text);
  if (!t) return false;
  return REVIEW_ENTRY_RE.test(t) || START_ENTRY_RE.test(t) || NAMED_ENTRY_RE.test(t) || XP_ENTRY_RE.test(t);
}

function isLessonOrRadioCardText(text) {
  const raw = String(text || '');
  if (CARD_TEXT_RE.test(cleanText(raw))) return true;
  return raw.split('\n').some((line) => {
    const t = cleanText(line);
    return !!t && (isCardEntryText(t) || isRadioEntryText(t));
  });
}

function shouldDismissPromoModal({ pathname = '', modalText = '', buttonTexts = [] }) {
  if (/\/lesson\b/.test(pathname)) return null;
  if (isLessonOrRadioCardText(modalText)) return null;
  if ((buttonTexts || []).some((b) => isCardEntryText(b) || isRadioEntryText(b))) return null;
  const isPromoCopy = PROMO_COPY_RE.test(cleanText(modalText));
  const re = isPromoCopy ? PROMO_BTN_RE : PROMO_STRICT_BTN_RE;
  const hit = (buttonTexts || []).find((b) => re.test(cleanText(b)));
  return hit || null;
}

function selectClickableChest(candidates) {
  return (candidates || []).find((x) => x && x.onTop === true) || null;
}

function isChestOpened({ clicked, leftInView }) {
  return Boolean(clicked) && Array.isArray(leftInView) && leftInView.length === 0;
}

// 规则：路径上有可点的宝箱就打开。可点 = 没 disabled、不是已开启的「宝箱」装饰、面积够大。
// 候选优先级：命中测试在最上层的「打开」气泡（div 文案）→ 宝箱按钮 → 其它；被遮挡的不点。
function chestControls(candidates) {
  return (candidates || []).filter(
    (c) =>
      c &&
      !c.disabled &&
      c.area >= 400 &&
      !/^(宝箱|chest)$/i.test(c.aria || '') &&
      (CHEST_TEXT_RE.test(cleanText(c.text)) || CHEST_ARIA_RE.test(c.aria || ''))
  );
}
function orderChestTargets(candidates) {
  const rank = (c) => {
    if (c.onTop !== true) return 9;
    if (c.tag !== 'BUTTON' && /^(打开|开启|领取|open|claim)$/i.test(cleanText(c.text))) return 0;
    if (c.tag === 'BUTTON' && /宝箱/.test(c.aria || '')) return 1;
    return 2;
  };
  return chestControls(candidates)
    .slice()
    .sort((a, b) => rank(a) - rank(b) || a.area - b.area || a.dist - b.dist);
}
function pickChestTarget(candidates) {
  return orderChestTargets(candidates)[0] || null;
}

function nextEnterStateAfterScroll(state = {}) {
  return { radioDepth: state.radioDepth || 0, scrolled: true };
}

function canDeferRadio(radioDepth = 0) {
  return radioDepth < 2;
}

function pickCardEntry(candidates) {
  const usable = (candidates || []).filter((c) => c && !c.isNav);
  const review = usable.find((c) => REVIEW_ENTRY_RE.test(cleanText(c.text)));
  if (review) return review;
  const start = usable.filter((c) => START_ENTRY_RE.test(cleanText(c.text)));
  if (start.length) return start[start.length - 1];
  const entries = usable.filter((c) => /\/lesson/.test(c.href || '') || isCardEntryText(c.text));
  if (!entries.length) return null;
  const noListen = entries.filter((c) => !isRadioEntryText(c.text) && !/听力|Listening|Radio/i.test(cleanText(c.text)));
  if (noListen.length) return noListen[noListen.length - 1];
  return entries[entries.length - 1];
}

async function gotoPath(p) {
  await p.goto(BASE + '/learn', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(4000);
}

// 当前路径上有没有可点的「开始 / START」气泡
async function hasStartBubble(p) {
  return p.evaluate(() => {
    const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const nodes = Array.from(document.querySelectorAll('div'));
    return nodes.some((e) => /^(开始|START)$/i.test((e.innerText || '').trim()) && isVisible(e));
  });
}

// 整条路径都在 DOM 里（高度能有十几万像素），所以 document 里第一个匹配到的一定不是当前节点。
// 规则：命中测试在最上层优先 → 视口内优先 → 面积最小优先（真正的叶子气泡/按钮） → 再按离视口中心的距离。
function pickCandidates(p, patterns) {
  return p.evaluate(
    (pat) => {
      const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
      const ariaRe = new RegExp(pat.aria, 'i');
      const textRe = new RegExp(pat.text, 'i');
      const vh = window.innerHeight;
      const cy0 = vh / 2;
      const out = [];
      for (const e of document.querySelectorAll(pat.sel)) {
        if (!isVisible(e)) continue;
        const al = e.getAttribute('aria-label') || '';
        const tx = (e.innerText || '').replace(/\s+/g, ' ').trim();
        const byAria = !!al && ariaRe.test(al);
        const byText = !!tx && textRe.test(tx);
        if (!byAria && !byText) continue;
        const r = e.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        let onTop = null;
        if (cx > 0 && cy > 0 && cx < window.innerWidth && cy < window.innerHeight) {
          const hit = document.elementFromPoint(cx, cy);
          onTop = !!hit && (hit === e || e.contains(hit) || hit.contains(e));
        }
        out.push({
          tag: e.tagName,
          aria: al,
          text: tx.slice(0, 24),
          disabled: !!e.disabled,
          x: Math.round(r.left),
          y: Math.round(r.top),
          w: Math.round(r.width),
          h: Math.round(r.height),
          area: Math.round(r.width * r.height),
          inView: r.bottom > 0 && r.top < vh,
          onTop,
          dist: Math.round(Math.abs(r.top + r.height / 2 - cy0)),
        });
      }
      out.sort((a, b) => (b.onTop === true ? 1 : 0) - (a.onTop === true ? 1 : 0) || (b.inView ? 1 : 0) - (a.inView ? 1 : 0) || a.area - b.area || a.dist - b.dist);
      return out;
    },
    patterns
  );
}

// 失败留证：当前所有可见 button 的 aria-label / 文本
async function visibleButtons(p) {
  return p.evaluate(() => {
    const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const seen = [];
    for (const b of document.querySelectorAll('button, [role="button"]')) {
      if (!isVisible(b)) continue;
      const r = b.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      const al = b.getAttribute('aria-label') || '';
      const tx = (b.innerText || '').replace(/\s+/g, ' ').trim();
      const dt = b.getAttribute('data-test') || '';
      const label = [al, tx || dt].filter(Boolean).join(' | ') || '?';
      if (!seen.includes(label)) seen.push(label);
    }
    return seen.slice(0, 40);
  }).catch(() => []);
}

async function snap(p, prefix) {
  const file = path.join(SHOT_DIR, prefix + '-' + Date.now() + '.png');
  try {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await p.screenshot({ path: file });
  } catch {
    return null;
  }
  return file;
}

// 开箱后可能有奖励弹窗：只点弹窗里的关闭/继续类按钮
async function dismissReward(p) {
  let closed = 0;
  for (let i = 0; i < 3; i++) {
    const clicked = await p.evaluate(() => {
      const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
      const scopes = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')).filter(isVisible);
      for (const scope of scopes) {
        const btns = Array.from(scope.querySelectorAll('button, [role="button"]')).filter(isVisible);
        const hit = btns.find((b) => /关闭|Close|知道了|Got it|领取|Claim|继续|Continue|好的|OK|太棒了|Awesome|不，谢谢|No thanks/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')));
        if (hit) {
          hit.click();
          return true;
        }
      }
      return false;
    }).catch(() => false);
    if (!clicked) break;
    closed += 1;
    await p.waitForTimeout(800);
  }
  return closed;
}

// 宝箱：滚动后必须重新测坐标且要求命中测试通过（onTop === true）；
// 只有在确认视口内原宝箱已消失/变为已开启时才报告 opened: true。
// 宝箱：规则是「有就打开」。
// 页面事实（2026-12-22 实测）：可开的宝箱是 button[aria-label="打开宝箱"]（未 disabled）+ 头顶一个「打开」气泡；
// 点「打开」气泡或宝箱按钮都能开，开完按钮变 disabled、aria 变成「宝箱」；奖励弹窗用 dismissReward 关。
// 判定必须轮询到「可点的宝箱从页面消失」并刷新复核，不能拿「这一瞬间没找到候选项」当打开（12-22 实跑误判过）。
const CHEST_PAT = {
  sel: 'button, [role="button"], a, div',
  aria: '宝箱|chest|领取|开启|open chest|claim',
  text: '^(打开|开启|领取|open|claim)$',
};
const CHEST_ARIA_RE = /宝箱|chest|领取|开启|open chest|claim/i;
const CHEST_TEXT_RE = /^(打开|开启|领取|open|claim)$/i;

async function openChest(p, log = () => {}) {
  const readCands = async () => chestControls(await pickCandidates(p, CHEST_PAT));
  let cands = await readCands();
  if (!cands.length) return { opened: false, reason: 'no-chest-target', buttons: await visibleButtons(p) };

  let clicked = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let opened = false;
    const targets = orderChestTargets(cands).slice(0, 2);
    for (const t of targets) {
      if (!t.inView || t.onTop !== true) {
        await p.evaluate((y) => window.scrollBy(0, y - window.innerHeight / 2), t.y).catch(() => {});
        await p.waitForTimeout(600);
        const fresh = pickChestTarget(await readCands());
        if (!fresh || fresh.onTop !== true) continue;
        t.x = fresh.x; t.y = fresh.y; t.w = fresh.w; t.h = fresh.h;
      }
      log(`宝箱：点 ${t.tag}${t.aria ? '[' + t.aria + ']' : ''}${t.text ? '「' + t.text + '」' : ''}`);
      await p.mouse.click(Math.round(t.x + t.w / 2), Math.round(t.y + t.h / 2)).catch(() => {});
      await p.waitForTimeout(900);
      // 鼠标点没反应时补一次宝箱按钮的 JS click（实测点「打开」气泡最有效，按钮兜底）
      if ((await readCands()).length) {
        await p
          .evaluate(() => {
            const b = Array.from(document.querySelectorAll('button[aria-label*="宝箱"]')).find(
              (x) => !x.disabled && x.getBoundingClientRect().width > 0
            );
            if (b) b.click();
          })
          .catch(() => {});
      }
      // 轮询可点宝箱是否消失（开箱有动画/请求延迟），最多等 4 秒
      const deadline = Date.now() + 4000;
      do {
        await dismissReward(p);
        if (!(await readCands()).length) { opened = true; break; }
        await p.waitForTimeout(500);
      } while (Date.now() < deadline);
      clicked = clicked || t;
      if (opened) break;
    }
    if (!opened) {
      cands = await readCands();
      if (cands.length) continue;
    }
    const closed = await dismissReward(p);
    await p.waitForTimeout(400);
    // 刷新复核：刷新后还有可点的宝箱 = 刚才没真开成，再试一轮
    await gotoPath(p);
    if (!(await readCands()).length) {
      log('宝箱：已打开');
      return { opened: true, clicked, stillOpen: false, closed, shot: null };
    }
    cands = await readCands();
  }
  return {
    opened: false,
    reason: 'chest-still-open',
    clicked,
    stillOpen: true,
    shot: await snap(p, 'chest-still-open'),
    buttons: await visibleButtons(p),
  };
}

// 按「推广文案 + 关闭按钮」在整页里找没有 dialog 标记的推广弹窗
async function clickPromoPopupByText(p) {
  const cands = await p
    .evaluate(
      ({ closeSrc }) => {
        const isVisible = (el) => {
          if (!el || el.isConnected === false) return false;
          const cs = getComputedStyle(el);
          if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };
        const re = new RegExp(closeSrc, 'i');
        const all = Array.from(document.querySelectorAll('button, [role="button"], a'));
        const out = [];
        all.forEach((b, idx) => {
          if (!isVisible(b) || b.disabled) return;
          const bt = (b.innerText || '').replace(/\s+/g, ' ').trim();
          if (!bt || !re.test(bt)) return;
          const scopes = [];
          let scope = b.parentElement;
          for (let i = 0; i < 6 && scope; i++, scope = scope.parentElement) {
            const st = (scope.innerText || '').replace(/\s+/g, ' ').trim();
            if (st) scopes.push(st.slice(0, 400));
          }
          out.push({ idx, bt, scopes });
        });
        return out;
      },
      { closeSrc: PROMO_POPUP_CLOSE_RE.source }
    )
    .catch(() => []);

  for (const c of cands) {
    const scopes = c.scopes || [];
    const hitScope = scopes.find((st) => isPromoCloseCandidate(c.bt, st));
    if (!hitScope) continue;
    const ok = await p
      .evaluate((idx) => {
        const all = Array.from(document.querySelectorAll('button, [role="button"], a'));
        const b = all[idx];
        if (!b || b.disabled) return false;
        b.click();
        return true;
      }, c.idx)
      .catch(() => false);
    if (ok) return true;
  }
  return false;
}

// 通用弹窗关闭：点击可见弹窗里的关闭类按钮（关闭 / 不，谢谢 / 稍后 / Close / No thanks …）。
async function dismissOverlays(p) {
  let clickedAny = false;
  for (let round = 0; round < 3; round++) {
    const clicked = await p
      .evaluate(
        ({ sel, closeSrc, keepSel }) => {
          const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
          const re = new RegExp(closeSrc, 'i');
          const scopes = Array.from(document.querySelectorAll(sel)).filter(isVisible);
          for (const scope of scopes) {
            if (scope.querySelector(keepSel)) continue;
            const btns = Array.from(scope.querySelectorAll('button, [role="button"], a')).filter(isVisible);
            const hit = btns.find((b) => {
              if (b.disabled) return false;
              const t = (b.innerText || '').replace(/\s+/g, ' ').trim();
              const al = (b.getAttribute('aria-label') || '').trim();
              return (t && re.test(t)) || (al && re.test(al));
            });
            if (hit) { hit.click(); return true; }
          }
          return false;
        },
        { sel: OVERLAY_SEL, closeSrc: OVERLAY_CLOSE_SRC, keepSel: OVERLAY_KEEP_SEL }
      )
      .catch(() => false);
    if (!clicked) {
      if (await clickPromoPopupByText(p)) {
        clickedAny = true;
        await p.waitForTimeout(800);
        continue;
      }
      break;
    }
    clickedAny = true;
    await p.waitForTimeout(800);
  }
  return clickedAny;
}

// 电台节点（Duo Radio，纯听力）：按「跳过听力」的偏好不进，点卡片上的「稍后选择 / Not now / Maybe later」越过它。
async function deferRadio(p) {
  return p.evaluate(
    ({ radioSrc, deferSrc }) => {
      const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
      const radioRe = new RegExp(radioSrc, 'i');
      const deferRe = new RegExp(deferSrc, 'i');
      const visible = Array.from(document.querySelectorAll('a, button, [role="button"]')).filter(
        (e) => isVisible(e) && !e.closest('nav, aside, [role="navigation"]')
      );
      if (!visible.some((e) => radioRe.test((e.innerText || '').replace(/\s+/g, ' ').trim()))) return false;
      const later = visible.find((e) => deferRe.test((e.innerText || '').replace(/\s+/g, ' ').trim()));
      if (!later) return false;
      later.click();
      return true;
    },
    { radioSrc: RADIO_ENTRY_RE.source, deferSrc: RADIO_DEFER_RE.source }
  );
}

// 点完气泡后卡片有没有打开：与 enterLesson / dismissPromo 共享同一套入口识别规则
async function cardOpened(p) {
  const labels = await p
    .evaluate(() => {
      if (/\/lesson/.test(location.href)) return ['__LESSON__'];
      const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
      return Array.from(document.querySelectorAll('a, button, [role="button"]'))
        .filter((e) => isVisible(e) && !e.closest('nav, aside, [role="navigation"]'))
        .map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
    })
    .catch(() => []);
  if (labels.includes('__LESSON__')) return true;
  return labels.some((t) => isCardEntryText(t) || isRadioEntryText(t));
}

// 推广弹窗（「下载应用 / Super / No thanks」之类）只在明确弹窗容器内关闭，
// 绝不在 /lesson 页内触发，也绝不抢点课程/电台卡片上的延期按钮。
async function dismissPromo(p) {
  const modals = await p
    .evaluate(() => {
      const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
      const sel = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-test*="modal"], [data-test*="promo"], [data-test*="upsell"]';
      return Array.from(document.querySelectorAll(sel))
        .filter(isVisible)
        .map((modal, modalIdx) => ({
          modalIdx,
          pathname: location.pathname,
          modalText: modal.innerText || '',
          buttonTexts: Array.from(modal.querySelectorAll('button, a, [role="button"]'))
            .filter(isVisible)
            .map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim())
            .filter(Boolean),
        }));
    })
    .catch(() => []);

  for (const m of modals) {
    const targetText = shouldDismissPromoModal(m);
    if (!targetText) continue;
    const clicked = await p
      .evaluate(
        ({ modalIdx, targetText }) => {
          const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
          const sel = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-test*="modal"], [data-test*="promo"], [data-test*="upsell"]';
          const modal = Array.from(document.querySelectorAll(sel)).filter(isVisible)[modalIdx];
          if (!modal) return false;
          const btn = Array.from(modal.querySelectorAll('button, a, [role="button"]'))
            .filter(isVisible)
            .find((e) => (e.innerText || '').replace(/\s+/g, ' ').trim() === targetText);
          if (!btn) return false;
          btn.click();
          return true;
        },
        { modalIdx: m.modalIdx, targetText }
      )
      .catch(() => false);
    if (clicked) {
      await p.waitForTimeout(1200);
      return true;
    }
  }
  return false;
}

// 点气泡，等卡片，再点卡片里的入口；滚动状态与电台延期深度独立计数
async function enterLesson(p, opts = {}) {
  const state = typeof opts === 'number' ? { radioDepth: opts, scrolled: false } : { radioDepth: 0, scrolled: false, ...opts };
  const log = opts.log || (() => {});
  await dismissPromo(p);
  await dismissOverlays(p);
  const chestRes = await openChest(p, log);
  const chest = chestRes.opened;
  await jumpToCurrentSection(p);

  const START_PAT = { sel: 'div', aria: '^$', text: '^(开始|START)$' };
  const allStart = await pickCandidates(p, START_PAT);
  let bubbles = allStart.filter((b) => b.onTop === true);

  // 如果 DOM 里已有视口外的 START 气泡，先直接滚到它居中再重测命中
  if (!bubbles.length && !state.scrolled) {
    const offscreen = allStart.find((b) => b.onTop === null);
    if (offscreen) {
      await p.evaluate((y) => window.scrollBy(0, y - window.innerHeight / 2), offscreen.y).catch(() => {});
      await p.waitForTimeout(800);
      bubbles = (await pickCandidates(p, START_PAT)).filter((b) => b.onTop === true);
    }
  }

  // 仍未找到时，按上下双向滚动序列搜索（保持 radioDepth 不变）
  if (!bubbles.length && !state.scrolled) {
    await p.mouse.move(640, 450).catch(() => {});
    for (const dy of SCROLL_DELTAS) {
      await p.mouse.wheel(0, dy).catch(() => {});
      await p.waitForTimeout(900);
      const found = (await pickCandidates(p, START_PAT)).filter((b) => b.onTop === true);
      if (found.length) {
        return { ...(await enterLesson(p, nextEnterStateAfterScroll(state))), chest };
      }
    }
  }

  if (!bubbles.length) {
    const review = await p
      .evaluate(() => {
        const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
        const vis = Array.from(document.querySelectorAll('a, button, [role="button"]')).filter(
          (e) => isVisible(e) && !e.closest('nav, aside, [role="navigation"]')
        );
        const t = vis.find((e) => /复习该部分|Practice this section|Review this section/i.test(e.innerText || ''));
        if (!t) return null;
        const label = (t.innerText || '').trim();
        t.click();
        return label;
      })
      .catch(() => null);
    if (review) {
      await p.waitForTimeout(4000);
      if (/\/lesson/.test(p.url())) return { ok: true, entry: review, url: p.url(), chest, viaReview: true };
      await dismissPromo(p);
      if (/\/lesson/.test(p.url())) return { ok: true, entry: review, url: p.url(), chest, viaReview: true };
    }
    return {
      ok: false,
      reason: 'no-start-bubble',
      chest,
      chestDetail: chestRes.reason || undefined,
      shot: await snap(p, 'no-start'),
      buttons: await visibleButtons(p),
    };
  }

  let bubble = null;
  for (const b of bubbles.slice(0, 3)) {
    await p.mouse.click(Math.round(b.x + b.w / 2), Math.round(b.y + b.h / 2)).catch(() => {});
    await p.waitForTimeout(2000);
    if (/\/lesson/.test(p.url())) {
      return { ok: true, entry: b.text || 'START', url: p.url(), chest };
    }
    if (await cardOpened(p)) {
      bubble = b;
      break;
    }
    await dismissPromo(p);
    if (await cardOpened(p)) {
      bubble = b;
      break;
    }
    bubble = bubble || b;
  }

  if (canDeferRadio(state.radioDepth) && (await deferRadio(p))) {
    await p.waitForTimeout(2000);
    await gotoPath(p);
    const r = await enterLesson(p, { radioDepth: state.radioDepth + 1, scrolled: false });
    return { ...r, chest: r.chest || chest, radioDeferred: true };
  }

  // 卡片里的入口：收集所有可见的非导航 a/button/[role="button"]，用与 cardOpened 一致的 pickCardEntry 选择并点击
  for (let attempt = 0; attempt < 3; attempt++) {
    if (/\/lesson/.test(p.url())) return { ok: true, entry: 'direct-lesson', url: p.url(), chest };
    await dismissPromo(p);
    const cands = await p
      .evaluate(() => {
        const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
        const isNavLink = (e) => {
          if (e.closest('nav, aside, [role="navigation"], [data-test="left-nav"], [data-test="sidebar"]')) return true;
          const href = e.getAttribute('href') || '';
          if (/^\/(practice-hub|quests|leaderboard|shop|profile|learn|characters|super|max|settings)(\/|\?|$)/i.test(href)) {
            return true;
          }
          return false;
        };
        const popover = Array.from(
          document.querySelectorAll('[role="dialog"], [data-test*="popover"], [data-test*="popout"], [data-test*="tooltip"]')
        ).find(
          (c) =>
            isVisible(c) &&
            !isNavLink(c) &&
            /开始|Start|经验|XP|复习该部分|Practice this section|量身定制练习|Personalized practice|听力|Listening|Listen|Duo Radio/i.test(c.innerText || '')
        );
        const root = popover || document.querySelector('[data-test="home-path"], main') || document.body;
        const els = Array.from(root.querySelectorAll('a, button, [role="button"]')).filter(isVisible);
        return els.map((e, idx) => ({
          idx,
          usedPopover: !!popover,
          text: (e.innerText || '').replace(/\s+/g, ' ').trim(),
          href: e.getAttribute('href') || '',
          tag: e.tagName,
          role: e.getAttribute('role') || '',
          isNav: isNavLink(e),
        }));
      })
      .catch(() => []);

    const chosen = pickCardEntry(cands);
    if (chosen) {
      const clickedLabel = await p
        .evaluate(
          ({ idx, usedPopover }) => {
            const isVisible = (el) => {
      if (!el || el.isConnected === false) return false;
      const cs = getComputedStyle(el);
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse' || parseFloat(cs.opacity) === 0) return false;
      for (let cur = el.parentElement, hops = 0; cur && hops < 50; cur = cur.parentElement, hops += 1) {
        const pcs = getComputedStyle(cur);
        if (pcs && (pcs.display === 'none' || parseFloat(pcs.opacity) === 0)) return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
            const isNavLink = (e) => {
              if (e.closest('nav, aside, [role="navigation"], [data-test="left-nav"], [data-test="sidebar"]')) return true;
              const href = e.getAttribute('href') || '';
              if (/^\/(practice-hub|quests|leaderboard|shop|profile|learn|characters|super|max|settings)(\/|\?|$)/i.test(href)) {
                return true;
              }
              return false;
            };
            const popover = usedPopover
              ? Array.from(
                  document.querySelectorAll('[role="dialog"], [data-test*="popover"], [data-test*="popout"], [data-test*="tooltip"]')
                ).find(
                  (c) =>
                    isVisible(c) &&
                    !isNavLink(c) &&
                    /开始|Start|经验|XP|复习该部分|Practice this section|量身定制练习|Personalized practice|听力|Listening|Listen|Duo Radio/i.test(c.innerText || '')
                )
              : null;
            const root = popover || document.querySelector('[data-test="home-path"], main') || document.body;
            const els = Array.from(root.querySelectorAll('a, button, [role="button"]')).filter(isVisible);
            const target = els[idx];
            if (!target) return null;
            const label = (target.innerText || '').replace(/\s+/g, ' ').trim();
            target.click();
            return label;
          },
          { idx: chosen.idx, usedPopover: chosen.usedPopover }
        )
        .catch(() => null);
      if (clickedLabel) {
        await p.waitForTimeout(5000);
        if (/\/lesson/.test(p.url())) return { ok: true, entry: clickedLabel, url: p.url(), chest };
      }
    }
    await p.waitForTimeout(1500);
  }
  return {
    ok: false,
    reason: 'card-entry-not-found',
    url: p.url(),
    chest,
    bubble,
    shot: await snap(p, 'no-start'),
    buttons: await visibleButtons(p),
  };
}

module.exports = {
  gotoPath,
  hasStartBubble,
  enterLesson,
  SCROLL_DELTAS,
  isElementVisible,
  isRadioEntryText,
  isCardEntryText,
  isLessonOrRadioCardText,
  shouldDismissPromoModal,
  selectClickableChest,
  isChestOpened,
  chestControls,
  orderChestTargets,
  pickChestTarget,
  dismissOverlays,
  isOverlayCloseText,
  isPromoCloseCandidate,
  isJumpToCurrentText,
  jumpToCurrentSection,
  nextEnterStateAfterScroll,
  canDeferRadio,
  pickCardEntry,
};
