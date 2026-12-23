---
name: duo-bot
description: Duolingo daily check-in with duo-bot from any CLI agent. Use when asked to run daily practice / check-in, interpret RESULT output, or investigate a stuck duo-bot run.
---

# Duolingo daily check-in

Run commands from the repository root. Needs Node.js 18+ and Google Chrome (`npm install` if needed). Never operate the browser manually on the user's behalf.

`run.js` defaults to the **API path**: it calls the lesson protocol directly with the logged-in cookie in `.profile/` — no page driving, no model, answers come from the session response. `--dom` switches to the browser DOM page, which needs answers from a model or `--agent-io`.

## Run (API, default)

```sh
node run.js --max-activities 8 --max-minutes 50
```

Read the exit status and the last stdout line, `RESULT {...}`. Keep its log and evidence paths when reporting:

| Exit | Meaning | Next step |
|---|---|---|
| 0 | Complete, `ok: true`, no stuck/aborted activity | Finish |
| 2 | `not-logged-in` (`loginUrl` in RESULT) | Stop; give the user the login link / ask them to run `node login.js` |
| 3 | Incomplete, stuck, failed, or model unavailable | Report result and evidence to user; ask whether/how to fix |
| 1 | Uncaught exception / runtime error | Stop and report the error |

When `ok: true` and `note: "already-complete"`, stop without extra lessons by default. In an interactive conversation, ask whether the user wants extra practice before running `node run.js --force-activities --max-activities 3 --max-minutes 25`.

On exit 2 or `not-logged-in`, stop immediately. The run prints the login link (`https://www.duolingo.com/login`, also `loginUrl` in `RESULT`); tell the user to open it or run `node login.js` themselves to log in once. Login state is kept in `.profile/` and reused afterwards. Do not ask for or handle credentials, attempt authentication, retry login, or repair the login flow.

`--api` is the default (same as omitting it); `--dom` selects the browser page path.

## DOM mode (opt-in)

Use `--dom` when the API path is unwanted or fails. It drives the real Chrome page:

- Model answers: set `DUO_API_BASE` / `DUO_API_KEY` / `DUO_MODEL` (or `OPENAI_*`), then `node run.js --dom --max-activities 8 --max-minutes 50`.
- No model API: `node run.js --dom --agent-io --max-activities 8 --max-minutes 50` (or set `DUO_ANSWERER=agent`), then loop `wait` → decide → `answer`:

```sh
node run.js --dom --agent-io --max-activities 8 --max-minutes 50 > /tmp/duo-run.log 2>&1 &
node agent.js wait
node agent.js answer '{"action":"pick","index":0}'
```

`wait` prints the current question id, allowed actions, and question JSON. Choose a decision that matches the question and answer with `node agent.js answer '<decision JSON>'`; alternatively use `node agent.js answer --file path` or `node agent.js answer -` (stdin). Repeat `wait` → decide → `answer` until `wait` prints `RESULT {...}` as its last line. If an answer fails validation, `wait` shows the same question again with the rejection reason; submit one corrected answer.

Decision formats are: `{"action":"order","picks":[...]}`, `{"action":"pick","index":0}`, `{"action":"type","text":"..."}`, `{"action":"pairs","pairs":[["...","..."]]}`, or `{"action":"skip","reason":"..."}`. Only use actions listed for the request; skip is unavailable when `noSkip` is true. If an optional model configuration (`DUO_API_BASE`/`DUO_API_KEY`/`DUO_MODEL` or `OPENAI_*`) exists, it is used only as fallback after agent timeout or an invalid retry. Timeout defaults to 600 seconds (`DUO_AGENT_TIMEOUT`).

Exit codes: 0 complete, 2 not logged in, 3 incomplete/stuck, 1 runtime error. The session files live under `.cache/agent` (or `DUO_AGENT_DIR`); the run removes `current.json` on finish and saves `result.json` in its session.

## Stuck runs and evidence

When a run ends stuck or with exit code 3, report the `RESULT`, the last log lines, and the screenshot / `.html` / `.tree.json` evidence paths (API mode may report `apiFailure` instead of screenshots). Ask the user whether they want a fix and how to proceed. **Do not edit code or rule files by yourself**, and do not automatically learn rules or retry. Only make code changes after the user explicitly approves them. Known blocker areas that may help the user's decision: promotion overlays / chest and start-bubble navigation (`lib/nav.js`), radio/listen-and-match handling (`lib/nav.js`, `run.js`), and unrecognized question/story states (`lib/dom.js`, `lib/story.js`).

## Risks of API mode

API mode calls Duolingo's internal HTTP endpoints directly (session start, settle, story completion). They are not an official public API, may violate Duolingo's terms of service, and bypassing normal page interaction can trigger abuse detection (rate limits or account restrictions) — tell the user when they ask about risk, and prefer `--dom` if they are cautious. Internal endpoints can change at any time; when a call fails the run stops (`report.apiFailure`) and does not retry blindly.

Do not manually drive the browser, troubleshoot login, or change external scheduler configuration. Keep `.profile/`, `.cache/`, and `shots/` private; they contain session data and learning history.
