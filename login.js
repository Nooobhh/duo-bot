// 第一次用：打开一个有窗口的 Chrome，你手动登录多邻国。
// 关键：检测期间【不跳转、不刷新】页面，只观察当前页面状态。
const { launch, page, BASE } = require('./lib/browser');

// 只读当前页面，不发任何 goto / reload
async function loggedInNow(p) {
  return p.evaluate(() => {
    const path = location.pathname;
    if (/^\/(login|register|signup)/.test(path)) return false;
    const markers = [
      '[data-test="home-path"]',
      '[data-test="profile-avatar"]',
      '[data-test="top-bar-profile"]',
      '[data-test="sidebar-profile"]',
      'a[href^="/profile"]',
    ];
    if (markers.some((s) => document.querySelector(s))) return true;
    const t = document.body ? document.body.innerText : '';
    if (/已有帐户|已有账户|ALREADY HAVE AN ACCOUNT/i.test(t)) return false;
    return path === '/' && /开始|学习/.test(t) ? false : false;
  }).catch(() => false);
}

(async () => {
  const ctx = await launch({ headless: false });
  const p = page(ctx);

  console.log('已打开浏览器，停在登录页。请完成登录（验证码 / 扫码 / Google 都行）。');
  console.log('脚本只观察页面，不会刷新它。登录成功后自动关窗，最多等 10 分钟。\n');

  await p.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });

  const deadline = Date.now() + 10 * 60 * 1000;
  let ok = false;
  while (Date.now() < deadline) {
    await p.waitForTimeout(2000);
    if (await loggedInNow(p)) { ok = true; break; }
  }

  if (!ok) {
    console.log('❌ 10 分钟内没检测到登录态。窗口保持打开，你可以继续操作。');
    await new Promise((r) => setTimeout(r, 10 * 60 * 1000));
    await ctx.close();
    return;
  }

  console.log('✅ 检测到登录态。再等 3 秒让会话落盘…');
  await p.waitForTimeout(3000);
  await ctx.close();
  console.log('登录态已保存在 duo-bot/.profile/');
})();
