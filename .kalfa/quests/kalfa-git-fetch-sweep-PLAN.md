Approved by the lead agent, builds ticket 2376, the lead keeps the stale-above-remote check; body 6b077724cab8
Plancheck-Version: 3

# Plan: @kalfa/git, a layer that opens removes `kalfa-fetch-*` folders older than `limits.stale` (ticket 2376)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2376, part of https://github.com/kamp-us/tea-fabrika/issues/1938, so the
pull request says `Closes #2376` and `Refs #1938`, and carries no `fabrika close ticket` line. One pull request, from
main, built after https://github.com/kamp-us/tea-fabrika/pull/2390 (`limits.remote`, in the merge queue) has merged,
since the new setting's check reads `limits.remote`.

```ts
// The whole idea, a sketch. Today a fetch makes `<git dir>/kalfa-fetch-XXXX` and removes it in the folder's release.
// A hard kill (power cut, kill -9) skips the release, and the folder stays for good.
// After: when ProcessRepository.layer opens, and only after git said the path is a repository, it lists the git
// directory, and removes each `kalfa-fetch-*` folder whose mtime is at least `limits.stale` old. The whole sweep is
// bounded by one `limits.kill` wait, and nothing it meets fails the layer.
const { version, gitDir } =
  yield *
  Effect.timeoutOrElse(open(), {
    duration: after,
    orElse: () => Effect.fail(new Repository.TimedOut({ after })),
  });
yield * sweep(fs, gitDir, stale, kill); // never fails, never waits past `kill`; its span says what it did
return Repository.make(
  calls(run, list, options.settings, version, { fs, runIn, kill }),
  options.settings,
);
```

## Doubts, read first

- **The new setting is checked against the longest fetch, 75%.** The plan makes `Settings` refuse a `limits.stale` that
  is not greater than `limits.remote` plus two `limits.kill` waits, the longest a fetch holds its folder (the stow aside),
  with the failure pointing at `limits.stale`. Why: the ticket says the age is a setting "so a fetch that another process
  is running right now is never removed", and this check is what makes that true for every decoded setting. The doubt:
  it ties three settings together, it needs `limits.remote` from pull request 2390, and the G5 law in
  `kalfa/git/src/Values.test.ts` must then draw `stale` above the drawn `remote` and `kill`. The other way is no check
  and a README sentence. What would settle it: the lead's read. Dropping the check later is a two-way door (it only
  accepts more values).

## Records read

- `kalfa/git/src/ProcessRepository.ts` on main: `folder` in `calls` (`makeTempDirectory({ directory: gitDir, prefix:
  "kalfa-fetch-" })`, released with `Effect.ignore(Effect.timeout(remove, disk.kill))`), `calls.fetch` (the probe's
  `--absolute-git-dir` names where the folder goes), and `layer` (`open` runs `git version` and `rev-parse --git-dir`,
  reads only the exit code of the second, all under `timeoutOrElse(after)`; `runIn`; `Repository.make`).
- `kalfa/git/src/Settings.ts`: `Limits` (every value required, no default), `TimeText`, `killWait`, which decodes inside
  a `{ limits: { kill } }` shape so a hand-built value fails naming `limits.kill`.
- `kalfa/git/README.md`, Fetch section, the Git bullet: "A hard kill of the process leaves one `kalfa-fetch-*` folder in
  the git directory, which git ignores." That is the line the ticket says to update. Its Settings section and toml.
- `kalfa/git/GLOSSARY.md`: Fetch, Stow; no word for a folder a fetch left behind.
- `kalfa/git/src/ProcessFetch.test.ts`: the recording file system on `FileSystem.layerNoop`, which implements
  `makeTempDirectory`, `writeFileString`, `readDirectory` (it answers its pack listing for any path), `rename` and
  `remove`, and no `readDirectoryEntries` or `lstat`. `kalfa/git/src/ProcessRepository.test.ts`: `NO_DISK =
  FileSystem.layerNoop({})` and the pinned open commands `[["version"], ["rev-parse", "--git-dir"]]` at its `OPEN` and
  `OPENING` lists. `kalfa/git/src/Repository.test-support.ts`: `settings()`. `kalfa/git/src/Values.test.ts` G5 and
  `kalfa/git/src/Values.types.test.ts` `killTypes`.
