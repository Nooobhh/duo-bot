---
name: duo-bot
description: Complete Duolingo daily quests with duo-bot from any CLI agent. Use when asked to run daily practice, interpret RESULT output, or investigate a stuck duo-bot run within strict repair limits.
---

# Duolingo daily practice

Run commands from the repository root. Use Node.js, Google Chrome and the installed Playwright dependency (`npm install` if needed). Never operate the browser manually on the user's behalf.

## Configure

Read model configuration from the environment; never print keys or write them into source files:

- Base URL: `DUO_API_BASE` or `OPENAI_BASE_URL` (required; an OpenAI-compatible base URL or full `/chat/completions` endpoint).
- Key: `DUO_API_KEY` or `OPENAI_API_KEY` (required except for localhost / 127.0.0.1 endpoints).
- Model: `DUO_MODEL` or `OPENAI_MODEL` (required; no default).
- Optional site: `DUO_BASE_URL` (default `https://www.duolingo.com`).
- Optional browser locale: `DUO_LOCALE` (default `zh-CN`).
- Optional browser time zone: `DUO_TZ` (default `Asia/Shanghai`).

## Run and interpret

```sh
node run.js --max-activities 8 --max-minutes 50
```

Read both the exit status and the last stdout line, `RESULT {...}`. Keep its log and evidence paths when reporting:

| Exit | Meaning | Next step |
|---|---|---|
| 0 | Complete, `ok: true`, no stuck/aborted activity | Finish |
| 2 | `not-logged-in` | Stop; ask the user to run `node login.js` manually in a terminal |
| 3 | Incomplete, stuck, entry failed, or model unavailable | Inspect evidence; apply only the limited repair flow below |
| 1 | Uncaught exception / runtime error | Stop and report the error |

When `ok: true` and `note: "already-complete"`, stop without extra lessons by default, especially unattended. In an interactive conversation only, ask whether the user wants extra practice. Run this only after their approval:

```sh
node run.js --force-activities --max-activities 3 --max-minutes 25
```

On exit 2 or `not-logged-in`, stop immediately. Tell the user to run `node login.js` themselves. Do not attempt authentication, manipulate credentials, retry login, or repair the login flow.

## Limited self-repair

Only consider repair for `card-entry-not-found`, `no-start-bubble`, `stuckQuestion`, `storyStuck`, or failure to enter a lesson.

1. **Inspect before editing.** Read `RESULT`, the latest `run-*.log`, and the associated `shots/` screenshot, `.html`, and `.tree.json` evidence. Missing evidence is not permission to guess. Do not change code based on speculation.
2. **Whitelist only.** Repair only a demonstrated instance of one of these known blockers:
   - Promotion / app-download overlays: `lib/nav.js` → `dismissPromo`.
   - Obscured chest / start bubble: `lib/nav.js` → `openChest`, `pickCandidates` (`onTop`, `inView`, `area`).
   - Start bubble not found due to scrolling: `lib/nav.js` → `enterLesson` scroll fallback.
   - Radio / listen-and-match nodes: `lib/nav.js` → `deferRadio`; inspect `run.js` listenOnly quit handling.
3. **Edit boundary.** Modify only `lib/*.js`. The `run.js` reference above is diagnostic only, not an exception to this boundary. If it needs a change outside `lib/*.js`, stop and report it for a developer. Run `npm test` after any allowed edit; do not retry a run with failing tests.
4. **One retry only.** After a verified repair, rerun at most once with a reduced budget:
   ```sh
   node run.js --max-activities 5 --max-minutes 30
   ```
5. **Stop rule.** If the retry still gets stuck, or the blocker is outside the whitelist, stop immediately without further edits or runs. Briefly report progress, blocker, operations attempted, and the `shots/` evidence paths.

Do not manually drive the browser, troubleshoot login, or change any external scheduler / scheduled-task configuration. Keep `.profile/`, `.cache/`, and `shots/` private; they contain session data and learning history.
