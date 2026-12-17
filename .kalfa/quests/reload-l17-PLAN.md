# Plan: ticket 2738, reload.visual L17 sees dev die and says why

Ticket https://github.com/kamp-us/tea-fabrika/issues/2738. Version: `next/` (`next/apps/fabrika`, test support only).
Branch `fabrikalfa/reload-l17`. Checked against `origin/main` at `0b1d5b5aa`. Installed: effect 4.1.3 (patched),
vitest 5.1.2, fast-check 4.10.2, Node 26.13.0.

```ts
// The whole idea, as a sketch. The copy of dev.ts resolves the app's own packages, and the wait for
// dev's line ends the moment dev's stdout ends, naming its exit code and its stderr.
yield * fs.symlink(path.join(APP, "node_modules"), path.join(home, "node_modules")); // was: six hand-picked names
const line = yield * run.nextLine(accept);
// dev printed it            -> the line
// dev's stdout ended first  -> DevExited { code: 1, stderr: "...ERR_MODULE_NOT_FOUND ... '@kalfa/config'..." }  at once
// 60 s and dev still quiet  -> DevSilent { stderr: "..." }
```

## The answer

The root cause is a test fixture bug exposed by a root manifest change, not a product bug and not a timing problem.

- The law runs a copy of `dev.ts` from a fixture folder, `<repo>/.p15e.XXXX/dev.ts`
  (`next/apps/fabrika/e2e/reload.test-support.ts`, `cli`). Node resolves the copy's bare imports from
  `.p15e.XXXX/node_modules`, then from each parent folder's `node_modules`.
- The fixture links only six names into its `node_modules`: `effect`, `@effect`, `@demlik`, `@kampus`,
  `@alchemy.run`, `react`. `dev.ts` line 2 imports `@kalfa/config/TomlParser` since PR 1583 (2026-11-18). That import
  worked only by accident: Node fell through to the repo root's `node_modules/@kalfa/config`, which existed because
  the root `package.json` listed `@kalfa/config`.
- https://github.com/kamp-us/tea-fabrika/pull/2546 (commit `71f65fde8`, 2026-11-29, monorepo M3, decision 0098) took
  every internal package out of the root manifest. Root `node_modules/@kalfa` is gone, so the copied `dev.ts` dies at
  load with `ERR_MODULE_NOT_FOUND: Cannot find package '@kalfa/config'`, before it prints anything.
- The test then waits 60 s for a `{"ready":` line from a process that is already dead, and keeps dev's stderr to
  itself, so the only message is "dev printed no reload answer". The counterexample holds only two values (the
  word and the bearer bytes) because the property never reached its first generated step: it died inside `cli`.
- Last green: https://github.com/kamp-us/tea-fabrika/actions/runs/46167664217 at `600830856` (2026-11-28, this law
  passed in 68.7 s). First red: https://github.com/kamp-us/tea-fabrika/actions/runs/46320924889 at `b7b75183f`.
  `71f65fde8` sits between them. `dev.ts`, the test and its support did not change in that window.

Proof on this box: the law fails the same way with the same seed and counterexample. With dev's stderr printed on
timeout, the stderr is the `ERR_MODULE_NOT_FOUND` above. With `"@kalfa"` added to the six names, see "What ran" for
the whole file's result.

The fix has two parts, both in `e2e/reload.test-support.ts`:

1. The fixture's `node_modules` is one link to the app's own `node_modules`, so the copy resolves exactly what
   `dev.ts` resolves in place. Its dependencies come from the package that owns them (0098), never from the root.
2. `nextLine` stops at the end of dev's stdout and fails with dev's exit code and the tail of its stderr. A timeout
   still fails, and names the stderr tail too.

This does not loosen L17. Every assertion in the law stays as it is. The wait fails sooner and says more.

## How others do it