- Lead tooling that builds these settings by hand: `.agents/skills/lead/scripts/pr/ReviewGit.ts` (its layer opens on
  `<checkout>/.git`, which in a worktree is a gitfile), `.agents/skills/lead/scripts/chain.test.ts` and
  `.agents/skills/lead/scripts/pr/Review.test.ts`.
- Pull requests https://github.com/kamp-us/tea-fabrika/pull/2365 (the fetch, its folder and release, F14) and
  https://github.com/kamp-us/tea-fabrika/pull/2386 (the stow outside the time limit). Open
  https://github.com/kamp-us/tea-fabrika/pull/2390 (adds `limits.remote` and `remoteLimit` to `Settings.ts`, the
  settings in the lead scripts, a hand-built-settings law in a new `kalfa/git/src/TimeLimits.test.ts`) and
  https://github.com/kamp-us/tea-fabrika/pull/2391 (slice 2 of the credential; its plan touches `child`, the transfer
  runner, `TRANSFER_PINS`, `calls.fetch` and `layer`'s `runIn`).
- Installed versions from the lockfile: `effect@4.1.3` with the repo's one patch (arbitrary model and
  `TestConsole` only), `@effect/platform-node-shared@4.1.3`. Read in that source: `FileSystem.readDirectoryEntries`
  (names and a `File.Type` per entry, symlinks not followed), `FileSystem.lstat`, `File.Info.mtime:
  Option<Date>`, `makeNoop` (every read method fails `NotFound`, `remove` succeeds), `Schema.makeFilter`'s `{ path, issue
  }` output, which points a struct-level failure at one key.
- Settled notes: `rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "sweep", "leftover",
  "stale", "temp folder" and "temporary directory", and for "every limit", "no default". Read:
  `.kalfa/patterns/effect-swallowed-failures-leave-a-trace.md` (a failure we drop is recorded first, on its span; a bare
  `Effect.ignore` is a smell), `.kalfa/patterns/effect-state-and-time.md` (time comes from `Clock`, so a law runs on
  `TestClock`). No decision covers leftover folders.

## How others do it

