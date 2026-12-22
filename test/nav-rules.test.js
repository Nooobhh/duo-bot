const test = require('node:test');
const assert = require('node:assert/strict');
const nav = require('../lib/nav');

test('Rule 1a: scroll search sequence visits both downward and upward offsets from origin', () => {
  assert.ok(Array.isArray(nav.SCROLL_DELTAS), 'nav.SCROLL_DELTAS must be exported');
  let offset = 0;
  let minOffset = 0;
  let maxOffset = 0;
  for (const dy of nav.SCROLL_DELTAS) {
    offset += dy;
    if (offset < minOffset) minOffset = offset;
    if (offset > maxOffset) maxOffset = offset;
  }
  assert.ok(maxOffset >= 1400, `expected downward coverage >= 1400, got ${maxOffset}`);
  assert.ok(minOffset <= -1400, `expected upward coverage <= -1400, got ${minOffset}`);
});

test('Rule 1b: chest selection requires onTop===true and opened requires no usable chest remaining in view', () => {
  assert.equal(typeof nav.selectClickableChest, 'function');
  assert.equal(typeof nav.isChestOpened, 'function');

  // Occluded chest (onTop: false) or off-viewport (onTop: null) must NOT be selected
  const occluded = [
    { aria: '打开宝箱', inView: true, onTop: false, area: 1200 },
    { aria: '打开宝箱', inView: false, onTop: null, area: 1200 },
  ];
  assert.equal(nav.selectClickableChest(occluded), null);

  const clickable = [
    { aria: '打开宝箱', inView: true, onTop: false, area: 1200 },
    { aria: '打开宝箱', inView: true, onTop: true, area: 1200 },
  ];
  assert.equal(nav.selectClickableChest(clickable).onTop, true);

  // Closing an unrelated modal (closed > 0) while chest is still in view is NOT opened
  assert.equal(
    nav.isChestOpened({ clicked: clickable[1], leftInView: [clickable[1]], closed: 1 }),
    false
  );
  assert.equal(
    nav.isChestOpened({ clicked: clickable[1], leftInView: [], closed: 0 }),
    true
  );
  assert.equal(
    nav.isChestOpened({ clicked: null, leftInView: [], closed: 1 }),
    false
  );
});

test('Rule 2: dismissPromo never steals defer buttons on English or Chinese radio/lesson cards', () => {
  assert.equal(typeof nav.isLessonOrRadioCardText, 'function');
  assert.equal(typeof nav.shouldDismissPromoModal, 'function');

  // English radio card with "Listen +30 XP" and "Maybe later"
  assert.equal(nav.isLessonOrRadioCardText('Duo Radio\nListen +30 XP\nMaybe later'), true);
  assert.equal(nav.isLessonOrRadioCardText('Listen +30 XP\nMaybe later'), true);
  assert.equal(nav.isLessonOrRadioCardText('听力练习 +30 经验\n稍后选择'), true);

  assert.equal(
    nav.shouldDismissPromoModal({
      pathname: '/learn',
      modalText: 'Listen +30 XP\nMaybe later',
      buttonTexts: ['Listen +30 XP', 'Maybe later'],
    }),
    null
  );
  assert.equal(
    nav.shouldDismissPromoModal({
      pathname: '/learn',
      modalText: 'Listening +20 XP\nNot now',
      buttonTexts: ['Listening +20 XP', 'Not now'],
    }),
    null
  );
  assert.equal(
    nav.shouldDismissPromoModal({
      pathname: '/learn',
      modalText: 'Start lesson\nNo thanks',
      buttonTexts: ['Start lesson', 'No thanks'],
    }),
    null
  );

  // Actual promo modal on /learn IS dismissed
  assert.equal(
    nav.shouldDismissPromoModal({
      pathname: '/learn',
      modalText: 'Get the app for free\nNo thanks',
      buttonTexts: ['Get the app', 'No thanks'],
    }),
    'No thanks'
  );
  assert.equal(
    nav.shouldDismissPromoModal({
      pathname: '/learn',
      modalText: 'Try Super Duolingo free trial\nMaybe later',
      buttonTexts: ['Start trial', 'Maybe later'],
    }),
    'Maybe later'
  );
  // Never dismiss inside /lesson
  assert.equal(
    nav.shouldDismissPromoModal({
      pathname: '/lesson',
      modalText: 'Get the app\nNo thanks',
      buttonTexts: ['No thanks'],
    }),
    null
  );
});

test('Rule 3: scrolling to find a node does not exhaust radio deferral budget', () => {
  assert.equal(typeof nav.nextEnterStateAfterScroll, 'function');
  assert.equal(typeof nav.canDeferRadio, 'function');

  const afterScroll = nav.nextEnterStateAfterScroll({ radioDepth: 0, scrolled: false });
  assert.equal(afterScroll.scrolled, true);
  assert.equal(afterScroll.radioDepth, 0);
  assert.equal(nav.canDeferRadio(afterScroll.radioDepth), true);
  assert.equal(nav.canDeferRadio(1), true);
  assert.equal(nav.canDeferRadio(2), false);
});

test('Rule 4: cardOpened and pickCardEntry agree on href-less buttons and role=button entries, excluding nav', () => {
  assert.equal(typeof nav.isCardEntryText, 'function');
  assert.equal(typeof nav.pickCardEntry, 'function');

  const validLabels = [
    'Start lesson',
    'Personalized practice',
    '量身定制练习',
    'Start +20 XP',
    '开始 +40 经验',
    'Practice this section',
    '复习该部分',
  ];
  for (const label of validLabels) {
    assert.equal(nav.isCardEntryText(label), true, `isCardEntryText should accept "${label}"`);
    const picked = nav.pickCardEntry([{ text: label, href: '', tag: 'DIV', role: 'button', isNav: false }]);
    assert.ok(picked, `pickCardEntry should select href-less role=button "${label}"`);
    assert.equal(picked.text, label);
  }

  // Sidebar nav links like Practice / 练习基地 must never be picked
  const navOnly = [
    { text: 'Practice', href: '/practice-hub', tag: 'A', role: '', isNav: true },
    { text: '练习基地', href: '/practice-hub', tag: 'A', role: '', isNav: true },
  ];
  assert.equal(nav.pickCardEntry(navOnly), null);
});

