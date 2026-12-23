// 纯 HTTP 协议路径（node run.js --api）：读学习路径 → 开课/故事 → 用响应里的答案结算。
// 不碰页面 DOM；登录态由调用方从浏览器 context 的 cookie 传入（token 是 www.duolingo.com 的 jwt_token）。
// 服务端按 User-Agent 返回不同的路径状态（不带浏览器 UA 会拿到另一套 path），所以请求头必须带 Chrome UA。

const BASE = 'https://www.duolingo.com';
const STORIES_BASE = 'https://stories.duolingo.com';
const TREE = '1a5422fce7f9cc05e96a406cbece8cbf';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';

// 与页面请求一致的开课参数（从真实流量里抄的）
const CHALLENGE_TYPES = ['assist', 'characterIntro', 'characterMatch', 'characterPuzzle', 'characterSelect', 'characterTrace', 'characterWrite', 'completeReverseTranslation', 'definition', 'dialogue', 'extendedMatch', 'extendedListenMatch', 'form', 'freeResponse', 'gapFill', 'judge', 'listen', 'listenComplete', 'listenMatch', 'match', 'name', 'listenComprehension', 'listenIsolation', 'listenSpeak', 'listenTap', 'mathChallengeBlob', 'orderTapComplete', 'partialListen', 'partialReverseTranslate', 'patternTapComplete', 'radioArrange', 'radioBinary', 'radioImageSelect', 'radioListenMatch', 'radioListenRecognize', 'radioSelect', 'readComprehension', 'reverseAssist', 'sameDifferent', 'select', 'selectPronunciation', 'selectTranscription', 'svgPuzzle', 'syllableTap', 'syllableListenTap', 'speak', 'tapCloze', 'tapClozeTable', 'tapComplete', 'tapCompleteTable', 'tapDescribe', 'translate', 'transliterate', 'transliterationAssist', 'typeCloze', 'typeClozeTable', 'typeComplete', 'typeCompleteTable', 'writeComprehension', 'star', 'normal', 'fictional_board', 'chessMatch', 'chessPvpMatch', 'chessMiniMatch', 'mathProductSelect', 'mathMatch', 'mathMultiSelect', 'mathPatternTable', 'mathTypeFill', 'mathIntegerNumberLineFill', 'mathEstimateNumberLine', 'mathExpressionBuild', 'mathFactorTree', 'mathFractionFill'];
const PATH_EXPERIMENTS = ['BACKEND_REACTIVATION_REVIEW_NODE_ANDROID', 'BACKEND_REACTIVATION_REVIEW_NODE_IOS', 'BACKEND_RESURRECTION_REVIEW_NODE_ANDROID', 'BACKEND_RESURRECTION_REVIEW_NODE_IOS'];

function decodeJwtSub(jwt) {
  try {
    const p = String(jwt || '').split('.')[1] || '';
    const json = Buffer.from(p.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (p.length % 4)) % 4), 'base64').toString('utf8');
    const sub = JSON.parse(json).sub;
    return sub == null ? '' : String(sub);
  } catch { return ''; }
}

// unit_test 节点的开课参数来自 sourceLevel（同一个关卡，带完整 metadata）
const metaOf = (node) => (node.state === 'unit_test' && node.sourceLevel) ? node.sourceLevel : node;

// 路径上 active 的 node：优先可开的 skill/unit_review/practice/story；否则找第一个可跳的 unit_test skill。
// 宝箱（chest）和电台（duo_radio）不等——跳过它们也能开后面的关卡。
function pickNode(nodes) {
  const active = (nodes || []).filter((n) => n && n.state === 'active');
  return active.find((n) => ['skill', 'unit_review', 'practice', 'story'].includes(n.type))
    || (nodes || []).find((n) => n && n.state === 'unit_test' && n.type === 'skill')
    || null;
}

