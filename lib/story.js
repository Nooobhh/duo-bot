// 小故事（Stories）状态机。故事页没有普通课程的 challenge 容器，单独处理。
//
// 页面事实（2026-12 headed 受控实测）：
//   - 每点一次「继续」[data-test="stories-player-continue"] 出一句旁白；播放期间按钮 disabled（约 2–7 秒），
//     播完自动 enabled。只有 enabled 时点击才推进——disabled 时点了没反应，这就是「点了有时不动」。
//   - 选择题 [data-test="stories-choice"]：选错后该按钮 pointer-events:none，✗ 是 CSS 伪元素画的，
//     按钮里的 SVG 不变；选对后「继续」立即 enabled（同时所有选项都被锁）。
//   - 词块题 button[data-test*="challenge-tap-token"]：
//       句中点词组（单选）：点错的被锁（aria-disabled="true"），点对的「继续」enabled；
//       重组句子（在 word-bank 里，按顺序点）：点对的被锁，点错的不变；全部点完「继续」enabled。
//   - 答完点「继续」后，这道题的选项/词块从 DOM 移除，所以页面上的选项永远只属于当前这道题。
//   - 读完最后一句出现结算页，按钮是 [data-test="stories-player-done"]，点它回到学习路径。
//
// 每个动作之后都在有限时间内核对状态确实变了；任何一步超时就以 stuck 结束并交回现场，不点退出。
const dom = require('./dom');

const CONT = '[data-test="stories-player-continue"]';
const DONE = '[data-test="stories-player-done"]';
const CHOICE = '[data-test="stories-choice"]';
const TOKEN = 'button[data-test*="challenge-tap-token"]';

const DEFAULT_LIMITS = {
  waitMs: 30000, // 等旁白播完 / 等页面出现可操作元素
  narratingWaitMs: 60000, // 网页卡住时的等待上限：继续按钮转圈 1 分钟还没解锁才算卡住
  verifyMs: 4000, // 点一下之后等它生效
  maxSteps: 400,
  maxNoEffect: 3, // 连续这么多次动作都没让页面变化，判定卡死
};

// 网页卡住（继续按钮一直转圈/disabled）：等满一分钟后 reload 一次；reload 后仍这样才中断。
function shouldReloadStuckStory(state, reloaded) {
  return state === 'narrating' && !reloaded;
}

// 纯函数：把页面快照归到一个状态
function classify(s) {
  if (!s) return 'unknown';
  if (!s.inLesson) return 'left';
  if (s.done) return 'finished';
  if (s.cont && !s.cont.disabled) return 'ready';
  if (s.choices.some((c) => !c.locked)) return 'choice';
  const open = s.tokens.filter((x) => !x.locked);
  if (open.length) return open.some((x) => x.inBank) ? 'arrange' : 'phrase';
  if (s.cont) return 'narrating';
  return 'unknown';
}

const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase();
// 点击失败（元素刚好被换掉/被锁）不抛出，按「没生效」处理，由连续无效次数兜底
const click = (loc) => loc.click({ timeout: 5000 }).then(() => true, () => false);

async function read(p) {
  try {
    return await dom.storyState(p);
  } catch {
    return null; // 导航途中执行上下文会被销毁，下一轮再读
  }
}

async function waitFor(p, pred, ms) {
  const t0 = Date.now();
  for (;;) {
    const s = await read(p);
    if (s && pred(s)) return s;
    if (Date.now() - t0 >= ms) return null;
    await p.waitForTimeout(250);
  }
}