- **Node's resolver.** "Loading from node_modules folders": a bare specifier is looked up in `node_modules` of the
  file's folder, then each parent up to the root (https://nodejs.org/api/modules.html#loading-from-node_modules-folders,
  the same walk for ESM in https://nodejs.org/api/esm.html#resolution-algorithm). A fixture placed inside the repo
  inherits the root's packages by this walk; that is what hid the gap.
- **pnpm's strict layout.** pnpm gives a package only the dependencies it declares
  (https://pnpm.io/symlinked-node-modules-structure). The app's `node_modules` is therefore the exact set `dev.ts` may
  import. Linking that folder is the plain way, and the repo already does it:
  `next/apps/fabrika/src/build-command.integration.test.ts` links `src` and `node_modules` of the app into its home.
- **Erlang/OTP ports.** A port owner opened with `exit_status` gets the port's data messages, then
  `{Port, {exit_status, Status}}`, in order (https://www.erlang.org/doc/apps/erts/erlang.html#open_port/2). The owner
  learns of a dead program from the program's own end, not from a timer. Here the same order holds: Effect's
  `Stream.runIntoQueue` ends the queue with `Cause.Done` when stdout ends (`effect/dist/Stream.d.ts`, `runIntoQueue`),
  so every line dev printed is taken before the end is seen.
- **The repo's own precedent.** `next/apps/fabrika/e2e/node/P19Guard.test-support.ts`, `ready`: "A guard that dies on
  start fails the wait at once with its exit code, in place of a timeout that says nothing about why", held by law G2
  in `electron-launchd.visual.test.ts`. This plan applies the same rule to dev's printed lines.

## The shape

Sketch. Names follow the file's own `BrowserFailure` style in `reload.visual.test.ts`.

```ts
// e2e/reload.test-support.ts

/** dev's stdout ended before it printed the line a law waits for. */
export class DevExited extends Schema.TaggedError<DevExited, { readonly brand: unique symbol }>()(
  "DevExited",
  {
    code: Schema.Number, // dev's exit code
    stderr: Schema.String, // its last 20 lines
  },
) {}

/** dev still runs but printed no wanted line within the deadline. */
export class DevSilent extends Schema.TaggedError<DevSilent, { readonly brand: unique symbol }>()(
  "DevSilent",
  {
    stderr: Schema.String, // its last 20 lines
  },
) {}

/** The wait for one of dev's lines, over its stdout lines, its exit and its stderr so far. Exported for its law. */
export const heard =
  (
    lines: Queue.Dequeue<string, Cause.Done>,
    exit: Effect.Effect<number>,
    stderr: () => string,
    ms = 60_000,
  ) =>
  (accept: (line: string) => boolean): Effect.Effect<string, DevExited | DevSilent> =>
    Effect.gen(function* () {
      while (true) {
        const line = yield* Queue.take(lines); // fails with Done once stdout ended and every line was taken
        if (accept(line)) return line;
      }
    }).pipe(
      Effect.catchTag("Done", () =>
        exit.pipe(Effect.flatMap((code) => DevExited.make({ code, stderr: tail(stderr()) }))),
      ),
      Effect.timeoutOrElse({
        duration: ms,
        orElse: () => DevSilent.make({ stderr: tail(stderr()) }),
      }),
    );
```

In `fixture`, the loop of six `fs.symlink` calls and the `makeDirectory` of `node_modules` become one
`fs.symlink(path.join(APP, "node_modules"), path.join(home, "node_modules"))`.

In `cli`, the stdout reader feeds a `Queue.unbounded<string, Cause.Done>()` through `Stream.runIntoQueue` (with a
`Stream.tap` that still pushes to `stdout`), and `nextLine` is
`heard(lines, child.exitCode.pipe(Effect.map(Number), Effect.orDie), () => stderr.join(""))`. Callers in
`reload.visual.test.ts` change nothing: `nextLine(accept)` keeps its shape, and a typed failure rejects the
`scoped` promise as the old defect did.

Decided here, one line each:

- One link to the app's `node_modules` over a list built from its entries: the same set, no copy of the list, and the
  repo's existing precedent (build-command). 0098 settles that the app owns the set.
- A typed failure over `Effect.die` with a string: the errors carry the code and stderr as data (the
  `effect-errors-keep-their-cause` pattern).
- Printing the stderr tail on failure is safe: the law's bearer and sentinel are made up, and the paths are the
  runner's, which the log already shows.
- `ROOT`'s parent walk is left alone. The fixture must sit inside the repo (its comment says why), so Node will
  always walk to the root; the law below proves the copy never needs to.

## One value traced through

Seed 119120, first run, before the fix:

1. `fixture` makes `<repo>/.p15e.1P0x3N/` with `node_modules/{effect,@effect,@demlik,@kampus,@alchemy.run,react}`.
2. `cli` writes `.p15e.1P0x3N/dev.ts` with five import paths rewritten; `@kalfa/config/TomlParser` stays bare.
3. Node looks for `@kalfa/config` in `.p15e.1P0x3N/node_modules`, then `<repo>/node_modules`. Neither has it after PR 2546. The child exits 1 and writes the error to stderr.
4. stdout closes with no line. Today: `nextLine` keeps taking from a queue nobody will fill, and dies after 60 s
   with "dev printed no reload answer".
5. After the fix, step 3 finds `.p15e.1P0x3N/node_modules/@kalfa/config` through the link to the app's
   `node_modules`, and dev prints `{"ready": ...}`. Had it still died, step 4 ends within milliseconds of the exit
   with `DevExited { code: 1, stderr: "... Cannot find package '@kalfa/config' ..." }`.

## Laws

Both new laws go in a new plain test file, `e2e/reload.test-support.test.ts`, so they run on every pull request that
reaches `@kampus/fabrika` (`turbo --affected`), not only on the schedule. Neither starts a process, a browser or a
port. `reload.test-support.integration.test.ts` keeps its span laws; it is integration only because they write
SQLite under real timing.

| Id  | Law                                                                                                                                          | Kind | Inputs                                                                               | Plant (wrong product rule that turns it red)                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| R1  | Every bare import in `dev.ts` names a package that the fixture's own `node_modules` holds, and it is the same folder the app resolves        | test | every bare import of the real `dev.ts`, parsed with `oxc-parser` (an app dependency) | Bring back the six-name list: `@kalfa/config` is missing, red. Link the root's `node_modules` in place of the app's: `@kalfa` missing, red |
| R2  | When dev's stdout ends before a wanted line, `nextLine` fails with `DevExited` carrying dev's exit code and stderr tail, before the deadline | test | generators (a), (d)                                                                  | Today's wait (take lines until the deadline, ignore the end): it gives `DevSilent` or a defect after the clock moves, red                  |
| R3  | A wanted line dev printed before its stdout ended is returned, never `DevExited`                                                             | test | generator (b)                                                                        | Race the exit against the next take (P19Guard-style `raceFirst`), so a queued line loses to an exit already known: `DevExited`, red        |
| R4  | dev still runs and prints no wanted line: `DevSilent` at the deadline, with its stderr tail                                                  | test | generator (c)                                                                        | Treat a quiet stdout as an exit (fail `DevExited` when no line came): wrong tag, red                                                       |
| L17 | The existing law, unchanged: generated save flows keep source, bearer and absolute paths out of dev's printed lines, errors and spans        | test | its own generators, seed 119120                                                      | Today's six-name fixture: red at `cli`, now with `DevExited` naming `@kalfa/config`                                                        |

R1 uses no generator: its domain is the real file's import list, small and fixed, and the law checks every member.
It checks that `<fixture>/node_modules/<package>` exists and its real path equals `<APP>/node_modules/<package>`'s.
The package of a specifier is its first segment, or its first two for a scoped name. Node always takes the nearest
`node_modules` that holds the package, so presence in the fixture's own folder is exactly "the root walk is never
needed".

R2 to R4 run under `it.effect` with `TestClock`: the law forks `nextLine`, offers its lines, ends the queue or not,
then `TestClock.adjust("60 seconds")` and joins. The answer does not depend on real time.

## Generators

- **(a)** 0 to 5 lines none of which is accepted, then the end of stdout; an exit code from 0 to 255 (0 included: a
  clean exit before the line is still a failure); stderr of 0 to 40 lines. R2's plant.
- **(b)** 0 to 5 unaccepted lines, one accepted line, 0 to 3 more lines, then the end of stdout, with any exit code.
  Passes the end check only if the take order is kept. R3's plant.
- **(c)** 0 to 5 unaccepted lines and no end. R4's plant.
- **(d)** stderr longer than 20 lines: `DevExited.stderr` is its last 20 lines, in order. R2's plant also reaches it;
  a plant that keeps the first 20 lines turns R2 red on this class.

Lines are `fc.string()` filtered against the law's own `accept` (a fixed prefix the generator avoids for unaccepted
lines and uses for the accepted one).

## Files

| File                                                | Change                                                                                                             | Product lines expected           |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `next/apps/fabrika/e2e/reload.test-support.ts`      | `fixture` links the app's `node_modules`; `DevExited`, `DevSilent`, `heard`; `cli` uses `runIntoQueue` and `heard` | 0 (test support, about 40 lines) |
| `next/apps/fabrika/e2e/reload.test-support.test.ts` | new: R1 to R4                                                                                                      | 0 (about 120 lines)              |
| `next/apps/fabrika/e2e/reload.visual.test.ts`       | none expected; only if a type needs it                                                                             | 0                                |

No product code changes. Nothing under `kalfa/ledger`, `kalfa/codehost`, `kalfa/github`, `kalfa/ci`,
`kalfa/identity`, `kalfa/git`, `kalfa/program`, the root lint config, Node pinning or `.github/ci`.

## Size

1. One pull request, one slice: the laws R1 to R4 first (R1 red on main, R2 to R4 red against today's wait), then
   the support change, then the whole `reload.visual.test.ts` at `FABRIKA_TEST_DEPTH=full` on a box with Chromium.
   About 160 lines over 2 files, 1 to 2 agent hours. The visual file takes about 4 minutes.

Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run e2e/reload.test-support.test.ts` from the app,
then the visual file as in "What ran", then `turbo run test typecheck --affected`.

## Glossary

No new domain words. `DevExited` and `DevSilent` are test-support error names, not domain words.

## What ran

- Reproduced on this box: `FABRIKA_TEST_DEPTH=full nice -n 15 pnpm exec vitest run e2e/reload.visual.test.ts -t
  "generated save flows"` failed after 60.1 s, seed 119120, the same counterexample as CI.
- With a temporary print of dev's stdout and stderr on timeout (reverted): stdout empty, stderr
  `ERR_MODULE_NOT_FOUND: Cannot find package '@kalfa/config' imported from <repo>/.p15e.XXXX/dev.ts`.
- With `"@kalfa"` added to the six names (reverted), the whole file at full depth passed, 4 of 4 tests in 182 s; the
  failing law took 118 s for its 10 runs. So no second fault sits behind the missing package. The one-link form in
  this plan was not run; laws-and-build runs it.

## What this cannot tell us

- Whether `turbo --affected` counts a root `package.json` change as reaching `@kampus/fabrika`. If it does not, a
  future root change like PR 2546 still shows first in the scheduled run; R1 then guards only changes inside the app.
  The one-link fixture makes that class harmless either way.
- Other tests may lean on root `node_modules` through the same parent walk. I checked only the fixtures that link
  packages by hand (`rg 'symlink\('` under `next/`); this is the only one that runs a copy of app code from inside the
  repo.

## Findings

- None proven outside the ticket. PR 2546 removed the root's packages on purpose (0098); the fault was the fixture's
  reliance on them.

## Open questions

None for the owner. The fix keeps L17's assertions as they are.