// POST /2023-05-23/sessions 的请求体：公共字段 + 各类型自己的字段（字段集按真实流量对齐）
function buildStartBody(node) {
  const m = metaOf(node);
  const meta = m.pathLevelMetadata || {};
  const client = m.pathLevelClientData || {};
  const sessMeta = m.pathLevelSessionMetadata || {};
  const body = {
    challengeTypes: CHALLENGE_TYPES,
    fromLanguage: 'zh',
    isFinalLevel: false,
    isRedoingPassedNode: false,
    isV2: true,
    juicy: true,
    learningLanguage: 'en',
    locale: 'zs',
    shakeToReportEnabled: true,
    smartTipsVersion: 2,
    treeId: meta.treeId || TREE,
    levelId: node.id,
    levelSessionIndex: node.finishedSessions || 0,
    pathLevelSessionMetadata: sessMeta,
  };
  if (node.type === 'skill') {
    return {
      ...body,
      type: 'LESSON',
      isCustomIntroSkill: false,
      isGrammarSkill: false,
      levelIndex: meta.crownLevelIndex ?? client.crownLevelIndex ?? 0,
      pathExperiments: PATH_EXPERIMENTS,
      showGrammarSkillSplash: false,
      skillId: meta.skillId || client.skillId,
    };
  }
  if (node.type === 'unit_review') {
    return { ...body, type: 'UNIT_REVIEW', skillIds: client.skillIds || [] };
  }
  if (node.type === 'practice') {
    const sr = sessMeta.spacedRepetitionPartitionData;
    const type = sr ? 'SPACED_REPETITION' : (sessMeta.coursePracticePartitionData ? 'LEXEME_PRACTICE' : 'SPACED_REPETITION');
    const skillIds = (sr && sr.skillIds) || client.skillIds || (client.spacedRepetitionSkillIds || []);
    return { ...body, type, lexemePracticeType: 'practice_level', pathExperiments: PATH_EXPERIMENTS, skillIds };
  }
  throw new Error(`不支持的节点类型: ${node.type}`);
}

// PUT /sessions/{id} 里带回去的路径定位（各类型都有，按节点自己的 metadata 抄）
function pathLevelSpecifics(node) {
  const m = metaOf(node);
  const meta = m.pathLevelMetadata || {};
  if (node.type === 'skill') {
    return {
      skillId: meta.skillId || m.pathLevelClientData?.skillId,
      crownLevelIndex: meta.crownLevelIndex ?? m.pathLevelClientData?.crownLevelIndex ?? 0,
      treeId: meta.treeId || TREE,
      nodeState: 'active',
      lessonNumber: meta.lessonNumber ?? ((node.finishedSessions || 0) + 1),
    };
  }
  return { ...meta, nodeState: 'active' };
}

// 判题在前端：答案都在开课响应里（correctSolutions / correctIndex / correctIndices），这里填成 guess
function guessFor(c) {
  const cs = c.correctSolutions || [];
  const ci = c.correctIndices || [];
  const choices = c.choices || [];
  switch (c.type) {
    case 'translate':
    case 'completeReverseTranslation':
    case 'partialReverseTranslation':
    case 'listenComplete':
    case 'listenSpeak':
    case 'speak':
    case 'form':
    case 'freeResponse':
      return cs[0] ?? '';
    case 'gapFill':
    case 'select':
    case 'readComprehension':
    case 'listenTap':
      return choices[c.correctIndex ?? ci[0] ?? 0] ?? '';
    case 'match':
    case 'tapComplete':
    case 'orderTapComplete':
    case 'patternTapComplete':
      return [];
    default:
      return cs[0] ?? (ci.length ? choices[ci[0]] : '');
  }
}

