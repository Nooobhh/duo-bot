// 从真实页面抽取题目结构。全部基于多邻国当前实际 DOM：
//   - 题目容器: [data-test="challenge challenge-<type>"]
//   - 题头:     [data-test="challenge-header"]
//   - 词库:     [data-test="word-bank"]，条目 [data-test$="-challenge-tap-token"]
//   - 检查/继续: [data-test="player-next"]
// 不猜、不补全：读不到就返回空，让上层停下。

const txt = (el) => (el ? (el.innerText || '').replace(/\s+/g, ' ').trim() : null);

async function pageKind(p) {
  const url = p.url();
  if (/\/lesson/.test(url)) return 'lesson';
  if (/\/quests/.test(url)) return 'quests';
  if (/\/(learn)?\/?$/.test(url) || /\/learn/.test(url)) return 'learn';
  if (/\/login|\/register/.test(url)) return 'login';
  return 'other';
}

// 页面里跑（经 lesson() 以源码注入）：把节点序列化成纯数据，不做判断；必须自包含，不引用外部变量。
// 词块另记「看得见的文字」shown：空位里那些同尺寸占位副本 innerText 为空，被填进空位的那个才有字。
function snapNode(n) {
  if (n.nodeType === 3) return n.nodeValue;
  if (n.nodeType !== 1) return '';
  const o = { tag: n.tagName.toLowerCase() };
  const dt = n.getAttribute('data-test');
  if (dt) o.dt = dt;
  if (n.getAttribute('aria-disabled') === 'true') o.off = true;
  if (o.tag === 'input') o.type = n.getAttribute('type');
  if (dt && /-challenge-tap-token$/.test(dt)) o.shown = (n.innerText || '').replace(/\s+/g, ' ').trim();
  const kids = Array.from(n.childNodes, snapNode).filter((k) => k !== '');
  if (kids.length) o.kids = kids;
  return o;
}

// 页面里跑：读题目容器外围的信息，题干结构交给 snap 序列化，回到 Node 侧由 parseChallenge 解析。
function readLessonPage(snap) {
  const text = (el) => (el ? (el.innerText || '').replace(/\s+/g, ' ').trim() : null);
  const c = document.querySelector('[data-test^="challenge challenge-"]');
  if (!c) {
    return {
      present: false,
      url: location.href,
      dataTests: [...new Set(Array.from(document.querySelectorAll('[data-test]')).map((x) => x.getAttribute('data-test')))],
      bodyText: (document.body ? document.body.innerText : '').slice(0, 800),
    };
  }

  // 词库（可点的词块，按出现顺序）。文字取 textContent：用掉的词块也要认得出是哪个
  const bank = Array.from(document.querySelectorAll('[data-test="word-bank"] [data-test$="-challenge-tap-token"]'))
    .map((el) => ({
      text: ((el.querySelector('[data-test="challenge-tap-token-text"]') || el).textContent || '').replace(/\s+/g, ' ').trim(),
      dt: el.getAttribute('data-test'),
      disabled: el.getAttribute('aria-disabled') === 'true',
    }))
    .filter((x) => x.text);

  // 选择题
  const choices = Array.from(document.querySelectorAll('[data-test="challenge-choice"]')).map((el) => ({
    text: text(el),
    disabled: el.getAttribute('aria-disabled') === 'true',
  }));

  // 配对题
  const pairs = Array.from(document.querySelectorAll('[data-test$="-challenge-tap-token"]')).filter((el) =>
    /match|pair/i.test(el.getAttribute('data-test') || '')
  );

  return {
    present: true,
    url: location.href,
    type: c.getAttribute('data-test').replace('challenge challenge-', ''),
    header: text(document.querySelector('[data-test="challenge-header"]')),
    bank,
    choices,
    hasFreeInput: Array.from(document.querySelectorAll('textarea')).some((t) => !c.contains(t)),
    pairsCount: pairs.length,
    nextLabel: text(document.querySelector('[data-test="player-next"]')),
    quit: !!document.querySelector('[data-test="quit-button"]'),
    skip: Array.from(document.querySelectorAll('[data-test="player-skip"], [data-test="challenge-skip"]')).map(
      (e) => text(e)
    ),
    audioButtons: Array.from(document.querySelectorAll('[data-test="player-audio-button"], audio')).length,
    tree: snap(c),
  };
}

