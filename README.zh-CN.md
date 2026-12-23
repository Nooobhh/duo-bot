<h1 align="center">duo-bot</h1>
<p align="center"><b>用 Playwright 驱动真 Chrome，在多邻国（duolingo.com）上自动沿学习路径做课，完成每日三项特别任务。</b></p>
<p align="center"><a href="#快速开始">快速开始</a> · <a href="SKILL.md">SKILL.md</a> · <a href="https://github.com/Nooobhh/duo-bot/releases">版本</a> · <a href="README.md">English</a> · 简体中文</p>

## 适合谁

你有一个 Duolingo 账号，想自动把每天的三项特别任务做完，又不想绑死特定客户端——任何 OpenAI 兼容模型、任何 CLI/编码 Agent 或定时任务都能直接跑。

- **走真网站。** 真 Chrome、用你自己的登录态，照你会做的那样操作：打开学习路径、开下一节课、答题、继续，不调非官方刷分接口。
- **只做任务需要的。** 三项都已完成时默认直接结束，不开额外课程。
- **认不出就停，不瞎猜。** 遇到认不出的状态就结束这一轮，留下截图和页面结构。
- **极简无绑定。** `package.json` 只有 `playwright` 一个依赖，模型调用使用 Node 原生 `fetch` 和标准 OpenAI 兼容环境变量。

## 快速开始

**1 · 安装。** 需要 Node.js 18+ 和 Google Chrome（用 `channel: 'chrome'` 启动）。

```bash
npm install
```

**2 · 选择答题方式。** 可配置 OpenAI 兼容模型；也可不配置模型，直接用 CLI Agent 自带的模型：

```bash
node run.js --agent-io --headed
# 在另一个终端 / Agent 中循环：
node agent.js wait
node agent.js answer '{"action":"pick","index":0}'
```

完整的 wait → decide → answer 循环见 [SKILL.md](SKILL.md)。任何支持 shell 的 CLI Agent（Claude Code、Alma、Codex 等）都可把它当作 skill 使用。Agent 模式下模型环境变量可选，只在 Agent 超时或纠错仍无效时作为回退。

**模型模式 · 配置 OpenAI 兼容模型环境变量。**

```bash
export DUO_API_BASE="https://api.openai.com/v1"   # 或 OPENAI_BASE_URL
export DUO_API_KEY="sk-..."                       # 或 OPENAI_API_KEY（本机地址可省略）
export DUO_MODEL="gpt-4o-mini"                    # 或 OPENAI_MODEL
```

可选站点与语言/时区覆盖：

- `DUO_BASE_URL` — 默认 `https://www.duolingo.com`
- `DUO_LOCALE` — 默认 `zh-CN`
- `DUO_TZ` — 默认 `Asia/Shanghai`

**3 · 登录一次。** 会打开一个停在登录页的 Chrome 窗口，10 分钟内手动登录（验证码、扫码、Google 都行）。脚本只观察页面，看到已登录就自动关窗。登录态存在 `.profile/`。

```bash
node login.js
```

**4 · 运行。**

```bash
node run.js            # headless；三项任务已完成直接退出 0
node run.js --headed   # 看着它跑
```

## 完成每日特别任务

每次运行先读当天的三项特别任务。没完成就沿学习路径走：挡路的宝箱先打开，越过电台节点，点进当前课程。逐题作答，每节课做完回到学习页复核任务，三项都达成就停。

普通课程和小故事（Stories）都能做。听力、口语题跳过（遇到纯听音配对且连续 2 次退不出课程时，立即停手并保留现场）。

| 参数 | 默认 | 作用 |
|---|---|---|
| `--max-activities N` | 12 | 最多做 N 节课或故事 |
| `--max-minutes N` | 60 | 这一轮的时间上限 |
| `--headed` | 关 | 显示浏览器窗口 |
| `--force-activities` | 关 | 任务已完成也照样做满 N 节（稳定性测试用） |
| `--agent-io` | 关 | 通过文件交接让外部 CLI Agent 答题（也可设 `DUO_ANSWERER=agent`） |
| `--api` | 关 | 走纯 HTTP 协议做课（不点页面、不调模型；也可设 `DUO_TRANSPORT=api`） |

`--api` 是第二条路：用 `.profile` 的登录 cookie 直接请求课程协议——`POST /2023-05-23/sessions` 开课（响应里的 challenges 带答案）、`PUT /2023-05-23/sessions/{id}` 结算，故事走 `stories.duolingo.com/api2/stories/{id}/complete`。开课/答题全程不开页面、不调模型；任务完成判定仍读任务页（任务状态没有对应 API）。不带 `--api` 时仍是原来的浏览器 DOM 路径。

## Agent 模式（无需模型 API）

