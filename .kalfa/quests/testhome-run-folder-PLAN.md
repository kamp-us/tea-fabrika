# Plan: today's fabrika test home lives in the run folder

Ticket https://github.com/kamp-us/tea-fabrika/issues/2860. Branch `fabrikalfa/testhome-run-folder`. Version: today's
tooling (`scripts/`), plus one export from `kalfa/quality`. No new custom tool: Vitest's `provide`/`inject`, which
https://github.com/kamp-us/tea-fabrika/pull/2822 already set up.

**Said plainly first.** Before each test file of the root config's `repo` and `today` projects,
`scripts/vitest.setup.ts` makes a new `fh-*` folder for `FABRIKA_HOME` straight in the temp folder (or in `/tmp`) and
nobody removes it. After this change it makes the folder inside the run folder (`vr-*`) that main Vitest already
makes and removes on every end, so it goes with it. The `/tmp` fallback goes away: if the home's socket path would be
too long, the test file fails with a plain error instead of leaking a folder.

**Part 2 (fabrika's suite root inside the run folder): close it.** Nesting breaks the suite root's sweep on Ctrl+C,
and gains nothing. Reason under "Part 2" below. (80%)

**No doubt above 20%.**

## How others do it

- **pytest:** every `tmp_path` lives under one base folder per session (`tmp_path_factory.getbasetemp()`), and
  pytest owns that folder's cleanup (https://docs.pytest.org/en/stable/how-to/tmp_path.html). Our run folder is that
  base folder; the `fh-*` home is one more `tmp_path`.
- **Erlang/OTP common_test:** each suite gets a `priv_dir` inside the run's log folder; the framework, not the test,
  owns it (https://www.erlang.org/doc/apps/common_test/write_test_chapter.html). Same idea: the process that outlives
  the workers owns the removal.
- **Vitest 5.1.2** (read in `node_modules/.pnpm/vitest@5.1.2_*/node_modules/vitest/dist/chunks/index.6pLw0FLK.js`):
  `globalSetup` files run in list order; `_teardownGlobalSetup` runs their teardowns in reverse
  (`[...this._globalSetups].reverse()`). Setup files run in list order, so the root's `scripts/vitest.setup.ts` runs
  after the base's `Setup.ts` and `inject("runFolder")` is there.
- **Socket limit:** `sun_path` is 104 bytes on macOS (`<sys/un.h>`) and 108 on Linux (`man 7 unix`), each with a
  closing zero. Today's app uses 103 for both (`apps/fabrika/src/host/socket.ts`, `MAX_SOCKET_PATH`), and puts its
  socket at `<FABRIKA_HOME>/host/sock` (`pathsOf`).

## The `/tmp` fallback: what happens to it

It is removed. In its place, `fabrikaHome` checks the length first and throws `FabrikaHomeTooLong`, making nothing.
(85%: the run folder is the base's and cannot move; `RunFolder.provided` and today's `pathsOf` both refuse rather
than fall back, so a fallback here would be the one place that still leaks.)

Byte math. The path is `<temp>/vr-XXXXXX/fh-XXXXXX/host/sock`: the temp folder plus 10 + 10 + 10 bytes. The check
keeps today's rule, `< 103` (one byte of spare under `MAX_SOCKET_PATH`), so it fits while the temp folder is at most
72 bytes (the run folder at most 82, the pins below).

| Machine                                      | `os.tmpdir()`                                                | bytes | socket path | spare                      |
| -------------------------------------------- | ------------------------------------------------------------ | ----- | ----------- | -------------------------- |
| Linux, CI (`ubuntu-latest` sets no `TMPDIR`) | `/tmp`                                                       | 4     | 34          | 68                         |
| macOS default                                | `/var/folders/ab/<30 chars>/T` (Node drops the trailing `/`) | 48    | 78          | 24                         |
| Fails                                        | any `TMPDIR` over 72 bytes                                   | 73+   | 103+        | none: `FabrikaHomeTooLong` |

So the fallback is dead code on both default temp folders today; only a hand-set `TMPDIR` over 72 bytes ever reached
it, and that person now gets an error that says to use a shorter `TMPDIR`.

## The shape

```ts
// scripts/testhome.ts (sketch)
import { type RunFolder } from "@kalfa/quality/vitest";

/** The fabrika home would put its socket past the limit: the temp folder is too long. */
export class FabrikaHomeTooLong extends Schema.TaggedError<FabrikaHomeTooLong>()(
  "FabrikaHomeTooLong",
  {
    folder: Schema.String,
    bytes: Schema.Number,
  },
) {
  override get message() {
    return `... ${this.bytes} bytes, the limit is 102: set a shorter TMPDIR`;
  }
}

export const fabrikaHome = (env: NodeJS.ProcessEnv, folder: RunFolder): void => {
  const bytes = Buffer.byteLength(join(folder, "fh-XXXXXX", "host", "sock"));
  if (bytes >= 103) throw new FabrikaHomeTooLong({ folder, bytes });
  env.FABRIKA_HOME = mkdtempSync(join(folder, "fh-"));
};

// scripts/vitest.setup.ts
fabrikaHome(process.env, provided(inject("runFolder")));
```

- `fabrikaHome` takes a `RunFolder`, so a home made in a plain temp folder does not type-check (the same rule as
  `freshHome`).
- `kalfa/quality/src/vitest/index.ts` exports `RunFolder.ts` (`RunFolder`, `RunFolderMissing`, `provided`, and its
  `ProvidedContext` augmentation). Root, not a new subpath: the module runs nothing when it loads, like `Depth.ts`.
  (80%: a subpath `./vitest/RunFolder` also works; the root keeps one import for a config's setup file.)

## One value traced

Linux CI, no `TMPDIR`, `pnpm check` runs the root config's `repo` project.

1. Main runs the base's `GlobalSetup.ts`: `/tmp/vr-Ab12Cd`, provided as `runFolder`.
2. A worker loads the base's `Setup.ts`: `HOME=/tmp/vr-Ab12Cd/hh-Xy34Zw`.
3. It loads `scripts/vitest.setup.ts`: `provided(inject("runFolder"))` is `/tmp/vr-Ab12Cd`; 34 bytes < 103;
   `FABRIKA_HOME=/tmp/vr-Ab12Cd/fh-Qr56St`.
4. Plain end: the teardown removes `/tmp/vr-Ab12Cd` with both homes. Ctrl+C: the base's `exit` listener does.
   Nothing is left under `/tmp`.

## Laws

| Id                | Law                                                                                                                                                                                                                                                                                                                                                                    | Kind, file                                                                          | Inputs                                                                                                      | Plant (turns it red)                                                                                                                                                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TH1 (rewrites L6) | For a real run folder of 60 to 110 bytes and any inherited env: when `<folder>/fh-XXXXXX/host/sock` is under 103 bytes, `fabrikaHome` sets `FABRIKA_HOME` to a new empty folder directly in the run folder, new on each call; else it throws `FabrikaHomeTooLong` and the run folder stays empty. `HOME`, the XDG folders, `VOLTA_HOME`, `PNPM_HOME` keep their values | test, `scripts/testhome.test.ts`                                                    | generated (a)(b)(c), seed from the base, `runsFor({ fast: 50, full: 100 })`; pinned (a) at 82, 83, 84 bytes | (a) fall back to `/tmp` when long (the old code); (a) `<=` for `<`; (b) `folder.length` for `Buffer.byteLength`; (a) make the folder before the check (the run folder is not empty after the throw); (c) keep an inherited `FABRIKA_HOME` |
| TH2               | `fabrikaHome(env, "/tmp")` does not compile; a `RunFolder` does                                                                                                                                                                                                                                                                                                        | type, `scripts/testhome.types.test.ts` (`@ts-expect-error`)                         | none: a type                                                                                                | `fabrikaHome` takes `string`                                                                                                                                                                                                              |
| TH3               | A real Vitest run through a config wired as the root's (base, then `scripts/vitest.setup.ts`), two fixture files: each file's `FABRIKA_HOME` was `TMPDIR/vr-*/fh-*`, and after the run no `vr-*`, `hh-*` or `fh-*` is left under its fresh `TMPDIR`                                                                                                                    | test, scenario, `scripts/testhome.test.ts` (a child Vitest, as L4 already runs one) | pinned: one run                                                                                             | `vitest.setup.ts` passes `tmpdir()` again (cast); `fabrikaHome` makes in `dirname(folder)`; the fixture config drops the base's `globalSetup` (the run fails with `RunFolderMissing`)                                                     |
| V2 (update)       | The root of `@kalfa/quality/vitest` gives `RunFolder`, `RunFolderMissing` and `provided` as `RunFolder.ts` has them, and still no test database                                                                                                                                                                                                                        | type, `kalfa/quality/src/vitest/index.types.test.ts`                                | none: a type                                                                                                | drop the new export from `index.ts`                                                                                                                                                                                                       |
| L4                | (exists, unchanged) a worker sees an isolated home and no XDG folders                                                                                                                                                                                                                                                                                                  | test, scenario                                                                      |                                                                                                             |                                                                                                                                                                                                                                           |

Ctrl+C and SIGTERM need no new law: TH1 and TH3 prove the home is inside the run folder, and RF2 and RF4
(`kalfa/quality/src/vitest/RunFolder.integration.test.ts`) prove main removes the run folder and everything in it on
each end. TH3 sends no signal, so it is a plain test, not `*.integration.test.ts`.

## Generators

- **(a)** Run-folder byte length 60 to 110, made real under a fresh `/tmp/th1-*` base with ASCII padding; reaches the
  length check on both sides.
- **(b)** The same, padded with 2-byte characters (`é`), so the character count fits and the byte count does not;
  passes a `.length` check and reaches the byte check.
- **(c)** Inherited `HOME`, `FABRIKA_HOME`, XDG folders, `VOLTA_HOME`, `PNPM_HOME`: each a string or unset.

## Files

| File                                                                      | Change                                                                                    | Product lines expected |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------- |
| `scripts/testhome.ts`                                                     | take `RunFolder`, drop the `/tmp` fallback, add `FabrikaHomeTooLong`                      | ~20                    |
| `scripts/vitest.setup.ts`                                                 | `provided(inject("runFolder"))` for `tmpdir()`; comment                                   | ~4                     |
| `kalfa/quality/src/vitest/index.ts`                                       | `export * from "./RunFolder.ts"`, with its doc block                                      | ~6                     |
| `kalfa/quality/README.md`                                                 | the root's export list names `RunFolder` and `provided`                                   | ~2                     |
| `scripts/testhome.test.ts`                                                | L6 becomes TH1; add TH3                                                                   | tests                  |
| `scripts/testhome.types.test.ts`                                          | TH2                                                                                       | tests                  |
| `scripts/fixtures/vitest.config.ts`, `fh-1.fixture.ts`, `fh-2.fixture.ts` | TH3's child run, as `kalfa/quality/src/vitest/fixtures/`                                  | tests                  |
| `kalfa/quality/src/vitest/index.types.test.ts`                            | V2's key list grows by three                                                              | tests                  |
| `scripts/tsconfig.json`                                                   | include `testhome*.ts`, `vitest.setup.ts`, `fixtures/*.ts`, so TH2 is read by a typecheck | ~1                     |

## Size

1. The whole change in one slice: about 30 product lines, 9 files, 1 to 2 agent hours. It lands whole.

## Part 2: why to close it

The suite root (`next/apps/fabrika/e2e/suite-root.global-setup.ts`) must end the child processes it noted under
`<root>/pids` before it removes the root (`suite-root.sweep.ts`). Put it inside the run folder and, on Ctrl+C or
SIGTERM, the order flips:

- Node runs `exit` listeners in the order they were added. The base's listener (`GlobalSetup.ts`, `running()`) is
  added by the first globalSetup in the process; `mergeConfig` puts the base's before the suite root's, so it always
  comes first.
- It `rmSync`s the run folder, `pids` included. The suite root's `sweep` then reads no pids and signals nobody: the
  e2e children are orphaned, and one still running can write into a removed home. That is the bug L16 and S1.6 were
  written to stop.
- Fixing it needs `process.prependListener` in the suite root plus `project.getProvidedContext()` to read the run
  folder in main: an ordering rule shared by two packages that no type holds.
- It saves nothing: the suite root is already removed on every end, held by its own laws
  (`suite-root.test.ts`, `suite-root.integration.test.ts`, L16). "One sweep covers both" is not possible anyway; the
  suite root still needs its own sweep to end processes first.
- On macOS it would also move e2e homes from `/tmp/e2e.*` to `/var/folders/...`, about 55 bytes longer each.

The reviewer's 60% was on the folder alone; the process sweep is what tips it. (80%)

## Glossary

No new domain word. `FabrikaHomeTooLong` is an error name in today's tooling, which has no glossary.

## Findings

1. **`scripts/testhome.ts` and `scripts/vitest.setup.ts` are in no typecheck of `scripts/`.** `scripts/tsconfig.json`
   includes only `typecheck*`, `vitest.config.ts` and `code-graph-*`; `vitest.setup.ts` is read only through
   `.github/ci/tsconfig.json` (`"../../scripts/vitest.setup.ts"`). This plan adds them, since TH2 needs it; other
   `scripts/` files stay out, as that tsconfig's comment says.
2. **TH3's fixture config copies the root's wiring rather than reading it.** The root `vitest.config.ts` builds
   `setupFiles` inline, so a later edit there is not held by TH3. Exporting the root's shared settings would fix it;
   not this ticket.

## Questions for the owner

None.