// 选择题 / 句中点词组：一次点一个未被排除的项，按「继续是否解锁」判对错
async function answerOne(p, s, kind, { solve, log, sel, limits }) {
  const items = kind === 'choice' ? s.choices : s.tokens;
  const alive = items.map((x, i) => ({ ...x, i })).filter((x) => !x.locked);
  const d = await solve({ kind: kind === 'choice' ? 'storyChoice' : 'storyPhrase', question: s.prompt, context: s.context, choices: alive.map((x) => x.text) });
  const solved = d.action === 'pick' && alive[d.index];
  const target = solved || alive[0];
  log(`   [故事] ${kind === 'choice' ? '选择题' : '点词组'}「${s.prompt.slice(0, 80)}」可选 ${JSON.stringify(alive.map((x) => x.text))} → ${solved ? `解题选「${target.text}」${d.cached ? '(cache)' : ''}` : `解题无结果(${d.action})，按顺序试「${target.text}」`}`);

  if (!(await click(p.locator(sel).nth(target.i)))) return { effect: false, verdict: 'click-failed' };
  const after = await waitFor(
    p,
    (x) => classify(x) !== kind || (x.cont && !x.cont.disabled) || (kind === 'choice' ? x.choices : x.tokens)[target.i]?.locked,
    limits.verifyMs
  );
  if (!after) return { effect: false, verdict: 'no-effect' };
  // 被锁的那一刻「继续」可能还没刷新，稍等再判
  const settled = (after.cont && !after.cont.disabled) ? after : (await waitFor(p, (x) => x.cont && !x.cont.disabled, 600)) || (await read(p)) || after;
  const verdict = settled.cont && !settled.cont.disabled ? 'correct' : 'wrong';
  log(`   [故事]   → ${verdict === 'correct' ? '答对，继续已解锁' : `答错（「${target.text}」被划掉），排除后重选`}`);
  return { effect: true, verdict };
}

// 重组句子：按解题顺序逐个点；每点一个都核对它被接受（锁定），不被接受就换下一个未锁词块
async function arrange(p, s, { solve, log, limits }) {
  const open0 = s.tokens.filter((x) => x.inBank && !x.locked).map((x) => x.text);
  const d = await solve({ kind: 'storyArrange', question: s.prompt, context: s.context, tokens: open0 });
  const want = d.action === 'order' && Array.isArray(d.picks) ? d.picks.slice() : [];
  log(`   [故事] 重组句子 词块 ${JSON.stringify(open0)} → 解题顺序 ${JSON.stringify(want)}${d.cached ? '(cache)' : ''}`);
  const placed = [];
  let rejected = new Set();
  for (let n = 0; n < open0.length * open0.length + 2; n++) {
    const cur = await read(p);
    if (classify(cur) !== 'arrange') break;
    const cand = cur.tokens.map((x, i) => ({ ...x, i })).filter((x) => x.inBank && !x.locked && !rejected.has(x.i));
    if (!cand.length) return { effect: placed.length > 0, verdict: 'stuck', placed };
    const target = cand.find((x) => want.length && norm(x.text) === norm(want[0])) || cand[0];
    const ok = (await click(p.locator(TOKEN).nth(target.i))) &&
      (await waitFor(p, (x) => x.tokens[target.i]?.locked || classify(x) !== 'arrange', 1500));
    if (ok) {
      placed.push(target.text);
      const k = want.findIndex((w) => norm(w) === norm(target.text));
      if (k >= 0) want.splice(k, 1);
      rejected = new Set();
    } else {
      rejected.add(target.i);
      log(`   [故事]   「${target.text}」不是下一个词，换一个`);
    }
  }
  const end = await waitFor(p, (x) => x.cont && !x.cont.disabled, limits.verifyMs);
  log(`   [故事]   → 已放入 ${JSON.stringify(placed)}，继续${end ? '已解锁' : '未解锁'}`);
  return { effect: placed.length > 0, verdict: end ? 'correct' : 'incomplete', placed };
}

