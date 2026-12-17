# Plan: split QuotaRunner.test.ts into four law groups (ticket 2462)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2462. Version: `next/` (`next/packages/libfabrika`). Only the first
file of the ticket's table: `next/packages/libfabrika/src/node/QuotaRunner.test.ts`. Vitest is `5.1.2` and Effect is
`4.1.3` (patched) in `pnpm-lock.yaml`.

**Doubt at the top (70%).** Each group file picks its group from its own file name (`QuotaRunner.replay.test.ts` runs the
`replay` group), not from a literal written in the file. The suite still takes the group as a literal union type, so an
unknown or missing group does not compile. I chose the file name because it makes "file X runs group Y" impossible to get
wrong, and a small law can then prove every group has exactly one file by listing the folder, without reading source text.
The plain way is one literal per file, `QuotaRunnerTest.suite(open, "replay")`: it reads better, but two files could name
the same group and leave one group run by no file, and only a check that reads the files' text would see that. The lead
can pick the plain way; then law G4 below reads each group file's text instead.

## What changed since the ticket

- The shard tables (`vitest.shards.json`, `vitest.shards.full.json`) and `.github/ci/shard-rows.ts` are gone. CI runs
  `turbo run test --affected` (`.github/workflows/check.yaml`, line 125), and the full run is
  `.github/workflows/scheduled.yaml`. So there are no rows to refresh, and the "done when" line about `shard-rows.ts` does
  not apply.
- Measured on a 4-core box, alone: the file takes 83 s, and depth does not matter, because the suite fixes `runs: 40` and
  has no `runsFor`. Per law, in ms: Q5 2,990; Q16 10,559; Q17 8,391; Q7 12,585; pinned Q7 1,071; Q8 5,884; Q18 16,768;
  pinned Q18 9,898; Q19 14,024; pinned Q19 1,069. The time is spread; no single law is slow, so the ticket's doubt is
  answered: split, do not fix one law.
- Repeated work was checked first. A CPU profile shows about 40% in real SQL (QuotasSql restore and admit, the
  ProcessManager fold). Caching the fixture's layers per limits saved about 10% (83 s to 76 s). Not planned here.

## How others do it

- **Vitest splits work by file.** Its CLI says `fileParallelism`: "Should all test files run in parallel" (default true),
  and `--shard` takes `<index>/<count>` of the file list (read in
  `node_modules/.pnpm/vitest@5.1.2*/node_modules/vitest/dist/chunks/cac.DnNTZKhD.js`, lines 950 and 966). Tests inside one
  file run one after another in one worker. This file's work is synchronous `node:sqlite` on one thread, so
  `it.concurrent` inside the file would not help either. A file is the unit Vitest spreads over workers, so splitting the
  file is the known way.
- **Jest is the same** (`--shard` splits by file). Playwright's `fullyParallel` is the one common runner that splits
  inside a file, by test. This is from memory, not read for this plan.
- **A suite with no tests fails in Vitest.** `run.zBhXlcZQ.js` line 4198: a `describe` with no test, and no
  `passWithNoTests`, ends red with `No test found in suite <name>`. Our base config (`kalfa/quality/src/vitest/Base.ts`)
  does not set `passWithNoTests`. Law G3 leans on this.
- **The repo's own shape.** A shared world builder for a law suite lives in a `*.test-support.ts` file beside its tests,
  as `next/packages/libfabrika/src/node/ProgramMail.test-support.ts` does for program mail's laws. Decision
  [0098](../decisions/0098-each-package-owns-its-own-parts.md) says each module owns its own laws and test support, and a
  test file that grows large is split; this split follows it.

## The shape

One group is a set of laws that runs in one file. The four groups, named for what their laws claim:

| Group     | Laws               | What they claim                                                                                                          | Measured s |
| --------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------ | ---------- |
| `charges` | Q5, Q16, Q8        | what a write is charged: exact bytes, no recovery room for ordinary work, and a fault when the recovery reserve runs out | 19.4       |
| `full`    | Q17, Q7, pinned Q7 | a program at its cap: an admitted step settles once, and a full program still records failure and cleanup                | 22.0       |
| `replay`  | Q18, pinned Q18    | accepted history replays under exhausted windows                                                                         | 26.7       |
| `timers`  | Q19, pinned Q19    | quota-refused timers keep saved work and land later                                                                      | 15.1       |

`next/packages/libfabrika/src/runtime/QuotaRunnerTest.ts`, sketch. Every law's body, inputs, `runs` and seed stay exactly
as they are; only where each `it` sits moves.

