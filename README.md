<h1 align="center">duo-bot</h1>
<p align="center"><b>Drives a real Chrome with Playwright to work through lessons along the learning path on Duolingo (duolingo.com) and finish the three daily quests.</b></p>
<p align="center"><a href="#quick-start">Quick start</a> · <a href="SKILL.md">SKILL.md</a> · <a href="https://github.com/Nooobhh/duo-bot/releases">Releases</a> · English · <a href="README.zh-CN.md">简体中文</a></p>

## Is it for you?

You have a Duolingo account and want the three daily quests done automatically without sitting through every lesson yourself—using any OpenAI-compatible model and any CLI/coding agent (or cron).

- **It uses the real site.** A real Chrome with your own login does what you would do: open the learning path, start the next lesson, answer, continue. It doesn't call unofficial site APIs.
- **It only does what the quests need.** When all three are already done, it exits cleanly without starting extra lessons.
- **It stops rather than guesses.** Anything it doesn't recognize ends the run and leaves a screenshot and the page structure behind.
- **Agent-agnostic and minimal.** Only `playwright` is in `package.json`; model calls use Node's built-in `fetch` and standard OpenAI-compatible environment variables.

## Quick start

**1 · Install.** You need Node.js 18+ and Google Chrome (launched with `channel: 'chrome'`).

```bash
npm install
```

**2 · Choose how questions are answered.** Model mode uses an OpenAI-compatible API; for a CLI agent's own model, skip model configuration and use Agent mode:

```bash
node run.js --agent-io --headed
# in another terminal / agent loop:
node agent.js wait
node agent.js answer '{"action":"pick","index":0}'
```

See [SKILL.md](SKILL.md) for the complete wait → decide → answer loop. Agent mode is usable as a skill from any shell-capable CLI agent (Claude Code, Alma, Codex, etc.). Model environment variables are optional and used only as fallback after an agent timeout or invalid retry.

**Model mode · configure an OpenAI-compatible model.**

```bash
export DUO_API_BASE="https://api.openai.com/v1"   # or OPENAI_BASE_URL
export DUO_API_KEY="sk-..."                       # or OPENAI_API_KEY (optional for localhost)
export DUO_MODEL="gpt-4o-mini"                    # or OPENAI_MODEL
```

Optional site / locale overrides:

- `DUO_BASE_URL` — default `https://www.duolingo.com`
- `DUO_LOCALE` — default `zh-CN`
- `DUO_TZ` — default `Asia/Shanghai`

**3 · Log in once.** A Chrome window opens on the login page. Log in by hand (code, QR or Google) within 10 minutes. The script only watches the page and closes the window once it sees you are logged in. The session is kept in `.profile/`.

```bash
node login.js
```

**4 · Run.**

```bash
node run.js            # headless; exits 0 immediately if the three quests are already done
node run.js --headed   # watch it work
```

## Finish the daily quests

Each run first reads the three daily quests. If they are not all done, it walks the learning path: opens chests in the way, defers radio nodes, and starts the current lesson. It answers question by question, returns to the learning path after each lesson to re-check the quests, and stops once all three are done.

Lessons and Stories are both handled. Listening and speaking questions are skipped (if a listen-and-match activity cannot be exited after 2 attempts, the run stops and saves evidence).

| Option | Default | What it does |
|---|---|---|
| `--max-activities N` | 12 | Do at most N lessons or stories |
| `--max-minutes N` | 60 | Time budget for the run |
| `--headed` | off | Show the browser window |
| `--force-activities` | off | Do N activities even when the quests are done (for stability tests) |
| `--agent-io` | off | Use file-based questions for an external CLI agent (`DUO_ANSWERER=agent` also enables it) |
| `--api` | off | Run lessons over the plain HTTP protocol (`DUO_TRANSPORT=api` also enables it) |

`--api` is the second path: it uses the `.profile` session cookie to talk to the lesson protocol directly — `POST /2023-05-23/sessions` (the response carries the answers), `PUT /2023-05-23/sessions/{id}` to settle, and `stories.duolingo.com/api2/stories/{id}/complete` for stories. No page driving and no model; quest completion is still read from the quest page (there is no API for it). Without `--api` the original browser DOM path runs.

## Agent answers without a model API

Run `node run.js --agent-io` (or set `DUO_ANSWERER=agent`) and loop through `node agent.js wait` → decide using your CLI agent's own model → `node agent.js answer '<JSON>'`. The helper supports `--file` and stdin (`-`) too. Questions request one `order`, `pick`, `type`, `pairs`, or `skip` decision. See [SKILL.md](SKILL.md) for full command and exit-code handling. Any shell-capable CLI agent can use this skill; model API variables are optional fallback only.

## Answers from a model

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
| `2` | Not logged in (`error: "not-logged-in"`) — run `node login.js` |
| `3` | Incomplete, stuck, failed to enter a lesson, or model unavailable |
| `1` | Uncaught runtime exception |

When a run stops partway through a lesson or story, it saves a screenshot and the question DOM (`.html` + `.tree.json`) in `shots/`.

## Using with any CLI / coding agent

See [SKILL.md](SKILL.md) for the agent-agnostic runbook: the Agent-mode `wait` → decide → `answer` loop, standard model-mode command, `RESULT` / exit-code handling, default stop behavior when quests are already complete, and the rule to report stuck evidence to the user instead of editing code on its own.

## How it fits together

```
 CLI Agent / cron ── node run.js ──▶ Chrome (.profile/) ──▶ duolingo.com
                         │
                         ├─ lib/nav.js     learning path → current lesson
                         ├─ lib/dom.js     read the question and the verdict
                         ├─ lib/solver.js  ──▶ OpenAI-compatible model, cache in .cache/
                         ├─ lib/answer.js  tap, pick, type, match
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
| `run.js` | Main flow: check quests → enter lesson → answer → settle → re-check |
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
