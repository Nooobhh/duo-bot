# duo-bot

> 用 Playwright 驱动真 Chrome，在多邻国（duolingo.cn）上自动沿学习路径做课，完成每日三项特别任务。

## 命令

- 测试：`npm test`（纯 Node，不开浏览器）
- 真跑：`node run.js --force-activities --max-activities 1`——会用 haze 的多邻国账号真做课
- 任务已完成时不带 `--force-activities` 不会开课
- Alma 定时任务每天跑本目录当前检出的代码：这里保持在 main，开发用 `.worktrees/`

## 约定

- 页面事实只认真实 DOM：改选择器前先看 `shots/stuck-round-*.html` 或抓真实页面，不凭猜
- 测试夹具用真实页面的 `snapNode` 快照（`test/fixtures/`），不手写页面结构；`shots/` 里的 `*.tree.json` 可直接用
- 词块空位规则只在 `dom.js` 定（`TAP_BLANK_TYPES` 一空一词、`GAP_ONLY_TYPES` 一空多词）；下游看 `tapBlanks` 是否非空
- `data-test` 不按结尾匹配：多词词块是 `"does-challenge-tap-token why"`
- 对错只认结论栏 `[data-test^="blame"]`；答案在「正确答案：」`h2` 的下一个元素里
- 输入框只认看得见的：页面上有隐藏的 `g-recaptcha-response` textarea
- 卡住就停并存现场；不点退出、不跳去开新课；同一题一轮错 2 次即停
- 探测、调试脚本放临时目录，不进仓库
