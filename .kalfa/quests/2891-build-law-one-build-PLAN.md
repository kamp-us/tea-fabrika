# Plan: fabrika's build laws build once where every run builds the same thing (ticket 2891)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2891. Version: `next/`. File: `next/apps/fabrika/src/build.integration.test.ts`
only. No product code changes. Installed (from `pnpm-lock.yaml`): effect 4.1.3, @effect/platform-node 4.1.3, fast-check
4.10.2, rolldown 1.2.13, Node 26.13.

**The answer.** Two laws in this file build the exact same thing on every run. Each now builds it once per law and
reuses it. Every law keeps its title, seed, `numRuns`, examples, timeout and every `expect`.

1. **"generated build attempts"** (154 s on CI). Every run's first pick is a build with no input at all except the
   run's fresh `out`, and the bytes do not depend on `out`. The law builds once, runs today's tab checks on that real
   build, and each run's first pick copies that output into its own `out`. Every later pick (build, glob failure,
   write failure, Compiler failure) stays a real `build` call. At full depth that is 1 build instead of 30 first
   builds: about 86 s less, so about 68 s.
2. **"sealed program plant"** (9.8 s on CI). Its `build({ out })` takes nothing from the generated input; the input
   only names the file the second Rolldown check writes. It builds once and checks the tables once; each run still
   writes and bundles the program source under its own name. About 6.5 s less.

The file should go from 307 s to about 215 s on CI. The other slow laws in the file build something different on each
run (the generated name is part of the input), so nothing there is a pure repeat. Their remaining cost is product and
is under Findings.

## Answers to the lead's three questions

- **Does `build` write anything outside `out`?** Only beside it, and it cleans up. `publish` in
  `next/packages/libfabrika/src/node/build/build.ts` makes `.fabrika-build-*` and `<that>.old` in `dirname(out)`, and
  its `Effect.ensuring` removes both on every exit (lines 395 to 434). Every Rolldown call uses `generate`, not `write`
  (`bundle.ts` line 172), so bundles stay in memory. The generated entries (`program.generated.ts`,
  `window.*.generated.ts`) are virtual: a plugin's `resolveId` and `load` answer them, nothing writes them. The CSS
  step only reads. So what is under `out` after a build is everything the build leaves on disk. L2 below turns that into
  a checked claim on every law run: the shared build's folder holds only `dist` afterward.
- **Does the output depend on the `out` path?** No. `out` reaches only `publish` and the returned `brain` path
  (`join(out, "brain.mjs")`); no bundle sees it (each bundles from `root` and `entry`). libfabrika already proves the
  bytes carry no home path and no build time: "same file: clean builds ignore time and checkout path for equal chaos"
  in `next/packages/libfabrika/src/node/build/build-one-file.integration.test.ts` line 422. And no check in the walk
  compares a run's bytes with another run's: each run compares `out` with its own `good`, taken after the copy.
