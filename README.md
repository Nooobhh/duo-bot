<h1 align="center">duo-bot</h1>
<p align="center"><b>Drives a real Chrome with Playwright to work through lessons along the learning path on Duolingo (duolingo.cn) and finish the three daily quests.</b></p>
<p align="center"><a href="#quick-start">Quick start</a> · <a href="https://github.com/Nooobhh/duo-bot/releases">Releases</a> · English · <a href="README.zh-CN.md">简体中文</a></p>

## Is it for you?

You have a duolingo.cn account (the English course for Chinese speakers) and want the three daily quests done every day without sitting through the lessons yourself.

- **It uses the real site.** A real Chrome with your own login does what you would do: open the learning path, start the next lesson, answer, continue. It doesn't call the site's API.
- **It only does what the quests need.** When all three are already done, it doesn't start a lesson.
- **It stops rather than guesses.** Anything it doesn't recognize ends the run and leaves a screenshot and the page structure behind. It never clicks "quit" and never jumps to a different lesson.

It is built for one account on one computer, with Alma running on it to supply the model.

## Quick start

**1 · Install.** You need Node, Google Chrome (it launches with `channel: 'chrome'`), and Alma running with a `magpie` provider set up.

```bash
npm install
```

**2 · Log in once.** A Chrome window opens on the login page. Log in by hand (code, QR or Google) within 10 minutes. The script only watches the page and closes the window once it sees you are logged in. The session is kept in `.profile/`.

```bash
node login.js
```

**3 · Run.**

```bash
node run.js            # headless; does nothing if the three quests are already done
node run.js --headed   # watch it work
```

## Finish the daily quests

Each run first reads the three daily quests from the learn page. If they are not all done, it walks the learning path: opens a chest that is in the way, passes radio nodes, and starts the current lesson. It answers question by question, goes back to the learn page after each lesson to check the quests again, and stops once all three are done.

Lessons and Stories are both handled. Listening and speaking questions are skipped.

| Option | Default | What it does |
|---|---|---|
| `--max-activities N` | 12 | Do at most N lessons or stories |
| `--max-minutes N` | 60 | Time budget for the run |
| `--headed` | off | Show the browser window |
| `--force-activities` | off | Do N activities even when the quests are done (for stability tests) |

## Answers from a model

Each question is read from the page (sentence, blanks, word tiles, choices, matching pairs) and sent to a model as structured data. The model returns one action: tap these tiles, pick this choice, type this text, match these pairs, or skip.

- The model goes through Alma's `magpie` provider, an OpenAI-compatible endpoint. The default model is `auto/deepseek-v4.1-flash`; set `DUO_MODEL` to use another.
- Answers are cached, so a repeated question doesn't go to the model again.
- After a wrong answer, the correct answer the page shows is remembered. When the question comes up again, the model gets it as a hint.
- If the model can't answer, it presses "skip" to see the correct answer, and answers with it when the question comes back.
- If the endpoint times out or is busy, it waits and retries a few times before giving up.

## Stops and leaves evidence

The run stops when:

- it can't recognize the page, or a step times out (for example, a question doesn't move on after submitting);
- an answer couldn't be put on the page safely;
- the same question fails twice in one run;
- the model can't answer and the page has no skip button, or the model endpoint stays down;
- it can't enter a lesson, or a finished lesson doesn't lead back to the learning path;
- the login has expired.

When it stops partway through a lesson or story, it saves a full-page screenshot and the current question's page structure (`.html` plus a `.tree.json` snapshot) in `shots/`. The page structure is also saved for every question the model couldn't answer.

Every run writes a log to `shots/`, and its last line on stdout is `RESULT {...}`: the outcome as JSON, with the log's path.

## Runs every day

An Alma scheduled task runs it once a day at 1:00 Los Angeles time, just after the site's day rolls over in this machine's time zone:

```bash
node run.js --max-activities 8 --max-minutes 50
```

When all three quests are done it stays quiet. When they aren't, it got stuck, or the login expired, it says why in Alma's main chat, with the path to what it saved.

## How it fits together

```
 Alma scheduled task ── node run.js ──▶ Chrome (.profile/) ──▶ duolingo.cn
                            │
                            ├─ lib/nav.js     learning path → current lesson
                            ├─ lib/dom.js     read the question and the verdict
                            ├─ lib/solver.js  ──▶ model (Alma's magpie provider), cache in .cache/
                            ├─ lib/answer.js  tap, pick, type, match
                            └─ RESULT line, log, evidence in shots/ ──▶ Alma speaks up only when not done
```

## Development

```bash
npm test                # unit tests with node --test; no browser
node probe.js           # read the learn page only
node probe.js --enter   # start a lesson and read the first question
node run.js --force-activities --max-activities 10   # stability test: N lessons even when the quests are done
```

`run.js` and `probe.js` use the real account. Set `DUO_VERBOSE=1` to log each question sent to the model.

| Path | What |
|---|---|
| `run.js` | Main flow: check quests → enter a lesson → answer each question → finish → check again |
| `lib/browser.js` | Starts Chrome with a persistent profile (`.profile/`), checks the login |
| `lib/nav.js` | Learning path: open chests, pass radio nodes, enter the current lesson |
| `lib/dom.js` | Reads the question (sentence, blanks, tiles, choices, pairs) and the right/wrong verdict from the real page |
| `lib/solver.js` | Asks the model; answer cache; remembers correct answers after a mistake |
| `lib/answer.js` | Puts the answer on the page: tap tiles, pick choices, type, match |
| `lib/story.js` | State machine for Stories |
| `lib/run-control.js` | Stop rules, word-tile answer checks |
| `test/fixtures/` | Snapshots of real question pages used by the tests |

## Privacy

- The model key is read from Alma's local API at run time. It is never written to disk or to the logs.
- Besides the browser's own traffic to duolingo.cn, only the question as read from the page (text, tiles, choices) leaves the machine, sent to the model endpoint.
- Local data, kept out of git: `.profile/` (login session), `.cache/solve.json` (answer cache), `.cache/hints.json` (correct answers the page showed after mistakes), `shots/` (run logs, screenshots, and the page structure of questions where it got stuck or the model couldn't answer).
