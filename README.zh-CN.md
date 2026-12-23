<h1 align="center">duo-bot</h1>
<p align="center"><b>多邻国自动打卡脚本：直接跑脚本，或作为 Agent skill 交给 CLI Agent。默认走纯 HTTP 协议完成每日三项特别任务，也可用 --dom 走浏览器页面。</b></p>
<p align="center"><a href="#快速开始">快速开始</a> · <a href="SKILL.md">SKILL.md</a> · <a href="https://github.com/Nooobhh/duo-bot/releases">版本</a> · <a href="README.md">English</a> · 简体中文</p>

## ❤️ 赞助商

<table>
  <tr>
    <td width="76"><a href="https://hazerouter.com"><img src="assets/hazerouter.svg" width="56" alt="HazeRouter"></a></td>
    <td><b><a href="https://hazerouter.com">HazeRouter</a></b> — 个人 AI API 中转站：一个 Base URL 接入 Claude、GPT、Gemini 等模型，兼容 OpenAI / Anthropic / Gemini 协议，Claude Code、Codex、Cursor、SDK 改一下 Base URL 就能用。号池 + 按请求计费，多设备共用一套 API Key。</td>
  </tr>
</table>

## ⚠️ 重要提示

使用本项目前请先仔细阅读：

- 🚨 **使用条款风险**：API 模式直接调用多邻国内部的 HTTP 接口（开课 `POST /2023-05-23/sessions`、结算 `PUT /sessions/{id}`、故事完成），它们**不是官方公开 API**，可能违反多邻国的使用条款。使用前请自行核对相关条款，后果自负。
- 🛑 **风控风险**：绕过页面直接发请求可能被风控识别，账号有被限流或封禁的风险；在意的话就用 `--dom`（浏览器页面路径）。
- 🔧 **接口不稳定**：内部接口没有稳定性承诺，随时可能改字段或失效；失败时本轮会停下并记录 `report.apiFailure`，不会瞎重试。
- 🔑 **登录态等于凭据**：登录 cookie / JWT 保存在 `.profile/`，等同于账号凭据——别提交、别外传（该目录已被 git 忽略）。
- 📄 API 模式下任务完成判定仍读任务页（没有对应 API），所以还会短暂起无头浏览器读 `/quests`。

## 适合谁

你有一个 Duolingo 账号，想每天自动把三项特别任务打卡完成——可以直接当脚本跑，也可以把它作为 skill 交给 CLI Agent（Claude Code、Alma、Codex 等）。

- **脚本直接跑。** `node run.js` 默认就是 API 模式：用 `.profile` 的登录态直接走课程协议开课、答题、结算，不点页面、不调模型，几秒一节课。
- **也能交给 Agent。** 根目录的 [SKILL.md](SKILL.md) 可安装成通用 skill，Agent 默认同样用 API 模式，需要时用 `--dom` 切到浏览器页面。
- **可选浏览器 DOM 模式（`--dom`）。** 用真 Chrome 照你会做的那样操作页面（模型答题或 Agent 答题生效）。
- **只做任务需要的。** 三项都已完成时默认直接结束，不开额外课程。
- **认不出就停，不瞎猜。** 遇到认不出的状态就结束这一轮，留下截图和页面结构。
- **极简无绑定。** `package.json` 只有 `playwright` 一个依赖。

**给 CLI Agent 的一句话（复制粘贴即可）：**

```
安装并阅读 duo-bot skill（npx skills add Nooobhh/duo-bot），然后按 SKILL.md 指引带我登录多邻国并跑今天的打卡。
```

## 快速开始

**1 · 安装。** 需要 Node.js 18+ 和 Google Chrome。

```bash
npm install
```

**2 · 登录一次。** 会打开一个停在登录页的 Chrome 窗口，10 分钟内完成登录（验证码、扫码、Google 都行）。脚本只观察页面，看到已登录就自动关窗。登录态存在 `.profile/`，后续运行一直复用。未登录时 `node run.js` 也会给出登录链接（`https://www.duolingo.com/login`），提示你先登录。

```bash
node login.js
```

**3 · 运行。**

```bash
node run.js                  # 默认 API 模式：纯 HTTP 协议，不点页面、不用模型
node run.js --dom --headed   # 浏览器 DOM 模式：看着它在页面上跑
```

**DOM 模式 / 模型答题（可选）。** `--dom` 下不配模型也行，用 `--agent-io` 让 CLI Agent 答题；或者配置 OpenAI 兼容模型：

```bash
export DUO_API_BASE="https://api.openai.com/v1"   # 或 OPENAI_BASE_URL
export DUO_API_KEY="sk-..."                       # 或 OPENAI_API_KEY（本机地址可省略）
export DUO_MODEL="gpt-4o-mini"                    # 或 OPENAI_MODEL
```

可选站点与语言/时区覆盖：