```ts
/** The law groups. Each runs in its own file, `QuotaRunner.<group>.test.ts`, so Vitest spreads them over workers. */
export const groups = ["charges", "full", "replay", "timers"] as const;

export type Group = (typeof groups)[number];

export type Open = (limits: Limits) => Effect.Effect<World, unknown, Scope.Scope>;

// Each law's `it` sits inside exactly one group's function, so a law runs in one group and no other.
// `satisfies` refuses a missing group and an extra one.
const laws = {
  charges: (open) => {
    it.effect.prop("Q5 replacements, deletion of replaceable content and unchanged saves charge exact byte deltas", /* as today */);
    it.effect.prop("Q16 ordinary inputs, timers and command answers never spend recovery room", /* as today */);
    it.effect.prop("Q8 reserve exhaustion keeps saved work, faults durably, and only checked person restart resumes", /* as today */);
  },
  full: (open) => {
    it.effect.prop("Q17 an admitted message settles its step once at the exact cap and after reopen", /* as today */);
    const fills = (tape: typeof Tape.Type) => /* as today */;
    it.effect.prop("Q7 a full program still records failure, dead letter, signals, cleanup and successor checkpoint", /* as today */);
    it.effect("pinned: Q7 fills a program with a tape of 25 cells", () => fills(WIDE_TAPE));
  },
  replay: (open) => {
    const replay = (tape: typeof History.Type) => /* as today */;
    it.effect.prop("Q18 accepted history brings replay room, independent of exhausted program and recovery windows", /* as today */);
    // the plant comment stays with it
    it.effect("pinned: Q18 replays two histories of EDGE accepted messages, one with a reopen, under the same windows", /* as today */);
  },
  timers: (open) => {
    const lands = (tape: typeof Timers.Type) => /* as today */;
    it.effect.prop("Q19 quota-refused timers and command answers keep saved work and land after the window opens", /* as today */);
    it.effect("pinned: Q19 holds the 25-cell tape", () => lands(WIDE_TAPE));
  },
} satisfies Record<Group, (open: Open) => void>;

export const suite = (open: Open, group: Group) =>
  describe(`P34c runner quota laws: ${group}`, () => laws[group](open));
```

`Limits`, `defaults`, `World`, `Use`, `Local`, `supervision`, the schemas (`Msg`, `Tape`, `History`, `Fills`, `Timers`),
`EDGE`, `WIDE_TAPE`, `options`, `names` and `call` stay at module level as today.
`next/apps/fabrika/src/runtime-quotas.laws.test.ts` imports only `Limits` and `defaults`, so it does not change.

`next/packages/libfabrika/src/node/QuotaRunner.test-support.ts` is today's `QuotaRunner.test.ts`, moved with `git mv` so
its history follows. Its last line, `QuotaRunnerTest.suite(open);`, goes, `open` is exported, and one function is added
(sketch):

```ts
import * as Path from "node:path";

/** A group file's name, `QuotaRunner.<group>.test.ts`: decoding it gives the group, and refuses any other name. */
export const File = Schema.TemplateLiteralParser([
  "QuotaRunner.",
  Schema.Literals(QuotaRunnerTest.groups),
  ".test.ts",
]);

/** Runs the group the calling file is named for. A file named for no group throws when it loads, so its run is red. */
export const run = (file: string) => {
  const [, group] = Schema.decodeUnknownSync(File)(Path.basename(file));

  return QuotaRunnerTest.suite(open, group);
};
```

Each of the four group files is the same two lines, here `QuotaRunner.replay.test.ts`:

```ts
// P34c, next/: the runner quota laws of the `replay` group. The file's name picks the group (QuotaRunner.test-support.ts).
import * as QuotaRunnerTestSupport from "./QuotaRunner.test-support.ts";

QuotaRunnerTestSupport.run(import.meta.filename);
```

`src/node/` files take Effect modules by path (`import * as Schema from "effect/Schema"`), as the package's `tsconfig.json`
`preferNamespaceImport` block requires. If `import.meta.filename` is missing under Vitest's module runner, use
`fileURLToPath(import.meta.url)`; `import.meta.dirname` already works in test files here
(`kalfa/codehost/src/Package.test.ts`, line 35).

## One value traced through

The `replay` group, from the file to a law:

1. Vitest finds `src/node/QuotaRunner.replay.test.ts` (the package's `test` script excludes only `integration`, `visual`
   and `repo` names) and gives it a worker of its own.