- **Do the first-build checks still run on a real build?** Yes, once per law run, on the shared build, which is a real
  `build` into a fresh folder where no `out` exists yet (the same path today's first pick takes). They also run on every
  later build pick: 6 at full depth, 0 at fast depth (today's count too; see Findings). What goes away is the same
  checks repeated 29 more times on byte-identical output.

## Measured

CI run https://github.com/kamp-us/tea-fabrika/actions/runs/46429736307, integration job, this file (11 laws, 307.0 s):

| Law                                                      |                s | Builds a law run                        | s per build |
| -------------------------------------------------------- | ---------------: | --------------------------------------- | ----------: |
| generated build attempts                                 |            154.1 | 36 real + 16 slow failures (full depth) |        2.96 |
| Compiler plant: calling compile without check            |             31.9 | 3 runs x (1 good + 3 refused) = 12      |        2.66 |
| Compiler plant: checking transformed files               |             28.9 | 3 x (1 + 2) = 9                         |        3.22 |
| discovery keeps program TSX                              |             20.9 | 3 x (1 + 1) = 6                         |        3.48 |
| default discovery checks a view                          |             17.4 | 3 x (1 + 1) = 6                         |        2.90 |
| every reachable TSX input passes the Compiler check (x3) | 12.1, 12.1, 11.8 | 3 x (1 + 1) = 6 each                    |         2.0 |
| sealed program plant                                     |              9.8 | 3 x 1, plus a small Rolldown check      |   about 3.2 |
| Compiler ledger rows use the same repo-relative paths    |              8.0 | 3 x 1                                   |        2.65 |
| discovery plant                                          |          under 1 | glob fails in about 1 ms                |             |

The walk's picks, counted by running the law's own generator (`fc.array(fc.nat(), { minLength: 1, maxLength: 3 })`,
seed 119120) in a scratch script with the law's move rule, no build:

| Depth | Runs | (a) first pick | (b) later build | (c) glob | (d) writeFileString | (e) compiler |
| ----- | ---: | -------------: | --------------: | -------: | ------------------: | -----------: |
| fast  |    3 |              3 |               0 |        2 |                   2 |            1 |
| full  |   30 |             30 |               6 |        6 |                   9 |            7 |

So at full depth 30 of 36 successful builds are first picks, all with the same input. (d) and (e) cost a whole build
each (see Findings); (c) fails before any bundle.

The `law` helper's `examples: [[chosen]]` counts inside `numRuns`: 3 runs, names `view`, `ez092`, `h504` (same
script).

## How others do it

- **Build an expensive, input-free fixture once and share it.** pytest's `scope="module"` / `"session"` fixtures and
  Vitest's `beforeAll` (and its file-scoped `test.extend` fixtures) exist for this. `next/` acquires a resource in a
  scope, never in an `afterEach` (`next/AGENTS.md`), so the shared build lives in `Effect.scoped` around the law's
  body, with `fs.makeTempDirectoryScoped`, as the P14 law already does for each run.
- **Seed the "last good output" by writing it, not by building it.** libfabrika's own table laws do exactly this:
  "table: duplicate selections fail with a typed error and keep the last good file" writes `brain.mjs` into `out` and
  then runs the failing build (`build-one-file.integration.test.ts` line 463). This file's "discovery plant" law does
  the same.
- **This repo's earlier cuts.** https://github.com/kamp-us/tea-fabrika/pull/2742 built each memory history's store
  once, kept 100 runs and every law's full name. https://github.com/kamp-us/tea-fabrika/pull/2752 built X13's needles
  and B4's refusals once per class with the same checks. Same trade here.
- Elm and OTP have nothing to say about test fixtures; no tea or Effect change.

## The shape

### Slice 1: the walk copies one real build

Sketch, not final code:

```ts
it(
  "generated build attempts: the page and the script ride in the tables with their hashes and types, and a failure keeps the last good output",
  { timeout: 900_000 },
  () =>
    runNode(
      Effect.scoped(
        Effect.gen(function* () {
          const { build } = yield* Effect.promise(() => import("./build.ts"));
          const token = /* today's read of tokens.css, unchanged */;

          // Today's tab checks, moved into one function, run on every real build.
          const holdsTheTab = Effect.fnUntraced(function* (built: Built) {
            /* today's 10 expects on built.assets, unchanged */
          });

          // The first build: real, into a fresh folder with no `out` yet, checked as today.
          const first = yield* fs.makeTempDirectoryScoped({ prefix: "p14-first-" });
          const shared = join(first, "dist");
          const original = yield* build({ out: shared, ledger: [] });
          yield* holdsTheTab(original);
          // The copy is the whole publication: nothing beside `out` is left behind.
          expect(yield* fs.readDirectory(first), "the build leaves nothing beside out").toEqual(["dist"]);
          const published = yield* snapshot(shared);

          const seen = { built: 0, failed: 0 };

          yield* Effect.promise(() =>
            fc.assert(
              fc.asyncProperty(fc.array(fc.nat(), { minLength: 1, maxLength: 3 }), (picks) =>
                runNode(
                  Effect.scoped(
                    Effect.gen(function* () {
                      const folder = yield* fs.makeTempDirectoryScoped({ prefix: "p14-build-" });
                      const out = join(folder, "dist");
                      let good: Snapshot | null = null;

                      for (const pick of picks) {
                        const moves = good === null ? (["build"] as const) : (["build", "glob", "writeFileString", "compiler"] as const);
                        const move = moves[pick % moves.length]!;

                        if (good === null) {
                          // The first pick plays the build move with the shared build's bytes.
                          yield* fs.copy(shared, out);
                          seen.built++;
                          good = yield* snapshot(out);
                          expect(good, "the copy is the first build's publication").toEqual(published);
                          expect(yield* sha(yield* fs.readFileString(join(out, "brain.mjs")))).toBe(original.build);
                          continue;
                        }

                        /* every other move exactly as today, `build` moves call holdsTheTab(built) */
                      }
                    }),
                  ),
                ),
              ),
              { seed: 119120, numRuns: runsFor({ fast: 3, full: 30 }) },
            ),
          );

          expect(seen.built).toBeGreaterThan(0);
          expect(seen.failed).toBeGreaterThan(0);
        }),
      ),
    ),
);
```

Calls the builder makes, each decided here:

- **`good === null` still picks from `["build"]`.** The pick is still read, so every later pick lands on the same
  move as today: the input stream and the move classes do not change.
- **`seen.built` counts the copy**, as it counts the first build today. Without that, fast depth (no later build
  pick) would turn `seen.built > 0` red.
- **`Effect.promise` around `fc.assert`.** A rejected promise becomes a defect, and Effect 4.1.3's `runPromise`
  rethrows the defect itself (`causeSquash` in `effect/dist/internal/effect.js`), so Vitest prints fast-check's own
  counterexample report as today.
- **`fs.copy`** is Node's `fs.cp` with `recursive: true` (`NodeFileSystem.js` in @effect/platform-node-shared 4.1.3).
  `out` does not exist in the fresh folder, so no `overwrite` is needed.
- **The sha check.** `original.build` is the SHA-256 of the brain's text (libfabrika's `hash`, the same one the tab
  checks already compare with `sha`). It ties the copy to that build's own answer, not just to a snapshot.