test('Rule 5: isElementVisible treats visible position:fixed elements (offsetParent===null) as visible', () => {
  assert.equal(typeof nav.isElementVisible, 'function');

  const fixedModal = {
    isConnected: true,
    offsetParent: null,
    parentElement: null,
    getBoundingClientRect: () => ({ width: 320, height: 180 }),
    _style: { display: 'block', visibility: 'visible', opacity: '1', position: 'fixed' },
  };
  const getStyle = (el) => el._style;
  assert.equal(nav.isElementVisible(fixedModal, getStyle), true);

  const hiddenDisplay = {
    ...fixedModal,
    _style: { display: 'none', visibility: 'visible', opacity: '1', position: 'fixed' },
  };
  assert.equal(nav.isElementVisible(hiddenDisplay, getStyle), false);

  const hiddenVis = {
    ...fixedModal,
    _style: { display: 'block', visibility: 'hidden', opacity: '1', position: 'fixed' },
  };
  assert.equal(nav.isElementVisible(hiddenVis, getStyle), false);

  const zeroOpacity = {
    ...fixedModal,
    _style: { display: 'block', visibility: 'visible', opacity: '0', position: 'fixed' },
  };
  assert.equal(nav.isElementVisible(zeroOpacity, getStyle), false);

  const zeroSize = {
    ...fixedModal,
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
  };
  assert.equal(nav.isElementVisible(zeroSize, getStyle), false);
});

test('Rule 8: chest opens directly — bubble then chest button; disabled or decorative chest icons are ignored', () => {
  const bubble = { tag: 'DIV', aria: '', text: '打开', onTop: true, inView: true, area: 3600, dist: 30 };
  const chestBtn = { tag: 'BUTTON', aria: '打开宝箱', text: '打开', onTop: true, inView: true, area: 7200, dist: 20 };
  const openedBtn = { tag: 'BUTTON', aria: '宝箱', text: '', disabled: true, area: 7200 };
  const plainChest = { tag: 'BUTTON', aria: '宝箱', text: '', onTop: true, area: 7200 };
  const occluded = { tag: 'BUTTON', aria: '打开宝箱', text: '打开', onTop: false, inView: true, area: 7200 };

  // 气泡优先于宝箱按钮；被遮挡的排在最后
  assert.deepEqual(nav.orderChestTargets([occluded, chestBtn, bubble]).map((c) => c.tag), ['DIV', 'BUTTON', 'BUTTON']);
  // 禁用和纯「宝箱」图标不是可点宝箱
  assert.deepEqual(nav.chestControls([openedBtn, plainChest, chestBtn]).map((c) => c.aria), ['打开宝箱']);
  assert.equal(nav.pickChestTarget([openedBtn, plainChest]), null);
  // 「打开这个部分的指南」不是宝箱，不能被当成宝箱点
  const guide = { tag: 'A', aria: '打开这个部分的指南', text: '指南', onTop: true, inView: true, area: 5271, dist: 10 };
  assert.equal(nav.pickChestTarget([guide]), null);
  assert.deepEqual(nav.chestControls([guide, bubble]).map((c) => c.text), ['打开']);
});

test('Rule 9: overlay dismissal closes popups/ads by close labels, never lesson entry labels', () => {
  for (const t of ['关闭', '不，谢谢', '不, 谢谢', '稍后再说', '以后再说', '知道了', 'Close', 'Dismiss', 'No thanks', 'Maybe later', 'Not now']) {
    assert.equal(nav.isOverlayCloseText(t), true, `should close: ${t}`);
  }
  for (const t of ['开始', 'Start lesson', '开始 +40 经验', '继续学习', 'Continue learning', '复习该部分']) {
    assert.equal(nav.isOverlayCloseText(t), false, `must not close by: ${t}`);
  }
});

test('Rule 12: modal-free app promos are closed by promo copy + strict close label, radio cards are not stolen', () => {
  assert.equal(typeof nav.isPromoCloseCandidate, 'function');
  // 下载应用弹窗（无 role=dialog）：推广文案 + 不，谢谢
  assert.equal(nav.isPromoCloseCandidate('不，谢谢', '随时随地，畅享多邻国移动学习的乐趣！ 下载应用 不，谢谢'), true);
  assert.equal(nav.isPromoCloseCandidate('Close', 'Get the app — Duolingo mobile download'), true);
  // 电台卡片里的延期按钮不能被当成推广弹窗关掉
  assert.equal(nav.isPromoCloseCandidate('Not now', 'Duo Radio Listen +30 XP Maybe later Not now'), false);
  assert.equal(nav.isPromoCloseCandidate('稍后选择', '听力练习 +30 经验 稍后选择'), false);
  // 没有推广文案的普通按钮不算
  assert.equal(nav.isPromoCloseCandidate('不，谢谢', '确认删除？ 取消 不，谢谢'), false);
});

test('Rule 13: jump-to-current-section button is recognized', () => {
  assert.equal(typeof nav.isJumpToCurrentText, 'function');
  assert.equal(nav.isJumpToCurrentText('前往当前部分'), true);
  assert.equal(nav.isJumpToCurrentText('Go to current section'), true);
  assert.equal(nav.isJumpToCurrentText('开始'), false);
});
