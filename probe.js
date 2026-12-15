// 探测脚本：默认只读学习路径；--enter 会启动一项课程并读取第一题。
// 用法：node probe.js [--enter]
const fs = require('fs');
const path = require('path');
const { launch, page, isLoggedIn, BASE, SHOT_DIR } = require('./lib/browser');
const { lesson } = require('./lib/dom');

(async () => {
  const enter = process.argv.includes('--enter');
  const ctx = await launch({ headless: true });
  const p = page(ctx);
  const out = { at: new Date().toISOString(), steps: [] };

  try {
    const ok = await isLoggedIn(p);
    console.log('logged in:', ok);
    if (!ok) throw new Error('未登录；先运行 node login.js 完成一次手动登录');

    // 任务与当前路径都从学习页可见文本读取；不调用不存在的 dom.quests/inventory。
    await p.goto(`${BASE}/learn`, { waitUntil: 'domcontentloaded' });
    await p.waitForTimeout(4000);
    const learn = await p.evaluate(() => {
      const text = document.body ? document.body.innerText : '';
      const m = text.match(/每日特别任务|Daily Quests/i);
      const i = m ? m.index : -1;
      return {
        url: location.href,
        dailyQuestText: i >= 0 ? text.slice(i, i + 500) : null,
        bodyText: text.slice(0, 2000),
      };
    });
    out.steps.push({ step: 'learn', ...learn });
    await p.screenshot({ path: path.join(SHOT_DIR, 'probe-learn.png'), fullPage: false });

    if (enter) {
      const clicked = await p.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll('div')).filter(
          (el) => /^(开始|START)$/i.test((el.innerText || '').trim()) && el.offsetParent !== null
        );
        const target = nodes[nodes.length - 1];
        if (!target) return null;
        target.click();
        return '开始气泡';
      });
      if (!clicked) throw new Error('未找到可见的开始气泡');
      await p.waitForTimeout(2500);
      const entry = await p.evaluate(() => {
        const anchors = Array.from(document.querySelectorAll('a, button')).filter((el) => el.offsetParent !== null);
        const target = anchors.find((el) => /^\s*(开始|Start)(\s*\+?\s*\d*\s*(经验|XP))?\s*$/i.test((el.innerText || '').trim()));
        if (!target) return null;
        const label = (target.innerText || '').trim();
        target.click();
        return label;
      });
      if (!entry) throw new Error('节点卡片未显示课程入口');
      await p.waitForTimeout(6000);
      out.steps.push({ step: 'lesson', entry, ...(await lesson(p)) });
      await p.screenshot({ path: path.join(SHOT_DIR, 'probe-lesson.png'), fullPage: false });
    }

    const file = path.join(SHOT_DIR, `probe-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(out, null, 2));
    console.log('写入', file);
    console.log(JSON.stringify(out.steps.map((s) => ({ step: s.step, url: s.url, type: s.type })), null, 1));
  } finally {
    await ctx.close().catch(() => {});
  }
})();
