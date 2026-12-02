// 页面导航：从学习路径进入当前可学课程。
// 多邻国的节点气泡是嵌套 div，真正的入口是卡片里的 <a>「开始 +40 经验」。
const { BASE } = require('./browser');

async function gotoPath(p) {
  await p.goto(`${BASE}/learn`, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(4000);
}

// 当前路径上有没有可点的「开始」气泡
async function hasStartBubble(p) {
  return p.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('div'));
    return nodes.some((e) => (e.innerText || '').trim() === '开始' && e.offsetParent !== null);
  });
}

// 路径上轮到宝箱时，后面的节点要等它打开才解锁。2026-12-01 实录：轮到的宝箱是 button[aria-label="打开宝箱"]
// （已开过的是 aria-label="宝箱"），点开没有弹窗，几秒后下一节点出现「开始」。
async function openChest(p) {
  const opened = await p.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button[aria-label="打开宝箱"]')).find((x) => !x.disabled && x.offsetParent !== null);
    if (!b) return false;
    b.click();
    return true;
  });
  if (opened) {
    await p.waitForTimeout(5000);
    await gotoPath(p);
  }
  return opened;
}

// 电台节点（Duo Radio，纯听力）：按「跳过听力」的偏好不进，点卡片上的「稍后选择」越过它。
// 2026-12-01 实测：卡片是「听力练习 +30 经验 / 稍后选择」，点「稍后选择」后重新加载，下一节点出现「开始」。
async function deferRadio(p) {
  return p.evaluate(() => {
    const visible = Array.from(document.querySelectorAll('a, button')).filter((e) => e.offsetParent !== null);
    if (!visible.some((e) => /^听力练习/.test((e.innerText || '').trim()))) return false;
    const later = visible.find((e) => (e.innerText || '').trim() === '稍后选择');
    if (!later) return false;
    later.click();
    return true;
  });
}

// 点气泡，等卡片，再点卡片里的入口
async function enterLesson(p, depth = 0) {
  const chest = await openChest(p);
  const clicked = await p.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('div')).filter(
      (e) => (e.innerText || '').trim() === '开始' && e.offsetParent !== null
    );
    const target = nodes[nodes.length - 1];
    if (!target) return false;
    target.click();
    return true;
  });
  if (!clicked) return { ok: false, reason: 'no-start-bubble', chest };

  await p.waitForTimeout(3000);

  if (depth < 2 && (await deferRadio(p))) {
    await p.waitForTimeout(2000);
    await gotoPath(p);
    const r = await enterLesson(p, depth + 1);
    return { ...r, chest: r.chest || chest, radioDeferred: true };
  }

  // 卡片里的入口。优先「复习该部分」——那是普通题型；故事节点会有自己的入口。
  for (let attempt = 0; attempt < 3; attempt++) {
    const entry = await p.evaluate(() => {
      const visible = Array.from(document.querySelectorAll('a, button')).filter((e) => e.offsetParent !== null);
      const review = visible.find((e) => /复习该部分|Practice this section/i.test(e.innerText || ''));
      const start = visible.filter((e) => /^\s*开始(\s*\+\s*\d+\s*经验)?\s*$/.test((e.innerText || '').trim()));
      const target = review || start[start.length - 1];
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
  return { ok: false, reason: 'card-entry-not-found', url: p.url(), chest };
}

module.exports = { gotoPath, hasStartBubble, enterLesson };