2. The file calls `run(".../src/node/QuotaRunner.replay.test.ts")`. `File` decodes the base name to
   `["QuotaRunner.", "replay", ".test.ts"]`, so `group` is `"replay"`, typed `Group`.
3. `suite(open, "replay")` opens `describe("P34c runner quota laws: replay")` and calls `laws.replay(open)`, which
   registers Q18 and pinned Q18 and nothing else.
4. Q18 runs as today: `replay(tape)` calls `open(defaults)`, which builds a fresh store in its own scope
   (`ProgramMailTestSupport.runtime`), so no law shares a world with another and moving Q8 before Q17 changes nothing.
   `it.effect` gives each test its own `TestClock`.
5. Meanwhile `charges`, `full` and `timers` run in three other workers. The longest file is about 27 s of law time against
   83 s for the whole file today.

A file named `QuotaRunner.replya.test.ts` stops at step 2: the decode throws when the file loads, and Vitest marks the file
red. Law G4 is red too, because the folder then holds no `replay` file.

## Laws

| Id  | Kind                                       | Law                                                                                                                                                                                                                                                                                                                                                                          | Generated inputs                                                                                                                | Plant (the wrong code that turns it red)                                                                                                                                                           |
| --- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | type, `src/node/QuotaRunnerGroups.test.ts` | `suite`'s group is exactly `"charges" \| "full" \| "replay" \| "timers"`: `expectTypeOf<Parameters<typeof QuotaRunnerTest.suite>[1]>().toEqualTypeOf<…>()`. An unknown group, a plain `string` and no group at all do not compile.                                                                                                                                           | No: a type has no input to draw.                                                                                                | `suite = (open: Open, group?: Group)` (the type gains `undefined`), or `group: string`: `pnpm typecheck` is red.                                                                                   |
| G2  | type, `QuotaRunnerTest.ts` itself          | `laws` `satisfies Record<Group, (open: Open) => void>`: each group has its laws, and there is no group outside the list.                                                                                                                                                                                                                                                     | No: as G1.                                                                                                                      | Drop the `timers:` key from `laws`, or add a `spare:` key: `pnpm typecheck` is red.                                                                                                                |
| G3  | test, built into Vitest                    | A group whose function registers no law fails its file: `No test found in suite P34c runner quota laws: <group>`.                                                                                                                                                                                                                                                            | No: Vitest's own rule, checked once by the plant.                                                                               | Empty `laws.timers`'s body (move its two laws into `replay`): `QuotaRunner.timers.test.ts` is red.                                                                                                 |
| G4  | test, `src/node/QuotaRunnerGroups.test.ts` | Every group has exactly one file. The names in `src/node/` that start `QuotaRunner.` and end `.test.ts` are each a `File` (so the old `QuotaRunner.test.ts` coming back is red too) (decode succeeds), and their groups, sorted, equal `groups`, sorted. Reads the folder with `readdirSync(import.meta.dirname)`; imports no group file, so it runs in about a millisecond. | No: the input is the one real folder. Each class that matters is a plant here: a missing file, a misnamed file, an extra group. | Delete `QuotaRunner.timers.test.ts`: red (`timers` has no file). Rename it `QuotaRunner.timer.test.ts`: red (not a `File`). Add `"spare"` to `groups` with a `spare` key in `laws`: red (no file). |
| G5  | build step, not committed                  | The ten law names are unchanged and each runs once: a JSON run of the four group files lists exactly the ten names below, each once, all passing.                                                                                                                                                                                                                            | No: a one-time comparison with main.                                                                                            | Leave pinned Q19 out of `laws.timers`'s body: nine names, red.                                                                                                                                     |

Why G4 is a test and not a lint rule: lint looks at the files that exist, one at a time, and the loss G4 guards against is
a file that does not exist. Checking a set of files against a list is a fact about the folder, and only a run can see it.

The ten names, which G5 compares against (copied from `QuotaRunnerTest.ts` on main 34a9764):

1. `Q5 replacements, deletion of replaceable content and unchanged saves charge exact byte deltas`
2. `Q16 ordinary inputs, timers and command answers never spend recovery room`
3. `Q17 an admitted message settles its step once at the exact cap and after reopen`
4. `Q7 a full program still records failure, dead letter, signals, cleanup and successor checkpoint`
5. `pinned: Q7 fills a program with a tape of 25 cells`
6. `Q8 reserve exhaustion keeps saved work, faults durably, and only checked person restart resumes`
7. `Q18 accepted history brings replay room, independent of exhausted program and recovery windows`
8. `pinned: Q18 replays two histories of EDGE accepted messages, one with a reopen, under the same windows`
9. `Q19 quota-refused timers and command answers keep saved work and land after the window opens`
10. `pinned: Q19 holds the 25-cell tape`