- **git itself** sweeps its own leftovers the same way. `git prune` lists the object folder, and for each `tmp_*` entry
  `prune_tmp_file` keeps it when `st.st_mtime > expire` and removes it otherwise, a folder recursively
  (`remove_dir_recursively`), a file with `unlink_or_warn`
  ([builtin/prune.c](https://github.com/git/git/blob/master/builtin/prune.c), fetched today). The cut is a setting,
  `gc.pruneExpire` (default two weeks), not a literal, for the same reason as here: a writer still running must not lose
  its file. So the known way is: a name prefix the tool owns, the mtime, an age that is a setting, and removal at or past
  the cut. The plan copies it, boundary included: a folder exactly `limits.stale` old is removed.
- **systemd-tmpfiles and tmpreaper** age entries of a temp folder by mtime (and atime) against a configured age (from
  memory, not fetched).
- **Elm and Erlang/OTP:** Elm has no file system. OTP gives a crashed process's leftovers to its supervisor's restart,
  which starts clean; the nearest match here is "the next open sweeps", which is what the ticket asks. No OTP module for
  temp-file aging was found (not fetched).
- **Effect** has no sweep helper. `makeTempDirectoryScoped` removes its folder in a release, which a hard kill skips, so
  it cannot help either.

## The shape

`kalfa/git/src/Settings.ts` gains one required limit. A sketch:

```ts
export const Limits = Schema.Struct({
  commits: Count, refs: Count, bytes: Count, files: Count, diff: Count, blob: Count,
  time: TimeText, remote: TimeText, kill: TimeText,
  // How old a fetch folder must be, by its mtime, before a layer that opens removes it: duration text above zero.
  stale: TimeText,
}).check(
  Schema.makeFilter((limits) =>
    millis(limits.stale) > millis(limits.remote) + 2 * millis(limits.kill) ||
    { path: ["stale"], issue: "Expected stale above remote plus two kill waits, the longest a fetch keeps its folder" },
  ),
);

/** The stale age as a length of time. It decodes inside `{ limits: { stale } }`, so a hand-built value fails naming `limits.stale`. */
export const staleAge = (settings: Settings): Duration.Duration => /* as killWait */;
```

`kalfa/git/src/ProcessRepository.ts`, three hunks.

1. Beside `folder` in `calls`: the prefix becomes one constant both read.

```ts
// The name every fetch folder starts with. The sweep removes only folders with this name.
const FETCH_FOLDER = "kalfa-fetch-";
// in `folder`: disk.fs.makeTempDirectory({ directory: gitDir, prefix: FETCH_FOLDER })
```

2. A new `sweep`, above `OPEN_NEEDS`. A sketch; the build picks the code.

```ts
// How one sweep ended, on its span: it went through the listing, the git directory could not be listed, `limits.kill`
// cut it, or git printed no git directory it could use.
type Ended = "swept" | "unlisted" | "cut" | "skipped";

// The span holds counts and how it ended: never a path, a name or an error's text.
const sweep = Effect.fn("git.sweep")(function* (
  fs: FileSystem.FileSystem,
  gitDir: Option.Option<string>,
  stale: Duration.Duration,
  kill: Duration.Duration,
): Effect.fn.Return<void> {
  // Option.none: annotate ended "skipped", return.
  // now = Clock.currentTimeMillis
  // entries = fs.readDirectoryEntries(dir); a failure: ended "unlisted", return
  // for each entry, sorted by name, with type "Directory" and a name that starts with FETCH_FOLDER:
  //   info = fs.lstat(`${dir}/${name}`); a failure, a type that is not "Directory", or no mtime: keep it, go on
  //   now - mtime < stale: keep it, go on
  //   fs.remove(path, { recursive: true }); success: removed += 1, else failed += 1; go on
  //   annotate kalfa.git.removed and kalfa.git.failed after each removal, so a cut sweep says how far it got
  // ended "swept"
  // The whole body runs under Effect.timeoutOption(kill); a cut annotates ended "cut".
  // Nothing fails out: every failure is counted or named by `ended` first, then dropped.
});
```

Span attributes: `kalfa.git.removed` and `kalfa.git.failed` (numbers), `kalfa.git.ended` (`Ended`). Nothing else.

3. `layer`: `open` asks `rev-parse --absolute-git-dir` in place of `rev-parse --git-dir`, still reads its exit code for
   `NoRepository` as today, and also reads its stdout as the git directory: one line of lossless text that is not empty and
   ends with one LF, else `Option.none()`. That never fails the open. `open` answers `{ version, gitDir }`. After the
   `timeoutOrElse` that wraps `open`, and before `runIn`, the layer runs `sweep(fs, gitDir, Settings.staleAge(options.settings),
   kill)`. The `layer` doc comment says so.

Why `--absolute-git-dir` and not `options.path`: the fetch's probe already asks git for `--absolute-git-dir` and makes its
folder there, so the sweep reads the very folder fetches write into. For a bare repository both name the same folder; for
a path that is a gitfile, as `ReviewGit.ts` passes in a worktree, `options.path` is a file and the folders live under
`.git/worktrees/<name>`. Git has had the flag since 2.13, well under the 2.38 the layer needs.

The sweep runs outside the open's time limit, so it can never turn into `TimedOut`, and only after `open` succeeded, so a
wrong path (`NoRepository`), an old git (`GitTooOld`) or a slow git (`TimedOut`) never leads to a listing of anything.

## One value traced through

1. The app opens `ProcessRepository.layer({ path: "/srv/r.git", settings })` with `limits.stale = "1 day"`, `remote = "10
   minutes"`, `kill = "5 seconds"`. Settings decode: one day is above ten minutes and ten seconds.
2. `git version` prints `git version 2.40.1`; `git rev-parse --absolute-git-dir` exits 0 and prints `/srv/r.git\n`. `open`
   answers `{ version: 2.40.1, gitDir: some("/srv/r.git") }`.
3. `sweep` reads the clock: 2026-11-28 12:00. `readDirectoryEntries("/srv/r.git")` answers `objects` (Directory),
   `refs` (Directory), `HEAD` (File), `kalfa-fetch-a1` (Directory), `kalfa-fetch-b2` (Directory), `kalfa-fetch-c3`
   (SymbolicLink).
4. Kept by the name and type checks, with no `lstat`: `objects`, `refs`, `HEAD`, `kalfa-fetch-c3`.
5. `lstat("/srv/r.git/kalfa-fetch-a1")`: Directory, mtime 2026-11-27 11:00, 25 hours old, so `remove(…, { recursive: true
   })` succeeds; `removed` is 1. `lstat("/srv/r.git/kalfa-fetch-b2")`: mtime 2026-11-28 11:59, one minute old: kept. That
   one is a fetch another process is running now.
6. The `git.sweep` span ends with `kalfa.git.removed = 1`, `kalfa.git.failed = 0`, `kalfa.git.ended = "swept"`. The layer
   gives `Repository`.
7. Had the remove of `kalfa-fetch-a1` hung, the sweep would stop at 5 seconds with `ended = "cut"`, the layer would open
   anyway, and the next open would try again.

## Generators

The listing, the `lstat` answers and the removals come from the law's recording file system; the clock is `TestClock`,
set to a drawn now; `limits.stale` and `limits.kill` are drawn. Each entry the generator draws belongs to one class.

- (a) a leftover: type Directory in the listing and in `lstat`, the name `kalfa-fetch-` and a drawn tail, mtime older
  than `stale`.
- (b) a young folder: as (a), with an age drawn below `stale` (one millisecond below included).
- (c) a folder exactly `stale` old.
- (d) an old directory of another name: `objects`, `kalfa-fetch` with no dash, `xkalfa-fetch-1`, `KALFA-FETCH-1`, a name
  with `kalfa-fetch-` in the middle.
- (e) an old entry with the prefix whose listing type is File, SymbolicLink or Unknown.
- (f) an old entry with the prefix, Directory in the listing, that `lstat` says is a SymbolicLink (it changed between the
  two reads).
- (g) an old Directory with the prefix whose `lstat` gives no mtime.
- (h) a Directory with the prefix whose mtime is after now (a clock that moved back).
- (i) a removal that fails, with other leftovers after it in name order.
- (j) a removal that hangs.
- (k) a listing that fails.
- (l) an `lstat` that fails, with other leftovers after it.
- (m) an open that fails: `rev-parse` exit 128 (`NoRepository`), a git older than 2.38 (`GitTooOld`), a `git version`
  that hangs (`TimedOut`).
- (n) a `rev-parse --absolute-git-dir` stdout the open cannot use: empty, no final LF, two lines, bytes that are not
  UTF-8.
- (o) a printed git directory that is not `options.path`.
- (p) settings whose `stale` is at or below `remote` plus two `kill` waits, or missing, or no duration text.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Kind               | Generator                                                          | Plant                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1 the sweep removes exactly the leftovers: with a listing drawn from (a) to (h) on the stand-in spawner and the recording file system, after the layer opens the removes are exactly the (a) and (c) entries, each once, each `{ recursive: true }`, under the printed git directory; no (b), (d), (e), (f), (g) or (h) entry gets a remove, and no (d) or (e) entry gets an `lstat`; the `git.sweep` span says `removed` equal to that count, `failed` 0, `ended` "swept" (new file `kalfa/git/src/FetchSweep.test.ts`)                                                         | test, 100 runs     | Effect Arbitrary: sweepWorldArb                                    | Make the sweep remove nothing, (a) red; compare with `>` in place of git's `>=`, (c) red; drop the prefix check, (d) red; check `includes` in place of `startsWith`, (d) red; drop the listing's type check, (e) red; drop the `lstat` type re-check, (f) red; read a missing mtime as 0, (g) red; use `Math.abs` of the age, (h) red; remove (b) too by comparing with `stale` minus `kill`, (b) red |
| W2 nothing the sweep meets fails the layer or holds it past one `limits.kill` wait: a removal that fails leaves the layer open and every later leftover is still removed, `failed` counted; a removal that hangs leaves the build pending at `kill` minus 1 ms on the test clock and done at `kill`, `ended` "cut"; a listing that fails opens with no `lstat` or remove, `ended` "unlisted"; an `lstat` that fails keeps that folder and the later leftovers are still removed (`FetchSweep.test.ts`)                                                                            | test, 50 runs      | Effect Arbitrary: sweepWorldArb                                    | Stop the loop at the first failed removal, (i) red; leave the sweep unbounded, (j) red; bound each removal by `kill` in place of the whole sweep, (j) red with two hanging removals; let the listing's failure out of the layer, (k) red; let an `lstat` failure end the loop, (l) red                                                                                                                |
| W3 a sweep only follows an open that succeeded and a git directory git printed: on each failing open the layer fails as today and the file system saw no call at all; on an unusable stdout the layer opens, no file system call was made, `ended` "skipped"; with a printed git directory other than `options.path`, the listing is of the printed one (`FetchSweep.test.ts`)                                                                                                                                                                                                    | test, 50 runs      | Effect Arbitrary: sweepWorldArb                                    | Sweep before `open`, or in a finalizer of the layer, (m) red; list `options.path`, (o) red; parse the stdout with `stdoutText` so bad bytes fail the open `Unreadable`, (n) red; strip every LF so two lines join into one path, (n) red                                                                                                                                                              |
| W4 the `git.sweep` span holds only `kalfa.git.removed`, `kalfa.git.failed` and `kalfa.git.ended`, and no attribute, event or failure on any span holds the git directory or an entry's name, across (a), (i), (j) and (k) (`FetchSweep.test.ts`)                                                                                                                                                                                                                                                                                                                                  | test, 50 runs      | Effect Arbitrary: sweepWorldArb                                    | Annotate the removed path, red; let the listing's `PlatformError` end the span as its failure, (k) red; `Effect.ignore({ log: "Warn" })` with the cause, so the path rides in a log event, (i) red                                                                                                                                                                                                    |
| W5 the open asks `rev-parse --absolute-git-dir`: the pinned open commands in `OPEN` and `OPENING` are `[["version"], ["rev-parse", "--absolute-git-dir"]]` (`kalfa/git/src/ProcessRepository.test.ts`, changed pins)                                                                                                                                                                                                                                                                                                                                                              | test, default runs | scenario: the existing call-shape laws with the new pin            | Keep `--git-dir`, red                                                                                                                                                                                                                                                                                                                                                                                 |
| W6 settings: `limits.stale` is required with no default, takes duration text above zero, and a `stale` at or below `remote` plus two `kill` waits is refused with an issue whose path is `limits.stale`; one just above is accepted and kept as given; `staleAge` of a hand-built settings with no `stale` fails naming `limits.stale` (G5 changed and one new row in `kalfa/git/src/Values.test.ts`)                                                                                                                                                                             | test, 100 runs     | Effect Arbitrary: limitsArb                                        | Give `stale` a default, (p) red; declare it `Schema.String`, (p) red; compare with `>=`, red at the equal case; check against `time` in place of `remote`, (p) red; point the issue at the struct, not `stale`, (p) red; decode `staleAge` with `decodeSync` on the typed value, so a cast value with no `stale` gives `NaN` in place of failing, (p) red                                             |
| W7 type: `stale` is required in both the decoded and the encoded limits, is `string` in each, and an encoded `stale: undefined` is no text (`kalfa/git/src/Values.types.test.ts`)                                                                                                                                                                                                                                                                                                                                                                                                 | type               | type                                                               | Declare `stale` as `Schema.optionalKey(TimeText)`, red at the first `@ts-expect-error`; as `Schema.UndefinedOr(TimeText)`, red at the third                                                                                                                                                                                                                                                           |
| W8 on real git and the real file system, the real thing matches the stand-in: in a bare repository made for the law, `kalfa-fetch-old` (mtime set two days back with `utimes`), `kalfa-fetch-new` (mtime now), `old-kept` and `kalfa-fetch-file` (a file, two days old) sit in the git directory; after the layer opens with `stale = "1 day"`, only `kalfa-fetch-old` is gone; the same through a gitfile that points at that repository, so the sweep reads the resolved folder; a fetch after the open still answers (new file `kalfa/git/src/FetchSweep.integration.test.ts`) | test, default runs | scenario: four entries and a gitfile, made on the real file system | Sweep `options.path`, red on the gitfile case; use `stat` in place of `lstat` with `kalfa-fetch-link` pointing at an old folder outside, red (add that entry); read `birthtime` in place of `mtime`, red on Linux CI, where `birthtime` is often none                                                                                                                                                 |

**Where each runs.** W1 to W7 run on every pull request, on the stand-in spawner (`kalfa/git/src/StandIn.test-support.ts`)
and a recording file system written in the new test file, with `TestClock`. W8 is in a new
`kalfa/git/src/FetchSweep.integration.test.ts`, which the laptop refuses by name: it runs in CI and in the lead's proof
run before the first review, never narrowly here. No stand-in will do for it: the point is what Node's `lstat` and
`readDirectoryEntries` really answer for a symlink and a file, that `utimes` and mtime agree, and what real git prints
for `--absolute-git-dir` through a gitfile. It is its own file, not a row in `ProcessRepository.integration.test.ts`, so
it does not meet pull request 2391's edits there. Note for the tests step: the integration file's laws run on
`it.effect`, so the test clock starts at 0 and every real mtime would look as if it lay in the future; W8 sets the test
clock to the real time first, or runs with `it.live`. No law needs the owner's Mac: no signal, launchd entry or window.

**Existing laws that must stay green, by reading.** `ProcessFetch.test.ts`'s recording file system has no
`readDirectoryEntries`, so `FileSystem.layerNoop` fails it and the sweep ends "unlisted" with no event recorded: F10's
exact event lists, F14, F19 and F20 do not move. `NO_DISK` in `ProcessRepository.test.ts` does the same. The integration
file opens real repositories on the test clock at 0, so every folder looks young and nothing is removed.

## Files

| File                                            | Owner | Product lines expected | What changes                                                                                                                                                                                                                                                                 |
| ----------------------------------------------- | ----- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kalfa/git/src/ProcessRepository.ts`            | build | 45                     | hunk 1: `FETCH_FOLDER` and its use in `folder` (in `calls`); hunk 2: new `sweep` above `OPEN_NEEDS`; hunk 3: `layer`'s doc comment, `open` asks `--absolute-git-dir` and answers `{ version, gitDir }`, one `sweep` line after the open's `timeoutOrElse` and before `runIn` |
| `kalfa/git/src/Settings.ts`                     | build | 25                     | `stale` in `Limits`, the struct check, the `Limits` doc lines, `staleAge`                                                                                                                                                                                                    |
| `.agents/skills/lead/scripts/pr/ReviewGit.ts`   | build | 1                      | `stale: "1 day"` in its constant settings                                                                                                                                                                                                                                    |
| `kalfa/git/README.md`                           | build | docs                   | the Fetch section's Git bullet (the hard-kill line), the Settings toml and its prose                                                                                                                                                                                         |
| `kalfa/git/GLOSSARY.md`                         | build | docs                   | the word Leftover fetch folder                                                                                                                                                                                                                                               |
| `kalfa/git/src/FetchSweep.test.ts`              | tests | tests                  | new: W1 to W4, the stand-in script for open, the recording file system with `readDirectoryEntries`, `lstat` and `remove`, `sweepWorldArb`                                                                                                                                    |
| `kalfa/git/src/FetchSweep.integration.test.ts`  | tests | tests                  | new: W8                                                                                                                                                                                                                                                                      |
| `kalfa/git/src/ProcessRepository.test.ts`       | tests | tests                  | W5: the two pinned open lists                                                                                                                                                                                                                                                |
| `kalfa/git/src/Repository.test-support.ts`      | tests | tests                  | `settings()` takes `stale`, default `"1 day"`                                                                                                                                                                                                                                |
| `kalfa/git/src/Values.test.ts`                  | tests | tests                  | W6: G5 draws and keeps `stale`, the cross check row, `staleAge`                                                                                                                                                                                                              |
| `kalfa/git/src/Values.types.test.ts`            | tests | tests                  | W7                                                                                                                                                                                                                                                                           |
| `.agents/skills/lead/scripts/chain.test.ts`     | tests | tests                  | `stale: "1 day"` in its `SETTINGS`                                                                                                                                                                                                                                           |
| `.agents/skills/lead/scripts/pr/Review.test.ts` | tests | tests                  | `stale: "1 day"` in its `SETTINGS`                                                                                                                                                                                                                                           |
| `kalfa/git/src/TimeLimits.test.ts`              | tests | tests                  | only if 2390 lands it with a hand-built settings value: `stale` added                                                                                                                                                                                                        |
| `kalfa/git/src/ProcessFetch.test.ts`            | tests | tests                  | no change expected: its laws stay green by reading (see Where each runs)                                                                                                                                                                                                     |
| `kalfa/git/src/StandIn.test-support.ts`         | tests | tests                  | no change expected: the new laws use `standIn` as it is                                                                                                                                                                                                                      |

The tests step checks `kalfa/git/src/TimeLimits.test.ts` after rebasing on main, once pull request 2390 has landed it.

**Hunks in `ProcessRepository.ts` and the two open pull requests.** Pull request 2390 changes one comment above `stow`;
none of ours is near it. Pull request 2391 (slice 2) plans to change `child`, the transfer runner, `TRANSFER_PINS`,
`calls.fetch` and `layer`'s `runIn`. Ours touch `folder` (two lines above `calls.fetch`'s neighbor `objects`, inside
`calls` but not `fetch`), add `sweep` above `OPEN_NEEDS`, and change `open` and the line just before `runIn`. The last
one sits next to 2391's `runIn` change: a small text conflict is likely, and whichever lands second rebases.

## Existing tools

- `sweep`, a new function in `kalfa/git/src/ProcessRepository.ts`. Searched `kalfa/` and `next/packages/libfabrika/src`
  for a sweep of old temp folders (none; `rg -n "mtime|readDirectoryEntries|lstat"` finds no product use in `kalfa/`),
  Effect 4.1.3's `FileSystem` (no age-based cleanup; `makeTempDirectoryScoped` only removes in a release) and npm
  (`tmp`, `tmp-promise`, `find-remove` remove by age with Node's `fs` directly, which this package never imports). None
  fits: the package reaches the disk only through Effect's `FileSystem`.
- `staleAge` in `kalfa/git/src/Settings.ts`: the same shape as `killWait` and 2390's `remoteLimit`; copied, not a new
  helper kind.
- The stand-in spawner (`standIn` in `kalfa/git/src/StandIn.test-support.ts`) and `FileSystem.layerNoop` serve the new
  laws; the recording file system is written in the new test file after the one in `ProcessFetch.test.ts`, which lacks
  `readDirectoryEntries` and `lstat` and answers its pack listing for any path, so it cannot be reused as is.
- git's own `prune_tmp_file` rule (prefix, mtime, `>=` the cut) is the rule copied.

## Is this a setting?

- The age, `limits.stale`: yes, required, no default, duration text, as every other limit. Checked against `remote` and
  `kill` (Doubts).
- The bound on the whole sweep: yes, the existing `limits.kill`, as the ticket says. No new setting: the bound is "as
  long as a release may take", which is what `kill` already means for the fetch folder.
- A count of folders per sweep: no. One time bound covers the whole sweep, so a count adds no safety; what the bound cuts
  is left for the next open.
- The prefix `kalfa-fetch-`: no. It is the name this adapter writes; a setting could make the sweep miss its own folders
  or remove someone else's.
- Which folder is swept: no. It is the folder git names, the one every fetch writes into.

## New names

- **Leftover fetch folder** (`kalfa/git/GLOSSARY.md`, context git): "A `kalfa-fetch-*` folder that a fetch made in the
  git directory and never removed, because its process was killed hard. A layer that opens removes one older than
  `limits.stale`." _Avoid_: orphan, garbage, temp dir, stale folder.
- `limits.stale` is a setting key, and `git.sweep` and `kalfa.git.removed`, `kalfa.git.failed`, `kalfa.git.ended` are
  span names; they are code names and get no glossary entry. "Sweep" is the industry's word for this kind of cleanup and
  is used as a plain verb.

## Records

What fact is lost if not recorded now: how many leftover folders each open removed, how many it could not, and whether
the bound cut it. Those exist only at the moment of the open. The `git.sweep` span records them, with no path, as
"record wide, read later" asks. Nothing else is written; no data shape changes.

## Validation

- tests step: each law file alone, such as `nice -n 15 pnpm exec vitest run kalfa/git/src/FetchSweep.test.ts`, then
  `kalfa/git/src/ProcessRepository.test.ts`, `kalfa/git/src/Values.test.ts` and `kalfa/git/src/Values.types.test.ts`.
  W1 to W4 are red because no sweep exists, W5 because the open still asks `--git-dir`, W6 and W7 because `stale` does not
  exist. Each plant by hand, undone. The integration file is not run here.
- build step: the same files green, then `pnpm format` and `pnpm lint`.
- The lead runs the changed set, the typecheck, and a proof run that includes `FetchSweep.integration.test.ts` (W8)
  before the first review.

## Size

One pull request: about 71 product lines (`ProcessRepository.ts` 45, `Settings.ts` 25, `ReviewGit.ts` 1), the README and
one glossary entry, and about 400 lines of laws and test support. It lands whole: the setting, the sweep and the README
line only make sense together. 80% sure of the size: the doubt is the recording file system and `sweepWorldArb`, which
may take more lines than F14's recorder did. About 3 agent hours. Steps: tests, build, one review, and one likely
send-back, at about $12 a step on list prices, as the fetch plans priced theirs.

1. Slice 1, the sweep on open, `limits.stale`, the README line and their laws: 71 lines

Estimate: 4 steps, $48

## What this cannot tell us

- A fetch whose stow hangs on a stuck disk for longer than `limits.stale` can lose its folder to another process's open.
  The stow has no bound (pull request 2386), so no setting check can cover it. The folder's top mtime is set when the
  fetch makes `fetch.git` in it, at the start, and the stow's renames do not touch it.
- A git directory on a shared network disk whose machines' clocks differ: the age is read against this machine's clock.
  Not in any law.
- That Node's `fs.rm` stops when the bound cuts it. It does not: Effect stops waiting, and the removal may finish in the
  background. The next open finds the folder gone or still there; both are fine.
- That a real disk can make `lstat` and the listing disagree, class (f). Only the stand-in shows it.
- Whether the cross check (Doubts) is wanted at all.

## Calls taken

- **Sweep the folder git prints for `--absolute-git-dir`, read from the open's own `rev-parse`, 85%.** Why: it is the
  same text the fetch's probe uses, so the sweep reads exactly where fetches write, and it handles a gitfile path as
  `ReviewGit.ts` passes in a worktree. Cost: two pinned open lists in the tests change, and the open reads one stdout it
  ignored before, which never fails it. `options.path` was not taken: wrong for a gitfile.
- **One `limits.kill` bound around the whole sweep, not one per removal, 85%.** The ticket says the layer stays open
  "bounded by `limits.kill`"; a bound per removal would make the open's worst case grow with the number of folders.
- **Run the sweep inline in the layer, after the open and outside its time limit, 85%.** It cannot turn into
  `TimedOut`, and it never runs on a path git did not accept. A background fiber would open faster on a stuck disk but
  would race the law and the layer's close, and the ticket's bound is already small.
- **git's boundary: a folder exactly `stale` old is removed, 85%.** Copied from `prune_tmp_file`.
- **`lstat`, and Directory in both the listing and `lstat`, 90%.** A symlink with the prefix is never followed or
  removed; Node's `rm` would remove only the link, but the rule "only a folder this adapter made" is simpler to hold.
- **Record on the span, then drop, 90%,** by `.kalfa/patterns/effect-swallowed-failures-leave-a-trace.md`; the span form,
  not a log with the cause, because a `PlatformError`'s text names the path and the README says no path is ever a span
  attribute.
- **The setting is named `stale`, 80%.** Short, beside `time`, `remote` and `kill`; `leftover` read as a count.
- **The cross check on `stale`, 75%** (Doubts).

## Open questions

None.

## Findings

None outside the ticket.
