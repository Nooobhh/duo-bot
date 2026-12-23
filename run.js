// 主流程：核对当日三项任务 → 未完成则沿路径做课 → 结算后复核。
// 两条路：默认 API 模式（纯 HTTP 协议，不点页面、不调模型）；--dom 走浏览器 DOM 页面。
// 用法：
//   node run.js                      默认 API 模式
//   node run.js --dom                浏览器 DOM 模式（可配 --headed 看它跑）
//   node run.js --max-activities 3 --max-minutes 20
const fs = require('fs');
const path = require('path');
const { launch, page, isLoggedIn, dismissCookies, BASE, SHOT_DIR } = require('./lib/browser');
const dom = require('./lib/dom');
const solver = require('./lib/solver');
const { solve, invalidate, learn, hintKey } = solver;
const agentBridge = require('./lib/agent-bridge');
const { apply, submit, SEL } = require('./lib/answer');
const { gotoPath, enterLesson, dismissOverlays } = require('./lib/nav');
const { runStory } = require('./lib/story');
const { shouldStopAfterSettle, shouldStopAfterTimeout, shouldStopAfterListenQuit, exitCodeForReport, shouldSkipQuestion } = require('./lib/run-control');

const argv = process.argv.slice(2);
const arg = (n, d) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 ? argv[i + 1] : d;
};
const MAX_ACT = Number(arg('max-activities', 12));
const MAX_MIN = Number(arg('max-minutes', 60));
const HEADED = argv.includes('--headed');
// 仅用于用户明确要求的稳定性测试：忽略日常任务已完成护栏，按 max-activities 跑满数量。
const FORCE_ACTIVITIES = argv.includes('--force-activities');
// 两条路：脚本默认走纯 HTTP 协议（API 模式）；--dom 改走浏览器 DOM 页面（也可设 DUO_TRANSPORT=api|dom）
const TRANSPORT = (argv.includes('--dom') || argv.includes('--browser') || process.env.DUO_TRANSPORT === 'dom') ? 'dom' : 'api';
const API_MODE = TRANSPORT === 'api';
const AGENT_IO = argv.includes('--agent-io') || process.env.DUO_ANSWERER === 'agent';
const agentSession = AGENT_IO ? agentBridge.createSession() : null;
let agentQuestionId = 0;

const START = Date.now();
const LOG = [];
const log = (...a) => {
  const line = `[${new Date().toTimeString().slice(0, 8)}] ${a.join(' ')}`; // 本机时间，和 shots/ 文件时间对得上
  console.log(line);
  LOG.push(line);
};
const timeLeft = () => MAX_MIN * 60 * 1000 - (Date.now() - START);


// 看门狗：某一步卡住就放弃这一步，别让整轮无声挂死
function guard(promise, ms, fallback) {
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
  ]);
}

function saveLog(extra) {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const f = path.join(SHOT_DIR, `run-${Date.now()}.log`);
  fs.writeFileSync(f, LOG.join('\n') + (extra ? `\n\n${extra}` : ''));
  return f;
}

function isLearnUrl(url) {
  if (/\/learn\b/.test(url)) return true;
  try {
    const u = new URL(url);
    return u.pathname === '/' && (u.origin === new URL(BASE).origin || /duolingo\.(com|cn)$/i.test(u.hostname));
  } catch {
    return false;
  }
}

// 每条结束路径都走这里：存日志，最后一行打印 RESULT——外部调用方/Agent 只认这一行和退出码判断结果
function finish(report, extra) {
  const f = saveLog(extra || JSON.stringify(report, null, 1));
  log('日志:', f);
  console.log('\nRESULT ' + JSON.stringify({ ...report, log: f }));
}

// ---------- 每日任务 ----------

