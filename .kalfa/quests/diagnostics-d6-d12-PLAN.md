# Plan: D6 stops redoing the good list, and D12 asks git (ticket 2699)

This is today's kalfa package suite (`kalfa/diagnostics/`), not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2699, so the pull request says `Closes #2699`. Test files only: no
product line changes. Every path is checked against `origin/main` at `3a86af5`. Installed: effect 4.1.3,
`@effect/platform-node` 4.1.3, `@effect/vitest` 4.1.3, vitest 5.1.2, turbo 2.11.13.

**One call under 80%, taken as a lean:** D12 runs `git` as a child process and stays in `Package.test.ts`, the plain
suite that runs on every pull request (75%). The doubt: the laws-and-build skill says a test that starts a process is
a `*.integration.test.ts`. Why I lean the other way: the git call only reads the same checkout the law already reads
with `fs.readDirectory`, takes milliseconds and needs nothing of the host but git, which every checkout has. Moving it
would add a `test:integration` script to the package (the owner said no new scripts) and take D12 off pull requests,
since CI runs the integration leg only on the schedule (`.github/workflows/scheduled.yaml`). No stand-in will do: the
law's subject is what git counts as this package's files. A word from the lead settles it; the move is a `git mv` of
one law into a new file plus the script.

```ts
// The whole idea, a sketch.
// D6 today: for each of 2 befores × 296 bad cases, report the whole good list again, then the bad one.
// D6 after: two claims, two props.
//   D6  every bad case, nothing before it: dies with a SchemaError, collects [].
//   D6b one drawn bad case, both befores: dies, and the befores are all that is collected.
// D12 today: fs.readDirectory(root, { recursive: true }), minus node_modules and dist by name.
// D12 after: the files git lists in the package folder, tracked or new, never ignored.
const listed =
  yield *
  spawner.string(
    ChildProcess.make("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: root,
    }),
  );
const files = listed.split("\0").filter((file) => file !== "");
```

## The answer

- **D6** splits its two claims, as the lead leaned. Claim one: each of the 296 bad cases dies with a SchemaError and
  collects nothing, with no report before it. Claim two: the good reports before the spot stay, tried under both
  `befores` with one bad case drawn per run. `runs` stays 100 and no timeout changes.
- **D12** asks git for the package's files: `git ls-files -z --cached --others --exclude-standard`, run in the
  package folder through Effect's `ChildProcessSpawner`, which `NodeServices.layer` already gives the law. Ignored
  files (`node_modules`, `dist`, `.turbo`) drop out with no name written in the filter.
- One pull request, one slice, two test files, about 50 lines changed.

## What I read, and what runs today

- `kalfa/diagnostics/src/Diagnostics.test.ts:98-161`, D6. Per run: `badFields` gives 54 blanks (27 blank texts from
  `blanksFrom`, each in the message and the hint) and 242 `brokenPlaces`. Each is tried under two `befores` (a prefix
  of the good list, then the whole list), and each try calls `observed`, which builds a tracer and a fresh test Layer
  and reports the whole `before` list again first. The lead's CPU profile: no spawn, no file read, about 10 s alone,
  spent in the Effect runtime, Schema decode and chai's deep equal. About 59,000 `observed` runs and over a million
  reports for 100 runs.
- `kalfa/diagnostics/src/Diagnostic.test-support.ts:792-815`, `observed`: the `before` items are reported in the same
  provide as the last report, and the exit and the Layer's list are read together.
- `kalfa/diagnostics/src/Diagnostics.ts:66-85`, `report`: decode first with `Effect.orDie`, then the span, then the
  service. This is what D6 guards; nothing here changes.
- The plan that made D6, `.kalfa/quests/kalfa-diagnostics-declare-PLAN.md:435`: D6's plants are append before the
  decode, fail instead of die, D3's blank plant, and D2/D3 group plants that kill a good report before the spot.
- `kalfa/diagnostics/src/Package.test.ts:106-143`, D12. The same plan, line 441, already says "no file git tracks";
  the code walked the folder instead and filtered two names.
- How kalfa runs git: `kalfa/records/src/Tracked.ts:43-50` spawns `git ls-files -s -z` with
  `ChildProcess.make` from `effect/process` and `ChildProcessSpawner`, from `NodeServices.layer`; `kalfa/git`'s
  `ProcessRepository.ts:126` and `ProcessSeed.test-support.ts:446` do the same with `cwd`. No kalfa law uses
  `node:child_process`. `.kalfa/patterns/effect-reach-for-what-ships.md:55` names `ChildProcess.make` as the way.
- `effect/process/ChildProcessSpawner.ts:237-266` (4.1.3): the spawner's `string(command)` runs the command, drains
  stderr, and gives stdout as one string. It does not read the exit code, so a failed git gives an empty list.