async function lesson(p) {
  // 以源码字符串注入，snapNode 才能同时在 Node 里被离线测试
  const s = await p.evaluate(`(${readLessonPage})(${snapNode})`);
  if (!s.present) return s;
  const { tree, ...rest } = s;
  return { ...rest, ...parseChallenge(tree, rest.type) };
}

// ---------- 题干解析（纯函数，Node 侧，离线可测） ----------
//
// tapComplete 的空位（证据：shots/lesson.html 单空实录；多空见 2026-12-01 run 日志的按钮清单）：
//   空位是句子里的一个元素，里面放着词库全部词块的同尺寸副本（同样的 -challenge-tap-token 按钮），
//   平时都隐藏（innerText 为空）；点词库后，被选词块在第一个空位里的那个副本变可见。
//   多词词块（如 "where does"）是一个按钮，data-test 只取了末词（does-challenge-tap-token），所以不能靠 data-test 认字。
// 识别：词库外的每个词块往上找，直到再往上就会带进别的文字（句子里的词、空格）为止，那个元素就是一个空位。
const TAP_BLANK_TYPES = new Set(['tapComplete']);
const DROP = new Set(['word-bank', 'challenge-header', 'challenge-choice']);
const isTap = (n) => typeof n === 'object' && /-challenge-tap-token$/.test(n.dt || '');
const isInput = (n) => n.tag === 'textarea' || (n.tag === 'input' && n.type === 'text');
const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const textOf = (n) => (typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));
const kidsOf = (n) => (typeof n === 'string' ? [] : n.kids || []);
const some = (n, f) => typeof n === 'object' && (f(n) || kidsOf(n).some((k) => some(k, f)));
function tapsIn(n) {
  if (typeof n === 'string') return [];
  return isTap(n) ? [n] : kidsOf(n).flatMap(tapsIn);
}
// 只装着词块、没有别的字（连空格都没有）的元素
const onlyTokens = (n) =>
  !some(n, (x) => x.dt === 'word-bank' || isInput(x)) && textOf(n) === tapsIn(n).map(textOf).join('');

function blankRoots(tree) {
  const found = [];
  const visit = (n, path) => {
    if (typeof n === 'string' || n.dt === 'word-bank') return;
    if (isTap(n)) {
      let root = n;
      for (let i = path.length - 1; i >= 1 && onlyTokens(path[i]); i--) root = path[i];
      if (!found.includes(root)) found.push(root);
      return;
    }
    path.push(n);
    kidsOf(n).forEach((k) => visit(k, path));
    path.pop();
  };
  visit(tree, []);
  return found;
}

// 句子：按顺序拼出题干文字，空位（输入框、tapComplete 空位）换成 ___，词库/题头/选项/按钮不算
function parseChallenge(tree, type) {
  const roots = TAP_BLANK_TYPES.has(type) ? blankRoots(tree) : [];
  const tapBlanks = roots.map((r) => ({
    filled: squash(tapsIn(r).map((t) => t.shown).filter(Boolean).join(' ')),
    options: tapsIn(r).map((t) => squash(textOf(t))),
  }));
  const out = [];
  const emit = (n) => {
    if (typeof n === 'string') return void out.push(n);
    const rootIndex = roots.indexOf(n);
    if (rootIndex >= 0) return void out.push(tapBlanks[rootIndex].filled || ' ___ ');
    if (isInput(n)) return void out.push(' ___ ');
    if (n.tag === 'button' || isTap(n) || DROP.has(n.dt)) return;
    kidsOf(n).forEach(emit);
  };
  emit(tree);
  const sentence = squash(out.join(''));
  const remainingBlankCount = tapBlanks.filter((b) => !b.filled).length;
  return {
    sentence,
    blankCount: TAP_BLANK_TYPES.has(type) ? remainingBlankCount : (sentence.match(/___/g) || []).length,
    totalBlankCount: tapBlanks.length || (sentence.match(/___/g) || []).length,
    remainingBlankCount,
    hasInlineBlank: some(tree, isInput),
    // 每个空位：filled = 已经填进去、看得见的词块文字；options = 空位里的副本（即可填的词块）
    tapBlanks,
  };
}

