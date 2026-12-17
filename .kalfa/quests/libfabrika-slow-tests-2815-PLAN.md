# Plan: four libfabrika test files get under 30 s (ticket 2815)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2815, so the pull request says `Closes #2815`. Version: `next/`,
all in `next/packages/libfabrika`. Installed (`pnpm-lock.yaml`): vitest 5.1.2, fast-check 4.10.2, effect 4.1.3
(patched), ajv 8.20.0, oxlint 1.90.0. Every path and line number is checked against main at `d215a8c`.

**Two calls under 80%, taken as leans (the lead can flip either):**

- **WindowMachine's laws become nine files, not one support file with a moved line cap (75%).** The file is 5,152 lines
  and `.oxlintrc.json` caps every new file at 1,000. The override list says "may shrink, never grow" and "delete an
  entry when its file is split", so I give no new file an override row: the harness goes into three support files
  and the laws into six law files, each under 1,000 lines. The plain other way is `git mv` to one
  `WindowMachine.test-support.ts` and retarget its override row there. That is fewer files, but it moves a debt the
  list says to pay down. The same rule holds for Tools and reload, where it costs nothing extra.
- **`Tools.ts` (product code) builds each port's tool once per program value (80%).** `Tools.read` calls `Tools.list`
  on every call, and `list` builds a JSON Schema document for every port of every program each time. The fix uses
  Effect's own `Function.memoize` (keyed by object identity). Behavior and failure order stay the same. The doubt:
  no product code calls `Tools` today (only tests, here and in `next/apps/fabrika/src/exam/`). So the saving is
  for tests now, and for the MCP door later.

## The answer

| File                                    | Now (s, this box) | After repeated-work fixes (s, measured) | Then split?      | Slowest file after (s) |
| --------------------------------------- | ----------------: | --------------------------------------: | ---------------- | ---------------------: |
| `src/tasks/internal/task.test.ts`       |              37.4 |                                     1.4 | no               |                    1.4 |
| `src/mcp/Tools.test.ts`                 |              96.1 |                                    58.1 | yes, 5 files     |               about 19 |
| `src/cloudflare/reload.laws.test.ts`    |              72.5 |                     about 66 (estimate) | yes, 4 files     |               about 20 |
| `src/client/WindowMachine.laws.test.ts` |              58.4 |                                    36.7 | yes, 6 law files |               about 16 |

"Now" is vitest's Duration. The "after" columns add up the per-test times from Vitest's JSON report, measured in a
scratch worktree with the fixes applied (each law passed). The last column adds up each planned file's laws from that
same report. CI's medians run 1.0 to 1.2 times these (ticket table against this box), so every file lands well under
30 s, and most under D3's 20 s goal.

- **task.test.ts: one generator was rebuilt on every draw.** 30.3 s of 33 s CPU went to building
  `fc.stringMatching` for a type id inside `fcRequest` and `fcExecutor`, once per drawn tape. `fcTypeId` now builds
  one arbitrary per prefix and reuses it. The 200 draws at seed 119120 are byte for byte the same (checked).
  37.4 s to 1.4 s. No split.