### Slice 2: the sealed law builds once

`law` gains one sibling that takes a setup run once per law, before `fc.assert`. Sketch:

```ts
/** A law whose setup does not depend on the generated input: run once, then each run gets its answer. */
const lawAfter = <S>(
  name: string,
  setup: () => Promise<S>,
  check: (shared: S, input: ReturnType<typeof generated.generate>["value"]) => Promise<void>,
) =>
  it(name, async () => {
    const shared = await setup();
    await fc.assert(
      fc.asyncProperty(generated, async (input) => {
        try {
          await check(shared, input);
        } finally {
          await removeAll(homes.splice(0));
        }
      }),
      { seed: 119120, numRuns: runsFor({ fast: 3, full: 3 }), examples: [[chosen]] },
    );
  });

const law = (name: string, check: (input: Input) => Promise<void>) =>
  lawAfter(
    name,
    async () => undefined,
    (_, input) => check(input),
  );
```

The sealed law's setup builds into a scoped temp folder (`Effect.scoped` with `fs.makeTempDirectoryScoped`, released
right after the build, since only the in-memory answer is used) and runs today's checks on the answer:
`built.brain` is a string, at least one program, every key is `pack/program`, `fabrika/counter` has `hash` and
`source`, `built.build` is not empty. The per-run check is today's rest: write
`built.programs["fabrika/counter"].source` to `<home>/${name}.mjs`, bundle it with Rolldown for the browser with only
`cloudflare:workers` external, and expect a chunk that exports `default`.

Same title, seed, runs and examples. The repo's `next/**/*.tsx` files and `compiler-ledger.json` are read once instead
of three times; no law claims anything about them changing between runs.

### Considered and left alone

- **Merging the three "every reachable TSX input" laws** into one law per name (one good build, three plants) would
  save about 12 s. Left alone: it drops two law titles, and https://github.com/kamp-us/tea-fabrika/pull/2742 kept every
  full name. The three builds per name are not byte-identical either (each sits in its own temp folder that the
  program imports from).
- **Sharing one good build across "calling compile without check", "checking transformed files" and "discovery keeps
  program TSX"**: same options modulo folder, but it couples three `it` blocks through state, and each law's first
  build also proves a clean file at that generated name passes. Left alone.
- **Copying for later build picks too.** A later build runs over an existing `out` (the rename-aside path in
  `publish`), which the first build never takes. It stays real, as the lead asked.

## Laws

All are the existing laws, reshaped; no new law title. "Test" means the same Vitest file.

| Id  | Law                                                                                                                                                                                                   | Kind | Inputs                                 | Plant that turns it red                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | The tab checks hold on a real build: page and script in the tables, their types and hashes, the page loads `/window.js`, no `node:` import, three styles with the design tokens second.               | test | the shared build each law run, and (b) | In libfabrika's `page()`, drop one `<style>`: red at the shared build (today: at run 1's first pick). At full depth also red at a (b) pick.                                                                                                  |
| L2  | Each run's first pick starts from the shared build's whole publication: the shared folder holds only `dist`, the copy's snapshot equals it, and the copy's `brain.mjs` hashes to the build's `build`. | test | (a)                                    | Comment out the `fs.remove(pending, ...)` in `publish`'s `ensuring`: a `.fabrika-build-*` folder stays beside `out`, red. Test-side: copy an empty folder, red on the snapshot check.                                                        |
| L3  | A failure keeps `out` byte-equal to the last good output, starting from the copy.                                                                                                                     | test | (c), (d), (e)                          | (c) the app's `build` turns a glob failure into `[]`: the build succeeds, red. (d) `publish` removes `out` before writing `pending`: red. (e) move `check(files, ledger)` after `publish`: red. All three plants are today's and still land. |
| L4  | The sealed law: one real build's tables hold, and each run's copy of the counter's source bundles for a browser and exports `default`.                                                                | test | names `view`, `ez092`, `h504`          | `bundlePrograms` drops the program module's `export default`: no chunk exports `default`, red on every run. In the setup, `build` answering `programs: {}` turns "at least one program" red once.                                            |