// 给当前题目打个标记。之后用「标记是否还在」判断这一题是否已经被换掉，
// 不靠题面文字比对——作答后题面会被填上答案，文字比对会把反馈态误判成新题。
async function markChallenge(p, nonce) {
  return p.evaluate((n) => {
    const c = document.querySelector('[data-test^="challenge challenge-"]');
    if (!c) return false;
    c.setAttribute('data-duo-run', n);
    return true;
  }, nonce);
}

async function advanceState(p, nonce) {
  return p.evaluate((n) => {
    const nextBtn = document.querySelector('[data-test="player-next"]');
    return {
      sameChallenge: !!document.querySelector(`[data-duo-run="${n}"]`),
      nextLabel: nextBtn ? (nextBtn.innerText || '').replace(/\s+/g, ' ').trim() : null,
      inLesson: /\/lesson/.test(location.pathname),
      hasChallenge: !!document.querySelector('[data-test^="challenge challenge-"]'),
    };
  }, nonce);
}

// 提交后的反馈：多邻国答对显示「正确/答对了」，答错会列出「正确答案」。
async function feedback(p) {
  return p.evaluate(() => {
    const t = document.body ? document.body.innerText : '';
    const verdict = /正确答案|正确顺序|正确句|正确答案是/.test(t)
      ? 'wrong'
      : /(^|\n)\s*(正确|答对了|太棒了)/.test(t)
        ? 'correct'
        : 'unknown';
    // 把提交后那一小段可见文字留下来，便于事后核对
    const tail = t.replace(/\n{2,}/g, '\n').split('\n').filter(Boolean).slice(-12).join(' / ');
    return { verdict, tail: tail.slice(0, 300) };
  });
}

// 小故事（Stories）页快照，状态归类和页面事实见 lib/story.js。
// 「被锁」= 已作答/已排除：选择题选错后按钮 pointer-events:none（✗ 是 CSS 伪元素，按钮里的 SVG 不变），
// 词块被接受或点错后 aria-disabled="true"。
async function storyState(p) {
  return p.evaluate(() => {
    const t = (el) => (el ? (el.innerText || '').replace(/\s+/g, ' ').trim() : '');
    const locked = (el) =>
      el.disabled || el.getAttribute('aria-disabled') === 'true' || getComputedStyle(el).pointerEvents === 'none';
    const cont = document.querySelector('[data-test="stories-player-continue"]');
    const done = document.querySelector('[data-test="stories-player-done"]');
    const choices = Array.from(document.querySelectorAll('[data-test="stories-choice"]')).map((el) => ({
      text: t(el.closest('li')) || t(el.parentElement),
      locked: locked(el),
    }));
    const tokens = Array.from(document.querySelectorAll('button[data-test*="challenge-tap-token"]')).map((el) => ({
      text: t(el),
      locked: locked(el),
      inBank: !!el.closest('[data-test="word-bank"]'),
    }));
    // 题面：当前题目所在的最外层 stories-element
    let box = document.querySelector('[data-test="stories-choice"], button[data-test*="challenge-tap-token"]');
    box = box && box.closest('[data-test="stories-element"]');
    while (box && box.parentElement && box.parentElement.closest('[data-test="stories-element"]')) {
      box = box.parentElement.closest('[data-test="stories-element"]');
    }
    const body = document.body ? document.body.innerText : '';
    const lines = body.split('\n').map((x) => x.trim()).filter((x) => x && x !== t(cont));
    const shown = Array.from(document.querySelectorAll('[data-test="stories-element"]')).filter(
      (e) => e.offsetParent !== null && t(e)
    );
    return {
      inLesson: /\/lesson/.test(location.pathname),
      isStory: !!(cont || done || document.querySelector('[data-test="close-button-stories"]')),
      done: !!done && done.offsetParent !== null,
      cont: cont ? { disabled: cont.disabled } : null,
      choices,
      tokens,
      prompt: t(box),
      context: lines.join('\n').slice(-4000),
      lastLine: shown.length ? t(shown[shown.length - 1]) : '', // 最新出现的那一句，只用于日志
      // 用来核对「点了之后页面确实变了」
      sig: [location.pathname, body.length, cont ? cont.disabled : '-', done ? 'D' : '-',
        choices.map((c) => +c.locked).join(''), tokens.map((x) => +x.locked).join('')].join('|'),
    };
  });
}

module.exports = { pageKind, lesson, txt, markChallenge, advanceState, feedback, storyState, snapNode, parseChallenge };