- **Tools.test.ts: three things.** A new Ajv per `validator` call compiled Ajv's 2020-12 meta-schema each time
  (15.8 s); one Ajv per file fixes it. `Tools.read` built every port's JSON Schema again on each call (about 14 s); the
  product fix above removes that. What is left is generation (T2's `Schema.Json` at size 4096 alone takes 9.9 s), so the
  laws split into five files by claim.
- **reload.laws.test.ts: the cost is real.** It is real SQL in the ledger (about 12 s) and the law's own 30 ms
  "nothing happens" windows. Those windows are the claim, so they stay. One repeated read goes: `checkPolicies`
  decodes the whole `entries` table to find one id. The laws split into four files.
- **WindowMachine.laws.test.ts: two test-side fixes, then a split.** The follow walk's `lastLife` filtered a name's
  whole history on every `place` (12.4 s, quadratic in a churn burst). It now reads from the end. `keyed` built a
  schema for each answer (3.1 s); it now builds one per name. What is left is the real machine, stepped by 26 laws
  over the same walks, so the laws split by group.
- **Hard limits held.** No law body, name, seed, `numRuns`, `runs`, `size` or timeout changes. The "part N of 3" laws
  move whole and stay three laws (out of scope: https://github.com/kamp-us/tea-fabrika/issues/2820).

## How others do it

- **Vitest spreads work by file.** Tests inside one file run in order in one worker; `fileParallelism` and `--shard`
  work on files. This was read in vitest 5.1.2 for the QuotaRunner split
  (`.kalfa/quests/2462-quota-runner-split-PLAN.md`, "How others do it"); the version has not changed. So a split is the
  known way to cut one file's time once no work repeats. https://github.com/kamp-us/tea-fabrika/pull/2755 is the
  model: law bodies move, nothing else changes, and a one-time check proves every name runs once.
- **Repeated work first, as https://github.com/kamp-us/tea-fabrika/pull/2796 did.** That PR made recovery tables
  once and read a resent letter once, kept every law, and added laws for each "once". This plan does the same for
  generators, schemas and validators.
- **An arbitrary is a value.** fast-check builds `stringMatching` from the regex on each call; the profile shows
  `toMatchingArbitrary` and `createSlicesForString` (in `fast-check/lib/fast-check.js`) taking 30 s. Arbitraries hold
  no state between draws, so one instance per prefix draws exactly what a fresh one would. The scratch check proves it
  for this seed.
- **Ajv compiles its meta-schema once per instance.** In ajv 8.20.0, `compile` calls `_addSchema`, which checks the
  schema against the meta-schema, and `_compileMetaSchema` (`dist/core.js`, line 479) compiles that meta-schema
  per instance. A fresh `new Ajv2020()` per call pays it every time. One instance keeps each compiled schema in its
  cache, keyed by the schema object. It throws only when two schemas share an `$id`, and the listed tool schemas
  carry none (all 53 laws passed with one instance).
- **Effect ships the memo.** `Function.memoize` in effect 4.1.3 (`effect/dist/Function.d.ts`, line 851) caches a
  synchronous result by object identity in a private `WeakMap`. A program value is never changed after
  `Program.make` (every test that changes one spreads it into a new object), so identity is the right key.

## The shape

### task: `next/packages/libfabrika/src/tasks/TasksTest.ts`

```ts
const typeIds = new Map<string, fc.Arbitrary<string>>();

/** A canonical UUIDv7 TypeID for `prefix`, as `Id.make(prefix)` accepts it. One arbitrary per prefix:
 *  building `stringMatching` is the slow part, and an arbitrary draws the same values however often it is reused. */
export const fcTypeId = (prefix: string): fc.Arbitrary<string> => {
  const known = typeIds.get(prefix);

  if (known !== undefined) {
    return known;
  }

  const made = fc.stringMatching(
    new RegExp(`^${prefix}_[0-7]${B32}{9}[ef]${B32}{2}[89abrstv]${B32}{12}$`),
  );
  typeIds.set(prefix, made);

  return made;
};
```

`task.test.ts` itself does not change. `Task.test.ts` and three Hands law files use the same helpers, so they get
faster too (not measured).

### Tools: product, `next/packages/libfabrika/src/mcp/Tools.ts` (sketch)

```ts
import * as Function from "effect/Function";

/** Each port of one program as its tool, or the error that keeps it off the list, in declaration order.
 *  Built once per program value: `read` lists on every call. */
const programTools = Function.memoize((program: AnyProgram) =>
  ports([program]).map((port) => ({ ...port, tool: portTool(port) })),
);

/** Today's body between the clash check and `tools.push`: inputSchema, then Tool.make in Result.try. */
const portTool = ({ program, key, input, name }: Port): Result.Result<Tool, ToolsError> => /* as today */;

export const list = (programs: ReadonlyArray<AnyProgram>): Result.Result<ReadonlyArray<Tool>, ToolsError> => {
  const tools = [ps];
  const names = new Set([ps.name]);

  for (const { name, tool } of programs.flatMap(programTools)) {
    // name_too_long, then name_clash, then the port's own failure: the same checks, in the same order
    tools.push(tool.success);
    names.add(name);
  }

  return Result.succeed(tools);
};
```

`read` is unchanged; its `list(programs)` call is now cheap. The ports are the same ports in the same order, and each
port's checks run in the same order, so the first failure reported is the same one. The only difference: a port after
the first failing one now gets built too, once, and is never used. The experiment memoized per `(program, key)` with
a hand-made `WeakMap`. This sketch uses `Function.memoize` per program instead, which is the same idea, so the build
step measures it again.

### Tools: tests

`Tools.test.ts` moves with `git mv` to `Tools.test-support.ts` and keeps every shared piece, exported: lines 1 to 248
(options, `PARTS`, `declaration`, `richDeclaration`, `schemaForms`, `schemaDeclaration`), 388 to 833 (Forms,
`makeForm`, `expectedMessage`, `sent`, `validator`, `toolFor`), `oracle`, `references`, `Name`, `publicWrite`,
`failure`, `wireTool`, `throughTool`, `plain`, `review6`, `empties` and `probes`. `validator` changes to one Ajv:

```ts
/** One Ajv for the file: a new one compiles the 2020-12 meta-schema again on each call. */
const ajv = new Ajv2020({ strict: false, validateFormats: false });

export const validator = (schema: (typeof Tools.Tool.Type)["inputSchema"]) =>
  ajv.compile(Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(schema));
```

Five law files, each law moved whole, in main's order inside each file:

| File                           | Laws (main's lines)                                                                                                                                                |   s after |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------: |
| `src/mcp/Tools.list.test.ts`   | T1 (249), vector T1 (375), P1 (834), P5 (976), V1 vectors (1032 to 1201), T3 (1216), W4 open (1341), W4 closed (1372), pinned and vector W4 (1408 to 1462), new L1 | about 3.4 |
| `src/mcp/Tools.read.test.ts`   | T2 parts 1 to 3 (283), T2 ps (357)                                                                                                                                 |      18.6 |
| `src/mcp/Tools.codec.test.ts`  | P2 (871), P3 parts 1 to 3 (918)                                                                                                                                    |      17.2 |
| `src/mcp/Tools.schema.test.ts` | P4 parts 1 to 3 (943)                                                                                                                                              |      14.8 |
| `src/mcp/Tools.wire.test.ts`   | W2 (1306), W5 vectors (1477)                                                                                                                                       |       4.5 |

### reload

`reload.laws.test.ts` moves with `git mv` to `reload.test-support.ts`. It keeps lines 1 to 669 (`instance`, `install`,
`checkPolicies`, `walk`, `law`, `json` and the fixtures), exported, and the two module-level `expectTypeOf` type laws
(L12's door has no code calls; `Pushed` matches `swap`). `tsc` checks them in any file.
`vi.mock("cloudflare:workers", ...)` must stay in each law file, because Vitest hoists it per test file. One added
helper replaces the full-table scans that look for one id:

```ts
/** The one entry with `id`, read by id: what `entries().find((e) => e.id === id)` gave, without decoding every row. */
entry: (id: string) =>
  sql.exec("SELECT stream, id, rev, _tag, body, build FROM entries WHERE id=? ORDER BY rev LIMIT 1", id).map(row)[0],
```

The row-to-entry mapping is shared with `entries()`. `checkPolicies` (line 461) and `walk`'s `own` move (line 579) use
`entry(id)`. Every other `entries()` call stays, because those laws compare whole tables. Four law files, each with
the same `describe("P15 slice 1: the brain installs and selects code")`, so every full test name stays the same:

| File                                        | Laws (main's lines)                                                            |                      s now |
| ------------------------------------------- | ------------------------------------------------------------------------------ | -------------------------: |
| `src/cloudflare/reload.starts.laws.test.ts` | L9/L12 first starts (865)                                                      | 18.7 (entry fix: about 17) |
| `src/cloudflare/reload.boot.laws.test.ts`   | L4/L9 boot order (672), L4 pending start (726)                                 |                       20.1 |
| `src/cloudflare/reload.swaps.laws.test.ts`  | L9/L12 swapped fact (938), L10 (1002), L3/L4 (1102), L6/L9 (1161), T833 (1222) |                       17.8 |
| `src/cloudflare/reload.walks.laws.test.ts`  | L8 (1265), L9 walk (1290), L12 control (1338)                                  |                        8.6 |

### WindowMachine

Two test-side fixes first:

```ts
/** The answer key for `name`, built once per name. */
const keys = new Map<string, { readonly _tag: string }>();
export const keyed = (name: string) => {
  const known = keys.get(name);
  if (known !== undefined) return known;
  const made = Schema.TaggedStruct(name, {}).make({});
  keys.set(name, made);
  return made;
};

/** The name's newest trusted life: the same fact `filter(...).at(-1)` found, read from the end. */
const lastLife = (w: Follow, name: string): string | null => {
  const body = Option.getOrUndefined(
    Arr.findLast(
      lifeFacts(w, name),
      (f) => trusted(f.by) && (f._tag === "started" || f._tag === "restarted"),
    ),
  )?.body;

  return body === undefined ? null : String(loose(body).process);
};
```

Every caller of `keyed` (main's lines 388, 607, 1702, 1816, 3943, 4406) spreads its result into a new object, so one
shared value per name is safe.

Then the split. Three support files hold the harness, and six law files hold the laws. Line counts are main's
ranges, plus imports:

| File                                               | From main                                                                              |     Lines | s after |
| -------------------------------------------------- | -------------------------------------------------------------------------------------- | --------: | ------: |
| `src/client/WindowMachine.test-support.ts`         | header, Tag to `writes` (1 to 766)                                                     | about 770 |         |
| `src/client/WindowMachineFollow.test-support.ts`   | slice 2's follow world and readers (2499 to 3128)                                      | about 640 |         |
| `src/client/WindowMachineDesk.test-support.ts`     | desk (3696 to 4061), focus (4205 to 4487), fold (4785 to 5027) harness                 | about 900 |         |
| `src/client/WindowMachine.connection.laws.test.ts` | L8 (767 to 1304), L9 (1306 to 1541)                                                    | about 790 |    15.7 |
| `src/client/WindowMachine.frames.laws.test.ts`     | frame harness (1542 to 1987), P18 L3, L6, L11 (1988 to 2169)                           | about 650 |     2.7 |
| `src/client/WindowMachine.wire.laws.test.ts`       | Wire and door families (2170 to 2471), P18 L10 (2472 to 2498)                          | about 350 |     0.2 |
| `src/client/WindowMachine.follow.laws.test.ts`     | slice 2, S1 to S8 (3129 to 3695)                                                       | about 590 |    14.0 |
| `src/client/WindowMachine.desk.laws.test.ts`       | Desk S2a and R (4062 to 4204), S3 (4488 to 4696), S9 (4697 to 4784), S4 (5028 to 5152) | about 590 |     3.9 |

`git mv WindowMachine.laws.test.ts WindowMachine.test-support.ts` keeps the history with the core harness. L8's first
law also folds `follow`, so the connection file imports the follow support too. If a range above turns out to hold a
helper another file needs, the helper goes to the lowest support file that every user imports. No helper is copied.

`.oxlintrc.json`: delete the three override rows for `Tools.test.ts`, `reload.laws.test.ts` and
`WindowMachine.laws.test.ts`, and add none. `layer-rules.json` does not change: its rows for `src/mcp`,
`src/cloudflare` and `src/client` cover folders, and no file imports anything new.

## One value traced through

T2 part 2's tool call `sample_w3` on main, then after:

1. On main, `Tools.read([program], "sample_w3", input)` calls `list([program])`. That builds a JSON Schema document
   for each of up to 16 ports (`inputSchema`, 13.5 s across the file), then finds `sample_w3`, decodes `input` and
   answers. The law calls `read` about six times per port per run, so the whole program is built about 100 times
   per run.
2. After, the first `read` builds `programTools(program)` once, the same 16 tools or errors in the same order. Each
   later `read` on the same `program` object takes that array from the memo, runs the name and clash checks, finds
   `sample_w3` and decodes. The answer is the same `Call`.
3. The law moves to `Tools.read.test.ts` with T2's other two parts and T2 ps, about 18.6 s. Vitest runs that file in
   its own worker, beside the other four Tools files.

## Laws

No existing law's body changes; each moves whole to one file. The new laws guard the two "once" changes, as
https://github.com/kamp-us/tea-fabrika/pull/2796 did for its own.

| Id  | Kind                                      | Law                                                                                                                                                                                                                                                                                                                            | Generated inputs                                                                             | Plant (the wrong code that turns it red)                                                                                                                                                                                                             |
| --- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | test, `src/tasks/TasksTest.test.ts` (new) | `fcTypeId(p)` gives the same arbitrary each time for the same prefix (`toBe`). Each value it draws starts `p_` and decodes with `Id`'s TypeID schema for `p`, for every prefix drawn, the second asked included.                                                                                                               | Yes: `(a)`, `(b)`                                                                            | Build a new `stringMatching` per call: the `toBe` is red. Cache in one slot, not by prefix: `(b)`'s second prefix draws the first prefix's ids, red.                                                                                                 |
| L1  | test, `src/mcp/Tools.list.test.ts`        | Listing the same program value twice gives the same tool objects (`toBe`) and the same names. A program spread into a new value with another Msg schema lists its own schema. A port that fails fails again, with the same reason and tool, on the second `list`, and `read` still refuses every tool of it as `unknown_tool`. | Yes: `(c)`, `(d)`, `(e)`, using T1's `Declarations` and `declaration`, seed 119120, 100 runs | Rebuild each call: `toBe` is red for `(c)`. Key the memo by `program.name`: `(d)` gets the first program's schema, red. Memo only successes and skip the port on a hit: `(e)`'s second `list` succeeds, red.                                         |
| R1  | test, every existing law                  | Each moved law passes unedited, and the existing laws hold that behavior did not change: Tools T1 to W5 for `list` and `read`, the S laws for `lastLife`, all reload laws for `entry(id)`.                                                                                                                                     | As each law already draws                                                                    | Change `findLast`'s predicate to drop `trusted`: a forged start becomes a life, and S3's decision check should go red (the builder confirms this plant). Make `entry` take the newest row, not the first: T833's `checkPolicies` build check is red. |
| R2  | build step, not committed                 | The full names (describe plus title) of the 121 tests in the four files run exactly once each, all passing, and equal main's names as a multiset. Compare Vitest JSON reports: main's four files against the new files.                                                                                                        | No: a one-time comparison with main                                                          | Leave `T2 ps` out of `Tools.read.test.ts`: 120 names, red.                                                                                                                                                                                           |
| R3  | build step, not committed                 | The draws are unchanged: `fc.sample` of task.test's `Tape` at seed 119120, 100 runs, is the same JSON on main and on the branch; so are the first 50 `follows` folds' brain facts per name.                                                                                                                                    | No: a one-time comparison with main                                                          | Reorder a record's keys in `fcRequest`: the JSON differs, red.                                                                                                                                                                                       |
| R4  | lint, oxlint `max-lines` (exists)         | Each new file is 1,000 lines or fewer, with no new override row.                                                                                                                                                                                                                                                               | No: a shape check                                                                            | Put all four reload law groups back in one file with the harness: over 1,000 lines with no row, `pnpm lint` is red.                                                                                                                                  |
| R5  | measured, not a test                      | Each new file's time, alone on this box and in one `turbo run test --filter=@kampus/libfabrika`, goes in the PR body. The ticket's done-when is CI's fast-times table over 5 runs.                                                                                                                                             | No                                                                                           | A file at or over 30 s here sends the build back to split it further before review.                                                                                                                                                                  |

Why R5 is not a test: a time limit inside a law fails on a busy machine with no bug (`Base.ts` says the same for its
60 s limit). The fast-times table is the check the ticket names.

## Generators

- `(a)` A prefix drawn from short lowercase words (`fc.stringMatching(/^[a-z]{1,10}$/)`), asked twice.
- `(b)` Two different prefixes asked one after the other, so a cache with one slot hands the second the first's
  arbitrary.
- `(c)` One drawn program value listed twice.
- `(d)` A drawn program and `{ ...program, msg: other }`: the same `name` and `inputs` keys, but another value, whose
  write ports take another field. It passes the name checks, so it reaches the memo.
- `(e)` A drawn program whose last write port holds a field with no JSON form (W4's `openLeaf("map")`), so it fails
  as `unsupported_schema` after its good ports are built.

## Files

| File                                                                                                  | Change                                                                   | Product lines expected |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------- |
| `next/packages/libfabrika/src/tasks/TasksTest.ts`                                                     | `fcTypeId` keeps one arbitrary per prefix                                | 0 (test support); +8   |
| `next/packages/libfabrika/src/tasks/TasksTest.test.ts`                                                | new: S1                                                                  | 0; about 30            |
| `next/packages/libfabrika/src/mcp/Tools.ts`                                                           | `programTools` (memoized), `portTool`; `list` iterates them              | about +20, −10         |
| `next/packages/libfabrika/src/mcp/Tools.test.ts` → `Tools.test-support.ts`                            | `git mv`; keep the harness, export it; one Ajv; laws leave               | 0; about −700          |
| `next/packages/libfabrika/src/mcp/Tools.{list,read,codec,schema,wire}.test.ts`                        | new: laws moved whole; L1 in `list`                                      | 0; about 750 together  |
| `next/packages/libfabrika/src/cloudflare/reload.laws.test.ts` → `reload.test-support.ts`              | `git mv`; keep the harness; add `entry(id)`; laws leave                  | 0; about −820          |
| `next/packages/libfabrika/src/cloudflare/reload.{starts,boot,swaps,walks}.laws.test.ts`               | new: laws moved whole, each with `vi.mock` and the shared describe title | 0; about 850 together  |
| `next/packages/libfabrika/src/client/WindowMachine.laws.test.ts` → `WindowMachine.test-support.ts`    | `git mv`; keep lines 1 to 766; `keyed` once per name                     | 0; about −4,380        |
| `next/packages/libfabrika/src/client/WindowMachine{Follow,Desk}.test-support.ts`                      | new: harness moved; `lastLife` reads from the end                        | 0; about 1,540         |
| `next/packages/libfabrika/src/client/WindowMachine.{connection,frames,wire,follow,desk}.laws.test.ts` | new: laws moved whole                                                    | 0; about 2,970         |
| `.oxlintrc.json`                                                                                      | delete three override rows                                               | 0; −10                 |

Product code changes only in `Tools.ts`. It removes the repeated work `read` triggers and keeps every answer and
the first-failure order (L1, and T1 to W5 unchanged).

## Size

Each slice lands whole as its own commit, in this order, with its checks green:

1. **task:** `TasksTest.ts` and S1. About 40 lines, half an agent hour. task.test.ts 37 s to about 1.4 s.
2. **Tools:** `Tools.ts`, one Ajv, the `git mv`, five law files, L1, the override row. About 1 agent hour.
3. **reload:** `entry(id)`, the `git mv`, four law files, the override row. About 1 agent hour.
4. **WindowMachine:** `keyed`, `lastLife`, the `git mv`, two new support files, five law files, the override
   row. About 2 agent hours, most of it checking which helper each range needs.

Then R2 and R3 once, `pnpm format`, `pnpm lint` (the full lint: CI's PR lint skips `lint:dead`, which may flag an
export no file uses), `nice -n 15 pnpm exec turbo run test typecheck --affected`, and R5's times in the PR body.

## Glossary

No new domain word. "Law group" and "support file" are the words https://github.com/kamp-us/tea-fabrika/pull/2755
already used.

## Questions

None for the owner. The two leans at the top are the lead's to take or flip:

1. WindowMachine as nine files under the 1,000 cap, or one support file that takes over the override row?
2. Memo in `Tools.ts` (product), or keep product unchanged and accept about 14 s more across the Tools files?

## What this cannot tell us

- One 4-core cloud box, each file alone. Times under turbo with other packages at once, and on CI, were not measured.
  The ticket's done-when reads CI's table after merge.
- reload's "after" is an estimate from its profile (1.7 s of 18.7 s in `entries()` scans in the starts law), not a run.
  Its split was sized on today's per-law times, so it holds without the estimate.
- The profiles are single runs, about 20% slower than unprofiled runs. Read them as direction.
- The Tools experiment memoized per `(program, key)`; the plan's `Function.memoize` per program was not run.

## Findings

Outside this ticket, with proof; not fixed here.

1. **WindowMachine's update validates every value it builds.** In its profile, `constructSync` (Effect's
   `SchemaParser.js`, line 961) takes 4.1 s of 60 s, under `.make` calls in `client/WindowMachine.ts` (`read_ok`
   2.4 s, `tile` 2.0 s inclusive). That is product time on every step in the window, not only in tests. It needs its
   own ticket: should a machine's internal `.make` skip the check that its own types already prove?
2. **The ledger's write path is most of reload's time.** `ledgerStore.ts` `try` takes 12.3 s inclusive across the
   file, `place` 5.8 s and `admit` 3.7 s. That is the same cost
   https://github.com/kamp-us/tea-fabrika/pull/2796 named in its "what this cannot tell us". A later ticket, if wanted.
3. **T2 ps is generation-bound.** 9.9 s for 300 draws of `Schema.Json` at size 4096. In the profile, Effect's
   `Arbitrary` (`arbitrary/schema.js`) and fast-check's `nextUint32` and `randomUint32Below` take about 18 s of self
   time across the Tools file. That is the size the law chose, and it is not ours to change here.
4. **This box warns that `node_modules` is out of sync.** Every `pnpm exec` printed `Workspace package
   @tea-fabrika/agents has dependencies but does not have a modules directory`. The runs were not affected.