**No law loosens.** The move is checked by eye with `git diff -w --color-moved=dimmed-zebra`: every law body shows as
moved, not changed, except the indentation. `options` (`seed: 119120, runs: 40, size: 100`), the schemas and the pinned
tapes stay byte for byte. The review compares this.

No `## Generators` section: no law here draws inputs. The quota laws keep their own generators unchanged.

## Files

| File                                                                                    | Change                                                                                          | Product lines expected                               |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `next/packages/libfabrika/src/runtime/QuotaRunnerTest.ts`                               | `groups`, `Group`, `Open`, `laws` by group, `suite(open, group)`; law bodies moved, not changed | 0 (test code); about +20 lines, the rest re-indented |
| `next/packages/libfabrika/src/node/QuotaRunner.test.ts` → `QuotaRunner.test-support.ts` | `git mv`; export `open`; add `File` and `run`; drop the `suite(open)` call                      | 0; about +15                                         |
| `next/packages/libfabrika/src/node/QuotaRunner.charges.test.ts`                         | new, the two lines above                                                                        | 0; 4                                                 |
| `next/packages/libfabrika/src/node/QuotaRunner.full.test.ts`                            | new                                                                                             | 0; 4                                                 |
| `next/packages/libfabrika/src/node/QuotaRunner.replay.test.ts`                          | new                                                                                             | 0; 4                                                 |
| `next/packages/libfabrika/src/node/QuotaRunner.timers.test.ts`                          | new                                                                                             | 0; 4                                                 |
| `next/packages/libfabrika/src/node/QuotaRunnerGroups.test.ts`                           | new: G1 and G4                                                                                  | 0; about 30                                          |

No product code changes. No `layer-rules.json` change: every new file is under `src/node`, whose row (line 52) already
covers `QuotaRunner.test.ts`'s imports. Nothing in `kalfa/git`, `kalfa/ledger`, `kalfa/codehost`, `kalfa/github`,
`kalfa/ci`, `kalfa/identity` or `kalfa/secrets` is touched.

## Checks

`pnpm format`, `pnpm lint`, then the five new test files by path with
`nice -n 15 pnpm exec vitest run src/node/QuotaRunner.*.test.ts src/node/QuotaRunnerGroups.test.ts` (from the package
folder), once with `--reporter=json` for G5, then `nice -n 15 pnpm exec turbo run test typecheck --affected` and
`pnpm check`. Run each plant once, see it red, restore it. Report each group file's time from the JSON run.

## Size

About 1 agent hour, one pull request.

1. The whole split, as one slice: the `git mv`, the regrouped suite, the four group files and `QuotaRunnerGroups.test.ts`.
   It lands whole, because the old single call `suite(open)` no longer compiles once `suite` needs a group.

## Words

No new domain words. "Group" is a test word here, for a set of laws that runs in one file, and no caller of libfabrika
sees it. I avoided "part" and "shard" on purpose: under `next/`, "part" already means a database part
(`ProgramMail.test-support.ts`, "One database file per part") and a row of `layer-rules.json`, and "shard" was the old CI
split that is gone.

## What this plan cannot tell us

- How long each group file takes on a CI runner. The 19 to 27 s numbers are law time on a 4-core box, alone. Each file
  also loads the fixture's modules once, maybe 1 to 2 s. The build's JSON run gives the real per-file time.
- Whether CI's `test` task gives libfabrika enough workers for four files at once. That depends on the runner's cores and
  turbo's `--concurrency`; with fewer workers, the files queue and the gain shrinks.

## Findings

- The ticket body is out of date: it names `vitest.shards.json`, `vitest.shards.full.json` and `.github/ci/shard-rows.ts`,
  which are not on main 34a9764, and its "done when" checks `shard-rows.ts`. CI now runs `turbo run test --affected`
  (`.github/workflows/check.yaml`, line 125). The other six files in the ticket's table should be measured again under
  turbo before each split.
- The ticket says the lint rule `fabrika/integration-test-name` holds each file's `.integration.` or `.visual.` kind. No
  such rule is in `kalfa/quality/src/oxlint/` or `.oxlintrc.json` on main; `rg -l integration-test-name` finds it only in
  old plans under `.kalfa/quests/`. Splits of the integration files in the table get no lint help keeping their kind.

## Open questions

- Group from file name (my call, 70%), or one literal per file plus a text check?