- `@effect/platform-node` 4.1.3 `NodeServices.layer` provides `ChildProcessSpawner`, `FileSystem` and `Path`.
- In the package folder, `git check-ignore -v` names `.gitignore:22 .turbo`, `.gitignore:1 node_modules` and
  `.gitignore:2 dist`, and the git list is the 22 files the package holds.
- Settled notes searched (`git ls-files`, `check-ignore`, `gitignore`, `spawn`, `integration`): only the pattern
  above speaks to this. Decision 0100 (tools hold the line) and the owner's rules of 2026-11-29 (each tool's
  defaults, no new scripts or wrappers, plain git) decide the rest.

## How others do it

- **Property tests check one claim each.** fast-check's guide and QuickCheck's practice keep a property to one
  claim, so a failure shrinks to the smallest case for that claim. D6 today checks two claims on the product of
  their inputs (296 bad kinds × the good lists), which is where the cost comes from. Split, each claim draws only
  the inputs it needs: the bad kinds need no good list, and the good list needs only one bad report to stop at.
- **Ask git which files are the project's.** `git ls-files --others --exclude-standard` is git's own way to list the
  untracked files it does not ignore (git-ls-files(1): `--exclude-standard` adds `.gitignore`, `.git/info/exclude`
  and the user's global excludes). Prettier's `--ignore-path` and ESLint's flat config both lean on `.gitignore` for
  the same reason: the repo already says what is not its source. With `--cached`, the list is every tracked file and
  every new file a person has not added yet, so a word written into a new file is caught before its commit.

## The shape

### D6, two props (a sketch)

```ts
// D6. Plant: append the report before it is checked, and the bad one is collected; or fail with the error instead
// of dying, and the exit holds a typed failure; or count only space, tab and line feed as blank, and a hint of a
// no-break space is collected; or drop the first-part rule from `isRepoPath`, and a repo place that starts with
// `~/` is collected.
describe("D6, bad fields die and report nothing", () => {
  it.effect.prop(
    "a report with a blank message or hint, or a bad place of any kind, dies with a SchemaError and collects nothing",
    {
      bad: Arbitrary.all({ code: goodCode, fields: goodFields, blanks: blank, parts: placeParts }),
    },
    ({ bad }) =>
      Effect.gen(function* () {
        for (const { name, fields } of badFields(bad)) {
          const run = yield* observed(bad.code, fields);

          expect(diedOfSchemaError(run.exit), name).toBe(true);
          expect(run.reported, name).toEqual([]);
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );

  // D6, the reports before. Plant: a plant of D2, D3, D18, D19 or D20 that refuses a kind of odd good report makes
  // it die before the spot, so the list before the spot is short; or drop what the Layer holds when a report dies.
  it.effect.prop(
    "the good reports before a bad one stay, in order, and the run dies with a SchemaError",
    { shape: withABadOne }, // gains `which: between(0, 1000000)`, the bad case this run tries
    ({ shape }) =>
      Effect.gen(function* () {
        const good = [
          ...shape.odd.filter((_, index) => index % 8 === shape.spot % 8),
          ...shape.list,
        ];
        const befores = [good.slice(0, shape.spot % (good.length + 1)), good];
        const bads = badFields({ fields: shape.fields, blanks: shape.blanks, parts: shape.parts });
        const { name, fields } = Arr.getUnsafe(bads, shape.which % bads.length);

        for (const before of befores) {
          const run = yield* observed(shape.code, fields, before);

          expect(diedOfSchemaError(run.exit), name).toBe(true);
          expect(run.reported, name).toEqual(expected(before));
        }
      }),
    { arbitrary: { seed: SEED, runs: 100 } },
  );
});
```

Calls in the shape, mine to make:

- The bad case in claim two is drawn by its own `which`, not by `spot` (lead's example). `spot` already picks the
  prefix and the odd sample, so `spot % 296` would tie the bad kind to both. One more field in `withABadOne` keeps
  the three apart. 90% sure.
- Claim one has no report before it, not a short one. Every D6 plant on the bad report shows with an empty list
  (append-first collects `[bad]`; fail-not-die shows in the exit), and the list before is claim two's job. 85% sure.
- Both claims stay under the one `D6` describe, so the law keeps its id; claim two's comment says `D6, the reports
  before`. No other file names D6 by its title.
- `badFields` stays as it is; claim one passes it the drawn `fields`, `blanks` and `parts`.

Cost, by count: claim one is 100 runs × 296 `observed` runs with no good report before each, so 29,600 runs and
29,600 decodes, each deep equal on `[]`. Claim two is 100 × 2 runs with up to about 20 good reports each. Today is
about 59,000 runs and over a million reports. I expect D6 alone to drop from about 10 s to 1 to 3 s; the builder
measures it (see Size). If claim one is still slow, the next lever is the Layer built per bad case, and that is a
new ticket, not this one.

### D12 (a sketch)

```ts
import { ChildProcess, ChildProcessSpawner } from "effect/process";

// D12. Plant: write the repo's own name into the README, or into a new file under src that git has not been told
// of, and that file is named in the failure; drop `--exclude-standard`, and node_modules is in the list.
it.effect("D12 scenario: no file of the package names this repo", () =>
  Effect.gen(function* () {
    // scenario: the files git lists in the package's folder at head, tracked or new and never ignored; no generated
    // input says what a file holds.
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const root = yield* packageDir;

    const listed = yield* spawner.string(
      ChildProcess.make("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root }),
    );
    const files = listed.split("\0").filter((file) => file !== "");

    const texts = /* as today: read each, lower case, an unreadable one as "" */;

    expect(files).toContain("package.json");
    expect(files).toContain("src/Diagnostic.ts");
    // pnpm makes node_modules in every package folder before a test runs, and git ignores it: it is the ignored
    // class every run has, so a list that skipped git's ignores would hold it.
    expect(files.filter((file) => file.startsWith("node_modules/"))).toEqual([]);
    expect(texts.filter(({ text }) => FORBIDDEN.some((word) => text.includes(word))).map(({ file }) => file)).toEqual([]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
```

Calls in D12, mine to make:

- `spawner.string`, the spawner's own helper, over `spawn` and hand-read streams: it is the shortest call the
  installed Effect ships, and it drains stderr. A git that fails (not a checkout) gives an empty list, and the
  `package.json` line turns red, so no exit-code code is needed. 85% sure.
- `-z`, so a name with a space or a quote comes back whole; git always writes `/`, so the `src/Diagnostic.ts` line
  is written with `/`, not `path.join`. 90% sure.
- `--cached --others`, not `--cached` alone (the old plan's "tracked"): a new file that names the repo is caught
  before it is committed, and turbo's log is still out because git ignores it. 85% sure.
- Git is run as the repo is: no pinned environment as `kalfa/git`'s seeds use. The owner said plain git, and
  `kalfa/records/src/Tracked.ts` runs `ls-files` the same way. A person's global excludes file can only drop more
  files from the list on their own machine; CI has none. 80% sure.
- The `node_modules` line names one folder, but only in an assertion, never in the filter: it is the guard's class
  (see Generators). The other way, a second call `git check-ignore --stdin` over the list expecting no hits, asks git
  to check git and names nothing, but it is a second process for the same answer. 75% sure; either is fine.
- The file's opening comment changes: D12 asks git for the list; the others still read the package's own files.

## One value traced

D6 claim one, run 1. The arbitrary draws `code = "a/b"`, good `fields`, `blanks = " "` and `parts`.
`badFields` gives 296 cases; case 14 is `{ ...fields, hint: " " }`. `observed("a/b", that)` builds a tracer
and a fresh test Layer, reports nothing before, then calls `report`. `Schema.decodeUnknownEffect(Reported)` refuses
the hint; `Effect.orDie` makes it a defect. The exit is a failure whose cause holds that SchemaError and no `Fail`,
so `diedOfSchemaError` is true; the Layer's list is `[]`. With D3's blank plant (only space, tab and `\n` blank), the
decode passes, the service collects it, the exit is a success: both expects go red on case 14 by name.

D12, on a machine where turbo just ran. `git ls-files -z --cached --others --exclude-standard` in `kalfa/diagnostics`
gives the 22 files and not `.turbo/turbo-test.log`, since `.gitignore:22` ignores `.turbo`. None holds a forbidden
word, so the law is green where today it names the log.

## Generators

- (a) Every kind of blank text in the message and in the hint: `blanksFrom(blank)`, 27 texts, each in both fields.
  Claim one tries each in every run.
- (b) Every break of every kind of place, and each login's path in each root: `brokenPlaces(placeParts)`, 242 cases.
  Claim one tries each in every run.
- (c) A good list before the bad one: the drawn list with every eighth odd good report first (`withABadOne`, as
  today), cut at the drawn spot, then whole. Claim two tries both cuts with one bad case from (a) or (b), drawn by
  `which`, in every run.
- (k) An ignored folder that holds files: `node_modules` in the package folder, which pnpm makes before any test.
  It passes D12's earlier checks (the list is not empty and holds the package's files) and reaches the guard, git's
  ignore rules.

## Laws

| Law                                                                                                                                                                                                                                         | Kind | Inputs                                                                           | Plant, and how it turns red                                                                                                                                                                                                                                                                                                                       | File                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| D6, bad fields die and report nothing: each bad case of (a) and (b), reported with nothing before it, dies with a SchemaError and no typed failure, and the Layer collects nothing. 100 runs                                                | test | Effect Arbitrary: code, good fields, a drawn blank, place parts                  | append the report before the decode: `reported` is `[bad]`, red; `Effect.orDie` swapped for a typed fail: `diedOfSchemaError` is false, red; only space, tab and `\n` count as blank: the no-break space hint of (a) is collected, red; drop the first-part rule from `isRepoPath`: the repo place that starts with `~/` in (b) is collected, red | kalfa/diagnostics/src/Diagnostics.test.ts |
| D6, the reports before: under each cut of (c), one drawn bad case dies with a SchemaError and the Layer holds exactly the good reports before it, in order. 100 runs                                                                        | test | Effect Arbitrary: `withABadOne` plus `which`                                     | a D2, D3, D18, D19 or D20 plant that refuses a kind of odd good report: that report dies first, so `reported` is short of `expected(before)`, red (D5 is red too); clear the Layer's list when a report dies: `reported` is `[]`, red                                                                                                             | kalfa/diagnostics/src/Diagnostics.test.ts |
| D12, no file of the package names this repo: no file git lists in the package folder (tracked, or new and not ignored) holds a forbidden word in any case, the list holds `package.json` and `src/Diagnostic.ts`, and no ignored folder (k) | test | scenario: the package's files at head; no generated input says what a file holds | write the repo's name into the README: the README is in the failure, red; into a new file under `src` not yet added: that file is in the failure, red; drop `--exclude-standard`: (k)'s files are listed, red; run git outside the checkout (`cwd` the system temp folder): the list is empty and lacks `package.json`, red                       | kalfa/diagnostics/src/Package.test.ts     |

Lint, type or test: each is a test. D6 checks what `report` does at run time; D12 checks file contents, which no
lint rule or type reads. No law is host-only: D6 runs in memory, and D12 reads the checkout and asks git about it
(see the call at the top). No plant is committed.

## Files

| File                                      | Kind  | Product lines expected | What changes                                                                                                                        |
| ----------------------------------------- | ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/diagnostics/src/Diagnostics.test.ts | tests | 0                      | D6 becomes two props under one describe; `withABadOne` gains `which`; the plant comments split with them. About 25 lines            |
| kalfa/diagnostics/src/Package.test.ts     | tests | 0                      | D12 lists files with git; the `node_modules`/`dist` filter goes; the `node_modules` guard line; the opening comment. About 20 lines |

No product file, script, config, dependency or timeout changes. `ChildProcessSpawner` comes from `effect`, already
a dev dependency, and `NodeServices.layer` is already provided to D12.

## Size

1. One slice, one commit of laws and no build step, since the change is the laws. The builder:
   - plants each plant in the laws table in a scratch copy, sees each law red, and puts one `Plant:` line per law in
     the commit body;
   - runs `nice -n 15 pnpm exec vitest run kalfa/diagnostics/src/Diagnostics.test.ts kalfa/diagnostics/src/Package.test.ts --maxWorkers=3`
     and reports D6's time before and after, from Vitest's own report;
   - runs `nice -n 15 pnpm exec turbo run test --affected -- --maxWorkers=3` twice and reports D6's time in each, and
     that D12 passes with `.turbo/turbo-test.log` present;
   - runs `pnpm format`, `pnpm lint` and `pnpm typecheck`.

About one agent hour.

## Records

No new domain word, so no glossary entry. No decision: the split and the git call are how the code does what the
ticket and the old plan already say. The old plan's D6 and D12 rows (`.kalfa/quests/kalfa-diagnostics-declare-PLAN.md`)
stay as written; this plan is the record of the change.

## What this plan cannot tell us

- D6's new time: the count says 20 to 40 times fewer reports, but the profile also showed per-run Effect cost,
  which only halves. Only the builder's measurement says whether D6 alone is 1 s or 4 s, and under turbo on four
  cores.
- Whether other laws in the package also near 60 s under turbo (see Findings).
- Whether every machine's pnpm makes `kalfa/diagnostics/node_modules`. It does in this checkout and in CI's
  `pnpm install`; a machine without it would leave (k) unreached, not red.

## Open questions

- D12's git call in the plain suite, or moved to a `*.integration.test.ts`? Lean: plain suite (75%), above.

## Findings

- D30 in `kalfa/diagnostics/src/Diagnostics.test.ts:265-304` has the same shape D6 had: per run, each of the 296
  `badHeld` cases is tried after a good list of up to 12 values, under a fresh Layer. It does one cut, not two, so it
  is about half of D6's old work; I did not measure it. If the builder's turbo run shows D30 slow, it is its own
  ticket with the same split.
