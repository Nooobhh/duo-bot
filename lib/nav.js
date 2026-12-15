// 页面导航：从学习路径进入当前可学课程。
// 多邻国的节点气泡是嵌套 div，真正的入口是卡片里的 <a>「开始 +40 经验」/「Start +40 XP」。
const fs = require('fs');
const path = require('path');
const { BASE, SHOT_DIR } = require('./browser');

async function gotoPath(p) {
  await p.goto(BASE + '/learn', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(4000);
}

// 当前路径上有没有可点的「开始 / START」气泡
async function hasStartBubble(p) {
  return p.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('div'));
    return nodes.some((e) => /^(开始|START)$/i.test((e.innerText || '').trim()) && e.offsetParent !== null);
  });
}

// 整条路径都在 DOM 里（高度能有十几万像素），所以 document 里第一个匹配到的一定不是当前节点。
// 也不能按「离视口中心最近」挑：包住气泡的单元容器（560x579）比气泡本身更近中心，点它等于点空白。
// 规则：命中测试在最上层优先 → 视口内优先 → 面积最小优先（真正的叶子气泡/按钮） → 再按离视口中心的距离。
function pickCandidates(p, patterns) {
  return p.evaluate((pat) => {
    const ariaRe = new RegExp(pat.aria, 'i');
    const textRe = new RegExp(pat.text, 'i');
    const vh = window.innerHeight;
    const cy0 = vh / 2;
    const out = [];
    for (const e of document.querySelectorAll(pat.sel)) {
      if (e.offsetParent === null) continue;
      const al = e.getAttribute('aria-label') || '';
      const tx = (e.innerText || '').replace(/\s+/g, ' ').trim();
      const byAria = !!al && ariaRe.test(al);
      const byText = !!tx && textRe.test(tx);
      if (!byAria && !byText) continue;
      const r = e.getBoundingClientRect();
      if (r.width < 8 || r.height < 8) continue;
      // 2026-12-14 实录：路径上残留一个 innerText=「开始」的气泡 div，inView 为 true 但屏幕上根本看不到它
      // （截图里没有「开始」，点了也没开卡片，报 card-entry-not-found）。
      // 所以除了视口相交，还要做一次命中测试：中心点最上层的元素必须是自己或自己的祖先/后代。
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
  }, patterns);
}

// 失败留证：当前所有可见 button 的 aria-label / 文本，下次直接照着定位
async function visibleButtons(p) {
  return p.evaluate(() => {
    const seen = [];
    for (const b of document.querySelectorAll('button, [role="button"]')) {
      if (b.offsetParent === null) continue;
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

// 开箱后可能有奖励弹窗：只点关闭/继续类按钮，别乱点「去商店」之类
async function dismissReward(p) {
  let closed = 0;
  for (let i = 0; i < 3; i++) {
    const clicked = await p.evaluate(() => {
      const vis = (e) => e && e.offsetParent !== null;
      const scope = document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
      if (!scope) return false;
      const btns = Array.from(scope.querySelectorAll('button, [role="button"]')).filter(vis);
      const hit = btns.find((b) => /关闭|Close|知道了|Got it|领取|Claim|继续|Continue|好的|OK|太棒了|Awesome|不，谢谢|No thanks/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.innerText || '')));
      if (!hit) return false;
      hit.click();
      return true;
    }).catch(() => false);
    if (!clicked) break;
    closed += 1;
    await p.waitForTimeout(800);
  }
  return closed;
}

// 宝箱：形态在变，所以不写死单一选择器。
//   2026-12-01 实录：button[aria-label="打开宝箱"]，点开没有弹窗
//   2026-12-07 实录：浮在宝箱上方的「打开」是纯 div（z-index:1，无 role），宝箱按钮仍是 button[aria-label="打开宝箱"]；
//                    路径上还渲染着大量已开过的 button[aria-label="宝箱"][disabled]，远在视口外。
async function openChest(p) {
  const PAT = {
    sel: 'button, [role="button"], a, div',
    aria: '宝箱|打开|领取|开启|chest|open chest|claim',
    text: '^(打开|开启|领取|open|claim)$',
  };
  const usable = (list) => list.filter((c) => !c.disabled && !/^(宝箱|chest)$/i.test(c.aria) && c.area >= 400);
  const cands = usable(await pickCandidates(p, PAT));
  if (!cands.length) {
    return { opened: false, reason: 'no-chest-target', buttons: await visibleButtons(p) };
  }

  let clicked = null;
  let confirmedOpened = false;
  for (const c of cands.slice(0, 3)) {
    let target = c;
    if (!target.inView || target.onTop !== true) {
      await p.evaluate((y) => window.scrollBy(0, y - window.innerHeight / 2), target.y).catch(() => {});
      await p.waitForTimeout(600);
      // 滚动后必须重新获取视口内坐标，不能沿用滚动前的旧坐标
      const refreshed = usable(await pickCandidates(p, PAT));
      target = refreshed.find((x) => x.onTop === true) || refreshed.find((x) => x.inView);
      if (!target) continue;
    }
    const cx = Math.round(target.x + target.w / 2);
    const cy = Math.round(target.y + target.h / 2);
    await p.mouse.click(cx, cy).catch(() => {});
    clicked = clicked || target;
    await p.waitForTimeout(1200);
    // 点完看视口内宝箱还在不在：不在才确认打开，否则换下一个候选
    const left = usable(await pickCandidates(p, PAT)).filter((x) => x.inView);
    if (!left.length) {
      confirmedOpened = true;
      clicked = target;
      break;
    }
  }

  await p.waitForTimeout(1200); // 合计 ~2.4s，等开箱动画走完
  const closed = await dismissReward(p);
  const left = usable(await pickCandidates(p, PAT)).filter((x) => x.inView);
  if (!clicked) return { opened: false, reason: 'click-no-effect', buttons: await visibleButtons(p) };
  const opened = confirmedOpened || closed > 0 || left.length === 0;
  if (!opened) {
    return {
      opened: false,
      reason: 'chest-still-open',
      clicked,
      stillOpen: true,
      closed,
      shot: await snap(p, 'chest-still-open'),
      buttons: await visibleButtons(p),
    };
  }
  await gotoPath(p);
  return { opened: true, clicked, stillOpen: false, closed, shot: null };
}

// 电台节点（Duo Radio，纯听力）：按「跳过听力」的偏好不进，点卡片上的「稍后选择 / Not now」越过它。
async function deferRadio(p) {
  return p.evaluate(() => {
    const visible = Array.from(document.querySelectorAll('a, button')).filter(
      (e) => e.offsetParent !== null && !e.closest('nav, aside, [role="navigation"]')
    );
    if (!visible.some((e) => /^(听力练习|Listening|Listen|Duo Radio)/i.test((e.innerText || '').trim()))) return false;
    const later = visible.find((e) => /^(稍后选择|稍后再说|Not now|Maybe later|Skip|No thanks)$/i.test((e.innerText || '').trim()));
    if (!later) return false;
    later.click();
    return true;
  });
}

// 点完气泡后卡片有没有打开：卡片里会出现「开始 +N 经验 / Start +N XP」，也可能直接进了课程
async function cardOpened(p) {
  return p.evaluate(() => {
    if (/\/lesson/.test(location.href)) return true;
    const vis = (e) => e && e.offsetParent !== null && !e.closest('nav, aside, [role="navigation"]');
    const els = Array.from(document.querySelectorAll('a, button, [role="button"]')).filter(vis);
    return els.some((e) => /^(开始\s*\+?\s*\d*\s*经验|Start\s*\+?\s*\d*\s*XP|量身定制练习|Personalized practice|复习该部分|Practice this section|开始这节课|Start lesson|Practice\s*\+\s*\d+\s*XP)/i.test((e.innerText || '').replace(/\s+/g, ' ').trim()));
  }).catch(() => false);
}

// 推广弹窗（「下载应用 / Super / No thanks」之类）会挡住路径上的入口，只在明确弹窗容器内关闭，
// 绝不在课程页（/lesson）内触发，也不误点电台卡片的「稍后选择」或题目「跳过」。
async function dismissPromo(p) {
  const closed = await p.evaluate(() => {
    if (/\/lesson\b/.test(location.pathname)) return false;
    const vis = (e) => e && e.offsetParent !== null;
    const modals = Array.from(
      document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-test*="modal"], [data-test*="promo"], [data-test*="upsell"]')
    ).filter(vis);
    const t = (e) => (e.innerText || '').replace(/\s+/g, ' ').trim();
    for (const modal of modals) {
      const mText = t(modal);
      // 课程/电台节点卡片不是推广弹窗，交给 enterLesson / deferRadio 处理
      if (/听力练习|Listening|Duo Radio|开始\s*\+\s*\d+\s*经验|Start\s*\+\s*\d+\s*XP|复习该部分|Practice this section/i.test(mText)) {
        continue;
      }
      const isPromoCopy = /下载应用|Get the app|Super Duolingo|Duolingo Max|free trial|免费试用|升级|upgrade|通知|notifications/i.test(mText);
      const btns = Array.from(modal.querySelectorAll('button, a, [role="button"]')).filter(vis);
      const strictRe = /^(不，谢谢|不,谢谢|以后再说|暂不需要|关闭|No thanks|No, thanks|Maybe later|Close|Dismiss)$/i;
      const promoRe = /^(不，谢谢|不,谢谢|稍后选择|稍后再说|以后再说|暂不需要|关闭|No thanks|No, thanks|Not now|Maybe later|Close|Dismiss)$/i;
      const target = btns.find((e) => (isPromoCopy ? promoRe : strictRe).test(t(e)));
      if (target) {
        target.click();
        return true;
      }
    }
    return false;
  }).catch(() => false);
  if (closed) await p.waitForTimeout(1200);
  return closed;
}

// 点气泡，等卡片，再点卡片里的入口
async function enterLesson(p, depth = 0) {
  await dismissPromo(p);
  const chestRes = await openChest(p);
  const chest = chestRes.opened;

  // 只认真正处于视口内且在最上层（onTop === true）的「开始 / START」气泡，视口外（onTop === null）必须先滚动
  const START_PAT = { sel: 'div', aria: '^$', text: '^(开始|START)$' };
  const bubbles = (await pickCandidates(p, START_PAT)).filter((b) => b.onTop === true);
  if (!bubbles.length && depth < 10) {
    // 整条学习路径很长，当前要学的节点可能在视口上方或下方：滚动几屏再找一次
    await p.mouse.move(640, 450).catch(() => {});
    for (const dy of [700, 700, 700, -1400, -700, 1400]) {
      await p.mouse.wheel(0, dy).catch(() => {});
      await p.waitForTimeout(900);
      const found = (await pickCandidates(p, START_PAT)).filter((b) => b.onTop === true);
      if (found.length) return { ...(await enterLesson(p, depth + 10)), chest };
    }
  }
  if (!bubbles.length) {
    // 路径上只剩「跳级到这儿？」这类节点时没有「开始」气泡：退一步去点主内容区里的「复习该部分 / Practice this section」，
    // 同样能拿经验和完美单元，而且不会触发跳级测验把进度顶上去
    const review = await p.evaluate(() => {
      const vis = Array.from(document.querySelectorAll('a, button')).filter(
        (e) => e.offsetParent !== null && !e.closest('nav, aside, [role="navigation"]')
      );
      const t = vis.find((e) => /复习该部分|Practice this section|Review this section/i.test(e.innerText || ''));
      if (!t) return null;
      const label = (t.innerText || '').trim();
      t.click();
      return label;
    }).catch(() => null);
    if (review) {
      await p.waitForTimeout(4000);
      if (/\/lesson/.test(p.url())) return { ok: true, entry: review, url: p.url(), chest, viaReview: true };
      await dismissPromo(p);
      if (/\/lesson/.test(p.url())) return { ok: true, entry: review, url: p.url(), chest, viaReview: true };
    }
    // 找不到可点的东西：截现场 + 把当时的按钮清单带到 reason 里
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
    // 先检查是否打开了卡片或电台节点，避免 dismissPromo 误关卡片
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

  if (depth < 2 && (await deferRadio(p))) {
    await p.waitForTimeout(2000);
    await gotoPath(p);
    const r = await enterLesson(p, depth + 1);
    return { ...r, chest: r.chest || chest, radioDeferred: true };
  }

  // 卡片里的入口。限定在非导航区域内查找，排除侧栏的 Practice / 练习基地等全局导航链接。
  for (let attempt = 0; attempt < 3; attempt++) {
    if (/\/lesson/.test(p.url())) return { ok: true, entry: 'direct-lesson', url: p.url(), chest };
    await dismissPromo(p);
    const entry = await p.evaluate(() => {
      const isNavLink = (e) => {
        if (e.closest('nav, aside, [role="navigation"], [data-test="left-nav"], [data-test="sidebar"]')) return true;
        const href = e.getAttribute('href') || '';
        if (/^\/(practice-hub|quests|leaderboard|shop|profile|learn|characters|super|max|settings)(\/|\?|$)/i.test(href)) {
          return true;
        }
        return false;
      };
      // 优先在弹出的卡片/dialog 容器里找；若无独立弹层，则在排除侧栏后的学习路径主内容区里找
      const popover = Array.from(
        document.querySelectorAll('[role="dialog"], [data-test*="popover"], [data-test*="popout"], [data-test*="tooltip"]')
      ).find((c) => c.offsetParent !== null && !isNavLink(c) && /开始|Start|经验|XP|复习该部分|Practice this section|听力|Listening/i.test(c.innerText || ''));
      const root = popover || document.querySelector('[data-test="home-path"], main') || document.body;
      const visible = Array.from(root.querySelectorAll('a, button')).filter(
        (e) => e.offsetParent !== null && !isNavLink(e)
      );
      const review = visible.find((e) => /复习该部分|Practice this section|Review this section/i.test(e.innerText || ''));
      const start = visible.filter((e) => /^\s*(开始|Start)(\s*\+\s*\d+\s*(经验|XP))?\s*$/i.test((e.innerText || '').trim()));
      const lessonLink = visible.filter((e) => /\/lesson/.test(e.getAttribute('href') || ''));
      // 卡片里的其他入口必须带有明确的 +XP/经验 后缀或是课程链接，避免命中侧栏或无关按钮
      const anyEntry = visible.filter((e) =>
        /(听力|口语|练习|课程|测试|故事|Practice|Lesson|Story|Unit|Test|Review|Listening|Speaking)\s*[+＋]\s*\d+\s*(经验|XP)/i.test((e.innerText || '').trim())
      );
      // 听力题要真听音频，脚本做不了，尽量排在最后
      const noListen = [...lessonLink, ...anyEntry].filter((e) => !/听力|Listening|Radio/i.test(e.innerText || ''));
      const target = review || start[start.length - 1] || noListen[noListen.length - 1] || anyEntry[anyEntry.length - 1];
      if (!target) return null;
      const label = (target.innerText || '').trim();
      target.click();
      return label;
    });
    if (entry) {
      await p.waitForTimeout(5000);
      if (/\/lesson/.test(p.url())) return { ok: true, entry, url: p.url(), chest };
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

module.exports = { gotoPath, hasStartBubble, enterLesson };
