# Rules for every research worker in this lab

You work for Chief 2, the research director. The question tonight: **what is the smallest, most idiomatic Effect-based
programming model for Kalfa?** The owner's hypothesis is that Kalfa should be a set of composable Effect libraries that
hands as much of the programming model as possible to Effect and owns only the semantics it really needs. We are asked to
challenge that, with runnable evidence and counterexamples. What we learn matters more than what we finish.

## Where things are

- The lab: `/home/user/tea-fabrika/lab`. Read `SPEC.md` first if you build a contender.
- Installed there: `effect` 4.2.2, `@effect/platform-node`, `@effect/sql-sqlite-node`, `@effect/vitest`, `vitest` 5,
  TypeScript 7. Node 22 runs `.ts` files directly (erasable syntax only, so no enums, namespaces or parameter properties).
- Upstream Effect, read-only: the source in `lab/node_modules/effect/src`, and a full clone with tests, docs, `ai-docs/`,
  `LLMS.md` and `MIGRATION.md` at `/tmp/claude-0/s/229552362800/scratchpad/effect-upstream`.
- Today's Kalfa: `/home/user/tea-fabrika/kalfa/program` (start with its `README.md`), and today's example programs in
  `lab/reference/first-pack/`.

**Your memory of Effect is older than this version.** Version 4 moved a lot: STM became `Effect.tx` with `TxRef` and the
other `Tx*` modules, `Context.Tag` became `Context.Service`, and the once unstable modules are now `effect/workflow`,
`effect/cluster`, `effect/persistence`, `effect/eventlog`, `effect/reactivity`, `effect/sql`, `effect/rpc`. Check every
API in the source or by running it before you rely on it.

## Limits

- Write only inside your own folder. Read anything. Never edit `lab/package.json`, `lab/tsconfig.json`, `lab/SPEC.md`,
  another worker's folder or any product package.
- No `git commit`, `push`, `checkout`, `stash` or `reset`. No GitHub posts. No paid API calls. No network except reading
  the npm registry.
- If you need another package, give your folder its own `package.json` and run `npm install` inside your folder, with
  exact versions.
- This machine has 4 cores and about ten other workers. Put `nice -n 10` before heavy commands. Run only your own tests:
  from `lab/`, `nice -n 10 npx vitest run <your folder>`. Check types with `nice -n 10 npx tsc --noEmit -p <your folder>`
  after you add a `tsconfig.json` there: `{ "extends": "../../tsconfig.json", "include": ["**/*.ts"] }`.
- No positional state identity and no hook-style ordering rules, in anything you design.

## How to work

- Run `date -u` when you start. Aim to hand in within 90 minutes. Write your report file early and keep it current, so
  that a cut-off still leaves results.
- Prefer a small thing that runs over a large thing that is described. Prefer a counterexample over an argument.
- Keep findings and guesses apart. Say how you know each thing: the source file and line, or the test that shows it.
- Tell a failure whole. "I could not make this work, here is the error" is a result.
- This repo is public: no secrets, no personal names. Write in plain everyday words and short sentences, the answer
  first, American English, no em dashes.

## Your last message

At most 400 words, to Chief 2: your verdict first, then the three to five findings that matter most with their file
paths, then what surprised you, then what you could not do. The detail lives in your files.
