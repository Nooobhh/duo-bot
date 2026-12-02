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

// 点气泡，等卡片，再点卡片里的入口
async function enterLesson(p) {
  const clicked = await p.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll('div')).filter(
      (e) => (e.innerText || '').trim() === '开始' && e.offsetParent !== null
    );
    const target = nodes[nodes.length - 1];
    if (!target) return false;
    target.click();
    return true;
  });
  if (!clicked) return { ok: false, reason: 'no-start-bubble' };

  await p.waitForTimeout(3000);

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
      if (/\/lesson/.test(p.url())) return { ok: true, entry, url: p.url() };
    }
    await p.waitForTimeout(1500);
  }
  return { ok: false, reason: 'card-entry-not-found', url: p.url() };
}

module.exports = { gotoPath, hasStartBubble, enterLesson };