- `DUO_BASE_URL` — 默认 `https://www.duolingo.com`
- `DUO_LOCALE` — 默认 `zh-CN`
- `DUO_TZ` — 默认 `Asia/Shanghai`

## 完成每日特别任务

每次运行先读当天的三项特别任务；没完成就沿学习路径做课，每节做完复核，三项都达成就停。API 模式跳过路径上的宝箱/电台，直接开下一个可开的关卡（开课响应里带答案，直接结算）；DOM 模式会先开宝箱、越过电台，再点进课程逐题作答。

普通课程和小故事（Stories）都能做。听力、口语题跳过（遇到纯听音配对且连续 2 次退不出课程时，立即停手并保留现场）。

| 参数 | 默认 | 作用 |
|---|---|---|
| `--max-activities N` | 12 | 最多做 N 节课或故事 |
| `--max-minutes N` | 60 | 这一轮的时间上限 |
| `--api` | **开** | 默认路径：纯 HTTP 协议做课（不点页面、不调模型）；`DUO_TRANSPORT=api` 同 |
| `--dom` | 关 | 改走浏览器 DOM 页面（可用 `--headed` 看窗口；也可设 `DUO_TRANSPORT=dom`） |
| `--headed` | 关 | 显示浏览器窗口（DOM 模式） |
| `--force-activities` | 关 | 任务已完成也照样做满 N 节（稳定性测试用） |
| `--agent-io` | 关 | DOM 模式下通过文件交接让外部 CLI Agent 答题（也可设 `DUO_ANSWERER=agent`） |

**两条路，默认 API。** 默认（`--api`）用 `.profile` 的登录 cookie 直接请求课程协议——`POST /2023-05-23/sessions` 开课（响应里的 challenges 带答案）、`PUT /2023-05-23/sessions/{id}` 结算，故事走 `stories.duolingo.com/api2/stories/{id}/complete`；开课/答题不点页面、不调模型。任务完成判定仍读任务页（任务状态没有对应 API）。`--dom` 则是原来的浏览器 DOM 路径：真 Chrome 打开学习路径、点进课程、逐题作答。

## Agent 接入（skill，默认 API 模式）

[SKILL.md](SKILL.md) 可以直接装成 CLI Agent 的 skill（`npx skills add Nooobhh/duo-bot`）。Agent 默认也走 API 模式：`node run.js --max-activities 8 --max-minutes 50`；需要改走页面时加 `--dom`。

未登录时运行会输出登录链接（`RESULT` 里有 `loginUrl`），Agent 按提示让用户在终端跑一次 `node login.js` 完成登录——不要把账号密码发给 Agent。

`--dom` 下不配模型可用 `--agent-io`：运行 `node run.js --dom --agent-io`（或设置 `DUO_ANSWERER=agent`），循环执行 `node agent.js wait` → 用 CLI Agent 自带模型决定 → `node agent.js answer '<JSON>'`。也支持 `--file` 和标准输入 `-`。每题要求一个 `order`、`pick`、`type`、`pairs` 或 `skip` 动作。完整命令与退出码说明见 [SKILL.md](SKILL.md)。

## 交给模型作答（DOM 模式）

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
| `2` | 未登录（`error: "not-logged-in"`，`RESULT` 里带 `loginUrl`），打开登录链接或运行 `node login.js` |
| `3` | 未完成、卡住、进不了课程或模型接口不可用 |
| `1` | 未捕获运行异常 |

在课程或故事中途停下时，会在 `shots/` 存下整页截图和当前题目的页面结构（`.html` 加 `.tree.json` 快照）。

## 通用 Agent 接入

根目录提供 [SKILL.md](SKILL.md)：默认按 API 模式跑，可选 `--dom`；写了登录引导（未登录给登录链接、让用户自己 `node login.js`）、`RESULT` 与退出码判定、三项已满的默认停止/交互询问规则，以及卡住时把现场交还用户决定是否修改、不自行改代码的规则。任意 CLI/编码 Agent 读完即可接管。

## 整体结构

```
 CLI Agent / cron ── node run.js ──┬─ 默认 lib/api.js ──▶ HTTP 协议（duolingo.com）
                                   └─ --dom：Chrome（.profile/）──▶ 页面 DOM
                         │
                         ├─ lib/api.js     默认路径：读路径 → 开课/故事 → 结算
                         ├─ lib/nav.js     DOM：学习路径 → 当前课程
                         ├─ lib/dom.js     DOM：读题目和对错
                         ├─ lib/solver.js  DOM：──▶ OpenAI 兼容模型，缓存在 .cache/
                         ├─ lib/answer.js  DOM：点词块、选选项、打字、配对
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
| `run.js` | 主流程：任务核对 → 进课 → 作答 → 复核（默认 API；`--dom` 走页面） |
| `lib/api.js` | 默认路径的纯 HTTP 协议驱动：路径 → 开课/故事 → 结算 |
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

## 许可证

[MIT](LICENSE) © [Nooobhh](https://github.com/Nooobhh)
