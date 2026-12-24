# Rules for every research worker in this lab

You work for Chief 2, the research director. The question tonight: **what is the smallest, most idiomatic Effect-based
programming model for Kalfa?** The owner's hypothesis is that Kalfa should be a set of composable Effect libraries that
hands as much of the programming model as possible to Effect and owns only the semantics it really needs. We are asked to
challenge that, with runnable evidence and counterexamples. What we learn matters more than what we finish.

Each worker is its own cloud session with its own machine. The owner allowed these sessions and these throwaway
prototypes for tonight. Product code, product APIs and safety boundaries stay as they are.

## Set up, once

```sh
cd lab && npm install            # effect 4.2.2, @effect/platform-node, @effect/sql-sqlite-node, @effect/vitest, vitest 5, TypeScript 7
npx vitest run smoke             # proves the lab runs
git clone --depth 1 https://github.com/Effect-TS/effect.git /tmp/effect-upstream   # upstream with tests, docs, ai-docs/, LLMS.md, MIGRATION.md
```

If the clone is refused, carry on with `lab/node_modules/effect/src`, which is the same 4.2.2 source without the tests,
and say so in your report. Do not run the monorepo's own install or its test suites. You do not need them.

Your checkout starts on the lab's branch, `claude/jolly-brown-9zpbsj`. Your folder may already hold a few files from an
earlier worker that was stopped part way. Read them, keep what is good, and delete what is not.

## Where things are

- The lab: `lab/` in the repo. Read `lab/SPEC.md` first if you build a contender.
- Node 22 runs `.ts` files directly (erasable syntax only, so no enums, namespaces or parameter properties).
- Upstream Effect, read-only: `lab/node_modules/effect/src`, and the clone above.
- Today's Kalfa: `kalfa/program` (start with its `README.md`), and today's example programs in
  `lab/reference/first-pack/`.

**Your memory of Effect is older than this version.** Version 4 moved a lot: STM became `Effect.tx` with `TxRef` and the
other `Tx*` modules, `Context.Tag` became `Context.Service`, and the once unstable modules are now `effect/workflow`,
`effect/cluster`, `effect/persistence`, `effect/eventlog`, `effect/reactivity`, `effect/sql`, `effect/rpc`. Check every
API in the source or by running it before you rely on it.

## Limits

- Write only inside your own folder under `lab/`. Read anything. Never edit `lab/package.json`, `lab/tsconfig.json`,
  `lab/SPEC.md`, `lab/WORKERS.md`, another worker's folder or any product package.
- **Git:** commit only your own folder, and push only to the one branch your session was given. Commit and push early
  and often, at least every 20 minutes: your machine is thrown away when the session ends, and a push is the only thing
  that survives. No pull request. No force push. End each commit message as your session's instructions say.
- No GitHub comments, issues or reviews. No paid API calls. No new cloud sessions, schedules or triggers. Network use is
  limited to the npm registry and the one upstream clone above.
- If you need another package, give your folder its own `package.json` and run `npm install` inside your folder, with
  exact versions.
- Run your own tests from `lab/`: `npx vitest run <your folder>`. Check types with `npx tsc --noEmit -p <your folder>`
  after you add a `tsconfig.json` there: `{ "extends": "../../tsconfig.json", "include": ["**/*.ts"] }`.
- No positional state identity and no hook-style ordering rules, in anything you design.

## Three house rules that bear on your work

- **Read `lab/node_modules/effect/AGENTS.md` in full before you write Effect code.** It ships inside the installed
  package, so it matches 4.2.2. This is a standing rule of this repo.
- **Judge a design by its properties, never its size:** what is lost, what holds, how it reads, how it fails. Still
  count your owned lines and concepts, as a fact to report, not as the score.
- **Two laws Kalfa already holds** (`.kalfa/guidelines/practice/saved-state.md`): a stop at any step is the same run as
  no stop (stop at each message, save the state through text, start from it, and the rest of the run matches), and a
  replay runs code again but never repeats work that only an agent, a person or the outside world can do (that answer is
  recorded once). Say whether your model keeps both, with a test.

## How to work

- Run `date -u` when you start. Aim to hand in within 90 minutes. Write your report file early and keep it current, so
  that a cut-off still leaves results.
- Prefer a small thing that runs over a large thing that is described. Prefer a counterexample over an argument.
- Keep findings and guesses apart. Say how you know each thing: the source file and line, or the test that shows it.
- Tell a failure whole. "I could not make this work, here is the error" is a result.
- This repo is public: no secrets, no personal names. Write in plain everyday words and short sentences, the answer
  first, American English, no em dashes.
- Work through ordinary obstacles yourself. Nobody is watching your session, so never stop to ask a question: make the
  call, write down what you chose and why, and go on.

## Handing in

1. Commit and push your folder to your branch.
2. Send one message to Chief 2 with the `send_message` tool of the `claude-code-remote` server, to session
   `session_015QKFcvVvYYfRSMPaXTTtkD`. At most 400 words: your branch and last commit first, then your verdict, then the
   three to five findings that matter most with their file paths, then what surprised you, then what you could not do.
   The detail lives in your files.
3. Send an earlier, shorter message the moment you find something that changes the picture (a counterexample, a thing
   upstream already does, a thing that cannot work). Do not save it for the end.

If you have no such tool, push and stop: Chief 2 reads the branches.
