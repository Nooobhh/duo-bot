// 共享的 Playwright 启动逻辑：真 Chrome + 持久化配置目录
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const PROFILE_DIR = path.join(ROOT, '.profile');
const SHOT_DIR = path.join(ROOT, 'shots');

const BASE = (process.env.DUO_BASE_URL || 'https://www.duolingo.com').replace(/\/+$/, '');
const LOCALE = process.env.DUO_LOCALE || 'zh-CN';
const TIMEZONE = process.env.DUO_TZ || 'Asia/Shanghai';

// 屏蔽明显的自动化特征。注意：这不是隐身，只是减少无谓的误判。
const IGNORE = [
  '--disable-blink-features=AutomationControlled',
  '--no-first-run',
  '--no-default-browser-check',
];

// 上次被强杀时 Chrome 会留下 SingletonLock，导致下次启动直接崩。
// 只有在没有进程真正占用这个 profile 时才清理。
function clearStaleLock() {
  try {
    const lock = path.join(PROFILE_DIR, 'SingletonLock');
    if (!fs.existsSync(lock)) return;
    const { execSync } = require('child_process');
    const out = execSync(`pgrep -f "user-data-dir=${PROFILE_DIR}" || true`, { encoding: 'utf8' }).trim();
    if (!out) {
      for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
        fs.rmSync(path.join(PROFILE_DIR, f), { force: true });
      }
    }
  } catch {
    /* 清理失败就让 Chrome 自己报错 */
  }
}

async function launch({ headless = false } = {}) {
  const { chromium } = require('playwright');
  clearStaleLock();
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    channel: 'chrome',
    headless,
    viewport: { width: 1280, height: 900 },
    locale: LOCALE,
    timezoneId: TIMEZONE,
    ignoreDefaultArgs: IGNORE,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  return ctx;
}

function page(ctx) {
  return ctx.pages()[0] || ctx.newPage();
}

// 关掉 cookie 横幅，避免它挡住点击
async function dismissCookies(p) {
  await p.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const hit = btns.find((b) => /^(Accept Cookies|Accept All|Allow All|Got it|接受|同意|Reject All)$/i.test((b.innerText || '').trim()));
    if (hit) hit.click();
  }).catch(() => {});
}

// 判断是否已登录。未登录落地页也含「开始」，不能拿它当登录证据。
// 页面加载有快有慢，所以内部重试，只有连续几次都判定未登录才返回 false。
async function isLoggedIn(p) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await p.goto(`${BASE}/learn`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await p.waitForTimeout(4000 + attempt * 2500);
      if (/\/login|\/register|signup/.test(p.url())) continue;
      await dismissCookies(p);
      const state = await p.evaluate(() => {
        const markers = [
          '[data-test="home-path"]',
          '[data-test="profile-avatar"]',
          '[data-test="top-bar-profile"]',
          '[data-test="sidebar-profile"]',
          'a[href^="/profile"]',
          'a[href="/quests"]',
          'a[href="/practice-hub"]',
          'a[href="/leaderboard"]',
          'a[href="/shop"]',
        ].filter((s) => document.querySelector(s));
        const t = document.body ? document.body.innerText : '';
        const navText = Array.from(document.querySelectorAll('nav a, aside a, [role="navigation"] a'))
          .map((e) => (e.innerText || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .join('\n');
        return {
          markers,
          loggedOut: /已有帐户|已有账户|I ALREADY HAVE AN ACCOUNT|ALREADY HAVE AN ACCOUNT/i.test(t),
          nav: /^(练习基地|特别任务|学习|排行榜|商店|Practice|Quests|Leaderboards|Shop)$/im.test(navText),
        };
      });
      if (state.loggedOut) continue;
      if (state.markers.length || state.nav) return true;
    } catch {
      /* 下一次重试 */
    }
  }
  return false;
}

module.exports = { launch, page, isLoggedIn, dismissCookies, BASE, LOCALE, TIMEZONE, PROFILE_DIR, SHOT_DIR };
