---
name: duo-bot
description: Complete Duolingo daily quests with duo-bot from any CLI agent. Use when asked to run daily practice, interpret RESULT output, or investigate a stuck duo-bot run.
---

# Duolingo daily practice

Run commands from the repository root. Use Node.js, Google Chrome and installed Playwright (`npm install` if needed). Never operate the browser manually on the user's behalf.

## Agent mode (no model API)

Any shell-capable CLI agent (Claude Code, Alma, Codex, etc.) can answer using its own model; no model API environment is needed. Start the run in the background, then repeatedly ask for a question, decide, and answer:

```sh
node run.js --agent-io --max-activities 8 --max-minutes 50 > /tmp/duo-run.log 2>&1 &
node agent.js wait
node agent.js answer '{"action":"pick","index":0}'
node agent.js wait
```

Use `DUO_ANSWERER=agent` instead of the flag if preferred. `wait` prints the current question id, allowed actions, and question JSON. Choose a decision that matches the question and answer with `node agent.js answer '<decision JSON>'`; alternatively use `node agent.js answer --file path` or `node agent.js answer -` (stdin). Repeat `wait` → decide → `answer` until `wait` prints `RESULT {...}` as its last line. If an answer fails validation, `wait` shows the same question again with the rejection reason; submit one corrected answer.

Decision formats are: `{"action":"order","picks":[...]}`, `{"action":"pick","index":0}`, `{"action":"type","text":"..."}`, `{"action":"pairs","pairs":[["...","..."]]}`, or `{"action":"skip","reason":"..."}`. Only use actions listed for the request; skip is unavailable when `noSkip` is true. If an optional model configuration (`DUO_API_BASE`/`DUO_API_KEY`/`DUO_MODEL` or `OPENAI_*`) exists, it is used only as fallback after agent timeout or an invalid retry. Timeout defaults to 600 seconds (`DUO_AGENT_TIMEOUT`).

Exit codes: 0 complete, 2 not logged in, 3 incomplete/stuck, 1 runtime error. The session files live under `.cache/agent` (or `DUO_AGENT_DIR`); the run removes `current.json` on finish and saves `result.json` in its session.

## Model mode

Without agent mode, configure an OpenAI-compatible API using `DUO_API_BASE` or `OPENAI_BASE_URL`, `DUO_API_KEY` or `OPENAI_API_KEY`, and `DUO_MODEL` or `OPENAI_MODEL`. A key can be omitted for localhost endpoints. Site/locale overrides: `DUO_BASE_URL` (default `https://www.duolingo.com`), `DUO_LOCALE` (default `zh-CN`), `DUO_TZ` (default `Asia/Shanghai`).

## Run and interpret

```sh
node run.js --max-activities 8 --max-minutes 50
```

Add `--api` (or set `DUO_TRANSPORT=api`) to run the lesson loop over the HTTP protocol instead of the browser page — no model call, answers come from the session response. Keep it off for the original browser DOM path.

Read both exit status and the last stdout line, `RESULT {...}`. Keep its log and evidence paths when reporting:

| Exit | Meaning | Next step |
|---|---|---|
| 0 | Complete, `ok: true`, no stuck/aborted activity | Finish |
| 2 | `not-logged-in` | Stop; ask the user to run `node login.js` manually |
| 3 | Incomplete, stuck, entry failed, or model unavailable | Report result and evidence to user; ask whether/how to fix |
| 1 | Uncaught exception / runtime error | Stop and report the error |

When `ok: true` and `note: "already-complete"`, stop without extra lessons by default. In an interactive conversation, ask whether the user wants extra practice before running `node run.js --force-activities --max-activities 3 --max-minutes 25`.

On exit 2 or `not-logged-in`, stop immediately. Tell the user to run `node login.js` themselves. Do not attempt authentication, manipulate credentials, retry login, or repair the login flow.

## Stuck runs and evidence

When a run ends stuck or with exit code 3, report the `RESULT`, the last log lines, and the screenshot / `.html` / `.tree.json` evidence paths. Ask the user whether they want a fix and how to proceed. **Do not edit code or rule files by yourself**, and do not automatically learn rules or retry. Only make code changes after the user explicitly approves them. Known blocker areas that may help the user's decision: promotion overlays / chest and start-bubble navigation (`lib/nav.js`), radio/listen-and-match handling (`lib/nav.js`, `run.js`), and unrecognized question/story states (`lib/dom.js`, `lib/story.js`).

Do not manually drive the browser, troubleshoot login, or change external scheduler configuration. Keep `.profile/`, `.cache/`, and `shots/` private; they contain session data and learning history.