async function readQuestsOnce(p) {
  return p.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('div, li, section, article')) {
      const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
      const m = t.match(/^(.{2,40}?)\s*(\d+)\s*\/\s*(\d+)\s*$/);
      if (m) out.push({ label: m[1].trim(), done: Number(m[2]), total: Number(m[3]) });
    }
    const seen = new Map();
    for (const q of out) {
      if (!/[\u4e00-\u9fa5a-zA-Z]/.test(q.label)) continue;
      if (/特别任务\s*\d+\s*天|完成\s*40\s*项特别任务|\d+\s*days?\s*left|Complete\s+\d+\s+quests/i.test(q.label)) continue;
      if (seen.has(q.label)) continue;
      seen.set(q.label, q);
    }
    return { url: location.href, quests: Array.from(seen.values()).slice(0, 8) };
  });
}

// 直接读当前学习页侧栏的每日特别任务，不跳页——跳页会丢掉未结算的课程
async function readQuestsFromPath(p) {
  return p.evaluate(() => {
    const t = document.body ? document.body.innerText : '';
    const hit = t.match(/每日特别任务|Daily Quests/i);
    const i = hit ? hit.index : -1;
    const seg = i >= 0 ? t.slice(i, i + 600) : t;
    const items = [];
    const re = /([^\n]+)\n\s*(\d+)\s*\/\s*(\d+)/g;
    let m;
    while ((m = re.exec(seg)) && items.length < 3) {
      const label = m[1].trim();
      if (!label || /^\d+\s*\/\s*\d+$/.test(label)) continue;
      if (/显示全部|特别任务|View all|Daily Quests/i.test(label)) continue;
      if (items.some((x) => x.label === label)) continue;
      items.push({ label, done: Number(m[2]), total: Number(m[3]) });
    }
    return { url: location.href, quests: items };
  });
}

// 把结算流程点到底：直到回到学习路径为止，中途不导航走
async function settle(p, maxSteps = 10) {
  for (let i = 0; i < maxSteps; i++) {
    if (isLearnUrl(p.url())) return true;
    const info = await p.evaluate(() => ({
      url: location.href,
      tail: (document.body ? document.body.innerText : '').replace(/\n{2,}/g, '\n').slice(-260),
      buttons: Array.from(document.querySelectorAll('button, a, [role="button"]'))
        .filter((b) => {
          const cs = getComputedStyle(b);
          const r = b.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) !== 0 && r.width > 0 && r.height > 0;
        })
        .map((b) => ((b.innerText || '').trim() || b.getAttribute('data-test') || '?').slice(0, 24))
        .slice(0, 10),
    }));
    log('   [结算]', info.url, '| 按钮:', JSON.stringify(info.buttons), '| 文本尾:', info.tail.replace(/\n/g, ' / ').slice(-120));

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
      const pri = [
        '[data-test="session-end-continue"]',
        '[data-test="legendary-session-end-continue"]',
        '[data-test="player-next"]',
        '[data-test="next-button"]',
      ];
      for (const s of pri) {
        const e = document.querySelector(s);
        if (e && isVisible(e)) { e.click(); return s; }
      }
      const b = Array.from(document.querySelectorAll('button, a, [role="button"]'))
        .filter((x) => isVisible(x))
        .find((x) => /^\s*(继续|下一个|完成|结束|领取|好的|CONTINUE|NEXT|DONE|CLAIM|OK)\s*$/i.test((x.innerText || '').trim()));
      if (b) { b.click(); return 'text:' + (b.innerText || '').trim(); }
      return null;
    });
    if (!clicked) return false;
    await p.waitForTimeout(2500);
  }
  return isLearnUrl(p.url());
}