Each law uses generated input except L2's "shared folder holds only `dist`", which is a fixed fact of one build and
needs none.

## Generators

All unchanged; listed so each class is named in a plant.

- (a) The walk's first pick: today a build, now a copy. 3 runs at fast depth, 30 at full. L2.
- (b) A later build over a good `out`. 0 at fast, 6 at full. L1.
- (c) A glob failure. 2 at fast, 6 at full. L3.
- (d) A `writeFileString` failure in `publish`. 2 at fast, 9 at full. L3.
- (e) A Compiler failure, `view.tsx` with `Date.now()`. 1 at fast, 7 at full. L3.

## Files

| File                                              | Change                                                                                                                                            | Product lines expected |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------: |
| `next/apps/fabrika/src/build.integration.test.ts` | Slice 1: the walk's shared build, `holdsTheTab`, the copy and its checks. Slice 2: `lawAfter`, the sealed law split into setup and per-run check. |                      0 |
| `.kalfa/quests/2891-build-law-one-build-PLAN.md`  | This plan.                                                                                                                                        |                      0 |

No glossary word: "shared build" is a test-local name, not a domain word. Not touched: `next/apps/fabrika/src/instance.ts`,
`next/packages/libfabrika/src/node/dev/dev.ts`.

## Size

1. Slice 1, the walk: about 40 test lines changed. Lands alone.
2. Slice 2, the sealed law and `lawAfter`: about 30 test lines changed. Lands alone.

About 1 agent hour for both, plus the full-depth runs below.

Checks the builder runs, on a cloud box (no signal, no Electron, so the integration file is fine there):

- Each slice's plants from the laws table, once each, red, then reverted.
- `FABRIKA_TEST_DEPTH=full nice -n 15 pnpm exec vitest run next/apps/fabrika/src/build.integration.test.ts --reporter=verbose`,
  before and after, with the per-law times in the pull request. The 11 titles must be the same list.
- `git diff` shows no change to any `seed`, `runsFor(...)`, `examples` or `timeout`.
- `pnpm format`, `pnpm lint`, then `nice -n 15 pnpm exec turbo run test typecheck --affected`.

## Findings

- **A Compiler refusal costs a whole build, about 2.7 to 3.2 s on CI.** In libfabrika's `build`, a file listed in
  `options.files` is read at the start (line 571) but checked only after the program, window, tab and brain bundles
  (line 676). A stale ledger row is found at the same late point. In this file that is 7 (e) picks at full depth plus
  15 refused builds in the two "Compiler plant" laws, about 60 s of CI time, and it is the same wait in the dev loop
  each time a saved file has a finding. Checking listed files and the ledger's rows against them before bundling could
  refuse in milliseconds. A product change; no fix here.
- **Each good build is about 2 to 3.5 s** (table above): four Rolldown bundles, one of them the minified tab with
  React. That is the claim these laws make, so it stays. Not broken down further here; nobody has profiled one build.
- **At fast depth the walk never reaches (b).** With seed 119120 and 3 runs, no run picks a second build, so the
  "build over an existing good `out`" path of `publish` (rename the old one aside, then swap) is reached only at full
  depth in this law. True today as well; this plan does not change it. Whether another fast law covers that path in
  the app was not checked.
- **Discovery's glob is not a cost.** `next/**/*.tsx` matches 5 files in about 13 to 40 ms with Node's own `glob` on
  this box.

## What this plan cannot tell us

- The CI saving is an estimate from per-build averages (29 x 2.96 s and 2 x 3.2 s). The real number comes from the
  builder's full-depth run and the next scheduled run.
- It does not say whether the integration leg as a whole now has its margin under 45 min: this file is one of several
  in the ticket, and the leg's wall time depends on how CI schedules the packages.

## Open questions

None for the owner. My calls:

- Copy for the walk's first pick, not a build: 90% sure it keeps every claim. The doubt: a future `build` that writes
  something outside `dirname(out)` that a later move reads. L2 catches anything left beside `out`, not further away.
- Build once in the sealed law: 85% sure. The doubt is only that someone later makes its build depend on the input.
- Leave the three plant laws and the three good-build laws as they are: 80% sure. Saves about 12 s and 25 s if taken,
  at the cost of titles or coupled tests.