function createDriver({ cookieHeader, jwt, log = () => {} }) {
  const userId = decodeJwtSub(jwt);
  const headers = {
    Accept: 'application/json; charset=UTF-8',
    'Accept-Language': 'zh-CN',
    Authorization: `Bearer ${jwt}`,
    Cookie: cookieHeader,
    'Content-Type': 'application/json; charset=UTF-8',
    Origin: BASE,
    Referer: `${BASE}/learn`,
    'User-Agent': UA,
    'X-Requested-With': 'XMLHttpRequest',
  };

  async function api(method, path, body, base = BASE) {
    const r = await fetch(`${base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 非 JSON 响应 */ }
    return { status: r.status, json, text };
  }

  async function loadPath() {
    const r = await api('GET', `/2023-05-23/users/${userId}?fields=currentCourse,rewardBundles&_=${Date.now()}`);
    if (r.status !== 200 || !r.json) throw new Error(`读路径失败: HTTP ${r.status} ${r.text.slice(0, 120)}`);
    const nodes = [];
    for (const s of (r.json.currentCourse?.pathSectioned || [])) for (const u of s.units || []) for (const n of u.levels || []) nodes.push(n);
    return { nodes, state: r.json };
  }

  async function doLesson(node) {
    const st = await api('POST', '/2023-05-23/sessions', buildStartBody(node));
    if (st.status !== 200 || !st.json?.id) return { ok: false, kind: 'lesson', reason: `开课失败: HTTP ${st.status} ${st.text.slice(0, 120)}` };
    const sess = st.json;
    const put = JSON.parse(JSON.stringify(sess));
    let i = 0;
    for (const c of put.challenges || []) {
      c.correct = true;
      c.guess = guessFor(c);
      c.timeTaken = 2000 + (i++ % 5) * 500;
    }
    const t0 = Math.floor(Date.now() / 1000);
    put.heartsLeft = 0;
    put.startTime = t0;
    put.enableBonusPoints = true;
    put.endTime = t0 + 60;
    put.failed = false;
    put.maxInLessonStreak = (put.challenges || []).length;
    put.shouldLearnThings = true;
    put.courseId = 'DUOLINGO_EN_ZH-CN';
    put.dailyRefreshInfo = null;
    put.pathLevelSpecifics = pathLevelSpecifics(node);
    const fin = await api('PUT', `/2023-05-23/sessions/${sess.id}`, put);
    if (fin.status !== 200 || !fin.json) return { ok: false, kind: 'lesson', reason: `结算失败: HTTP ${fin.status} ${fin.text.slice(0, 120)}` };
    if (fin.json.failed) return { ok: false, kind: 'lesson', reason: '结算返回 failed=true' };
    log(`   API 开课成功 ${sess.type} ${sess.challenges?.length || 0} 题，xpGain ${fin.json.xpGain}`);
    return { ok: true, kind: 'lesson', xpGain: fin.json.xpGain, questions: (sess.challenges || []).length, sessionId: sess.id };
  }

  async function doStory(node) {
    const storyId = node.pathLevelClientData?.storyId || node.pathLevelMetadata?.storyId;
    if (!storyId) return { ok: false, kind: 'story', reason: '节点没有 storyId' };
    const body = {
      awardXp: true, completedBonusChallenge: false, dailyRefreshInfo: null, fromLanguage: 'zh', hasXpBoost: false,
      illustrationFormat: 'svg', isFeaturedStoryInPracticeHub: false, isLegendaryMode: false, isListenModeReadOption: false,
      isV2Redo: false, isV2Story: true, learningLanguage: 'en', masterVersion: false, maxScore: 5, mode: 'READ',
      numHintsUsed: 0, pathLevelSpecifics: node.pathLevelMetadata, score: 5, startTime: Math.floor(Date.now() / 1000), storyId,
    };
    const r = await api('POST', `/api2/stories/${storyId}/complete`, body, STORIES_BASE);
    if (r.status !== 200) return { ok: false, kind: 'story', reason: `故事结算失败: HTTP ${r.status} ${r.text.slice(0, 120)}` };
    log(`   API 故事完成 ${storyId}，awardedXp ${r.json?.awardedXp}`);
    return { ok: true, kind: 'story', xpGain: r.json?.awardedXp, questions: 0 };
  }

  async function runOne() {
    const { nodes } = await loadPath();
    const node = pickNode(nodes);
    if (!node) return { ok: false, reason: '没有可开的节点' };
    log(`   API 选中节点: ${node.type}${node.debugName ? ' ' + node.debugName : ''} (idx ${node.absoluteNodeIndex})`);
    return node.type === 'story' ? doStory(node) : doLesson(node);
  }

  async function checkLogin() {
    if (!userId) return false;
    const r = await api('GET', `/2023-05-23/users/${userId}?fields=currentCourse&_=${Date.now()}`);
    return r.status === 200;
  }

  return { userId, checkLogin, runOne, loadPath };
}

module.exports = { createDriver, pickNode, buildStartBody, pathLevelSpecifics, guessFor, decodeJwtSub };