// 任务页有时渲染慢，读不到就重试；读三次还空才算真失败
async function readQuests(p) {
  let last = { quests: [] };
  for (let i = 0; i < 3; i++) {
    await p.goto(`${BASE}/quests`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(3500 + i * 1500);
    await dismissCookies(p);
    last = await readQuestsOnce(p);
    if (last.quests.length >= 3) return last;
  }
  return last;
}

const allDone = (qs) => qs.length >= 3 && qs.every((q) => q.done >= q.total);

// ---------- 课程内推进 ----------


// 点「继续 / 下一个」（普通课程），优先 player-next，其次按文案找按钮。故事页走 lib/story.js。
// 「设下一个新的连胜目标！」这类里程碑页：先选一个目标，再点确认
async function pickStreakGoal(p) {
  const picked = await guard(
    p.evaluate(() => {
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
      const vis = (e) => e && !e.disabled && isVisible(e);
      const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(vis);
      const opt = btns.find((e) => /天连胜|day\s+streak/i.test(e.innerText || ''));
      if (!opt) return false;
      opt.click();
      return true;
    }),
    6000,
    false
  );
  if (!picked) return false;
  await p.waitForTimeout(900);
  const confirmed = await guard(
    p.evaluate(() => {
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
      const vis = (e) => e && !e.disabled && isVisible(e);
      const nextBtn = document.querySelector('[data-test="player-next"]');
      if (vis(nextBtn)) {
        nextBtn.click();
        return true;
      }
      const btns = Array.from(document.querySelectorAll('button, [role="button"]')).filter(vis);
      const go = btns.find((e) => /^\s*(我可以[!！]?|继续|确定|确认|完成|提交|稍后选择|稍后再说|跳过|Commit to my goal|Commit|Continue|I can do it[!！]?|Let's go[!！]?|Not now|Maybe later|Skip|No thanks)\s*$/i.test((e.innerText || '').trim()));
      if (!go) return false;
      go.click();
      return true;
    }),
    6000,
    false
  );
  if (!confirmed) return false;
  await p.waitForTimeout(1200);
  return true;
}

async function clickContinue(p) {
  const box = await guard(
    p.evaluate(() => {
      const c = document.querySelector('[data-test="player-next"]');
      if (!c || c.disabled) return null;
      const r = c.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }),
    5000,
    null
  );
  if (box) {
    const ok = await guard(p.mouse.click(box.x, box.y).then(() => true), 5000, false);
    if (ok) return true;
  }
  const ok = await guard(p.locator(SEL.next).first().click({ timeout: 2500 }).then(() => true), 4000, false);
  if (ok) return true;
  return guard(
    p.evaluate(() => {
      const b = Array.from(document.querySelectorAll('button, a, [role="button"]'))
        .filter((x) => {
          const cs = getComputedStyle(x);
          const r = x.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) !== 0 && r.width > 0 && r.height > 0;
        })
        .find((x) => /^\s*(继续|下一个|CONTINUE|NEXT)\s*$/i.test((x.innerText || '').trim()));
      if (!b) return false;
      b.click();
      return true;
    }),
    4000,
    false
  );
}

// 存当前题目的 DOM：data-test、隐藏元素、输入框类型截图里都看不到，认不出的题型要靠它定位。
// 同时存 snapNode 快照（.tree.json）：可见性要在真实页面的 CSS 下算，离线没法补，拿它直接做测试夹具
async function saveChallengeHtml(p, file) {
  const html = await p.evaluate(() => (document.querySelector('[data-test^="challenge challenge-"]') || document.body).outerHTML).catch(() => null);
  if (html) fs.writeFileSync(`${SHOT_DIR}/${file}`, html);
  const tree = await p.evaluate(`(${dom.snapNode})(document.querySelector('[data-test^="challenge challenge-"]'))`).catch(() => null);
  if (tree) fs.writeFileSync(`${SHOT_DIR}/${file.replace(/\.html$/, '.tree.json')}`, JSON.stringify(tree));
}

// 等这一题被换掉。
// 关键：URL 还在 /lesson 就说明单元没结束——中间的「挑战题」提示、过渡页都不算结束，
// 只有真正离开 /lesson 才算。之前把过渡提示当成结束，单元就这么被丢掉了。
async function waitAdvance(p, nonce, ms = 45000) {
  const t0 = Date.now();
  let clicks = 0;
  let polls = 0;
  while (Date.now() - t0 < ms) {
    // 规则：等下一题时空档里冒出来的弹窗 / 广告 / 卡片随手关掉
    if (polls++ % 3 === 2 && (await dismissOverlays(p))) await p.waitForTimeout(400);
    const st = await dom.advanceState(p, nonce);
    if (!st.inLesson) return 'ended';
    // 这一题没了就交回主循环：下一题，或没有题目容器的页面（课程末尾的「传奇挑战」邀请等），后者由主循环的无题目页处理点「继续」
    if (!st.sameChallenge) return 'next';
    if (st.nextLabel && /继续|下一个|CONTINUE|NEXT/i.test(st.nextLabel) && clicks < 8) {
      await clickContinue(p);
      clicks += 1;
      await p.waitForTimeout(1500);
      continue;
    }
    await p.waitForTimeout(700);
  }
  return 'timeout';
}

// 进课后先认清是普通课程还是小故事：两者 DOM 完全不同，各走各的
async function activityKind(p, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const k = await p.evaluate(() => {
      if (document.querySelector('[data-test^="challenge challenge-"]')) return 'lesson';
      if (document.querySelector('[data-test="stories-player-continue"], [data-test="close-button-stories"]')) return 'story';
      return null;
    }).catch(() => null);
    if (k) return k;
    await p.waitForTimeout(500);
  }
  return 'lesson'; // 没认出来按普通课程处理：它能处理无题目的过渡页
}

function toQuestion(s) {
  const q = {
    kind: s.type,
    header: s.header || undefined,
    sentence: s.sentence || undefined,
    blank: s.hasInlineBlank || undefined,
    blankCount: s.blankCount,
    remainingBlankCount: s.remainingBlankCount,
    tapBlanks: (s.tapBlanks || []).length ? s.tapBlanks : undefined,
  };
  if (s.bank && s.bank.length) {
    q.tokens = s.bank.filter((b) => !b.disabled).map((b) => b.text);
    q.bankState = s.bank.map((b) => `${b.text}:${b.disabled ? 'used' : 'available'}`);
  }
  if (s.choices && s.choices.length) q.choices = s.choices.map((c) => c.text).filter(Boolean);
  if (!s.skip.length) q.noSkip = true; // 阅读理解等题页面上没有「跳过」
  if (s.type === 'match') q.pairTokens = (s.pairTokens || []).filter((t) => !t.disabled).map((t) => t.text);
  if (s.hasFreeInput && !(s.bank && s.bank.length)) q.freeInput = true;
  return q;
}

// ---------- 主流程 ----------

process.on('unhandledRejection', (e) => {
  log('未处理的异步异常:', String((e && e.message) || e).slice(0, 300));
});
process.on('uncaughtException', (e) => {
  log('未捕获异常:', String((e && e.message) || e).slice(0, 300));
});

(async () => {
  const ctx = await launch({ headless: !HEADED });
  const p = page(ctx);
  let report = {};
  let exitCode = 0;

  try {
    if (!(await isLoggedIn(p))) {
      const loginUrl = `${BASE}/login`;
      log(`未登录：请先打开登录链接 ${loginUrl} 登录（或运行 node login.js 完成一次登录，登录态保存在 .profile/）`);
      report = { ok: false, error: 'not-logged-in', loginUrl };
      exitCode = exitCodeForReport(report);
      finish({ ...report, exitCode });
      return;
    }
    if (AGENT_IO) log('=== AGENT mode: file-based answers enabled ===');
    log('登录态 OK');

    const before = await readQuests(p);
    log('初始任务:', JSON.stringify(before.quests));
    report.before = before.quests;

    if (allDone(before.quests) && !FORCE_ACTIVITIES) {
      log('三项已全部完成，不开额外课程（未指定 --force-activities）');
      report = { ...report, ok: true, activities: 0, note: 'already-complete' };
      exitCode = exitCodeForReport(report);
      finish({ ...report, exitCode });
      return;
    }
    if (allDone(before.quests) && FORCE_ACTIVITIES) {
      log(`稳定性测试模式：日常任务已完成，按要求继续跑最多 ${MAX_ACT} 项活动`);
    }

    // --api：从浏览器 context 拿 .com 的 cookie，活动本身全走 HTTP 协议（任务页仍用浏览器读，任务状态没有对应 API）
    let api = null;
    if (API_MODE) {
      const apiLib = require('./lib/api');
      const cs = await ctx.cookies('https://www.duolingo.com');
      const cookieHeader = cs.map((c) => `${c.name}=${c.value}`).join('; ');
      const jwt = (cs.find((c) => c.name === 'jwt_token') || {}).value;
      api = jwt ? apiLib.createDriver({ cookieHeader, jwt, log }) : null;
      if (!api || !(await api.checkLogin())) {
        const loginUrl = `${BASE}/login`;
        log(`未登录：请先打开登录链接 ${loginUrl} 登录（或运行 node login.js 完成一次登录，登录态保存在 .profile/）`);
        report = { ok: false, error: 'not-logged-in', loginUrl };
        exitCode = exitCodeForReport(report);
        finish({ ...report, exitCode });
        return;
      }
      log(`=== API 模式（纯 HTTP 请求）：user ${api.userId}`);
    }

    let activities = 0;
    let preserveCurrentPage = false;
    let questions = 0;
    let right = 0;
    let wrong = 0;
    const fails = new Map(); // 题目指纹 → 本轮没答对的次数；第 2 次就停，防止跳过/答错的题来回空转

    while (activities < MAX_ACT && timeLeft() > 6 * 60 * 1000) {
      if (API_MODE) {
        const r = await api.runOne();
        if (!r.ok) {
          log('API 活动失败:', r.reason);
          report.apiFailure = r;
          break;
        }
        activities += 1;
        const n = r.questions || 0;
        questions += n;
        right += n; // 答案取自开课响应，提交的每题都是 correct
        log(`=== 活动 ${activities} 结束（API ${r.kind}，${n} 题，+${r.xpGain ?? '?'} 经验）`);
        const mid = await readQuests(p);
        log('中间任务:', JSON.stringify(mid.quests));
        report.mid = mid.quests;
        if (allDone(mid.quests) && !FORCE_ACTIVITIES) { log('三项已达成'); break; }
        if (allDone(mid.quests) && FORCE_ACTIVITIES) log('日常任务已达成；稳定性测试模式继续下一项活动');
        continue;
      }
      await gotoPath(p);
      await dismissCookies(p);

      const entered = await enterLesson(p, { log });
      if (!entered.ok) {
        const shot = `${SHOT_DIR}/enter-failed-${Date.now()}.png`;
        await p.screenshot({ path: shot }).catch(() => {});
        report.enterFailed = { ...entered, shot };
        log('进不了课程:', JSON.stringify(entered), '截图:', shot);
        break;
      }
      activities += 1;
      log(`=== 活动 ${activities} 开始 ${entered.entry}${entered.chest ? '（先打开了路径上的宝箱）' : ''}${entered.radioDeferred ? '（越过了电台节点）' : ''}`);

      const kind = await activityKind(p);
      let stopRoundForStuckQuestion = false;
      let unsafeActivityStop = false;
      if (kind === 'story') {
        const answerQuestion = AGENT_IO
          ? (q) => agentBridge.ask(agentSession, q, ++agentQuestionId, { log, cacheDecision: solver.cacheDecision })
          : solve;
        const r = await runStory(p, { solve: answerQuestion, log, maxMs: Math.max(60 * 1000, timeLeft() - 60 * 1000) });
        questions += r.answered;
        wrong += r.wrongPicks;
        log(`=== 故事 ${r.ok ? '完成' : '未完成'}：${r.reason}（步数 ${r.steps}，旁白 ${r.lines} 句，答题 ${r.answered} 次，其中选错 ${r.wrongPicks} 次）`);
        if (!r.ok) {
          // 卡在认不出的状态：留现场证据后整轮停下。不点退出、不跳去开新课——那只会把同一个故事再进一遍
          await p.screenshot({ path: `${SHOT_DIR}/story-stuck-${Date.now()}.png` }).catch(() => {});
          log('   故事现场:', JSON.stringify(r.last).slice(0, 1500));
          report.storyStuck = r.reason;
          preserveCurrentPage = true;
          stopRoundForStuckQuestion = true;
          report.stopUrl = p.url();
          log('   故事卡住，停止整轮');
          break;
        }
      }

      let stuck = 0;
      let idle = 0;
      let errors = 0;
      let listenQuitAttempts = 0;
      while (kind === 'lesson' && timeLeft() > 90 * 1000) {
        try {
        let s = await guard(dom.lesson(p), 15000, { present: false, url: 'timeout' });
        if (!s.present) {
          // 规则：页面弹窗 / 广告 / 卡片直接关掉，再重新读页面
          if (await dismissOverlays(p)) { log('   关闭弹窗/广告'); await p.waitForTimeout(800); continue; }
          // 没有题目容器：过渡提示（如「要不要玩点刺激的？」）或课程结束页，点继续往下走；
          // 只有离开 /lesson 才算这一课结束，中间提示不算
          if (!/\/lesson/.test(p.url())) { log('已离开课程，活动结束'); break; }
          // 听音配对这类题要真听音频，脚本做不了：尝试退出这一课（最多 2 次），退不出立刻停手留现场
          const listenOnly = /选择配对|听音配对|Listen and match/i.test(String(s.bodyText || ''));
          if (listenOnly) {
            listenQuitAttempts += 1;
            log(`   听音配对题（要听音频），尝试退出这一课（${listenQuitAttempts}/2）`);
            await p.evaluate(() => {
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
              const selectors = [
                '[data-test="quit-button"]',
                '[data-test="player-quit"]',
                '[aria-label="退出"]',
                '[aria-label="Quit"]',
                '[aria-label="关闭"]',
                '[aria-label="Close"]',
              ];
              const isVis = (e) => !!e && !e.disabled && isVisible(e);
              for (const sel of selectors) {
                const hit = Array.from(document.querySelectorAll(sel)).find(isVis);
                if (hit) { hit.click(); return sel; }
              }
              return null;
            }).catch(() => {});
            await p.waitForTimeout(2000);
            await p.evaluate(() => {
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
              const confirm = document.querySelector('[data-test="quit-button-confirm"]');
              if (confirm && !confirm.disabled && isVisible(confirm)) { confirm.click(); return; }
              const t = Array.from(document.querySelectorAll('button, [role="button"]')).find(
                (e) => !e.disabled && isVisible(e) && /^\s*(退出|确定|继续退出|End session|Quit|Leave|Yes)\s*$/i.test((e.innerText || '').trim())
              );
              if (t) t.click();
            }).catch(() => {});
            await p.waitForTimeout(1500);
            if (!/\/lesson/.test(p.url())) { log('已离开课程，活动结束'); break; }
            if (shouldStopAfterListenQuit(listenQuitAttempts, p.url())) {
              log('   听音配对连续 2 次未能退出课程，停止本轮并保留现场');
              report.stuckQuestion = { question: questions, type: 'listenOnly', reason: 'listen-quit-failed', attempts: listenQuitAttempts };
              unsafeActivityStop = true;
              preserveCurrentPage = true;
              break;
            }
            continue;
          }
          idle += 1;
          if (idle > 8) { log('连续 8 次没有题目也推进不了，停止本轮并保留现场'); unsafeActivityStop = true; preserveCurrentPage = true; break; }
          if (await pickStreakGoal(p)) {
            log('   连胜目标页：已选目标并确认');
            idle = 0;
            continue;
          }
          const ok = await clickContinue(p);
          log(`   无题目页（${idle}）点继续 ${ok ? 'ok' : '没找到按钮'} | ${String(s.bodyText || '').replace(/\s+/g, ' ').slice(-80)}`);
          await p.waitForTimeout(1800);
          continue;
        }
        idle = 0;

        const nonce = `q${Date.now()}`;
        await dom.markChallenge(p, nonce);
        questions += 1;

        // 规则：听力/口语直接跳过（不调用模型）
        if (shouldSkipQuestion(s)) {
          log(`#${questions} ${s.type} → 跳过`);
          await p.locator(SEL.skip).first().click().catch(() => {});
          const adv0 = await waitAdvance(p, nonce);
          if (adv0 === 'ended') break;
          continue;
        }

        const q = toQuestion(s);
        if (process.env.DUO_VERBOSE) log(`   Q ${JSON.stringify(q)}`);
        const d = AGENT_IO
          ? await agentBridge.ask(agentSession, q, ++agentQuestionId, { log, cacheDecision: solver.cacheDecision })
          : await solve(q);
        log(`#${questions} ${s.type} | ${d.action}${d.cached ? '(cache)' : ''}${d.netRetries ? `（接口重试 ${d.netRetries} 次）` : ''} ${JSON.stringify(d).slice(0, 160)}`);

        if (d.error) {
          log('   模型接口不可用，停止本轮并保留现场');
          report.stuckQuestion = { question: questions, type: s.type, reason: d.reason };
          unsafeActivityStop = true;
          preserveCurrentPage = true;
          break;
        }

        if (d.action === 'fail' || (d.action === 'skip' && !s.skip.length)) {
          log('   模型给不出合法答案，页面也没有跳过按钮，停止本轮并保留现场');
          report.stuckQuestion = { question: questions, type: s.type, reason: d.reason };
          unsafeActivityStop = true;
          preserveCurrentPage = true;
          break;
        }

        let sub;
        if (d.action === 'skip') {
          // 模型答不了：点「跳过」让页面亮出正确答案（算答错，这题会排到课程后面再出一次），记下后带着答案重答
          log('   模型无法作答，点跳过查看正确答案');
          await saveChallengeHtml(p, `skip-${s.type}-${Date.now()}.html`);
          sub = await p.locator(SEL.skip).first().click({ timeout: 5000 }).then(() => 'skip', () => null);
        } else {
          const r = await apply(p, d, { type: s.type, tapBlanks: s.tapBlanks });
          log(`   apply ${r.ok ? 'ok' : 'FAIL'} ${r.log}`);
          if (!r.ok) {
            log('   作答未安全落地，停止本轮并保留当前课程现场');
            report.stuckQuestion = { question: questions, type: s.type, reason: r.log };
            unsafeActivityStop = true;
            preserveCurrentPage = true;
            break;
          }
          if ((s.tapBlanks || []).length && d.action === 'order' && (s.remainingBlankCount || 0) > 1) {
            const required = s.remainingBlankCount;
            const actual = Array.isArray(d.picks) ? d.picks.length : 0;
            if (actual !== required) {
              log(`   多空答案数量错误：需要 ${required} 项，模型给了 ${actual} 项；停止并保留现场`);
              report.stuckQuestion = { question: questions, type: s.type, reason: 'multi-blank-pick-count-mismatch', required, actual };
              unsafeActivityStop = true;
              preserveCurrentPage = true;
              break;
            }
          }
          await p.waitForTimeout(500);
          sub = await submit(p);
        }

        await p.waitForTimeout(900);
        const fb = await dom.feedback(p);
        if (fb.verdict === 'wrong') wrong += 1;
        else if (fb.verdict === 'correct') right += 1;
        if (d.action === 'skip' || fb.verdict === 'wrong') {
          learn(q, fb.answer);
          const qid = hintKey(q);
          const n = (fails.get(qid) || 0) + 1;
          fails.set(qid, n);
          log(`   ⚠ ${d.action === 'skip' ? '已跳过' : '答错'}（本题第 ${n} 次），正确答案：${fb.answer || '没读到'} | ${fb.tail}`);
          if (n >= 2) {
            log('   同一题本轮第 2 次没答对，停止并保留现场');
            report.stuckQuestion = { question: questions, type: s.type, reason: 'failed-twice', answer: fb.answer };
            unsafeActivityStop = true;
            preserveCurrentPage = true;
            break;
          }
        }
        const adv = await waitAdvance(p, nonce);
        log(`   submit → ${sub || 'none'} / ${fb.verdict} / advance → ${adv}`);
        if (adv === 'ended') { log('已离开课程，活动结束'); break; }
        if (adv === 'timeout') {
          invalidate(q);
          stuck += 1;
          await p.screenshot({ path: `${SHOT_DIR}/stuck-${Date.now()}.png` }).catch(() => {});
          await p.waitForTimeout(1500);
          if (shouldStopAfterTimeout(stuck)) {
            log('题目提交/推进超时，保留当前课程现场并停止本轮');
            report.stuckQuestion = { question: questions, type: s.type, attempts: stuck };
            unsafeActivityStop = true;
            preserveCurrentPage = true;
            break;
          }
        } else {
          stuck = 0;
        }
        } catch (e) {
          errors += 1;
          log(`   单步异常（${errors}/3）:`, String(e.message || e).slice(0, 200));
          if (errors >= 3) {
            log('   本活动异常过多，停止本轮并保留现场');
            report.stuckQuestion = { question: questions, reason: 'too-many-errors', error: String(e.message || e).slice(0, 200) };
            unsafeActivityStop = true;
            preserveCurrentPage = true;
            break;
          }
          await p.waitForTimeout(1500);
        }
      }

      log(`=== 活动 ${activities} 结束（累计题数 ${questions}）`);
      if (unsafeActivityStop) {
        report.stopUrl = p.url();
        log('   停在课程里，停止整轮，不执行结算/导航');
        break;
      }
      // 结算点到底，回到学习路径才算这个单元真的完成
      const settled = await settle(p);
      log(`   结算${settled ? '完成' : '未确认'}，当前 ${p.url()}`);
      if (shouldStopAfterSettle(settled)) {
        preserveCurrentPage = true;
        await p.screenshot({ path: `${SHOT_DIR}/unsettled-${Date.now()}.png` }).catch(() => {});
        report.stopUrl = p.url();
        log('   结算没点完，停止整轮');
        report.unsettledActivity = activities;
        break;
      }

      // 只在学习页侧栏复核，不跳任务页
      {
        const mid = await readQuestsFromPath(p);
        log('中间任务:', JSON.stringify(mid.quests));
        report.mid = mid.quests;
        if (allDone(mid.quests) && !FORCE_ACTIVITIES) { log('三项已达成'); break; }
        if (allDone(mid.quests) && FORCE_ACTIVITIES) log('日常任务已达成；稳定性测试模式继续下一项活动');
      }
    }

    let after = { quests: [] };
    if (!preserveCurrentPage) {
      after = await readQuests(p);
      log('最终任务:', JSON.stringify(after.quests));
    } else {
      const t = Date.now();
      await p.screenshot({ path: `${SHOT_DIR}/stuck-round-${t}.png`, fullPage: true }).catch(() => {});
      await saveChallengeHtml(p, `stuck-round-${t}.html`);
      log(`停在课程里，跳过最终任务复核；现场截图和页面结构已存 shots/stuck-round-${t}.*（浏览器随后关闭）`);
    }
    report = {
      ...report,
      transport: API_MODE ? 'api' : 'browser',
      ok: allDone(after.quests),
      activities,
      questions,
      right,
      wrong,
      after: after.quests,
      elapsedMin: ((Date.now() - START) / 60000).toFixed(1),
    };
    exitCode = exitCodeForReport(report);
    finish({ ...report, exitCode });
  } catch (e) {
    log('异常:', e.message);
    report = { ...report, ok: false, error: e.message };
    exitCode = exitCodeForReport(report, true);
    finish({ ...report, exitCode }, String(e.stack || e));
  } finally {
    await ctx.close().catch(() => {});
    if (agentSession) {
      agentBridge.atomicJson(path.join(agentSession.dir, 'result.json'), { report: { ...report, exitCode }, exitCode });
      agentBridge.clearPointer(agentSession);
    }
    if (exitCode !== 0) process.exit(exitCode);
  }
})();