运行 `node run.js --agent-io`（或设置 `DUO_ANSWERER=agent`），循环执行 `node agent.js wait` → 用 CLI Agent 自带模型决定 → `node agent.js answer '<JSON>'`。也支持 `--file` 和标准输入 `-`。每题要求一个 `order`、`pick`、`type`、`pairs` 或 `skip` 动作。完整命令与退出码说明见 [SKILL.md](SKILL.md)。任何支持 shell 的 CLI Agent 都可使用此 skill；模型 API 环境变量可选，仅作为回退。

## 交给模型作答

每道题从页面读出来（题干、空位、词块、选项、配对词块），整理成结构化数据交给模型。模型回一个 JSON 动作：`order`、`pick`、`type`、`pairs` 或 `skip`。

- 走标准 OpenAI 兼容 `/chat/completions`，读取 `DUO_API_BASE` / `DUO_API_KEY` / `DUO_MODEL`（回退 `OPENAI_BASE_URL` / `OPENAI_API_KEY` / `OPENAI_MODEL`）。
- 针对多模型做了容错：自动剥离 `<think>` 和 Markdown 代码块，遇到 HTTP 400/422 自动降级不支持的 `response_format` / `temperature` 参数，JSON 不可解析或不合法时带纠错提示重试。
- 答案缓存在 `.cache/solve.json`；答错后页面给出的正确答案记在 `.cache/hints.json`，再次遇到同一题时作为提示提供给模型。
- 接口超时、429、5xx 时自动等待重试。

## 退出码与现场证据

每一轮都在 `shots/` 写一份日志，标准输出的最后一行是 `RESULT {...}`：

| 退出码 | 含义 |
|---|---|
| `0` | 三项每日任务已完成，且无卡住或异常中断 |
| `2` | 未登录（`error: "not-logged-in"`），需手动运行 `node login.js` |
| `3` | 未完成、卡住、进不了课程或模型接口不可用 |
| `1` | 未捕获运行异常 |

在课程或故事中途停下时，会在 `shots/` 存下整页截图和当前题目的页面结构（`.html` 加 `.tree.json` 快照）。

## 通用 Agent 接入

根目录提供 [SKILL.md](SKILL.md)，写清了 Agent 模式的 `wait` → 决定 → `answer` 循环、模型模式的标准运行命令、`RESULT` 与退出码判定、三项已满的默认停止/交互询问规则，以及卡住时把现场交还用户决定是否修改、不自行改代码的规则，任意 CLI/编码 Agent 读完即可接管。

## 整体结构

```
 CLI Agent / cron ── node run.js ──▶ Chrome（.profile/）──▶ duolingo.com
                         │
                         ├─ lib/nav.js     学习路径 → 当前课程
                         ├─ lib/dom.js     读题目和对错
                         ├─ lib/solver.js  ──▶ OpenAI 兼容模型，缓存在 .cache/
                         ├─ lib/answer.js  点词块、选选项、打字、配对
                         └─ 退出码 + RESULT 行 + shots/ 现场
```

## 开发

```bash
npm test                # node --test 跑单元测试，不开浏览器
node probe.js           # 只读探测学习页
node probe.js --enter   # 进一节课，读第一题
node run.js --force-activities --max-activities 10   # 稳定性测试：任务已完成也照样做满 N 节课
```

设 `DUO_VERBOSE=1` 会把每道交给模型的题记进日志。

| 路径 | 作用 |
|---|---|
| `run.js` | 主流程：任务核对 → 进课 → 逐题作答 → 结算 → 复核 |
| `agent.js` | 文件交接助手：等待题目并提交决策 |
| `lib/agent-bridge.js` | Agent 会话、原子题目文件、答案校验与回退 |
| `SKILL.md` | 通用 Agent 执行指南、Agent 模式循环与卡住现场交接 |
| `lib/browser.js` | 启动带持久化配置（`.profile/`）的 Chrome，登录检测 |
| `lib/nav.js` | 学习路径导航（`data-test` 优先 + 中英双语兜底） |
| `lib/dom.js` | 从真实页面读题（题干、空位、词块、选项、配对词块）和对错反馈 |
| `lib/solver.js` | OpenAI 兼容解题层、JSON 容错、参数自动降级、缓存 |
| `lib/answer.js` | 把答案落到页面：点词块、选选项、打字、配对 |
| `lib/story.js` | 小故事（Stories）状态机 |
| `lib/run-control.js` | 停止规则、退出码映射、词块答案校验 |
| `test/fixtures/` | 测试用的真实题目页面快照 |

## 隐私

- 模型密钥仅在运行时从环境变量读取，不落盘、不进日志。
- 除了浏览器本身访问 Duolingo，离开本机的只有从页面读出的题目（题干、词块、选项），发给你配置的模型接口。
- 本地数据（不进 git）：`.profile/` 登录态，`.cache/` 答案与错题缓存，`shots/` 运行日志、截图和页面结构快照。
