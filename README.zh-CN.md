<h1 align="center">duo-bot</h1>
<p align="center"><b>用 Playwright 驱动真 Chrome，在多邻国（duolingo.cn）上自动沿学习路径做课，完成每日三项特别任务。</b></p>
<p align="center"><a href="#快速开始">快速开始</a> · <a href="https://github.com/Nooobhh/duo-bot/releases">版本</a> · <a href="README.md">English</a> · 简体中文</p>

## 适合谁

你有一个 duolingo.cn 账号（中文母语的英语课程），想每天把三项特别任务做完，又不想自己一节节上课。

- **走真网站。** 真 Chrome、用你自己的登录态，照你会做的那样操作：打开学习路径、开下一节课、答题、继续。不调网站的接口。
- **只做任务需要的。** 三项都已完成时不开课。
- **认不出就停，不瞎猜。** 遇到认不出的状态就结束这一轮，留下截图和页面结构。从不点退出，也不跳去开别的课。

它是给一个账号、一台电脑用的，那台电脑上要开着 Alma 提供模型。

## 快速开始

**1 · 安装。** 需要 Node、Google Chrome（用 `channel: 'chrome'` 启动），以及在跑、配好了 `magpie` 提供方的 Alma。

```bash
npm install
```

**2 · 登录一次。** 会打开一个停在登录页的 Chrome 窗口，10 分钟内手动登录（验证码、扫码、Google 都行）。脚本只观察页面，看到已登录就自动关窗。登录态存在 `.profile/`。

```bash
node login.js
```

**3 · 运行。**

```bash
node run.js            # headless；三项任务已完成就什么都不做
node run.js --headed   # 看着它跑
```

## 完成每日特别任务

每次运行先在学习页读当天的三项特别任务。没完成就沿学习路径走：挡路的宝箱先打开，越过电台节点，点进当前课程。逐题作答，每节课做完回到学习页复核任务，三项都达成就停。

普通课程和小故事（Stories）都能做。听力、口语题跳过。

| 参数 | 默认 | 作用 |
|---|---|---|
| `--max-activities N` | 12 | 最多做 N 节课或故事 |
| `--max-minutes N` | 60 | 这一轮的时间上限 |
| `--headed` | 关 | 显示浏览器窗口 |
| `--force-activities` | 关 | 任务已完成也照样做满 N 节（稳定性测试用） |

## 交给模型作答

每道题从页面读出来（题干、空位、词块、选项、配对词块），整理成结构化数据交给模型。模型回一个动作：点这些词块、选这个选项、输入这段字、这样配对，或者跳过。

- 模型走 Alma 的 `magpie` 提供方（OpenAI 兼容接口），默认 `auto/deepseek-v4.1-flash`；设 `DUO_MODEL` 换别的。
- 答案有缓存，重复的题不再问模型。
- 答错后记下页面给出的正确答案，这题再出现时带着它问模型。
- 模型答不了就点“跳过”看正确答案，这题再出现时照它作答。
- 接口超时或忙时等一会儿再问，重试几次还不行才放弃。

## 停下来并留现场

遇到下面这些情况，这一轮就停：

- 认不出页面，或某一步超时（比如提交后题目不往下走）；
- 答案没能安全落到页面上；
- 同一题在一轮里第 2 次没答对；
- 模型答不了、页面又没有跳过按钮，或模型接口一直不通；
- 进不了课程，或一节课结算后回不到学习路径；
- 登录失效。

在课程或故事中途停下时，在 `shots/` 存一张整页截图和当前题目的页面结构（`.html` 加 `.tree.json` 快照）。模型答不了的题也会存页面结构。

每一轮都在 `shots/` 写一份日志，标准输出的最后一行是 `RESULT {...}`：这一轮结果的 JSON，带日志路径。

## 每天自动跑

Alma 的定时任务每天洛杉矶时间 1 点跑一次，那时站点按本机时区刚换日：

```bash
node run.js --max-activities 8 --max-minutes 50
```

三项都完成就不出声；没完成、卡住、登录失效时，在 Alma 主会话里说原因和现场路径。

## 整体结构

```
 Alma 定时任务 ── node run.js ──▶ Chrome（.profile/）──▶ duolingo.cn
                      │
                      ├─ lib/nav.js     学习路径 → 当前课程
                      ├─ lib/dom.js     读题目和对错
                      ├─ lib/solver.js  ──▶ 模型（Alma 的 magpie），缓存在 .cache/
                      ├─ lib/answer.js  点词块、选选项、打字、配对
                      └─ RESULT 行、日志、shots/ 里的现场 ──▶ 没完成时 Alma 才说话
```

## 开发

```bash
npm test                # node --test 跑单元测试，不开浏览器
node probe.js           # 只读探测学习页
node probe.js --enter   # 进一节课，读第一题
node run.js --force-activities --max-activities 10   # 稳定性测试：任务已完成也照样做满 N 节课
```

`run.js` 和 `probe.js` 用的是真账号。设 `DUO_VERBOSE=1` 会把每道交给模型的题记进日志。

| 路径 | 作用 |
|---|---|
| `run.js` | 主流程：任务核对 → 进课 → 逐题作答 → 结算 → 复核 |
| `lib/browser.js` | 启动带持久化配置（`.profile/`）的 Chrome，登录检测 |
| `lib/nav.js` | 学习路径导航：开宝箱、越过电台节点、点进当前课程 |
| `lib/dom.js` | 从真实页面读题（题干、空位、词块、选项、配对词块）和对错反馈 |
| `lib/solver.js` | 调模型出答案；答案缓存；答错后记下正确答案供重答 |
| `lib/answer.js` | 把答案落到页面：点词块、选选项、打字、配对 |
| `lib/story.js` | 小故事（Stories）状态机 |
| `lib/run-control.js` | 停止规则、词块答案校验 |
| `test/fixtures/` | 测试用的真实题目页面快照 |

## 隐私

- 模型密钥运行时从 Alma 本地接口读取，不落盘、不进日志。
- 除了浏览器本身访问 duolingo.cn，离开本机的只有从页面读出的题目（题干、词块、选项），发给模型接口。
- 本地数据（不进 git）：`.profile/` 登录态，`.cache/solve.json` 答案缓存，`.cache/hints.json` 答错后页面给出的正确答案，`shots/` 运行日志、截图、卡住或模型答不了时的题目页面结构。