// 走完一个故事。返回 { ok, reason, steps, lines, answered, wrongPicks, last }
async function runStory(p, { solve, log, maxMs = 15 * 60 * 1000, limits: lim = {} }) {
  const limits = { ...DEFAULT_LIMITS, ...lim };
  const t0 = Date.now();
  const r = { ok: false, reason: '', steps: 0, lines: 0, answered: 0, wrongPicks: 0, last: null };
  let noEffect = 0;
  let clickedDone = false;
  let reloaded = false;
  const stuck = (reason, s) => ({ ...r, ok: false, reason, last: s && { state: classify(s), cont: s.cont, choices: s.choices, tokens: s.tokens, prompt: s.prompt, tail: s.context.slice(-300) } });

  while (r.steps < limits.maxSteps) {
    if (Date.now() - t0 > maxMs) return stuck('time-budget', await read(p));
    if (noEffect >= limits.maxNoEffect) return stuck('no-effect', await read(p));
    r.steps += 1;
    const s = await read(p);
    const st = classify(s);

    if (st === 'left') {
      if (clickedDone) { log('   [故事] 已离开课程页，故事结算完成'); return { ...r, ok: true, reason: 'finished' }; }
      return stuck('left-lesson-before-end', s);
    }

    if (st === 'finished') {
      log(`   [故事] 故事结束（共 ${r.lines} 句、答题 ${r.answered} 次），点结算按钮`);
      if (!(await click(p.locator(DONE).first()))) { noEffect += 1; continue; }
      clickedDone = true;
      const moved = await waitFor(p, (x) => x.sig !== s.sig, limits.verifyMs * 2);
      noEffect = moved ? 0 : noEffect + 1;
      continue;
    }

    if (st === 'ready') {
      const moved = (await click(p.locator(CONT))) && (await waitFor(p, (x) => x.sig !== s.sig, limits.verifyMs));
      if (!moved) { noEffect += 1; log(`   [故事] 点继续后页面没变化（${noEffect}/${limits.maxNoEffect}）`); continue; }
      noEffect = 0;
      r.lines += 1;
      log(`   [故事] 继续 #${r.lines} → ${moved.lastLine ? `「${moved.lastLine.slice(0, 90)}」` : classify(moved)}`);
      continue;
    }

    if (st === 'narrating' || st === 'unknown') {
      if (clickedDone && st === 'unknown') {
        // 故事自己的结算按钮已经点过，后面是通用的结算页（宝箱/连胜等），交给外层 settle
        return { ...r, ok: true, reason: 'end-screens' };
      }
      const t = Date.now();
      const waitMs = st === 'narrating' ? limits.narratingWaitMs : limits.waitMs;
      const next = await waitFor(p, (x) => classify(x) !== st, waitMs);
      if (!next) {
        // 网页卡住：继续按钮转圈超过 1 分钟还没解锁 → reload 一次再等；reload 后仍这样就中断
        if (shouldReloadStuckStory(st, reloaded)) {
          reloaded = true;
          r.reloaded = true;
          log(`   [故事] 转圈 ${Math.round(waitMs / 1000)}s 未解锁，reload 一次再等`);
          await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
          await p.waitForTimeout(4000);
          continue;
        }
        return stuck(st === 'narrating' ? 'continue-never-enabled' : 'no-story-controls', s);
      }
      if (Date.now() - t > 8000) log(`   [故事] 等了 ${((Date.now() - t) / 1000).toFixed(1)}s 才可操作`);
      continue;
    }

    if (st === 'choice' || st === 'phrase') {
      const a = await answerOne(p, s, st, { solve, log, limits, sel: st === 'choice' ? CHOICE : TOKEN });
      if (!a.effect) { noEffect += 1; log(`   [故事] 点选项后没有反应（${noEffect}/${limits.maxNoEffect}）`); continue; }
      noEffect = 0;
      r.answered += 1;
      if (a.verdict === 'wrong') r.wrongPicks += 1;
      continue;
    }

    if (st === 'arrange') {
      const a = await arrange(p, s, { solve, log, limits });
      if (a.verdict === 'stuck') return stuck('arrange-no-candidate', await read(p));
      if (!a.effect) { noEffect += 1; continue; }
      noEffect = 0;
      r.answered += 1;
      continue;
    }
  }
  return stuck('step-budget', await read(p));
}

module.exports = { runStory, classify, shouldReloadStuckStory, DEFAULT_LIMITS };
