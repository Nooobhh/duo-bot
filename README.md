# duo-bot

> 用 Playwright 驱动真 Chrome，在多邻国（duolingo.cn）上自动沿学习路径做课，完成每日三项特别任务。

## 是什么

每次运行先读当天的三项特别任务；没完成就沿学习路径开课、逐题作答，每节课做完回到学习页复核，三项都达成就停。
题目交给模型作答（本机 magpie，OpenAI 兼容接口，密钥运行时从 Alma 本地接口读取，不落盘）；听力、口语题跳过。

遇到认不出的状态一律停下并存现场（截图 + 当前题目的页面结构），不瞎点、不重开课。

每天由 Alma 定时任务「多邻国每日三项特别任务」在洛杉矶时间 1 点（北京时间 17 点，站点按本机时区刚换日）跑一次 `node run.js --max-activities 8 --max-minutes 50`；三项都完成就不出声，没完成、卡住、登录失效才在 Alma 主会话里报原因和现场路径。

## 架构

| 文件 | 职责 |
|---|---|
| `run.js` | 主流程：任务核对 → 进课 → 逐题作答 → 结算 → 复核 |
| `lib/browser.js` | 启动带持久化配置（`.profile/`）的 Chrome，登录检测 |
| `lib/nav.js` | 学习路径导航：开宝箱、越过电台节点、点进当前课程 |
| `lib/dom.js` | 从真实页面读题（题干、空位、词块、选项、配对词块）和对错反馈 |
| `lib/solver.js` | 调模型出答案；答案缓存；答错后记下正确答案供重答 |
| `lib/answer.js` | 把答案落到页面：点词块、选选项、打字、配对 |
| `lib/story.js` | 小故事（Stories）状态机 |
| `lib/run-control.js` | 停止规则、词块答案校验 |

本地数据（不进 git）：`.profile/` 登录态，`.cache/solve.json` 答案缓存，`.cache/hints.json` 答错后页面给出的正确答案，`shots/` 运行日志、截图、卡住或模型答不了时的题目页面结构。

## 安装与命令

需要本机装有 Chrome（用 `channel: 'chrome'` 启动），以及在跑的 Alma（提供模型密钥）。

```bash
npm install
node login.js                      # 第一次：打开窗口手动登录，登录态存进 .profile/
node run.js                        # 正常跑（headless），三项任务已完成就不开课
node run.js --headed               # 看着它跑
node run.js --max-activities 3 --max-minutes 20
node run.js --force-activities --max-activities 10   # 稳定性测试：任务已完成也照样做满 N 节课
node probe.js [--enter]            # 只读探测学习页；--enter 进一节课读第一题
npm test                           # 单元测试（不开浏览器）
```
