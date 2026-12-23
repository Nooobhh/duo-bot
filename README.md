<h1 align="center">duo-bot</h1>
<p align="center"><b>A Duolingo daily check-in script: run it directly, or hand it to a CLI agent as a skill. By default it finishes the three daily quests over the plain HTTP protocol; use --dom to drive the browser page.</b></p>
<p align="center"><a href="#quick-start">Quick start</a> · <a href="SKILL.md">SKILL.md</a> · <a href="https://github.com/Nooobhh/duo-bot/releases">Releases</a> · English · <a href="README.zh-CN.md">简体中文</a></p>

## ❤️ Sponsors

<table>
  <tr>
    <td width="76"><a href="https://hazerouter.com"><img src="assets/hazerouter.svg" width="56" alt="HazeRouter"></a></td>
    <td><b><a href="https://hazerouter.com">HazeRouter</a></b> — a personal AI API relay: one Base URL for Claude, GPT, Gemini and more across the OpenAI, Anthropic and Gemini protocols; point Claude Code, Codex, Cursor or any SDK at it. Account pool + per-request billing, so all your devices share one API key.</td>
  </tr>
</table>

## ⚠️ Important Notice

Please read the following carefully before using this project:

- 🚨 **Terms of Service Risk**: API mode calls Duolingo's internal HTTP endpoints directly (session start `POST /2023-05-23/sessions`, settle `PUT /sessions/{id}`, story completion). They are **not an official public API** and may violate Duolingo's terms of service. Check the relevant terms yourself before use; you use it at your own risk.
- 🛑 **Account risk**: Requesting them directly instead of using the page can trigger abuse detection — your account may be rate-limited or banned. Use `--dom` if you are cautious.
- 🔧 **Unstable internal API**: Internal endpoints are not guaranteed to be stable and can change without notice; when a call fails the run stops and records `report.apiFailure` instead of retrying blindly.
- 🔑 **Session = credentials**: The login cookie / JWT lives in `.profile/` and is equivalent to account credentials — never commit or share it (the folder is git-ignored).
- 📄 Quest completion is still read from the quest page (there is no API for it), so API mode briefly starts a headless browser to read `/quests`.

## Is it for you?

You have a Duolingo account and want the three daily quests checked off automatically — run it as a script straight away, or install it as a skill for a CLI agent (Claude Code, Alma, Codex, …).

- **Script first.** `node run.js` defaults to the API path: it uses the `.profile` session cookie to talk to the lesson protocol directly — no page driving, no model, seconds per lesson.
- **Agent-ready.** The root [SKILL.md](SKILL.md) installs as a skill; agents default to the same API path and can switch to the browser page with `--dom`.
- **Optional browser DOM mode (`--dom`).** A real Chrome does what you would do on the page (model- or agent-answered).
- **Only does what the quests need.** When all three are already done, it exits cleanly without starting extra lessons.
- **Stops rather than guesses.** Anything it doesn't recognize ends the run and leaves a screenshot and page structure behind.
- **Minimal.** Only `playwright` is in `package.json`.

**One line to paste into a CLI agent:**

```
Install and read the duo-bot skill (npx skills add Nooobhh/duo-bot), then follow SKILL.md to take me through Duolingo login and run today's check-in.
```

## Quick start

**1 · Install.** You need Node.js 18+ and Google Chrome.

```bash
npm install
```

**2 · Log in once.** A Chrome window opens on the login page. Log in by hand (code, QR or Google) within 10 minutes; the script only watches the page and closes the window once it sees you are logged in. The session is kept in `.profile/` and reused from then on. When not logged in, `node run.js` prints the login link (`https://www.duolingo.com/login`) and asks you to log in first.

```bash
node login.js
```

**3 · Run.**

```bash
node run.js                  # default API path: plain HTTP, no page, no model
node run.js --dom --headed   # browser DOM path: watch it work
```

**DOM mode / model answers (optional).** In `--dom` you can answer with `--agent-io` (a CLI agent) instead of a model, or configure an OpenAI-compatible model:

```bash
export DUO_API_BASE="https://api.openai.com/v1"   # or OPENAI_BASE_URL
export DUO_API_KEY="sk-..."                       # or OPENAI_API_KEY (optional for localhost)
export DUO_MODEL="gpt-4o-mini"                    # or OPENAI_MODEL
```

Optional site / locale overrides:

- `DUO_BASE_URL` — default `https://www.duolingo.com`
- `DUO_LOCALE` — default `zh-CN`
- `DUO_TZ` — default `Asia/Shanghai`

## Finish the daily quests

Each run first reads the three daily quests. If they are not all done, it works through the learning path and re-checks after each activity, stopping once all three are done. The API path skips chests/radio nodes and starts the next startable level (the session response carries the answers, then it settles); the DOM path opens chests, defers radio nodes, and answers inside the page.

Lessons and Stories are both handled. Listening and speaking questions are skipped in DOM mode (if a listen-and-match activity cannot be exited after 2 attempts, the run stops and saves evidence).

| Option | Default | What it does |
|---|---|---|
| `--max-activities N` | 12 | Do at most N lessons or stories |
| `--max-minutes N` | 60 | Time budget for the run |
| `--api` | **on** | Default path: plain HTTP protocol (no page, no model); `DUO_TRANSPORT=api` does the same |
| `--dom` | off | Switch to the browser DOM page (`--headed` to watch; `DUO_TRANSPORT=dom` does the same) |
| `--headed` | off | Show the browser window (DOM mode) |
| `--force-activities` | off | Do N activities even when the quests are done (for stability tests) |
| `--agent-io` | off | In DOM mode, use file-based questions for an external CLI agent (`DUO_ANSWERER=agent` also enables it) |

**Two paths, API by default.** `--api` (default) uses the `.profile` session cookie to talk to the lesson protocol directly — `POST /2023-05-23/sessions` (the response carries the answers), `PUT /2023-05-23/sessions/{id}` to settle, and `stories.duolingo.com/api2/stories/{id}/complete` for stories. No page driving and no model; quest completion is still read from the quest page (there is no API for it). `--dom` is the original browser DOM path.

## Agent integration (skill, API by default)

[SKILL.md](SKILL.md) installs as a CLI agent skill (`npx skills add Nooobhh/duo-bot`). Agents default to the API path: `node run.js --max-activities 8 --max-minutes 50`; add `--dom` to use the browser page instead.

When not logged in, a run prints the login link (`RESULT` carries `loginUrl`) and asks the user to run `node login.js` in their own terminal — never send account credentials to an agent.

In `--dom` you can skip model configuration with `--agent-io`: run `node run.js --dom --agent-io` (or set `DUO_ANSWERER=agent`) and loop through `node agent.js wait` → decide → `node agent.js answer '<JSON>'`. `--file` and stdin (`-`) are supported too. See [SKILL.md](SKILL.md) for full command and exit-code handling.

## Answers from a model (DOM mode)

Each question is read from the page (sentence, blanks, word tiles, choices, matching pairs) and sent to the model as structured data. The model returns one JSON action: `order`, `pick`, `type`, `pairs`, or `skip`.

- Uses standard OpenAI-compatible `/chat/completions` via `DUO_API_BASE` / `DUO_API_KEY` / `DUO_MODEL` (falling back to `OPENAI_BASE_URL` / `OPENAI_API_KEY` / `OPENAI_MODEL`).
- Tolerates reasoning models and varied endpoints: strips `<think>` blocks and Markdown fences, auto-downgrades `response_format` / `temperature` on HTTP 400/422, and retries with corrective feedback on unparsable or invalid JSON.
- Answers are cached in `.cache/solve.json`. After a wrong answer, the page's correct answer is stored in `.cache/hints.json` and passed as a hint next time the question appears.
- Transient network / 429 / 5xx errors are waited out and retried automatically.

## Exit codes & evidence

Every run writes a log to `shots/` and prints `RESULT {...}` as the last line on stdout:

| Exit code | Meaning |
|---|---|
| `0` | All three daily quests are complete (no stuck/aborted activity) |
| `2` | Not logged in (`error: "not-logged-in"`, `RESULT` carries `loginUrl`) — open the login link or run `node login.js` |
| `3` | Incomplete, stuck, failed to enter a lesson, or model unavailable |
| `1` | Uncaught runtime exception |

When a run stops partway through a lesson or story, it saves a screenshot and the question DOM (`.html` + `.tree.json`) in `shots/`.

## Using with any CLI / coding agent

See [SKILL.md](SKILL.md): it defaults to the API path with `--dom` as the opt-in browser path, covers login guidance (login link, user runs `node login.js`), `RESULT` / exit-code handling, default stop behavior when quests are already complete, and the rule to report stuck evidence to the user instead of editing code on its own.

## How it fits together

```
 CLI Agent / cron ── node run.js ──┬─ default: lib/api.js ──▶ HTTP protocol (duolingo.com)
                                   └─ --dom: Chrome (.profile/) ──▶ page DOM
                         │
                         ├─ lib/api.js     default path: path → session/story → settle
                         ├─ lib/nav.js     DOM: learning path → current lesson
                         ├─ lib/dom.js     DOM: read the question and the verdict
                         ├─ lib/solver.js  DOM: ──▶ OpenAI-compatible model, cache in .cache/
                         ├─ lib/answer.js  DOM: tap, pick, type, match
                         └─ exit code + RESULT line + shots/ evidence
```

## Development

```bash
npm test                # unit tests with node --test; no browser
node probe.js           # read the learn page only
node probe.js --enter   # start a lesson and read the first question
node run.js --force-activities --max-activities 10   # stability test: N lessons even when quests are done
```

Set `DUO_VERBOSE=1` to log each question sent to the model.

| Path | What |
|---|---|
| `run.js` | Main flow: check quests → work through lessons → re-check (API default; `--dom` for the page) |
| `lib/api.js` | Default path HTTP protocol driver: path → session/story → settle |
| `agent.js` | File-handshake helper for waiting for questions and submitting decisions |
| `lib/agent-bridge.js` | Agent session lifecycle, atomic question files, validation and fallback |
| `SKILL.md` | Agent-agnostic execution runbook, Agent-mode loop, and stuck-evidence handoff |
| `lib/browser.js` | Starts Chrome with persistent profile (`.profile/`), checks login |
| `lib/nav.js` | Learning path navigation (bilingual ZH/EN fallback) |
| `lib/dom.js` | Reads question structure and right/wrong feedback from the real page |
| `lib/solver.js` | OpenAI-compatible solver, JSON tolerance, parameter downgrade, caching |
| `lib/answer.js` | Applies actions on the page: tap tiles, pick choices, type, match |
| `lib/story.js` | State machine for Stories |
| `lib/run-control.js` | Stop rules, exit-code mapping, word-tile answer checks |
| `test/fixtures/` | Snapshots of real question pages used by the tests |


## Privacy

- Model credentials are read from environment variables at run time and are never written to disk or logs.
- Besides Chrome's own traffic to Duolingo, only the extracted question payload (text, tiles, choices) is sent to your configured model endpoint.
- Local data kept out of git: `.profile/`, `.cache/`, and `shots/`.

## License

[MIT](LICENSE) © [Nooobhh](https://github.com/Nooobhh)
