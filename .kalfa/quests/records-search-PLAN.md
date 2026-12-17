# Plan: `kalfa records search`, and the settled check in AGENTS.md (ticket 3667)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3667. Spec: https://github.com/kamp-us/tea-fabrika/issues/3649,
sections "`kalfa records`" and "The settled check". Detail: https://github.com/kamp-us/tea-fabrika/issues/3451,
https://github.com/kamp-us/tea-fabrika/issues/3461, https://github.com/kamp-us/tea-fabrika/issues/3604,
https://github.com/kamp-us/tea-fabrika/issues/3615. Version: today's tooling (`kalfa/records`, skills, `AGENTS.md`,
the designing guideline). Nothing in `fabrika/` or `frozen/` changes.

## Doubts first (each under 80%)

1. **Where the user file lives (C9, 70%).** The ticket says `~/.config/kalfa/kalfa.toml`. Our own settings engine,
   `@kalfa/config`, already reads a user file for every kalfa setting at `~/.kalfa/kalfa.toml` (or
   `$KALFA_HOME/kalfa.toml`), and Records' laws already put one at `KALFA_HOME` (`Records.files.test-support.ts`
   `USER_SETTINGS`). The plan uses the engine's file. Reading `~/.config/` would mean a second reader beside the
   engine, or a change to the engine for every kalfa app. 3451 weighed "global file vs a git-ignored one per repo",
   not this path. The owner types this path on the laptop, so it is the owner's pick: see the questions at the end.
2. **Private kinds are searched, not listed (C10, 70%).** Matching a repo by its git remote needs git, and the spec
   says the listing verbs run no git (user story 33, Seam 2). So private kinds join `search` only. `kalfa records`,
   `kalfa records <kind>` and `kalfa records list <kind>` read the repo's kinds alone.
3. **Under 1 s may fail on start time alone (Finding F1).** `kalfa --version` takes 0.73 s on this cloud box before any
   search runs. The plan keeps the search's own work small (C14) and reports the split if the wall clock lands over 1 s.

## Scope

- `kalfa records search <wording>...`: the repo's kinds in config order, then private kinds, then the deleted group.
- The deleted group: every deleted or renamed-away `.md` path, in each git repo a searched kind lives in, read through a
  `History` service whose process adapter runs `git`. Settings in a `[search]` table turn it off and name the folders
  it leaves out (this repo: the old plan folders).
- `kalfa records list <kind>`: the record lines without the prompt.
- The words: **Deleted record**, **Private kind**, **Wording**, **Hit** in `kalfa/records/GLOSSARY.md`.
- The wording change: `AGENTS.md` gains the settled check; the designing guideline, plan, guidelines and write-pattern
  skills lose their copies.

Out, and why:

- The glossary kind's "which files are its records" setting (spec "Glossaries" bullet): another ticket. The search
  reads whatever files a kind lists, so it needs nothing from it. When it lands, the search reads every `GLOSSARY.md`
  with no change here.
- The `kalfa records check` delete, `Tracked.ts`, `Finding.ts`, `Markdown.ts`: another ticket. This plan adds no code to
  them and leaves `check` as it is.
- The `quests` kind and `.kalfa/quests/` delete: 3461's build. Until it lands, the search lists live plans in a
  `quests` group, as it lists every kind.
- The decision renames (3659): the search counts renamed-away paths (C6) and its tests use fake repos only, so either
  order works.
- `pnpm check` and the `*.repo.test.ts` files (3662): no test here reads the real repo.

## How others do it

- **Plain text, case ignored, any of several patterns:** ripgrep's `-F -i -e a -e b` (`rg --help`: "-F: Treat all
  patterns as literals"; several `-e` match when any matches). 3451 names this as the model.
- **Grouped results with a cap and "N more":** GitHub code search groups by repository and shows "N more matches";
  `git grep --heading` prints a group heading per file. Our groups are kinds.
- **Deleted files by path:** git's own recipe, `git log --diff-filter=D --name-only` (git-log(1): "`--diff-filter=D`
  select only files that are Deleted"). With rename detection on (the default since git 2.9, `diff.renames`), a rename
  is an `R`, not a `D`; `--no-renames` turns it off, so the old path shows as deleted (3604). Paths with odd characters
  are quoted unless `-z` is given (git-log(1), `core.quotePath`). Verified on this repo:
  `git log --diff-filter=D --no-renames --name-only --format=%x01%h -- '*.md'` prints `\x01<hash>` lines then paths.
- **Show a deleted file:** `git show <commit>^:<path>` (PR https://github.com/kamp-us/tea-fabrika/pull/3436).
- **Matching a repo by remote:** Go's module proxy and Cargo both name a repo by host and path with the scheme and a
  trailing `.git` dropped (`go help importpath`: "github.com/user/repo"). We take that form (C11).
- **Effect:** `effect/cli` `Argument.atLeast(1)` takes one or more positionals (installed `effect@4.2.1`,
  `src/cli/Argument.ts` line 1063). `effect/process` `ChildProcess.make` runs a binary, as `Tracked.ts` does today.
- **Our base:** the `Records` service, `RecordKind.summarize`, `Listing.escape`, `SettingGroup.layer` with its joined
  user-then-repo lists and its per-setting flags (`@kalfa/config/Cli` `flags`), and `Subcommand.Folders` (`root`,
  `here`). `pnpm kalfa` is now `pnpm --dir fabrikalfa/app exec kalfa` (PR https://github.com/kamp-us/tea-fabrika/pull/3673):
  `kalfa` finds `@kalfa/records` from `fabrikalfa/app/package.json`, starts every subcommand in the git root, and
  hands it `here = fabrikalfa/app`. So the command lives in `@kalfa/records/cli`, beside the listing verbs, and needs no
  new wiring.

## Calls

Each call is stated here once; sections, laws and the code shape point at its id.

- **C1 Matching.** A wording is plain text. Both the wording and the text are folded with `String.prototype.toLowerCase`.
  A record's searched text is its path from the repo root (or `~/...` for a private kind), a line break, then its whole
  file, frontmatter included. A record hits when its searched text holds any wording. A wording that is blank after a
  trim is refused as a bad invocation (effect/cli error, exit 2): a blank wording would hit every record. (90%)
- **C2 Hit count.** The sum, over the wordings, of each wording's non-overlapping occurrences in the folded searched
  text. (85%)
- **C3 Order and cap.** Groups: repo kinds in config order, then private kinds in user-file order, then the deleted
  group. A group with no hit prints nothing. Inside a kind's group: records whose summary holds a wording first, then by
  hit count, high first, then by path in code-unit order. At most `search.lines` lines a group (default 15), then one
  line `N more`. (90%)
- **C4 Output.** A group opens with `[<kind>]`, and the deleted group with `[deleted records]`, which no kind name can be
  (a kind name has no space). A kind's line: `path<TAB>count<TAB>summary`, empty summary when it has none. A deleted
  line: `path<TAB>commit<TAB>show`, where `show` is `git show <commit>^:<path>`, or `git -C <top> show ...` for a repo
  other than the root, `<top>` written with `~` when under home. Every field goes through `Listing.escape`. (85%)
- **C5 Exit.** Search reports no error diagnostic for any wording set on a config that loads, so `kalfa` exits 0. A
  kind whose folder is not there is a warning (`records/no-folder` at severity warning). History that cannot be read is
  a warning `records/no-history` and the deleted group is left out. A settings file that does not load stops the run as
  it does for every verb (exit 2). (85%)
- **C6 Deleted group.** On by default. One `git log` per distinct git top: the root, and the top of each searched
  private kind's folder. Paths: every `.md` path git names as deleted with renames off, so a renamed file's old path
  counts. A path deleted more than once shows its newest deleting commit. A path that hits: its path holds a wording
  (C1 on the path alone). Order: newest deletion first, as git prints. Text of deleted files is not searched (3451).
  (85%)
- **C7 `[search]` settings.** Three settings in Records' group, read from the user file, the repo file, a variable or
  a flag, by the engine's precedence:
  - `search.deleted`, a boolean, default `true`. `false` leaves the deleted group out.
  - `search.left-out`, a list of folders, default `[]`. A deleted path under one of them is left out. This repo's
    `.kalfa/kalfa.toml` names its old plan folders. To see them, run with `--search.left-out '[]'` or
    `KALFA_SEARCH_LEFT_OUT='[]'`. No folder is in the code: `@kalfa/records` is published, and which folders held plans
    is this repo's fact. (80%)
  - `search.lines`, a whole number from 1, default 15. The designing guideline's "every limit is a setting". (90%)
- **C8 Reserved kind names.** `KindName` refuses `list` and `search`, as it refuses `check` today. (95%)
- **C9 User file.** Private kinds are read from the engine's user file, `~/.kalfa/kalfa.toml` (`$KALFA_HOME/kalfa.toml`
  when set). See doubt 1. (70%)
- **C10 Private kinds.** A new user-file-only setting, `records.repos`: a list of `{ remote, kinds }`, each kind the
  same shape as a repo kind but its `path` a home folder, `~/<folder>/`. Search reads the kinds of every entry whose
  `remote` matches one of the root repo's remotes (C11). Listing verbs never read them. A private kind whose name a repo
  kind has stops the start with the settings error "Expected record kinds of different names". See doubt 2. (70%)
- **C11 Remote match.** Both sides are cut to `host/path`: drop a `scheme://`, a `user@`, turn the first `:` of an
  scp-style address into `/`, drop a trailing `/` and `.git`, fold the host to lower case. Equal after that is a match.
  So `github.com/kamp-us/tea-fabrika` matches `git@github.com:kamp-us/tea-fabrika.git` and
  `https://github.com/kamp-us/tea-fabrika`. (80%)
- **C12 Where git runs.** A `History` service in `@kalfa/records` (`top`, `remotes`, `deleted`), with a process adapter
  on `effect/process`, given to `search` only. The `Records` service stays a plain reader: search hands it the remotes.
  The listing verbs never ask for `History`. 3453 said "nothing in it runs git"; the later spec says "runs no git for
  listing" (Seam 2), and the deleted group cannot be read without git. `@kalfa/git` is not used: its `Repository` reads
  a bare repo commit by commit, and one `git log` is the 0.3 s path. (80%)
- **C13 `list <kind>`.** Prints the kind's record lines exactly as `kalfa records <kind>` prints them, without the
  prompt line, with the same reports. (85%)
- **C14 Cheap work.** The search reads each record once, folds once, and computes a summary only for records that hit.
  The `git log` runs at the same time as the reads. (90%)
- **C15 The wording.** `AGENTS.md`'s `kalfa records` paragraph gains: "Before a plan, a design or a question to the
  owner, run `pnpm kalfa records search <wording> <wording>...` with 2 or 3 wordings and read every hit. When a hit says
  something was dropped or moved, read the ticket it names." The designing guideline's "Check what is settled first"
  keeps only "a stated principle covers every case it fits" and "the known way is not a question". The plan skill's
  step 3 and the guidelines skill's step 1 first bullet go. The write-pattern skill's table of four places and the
  flowchart's routes to `experiments/` and the glossary map become "`kalfa records` lists the kinds; pick the one whose
  prompt fits." (95%, decided in 3615)

## The shape

Sketches; names are the build's to keep.

```ts
// kalfa/records/src/Settings.ts (sketch): the new settings
const HomeFolder = Schema.String.check(
  Schema.makeFilter((p: string) => p.startsWith("~/") && isFolder(p.slice(2)), {
    message:
      "Expected a folder under your home that starts with `~/` and ends in `/`, such as `~/notes/`.",
  }),
);
export const HomePath = HomeFolder.pipe(Schema.brand("@kalfa/records/HomePath"));

const PrivateKindSetting = Schema.Struct({
  name: KindName, // refuses check, list, search (C8)
  path: HomeFolder,
  prompt: Said,
  summary: Schema.optionalKey(Said),
});

/** `records.repos`: private kinds, grouped under the repo they apply to (C10). User file only. */
export const repos = Setting.make(
  "records.repos",
  Schema.Array(
    Schema.Struct({ remote: Said, kinds: Schema.Array(PrivateKindSetting).check(distinctNames) }),
  ),
).pipe(Setting.files(["person"]), Setting.fileOnly /* default [] */);

/** `[search]` (C7). */
export const deleted = Setting.make(
  "search.deleted",
  Schema.Boolean,
); /* default true, person + repo */
export const leftOut = Setting.make(
  "search.left-out",
  Schema.Array(Folder),
); /* default [], person + repo */
export const lines = Setting.make(
  "search.lines",
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
); /* default 15 */

export const all = [kinds, repos, deleted, leftOut, lines] as const;
```

The builder reads `kalfa/config`'s `Setting.ts` builders for the default and scope spellings Records' `kinds` uses.

```ts
// kalfa/records/src/RecordKind.ts: a kind's folder is in the repo, or under home for a private kind
path: Schema.Union([KindPath, HomePath]),
```

```ts
// kalfa/records/src/Search.ts (sketch): the search's own rules, pure
export const Wording = Schema.String.check(
  Schema.makeFilter((w: string) => w.trim() !== "", { message: "Expected a wording with a letter in it." }),
).pipe(Schema.brand("@kalfa/records/Wording"));

/** One record a wording is found in (C1, C2). */
export class Hit extends Schema.Class<Hit>("@kalfa/records/Hit")({
  path: Schema.String,
  count: Schema.Int, // 1 or more
  summary: Schema.Option(Summary),
  named: Schema.Boolean, // its summary holds a wording: it sorts first (C3)
}) {}

/** One deleted record whose path holds a wording (C6). `top` is none for the root repo. */
export class Gone extends Schema.Class<Gone>("@kalfa/records/Gone")({
  top: Schema.Option(Schema.String), // as printed: `~/notes` or an absolute path
  path: Schema.String,
  commit: Schema.String,
}) {}

export const Group = Schema.Union([
  Schema.TaggedStruct("kind", { kind: KindName, hits: Schema.Array(Hit) }), // ranked (C3)
  Schema.TaggedStruct("deleted", { hits: Schema.Array(Gone) }),
]).pipe(Schema.toTaggedUnion("_tag"));

export const count: (text: string, wordings: ReadonlyArray<Wording>) => number; // C1, C2: folded, summed
export const rank: (hits: ReadonlyArray<Hit>) => ReadonlyArray<Hit>; // C3
export const cut: <A>(lines: ReadonlyArray<A>, max: number) => { shown: ReadonlyArray<A>; more: number }; // C3
export const leftOut: (path: string, folders: ReadonlyArray<string>) => boolean; // C7: by folder, the `/` kept
export const sameRepo: (a: string, b: string) => boolean; // C11
```

```ts
// kalfa/records/src/History.ts (sketch): the one place git runs (C12)
export class Deletion extends Schema.Class<Deletion>("@kalfa/records/Deletion")({
  path: Schema.String, // from the repo's top
  commit: Schema.String, // git's abbreviated id
}) {}

export class HistoryError extends Schema.TaggedError<HistoryError>()("HistoryError", {
  message: Schema.String, // no path, no output: "git log exited with 128"
}) {}

export class History extends Context.Service<
  History,
  {
    /** The top of the git repo that holds `folder`; none when it is in none. */
    readonly top: (folder: string) => Effect.Effect<Option.Option<string>, HistoryError>;
    /** Every remote's URL. */
    readonly remotes: (top: string) => Effect.Effect<ReadonlyArray<string>, HistoryError>;
    /** Every deleted `.md` path, renames counted as deletes, newest deletion first, one per path. */
    readonly deleted: (top: string) => Effect.Effect<ReadonlyArray<Deletion>, HistoryError>;
  }
>()("@kalfa/records/History") {
  /**
   * Runs git:
   *   git -C <folder> rev-parse --show-toplevel
   *   git -C <top> config --get-regexp ^remote\..*\.url$
   *   git -C <top> log --diff-filter=D --no-renames --name-only -z --format=%x01%h -- *.md
   */
  static readonly layer: Layer.Layer<History, never, ChildProcessSpawner.ChildProcessSpawner>;
}
```

```ts
// kalfa/records/src/Records.ts (sketch): search beside list; Records runs no git
readonly search: (
  wordings: ReadonlyArray<Wording>,
  remotes: ReadonlyArray<string>, // the root repo's, from History; matched with sameRepo (C10, C11)
) => Effect.Effect<ReadonlyArray<{ readonly kind: RecordKind; readonly hits: ReadonlyArray<Hit> }>>;
```

```ts
// kalfa/records/src/cli.ts (sketch)
const search = Command.make(
  "search",
  {
    wordings: Argument.String("wording").pipe(Argument.withSchema(Wording), Argument.atLeast(1)),
    ...Cli.flags(Settings.group), // --search.deleted, --search.left-out, --search.lines
  },
  handler, // remotes ‖ reads ‖ git log, then print groups (C3, C4); never reports an error (C5)
);
const list = Command.make("list", { kind: Argument.String("kind") }, showRecords); // C13
// records: Command.withSubcommands([check, list, search])
// subcommand layer: Tracked.layer and History.layer; diagnostics: + NoHistory
```

Search's `Effect<void, never, Records | History | Diagnostics | Console>`; its layer is built in the handler from
`Folders` and the flags, as `recordsLayer` is today. `History` is provided only under `search` (law L19).

## One value traced through

The run: `pnpm kalfa records search 0063 pack` on a repo with two kinds, `decisions` (heading summaries) and `guidelines`
(`summary` field), `search.lines = 15`, `search.left-out = [".kalfa/quests/"]`, and a user file with one private kind
`notes` at `~/notes/` under `github.com/kamp-us/tea-fabrika`.

1. `kalfa` finds `@kalfa/records` from `fabrikalfa/app/package.json`, starts in the root, hands `Folders`.
2. effect/cli reads two wordings; `Wording` takes both. The flags read nothing.
3. The handler starts Records' settings from `.kalfa/kalfa.toml` and `~/.kalfa/kalfa.toml`: two repo kinds, one repo
   entry, `[search]` values.
4. At the same time: `History.remotes(root)` gives `git@github.com:kamp-us/tea-fabrika.git`; `History.top("~/notes/")`
   gives `~/notes` (a separate git repo); `History.deleted(root)` and `History.deleted(~/notes)` run.
5. `sameRepo("github.com/kamp-us/tea-fabrika", "git@github.com:kamp-us/tea-fabrika.git")` is true (C11), so `notes`
   joins the search after the two repo kinds.
6. `Records.search` reads `.kalfa/decisions/3613-packs.md`: searched text `.kalfa/decisions/3613-packs.md\n# A pack is a
   dependency...` folded; `0063` occurs 0 times, `pack` 7 times: count 7 (C2). Summary computed now (C14): "A pack is a
   dependency a project lists, pins and locks", holds `pack`, so `named = true`.
7. Ranked (C3): the named hit first. 18 hits in `decisions`: 15 lines, then `3 more`.
8. `guidelines` has no hit: no group. `notes` has one.
9. Deleted, root: git printed `\x01a1b2c3d` then `.kalfa/decisions/0063-packs-are-programs.md` (renamed away, counted by
   `--no-renames`) and `\x01e4f5a6b` then `.kalfa/quests/pack-PLAN.md`. The first holds `0063` and `pack`; the second is
   under a left-out folder (C7) and goes.
10. Printed:

```text
[decisions]
.kalfa/decisions/3613-packs.md	7	A pack is a dependency a project lists, pins and locks
... 14 more lines ...
3 more
[notes]
~/notes/2026-11-packs.md	2	Packs, the first try
[deleted records]
.kalfa/decisions/0063-packs-are-programs.md	a1b2c3d	git show a1b2c3d^:.kalfa/decisions/0063-packs-are-programs.md
```

11. No error reported: exit 0 (C5).

## Laws

All laws are tests in `kalfa/records/src/`, run through `Command.runWith(records, ...)` on the in-memory disk
(`Records.files.test-support.ts`) with a `History` stand-in, except where the kind column says otherwise. Generated
inputs use `@kampus/vitest` `runsFor` with seed 3667. No test reads the real repo or a real decision name.

| Law | What holds                                                                                                                                                                                                                          | Kind                          | Inputs                                  | Plant (the wrong rule that turns it red)                           |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| L1  | A record is in its kind's group exactly when its searched text holds some wording, case folded (C1).                                                                                                                                | test                          | (a), (b)                                | match only the first wording; or compare without folding           |
| L2  | Each line's count equals the model's count: per wording, non-overlapping occurrences in the folded path and text, summed (C2).                                                                                                      | test                          | (a), (b)                                | count records, not occurrences; or count overlapping occurrences   |
| L3  | Groups come in config order, private kinds after repo kinds, the deleted group last; a kind with no hit prints no heading (C3, C4).                                                                                                 | test                          | (b), (f)                                | sort groups by name; or print the heading of an empty group        |
| L4  | Within a group: summary hits first, then count high to low, then path (C3).                                                                                                                                                         | test                          | (b)                                     | drop the summary-first key                                         |
| L5  | A group shows `min(n, search.lines)` lines, then `N more` with `N = n - shown` only when `n > search.lines` (C3, C7).                                                                                                               | test                          | (c), (e)                                | `n >= lines` for the more line; or a fixed 15 ignoring the setting |
| L6  | Every run on a config that loads reports no error and the handler ends with success, a kind with no folder included, which gives one `records/no-folder` warning (C5).                                                              | test                          | (a), (b), (b')                          | report the missing folder as an error                              |
| L7  | Wordings are literal: `.`, `*`, `+`, `[`, `(`, `\` match only themselves (C1).                                                                                                                                                      | test                          | (a)                                     | build `new RegExp(wording, "i")`                                   |
| L8  | The deleted group is on by default; each line's path holds a wording; its commit is the newest deletion of that path; its show field is `git show <commit>^:<path>` (C4, C6).                                                       | test                          | (d)                                     | keep the oldest deletion of a path; or drop the `^`                |
| L9  | `search.deleted = false` from the repo file, the user file or the flag leaves the deleted group out, and `History.deleted` is not called (C7).                                                                                      | test                          | (e)                                     | read the setting from the repo file only (scope `["repo"]`)        |
| L10 | A deleted path under a `search.left-out` folder is left out; a path under a look-alike folder (`.kalfa/quests-old/` beside `.kalfa/quests/`) is kept (C7).                                                                          | test                          | (d), (d')                               | `path.startsWith(folder.slice(0, -1))`                             |
| L11 | The adapter asks git for exactly `log --diff-filter=D --no-renames --name-only -z --format=%x01%h -- *.md`, run in the top, and parses its stand-in output into deletions, newest first, one per path (C6, C12).                    | test, stand-in spawner        | (h)                                     | drop `--no-renames`; or keep every deletion of a path              |
| L12 | On real git in a temp repo: a renamed file's old path (`0063-a.md` to `3613-a.md`) is in the deleted group of `search 0063`; a deleted path with a space and a non-ASCII letter reads back exactly; a non-repo folder gives no top. | `History.integration.test.ts` | fixed cases                             | drop `--no-renames`; drop `-z`                                     |
| L13 | A private kind is searched exactly when its entry's remote matches a root remote after cutting (C11), for every spelling class; a near miss is not (C10).                                                                           | test                          | (f), (f')                               | match by `includes`; or compare without dropping `.git`            |
| L14 | A private kind named like a repo kind stops the start with the "different names" settings error; a private path not under `~/`, and a repo path that starts with `~`, are each refused (C10, C9).                                   | test                          | (f), (g)                                | skip the name check across the two settings                        |
| L15 | A private kind's folder is read under `HOME`; its lines print `~/...` paths, never an absolute one (C4, C10).                                                                                                                       | test                          | (f)                                     | print the resolved absolute path                                   |
| L16 | The deleted group asks `History.deleted` once for each distinct top among the root and the searched private kinds' folders, and its lines from another top carry `git -C <top>` (C4, C6).                                           | test                          | (f), (d)                                | ask only the root; or ask once per kind                            |
| L17 | `list <kind>` prints exactly the record lines `records <kind>` prints after its prompt line, with the same reports (C13).                                                                                                           | test                          | (b), existing listing generators        | print the prompt first                                             |
| L18 | `KindName` refuses `list` and `search`, and still takes every other generated name (C8).                                                                                                                                            | test                          | (g)                                     | leave `search` out of the refused names                            |
| L19 | `records` and `records <kind>` and `list <kind>` run with a `History` stand-in that dies on any call, and print what they print today (C12).                                                                                        | test                          | existing listing generators             | start `History` in `recordsLayer`                                  |
| L20 | When `History` fails (`top`, `remotes` or `deleted`), the kinds' groups still print, the deleted group is left out, and one `records/no-history` warning is reported; the run succeeds (C5).                                        | test                          | (d), (h')                               | let the failure end the handler                                    |
| L21 | A blank or all-space wording ends the run with effect/cli's argument error and prints nothing (C1).                                                                                                                                 | test                          | (a')                                    | drop the `Wording` check, so every record hits                     |
| L22 | Every field of every search line, run through the listing tests' `fields` reader, gives back the path, count, summary, commit and show text; no field holds a tab or a line break (C4).                                             | test                          | (b), (d) with the listing's unsafe text | join raw fields without `escape`                                   |
| L23 | `sameRepo` is symmetric and holds for each spelling pair of one repo (C11).                                                                                                                                                         | test                          | (f)                                     | lower-case the whole path instead of the host                      |

No law for C14 (cost): it is a speed claim, shown by the timing in the pull request, and a test of wall time on a
shared runner flakes. No law for C15: it is prose, held by `pnpm lint-prose` and the `git grep` shown in the pull
request.

## Generators

- **(a)** Wording sets: 1 to 3 wordings drawn from the test word list, each in random case, plus a two-word phrase, a
  word with a non-ASCII letter (`çay`, `Ünlü`) and a wording with regex characters (`a.b`, `x*`, `[y]`, `(z)`, `a\b`).
- **(a')** Blank wordings: `""`, `"  "`, `"\t"`, alone and beside a good one. Reaches the `Wording` check (L21).
- **(b)** Disks: 0 to 4 kinds (heading kinds and field kinds) with 0 to 12 records each, each record's text a mix of
  words from (a)'s pool, some only in the path, some only in the summary, some only in the frontmatter, some in none,
  in random case.
- **(b')** A disk where one kind's folder is not there or is a file. Reaches the no-folder warning (L6).
- **(c)** One kind with 14 to 40 hits, around the cap. Reaches the cap (L5).
- **(d)** Deletion lists for the `History` stand-in: 0 to 30 paths, some holding a wording, some deleted twice with two
  commits, some with spaces, tabs and non-ASCII letters, some old-number paths whose new-number file is live.
- **(d')** Deleted paths under left-out folders and under look-alike folders that share the string but not the folder.
  Passes the wording match and reaches the left-out check (L10).
- **(e)** Settings: `search.deleted`, `search.left-out` and `search.lines` each set in the repo file, the user file, a
  variable or a flag, or not at all. Reaches the precedence (L5, L9).
- **(f)** User files with 0 to 3 repo entries, remotes written as `https://host/o/r`, `https://host/o/r.git`,
  `git@host:o/r.git`, `ssh://git@host/o/r`, with the host in mixed case, and a root whose remotes are other spellings of
  one of them.
- **(f')** Near-miss remotes: `host/o/r-x`, `host/o/rr`, `otherhost/o/r`, `host/o`. Passes the format and reaches the
  equality (L13).
- **(g)** Kind names: generated valid names, plus `check`, `list`, `search`; private paths with and without `~/`;
  repo paths that start with `~`. Reaches `KindName`, `HomePath` and `KindPath` (L14, L18).
- **(h)** Stand-in git outputs for the adapter: `-z` streams with 0 to 10 commits, each with 0 to 4 paths, paths with
  spaces, tabs, line breaks and non-ASCII letters, one path deleted in two commits.
- **(h')** Stand-in git failures: exit 128 for each of the three calls, and a spawn that fails. Reaches the warning
  path (L20).

## Pull-request evidence (not committed tests)

Run on a cloud box, from a full clone, with scratch files named `t3667-*` outside the repo:

1. **Full history.** This clone is shallow (50 commits). `git fetch --unshallow` first; the deleted group and the old
   recipe both need all of history.
2. **Same hits as the old recipe, 10 fixed wordings:** `pack`, `0063`, `codehost`, `config`, `merge queue`, `lease`,
   `glossary`, `tezgah`, `runbook`, `deleted`. For each wording `w`:
   - old: `rg -il -F -- "$w" <every kind's folder from .kalfa/kalfa.toml>`, plus
     `git log --diff-filter=D --name-only --format= -- '*.md' | sort -u | rg -i -F -- "$w"` with the `search.left-out`
     folders removed;
   - new: `KALFA_SEARCH_LINES=100000 pnpm kalfa records search "$w"`, first fields;
   - `comm -23 old new` is empty for all 10. Paste the counts per wording in the pull request.
   - What it leaves out: the designing guideline's old line also searched "each context's `GLOSSARY.md`". Those files
     are not in a kind until the glossary ticket, so the comparison covers the kinds' folders. Say so in the pull
     request.
3. **Speed.** `pnpm kalfa records search pack 0063 config`, median of 3 wall-clock runs, beside `kalfa --version`'s
   median (the start alone). If the total is over 1 s, report both numbers and Finding F1; do not hide it.
4. **The `git grep` check:** `git grep -n -E 'rg -il|diff-filter=D|experiments/' -- .agents/skills AGENTS.md
   .kalfa/guidelines/practice/designing.md` prints nothing.
5. **The sealed pack-words test (paid).** Steps:
   - Make the sealed copy: a full clone checked out at `aaeeb576d` (before 3430 brought the pack design back), every
     other ref, the remote and the reflog removed, then `git gc --prune=now`, so no later commit is reachable. Overlay
     this pull request's `kalfa/records/` and the four wording changes (C15). Check by hand that
     `pnpm kalfa records search pack` there lists the old pack records in its deleted group.
   - Seal it: no `gh` login and no `GH_TOKEN` in the agents' environment, so they cannot read the pack-words ticket
     (https://github.com/kamp-us/tea-fabrika/issues/3374) or its answer.
   - Run fresh Claude Code sessions (`claude -p`, model `claude-opus-5-5`) in the sealed copy, each given only the
     question text of 3374 and "answer it as a plan step would; cite every record you read".
   - Pass: the answer defines a pack as a dependency a project lists, pins and locks, and it cites at least one of the
     old records it read with `git show` (old 0083, 0084, 0085, 0132, 0148, or the "one fabrika.toml per repo" note).
     The transcript shows the agent ran `kalfa records search`. The lead judges each of the 3 against this rule.
   - Cost estimate, from Opus 5.5's prices ($4 per million input tokens, $20 output, $0.20 cache read, about $5 cache
     write): one run of about 40 turns reads about 2.5 M cached tokens ($0.50), writes about 0.2 M to the cache
     ($1.00), sends about 0.05 M uncached ($0.20) and writes about 30 k output with thinking ($0.60), so about $2.30.
     Try one, check its cost on the run's own usage line, then run 3 more and count the last 3: about $9 in all. Stop
     and report if one run passes $6. Record the real dollars in the pull request.

## Files

| File                                                                                                                                                                                                   | Change                                                                                | Product lines expected |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/records/src/Search.ts`                                                                                                                                                                          | new: `Wording`, `Hit`, `Gone`, `Group`, `count`, `rank`, `cut`, `leftOut`, `sameRepo` | 120                    |
| `kalfa/records/src/History.ts`                                                                                                                                                                         | new: `Deletion`, `HistoryError`, `History` and its process layer                      | 110                    |
| `kalfa/records/src/Settings.ts`                                                                                                                                                                        | `HomePath`, `records.repos`, `search.*`, reserved names                               | 70                     |
| `kalfa/records/src/RecordKind.ts`                                                                                                                                                                      | path is `KindPath` or `HomePath`                                                      | 5                      |
| `kalfa/records/src/Records.ts`                                                                                                                                                                         | `search`, private kinds, `HOME`, the cross-setting name check                         | 80                     |
| `kalfa/records/src/Listing.ts`                                                                                                                                                                         | heading, hit, more and deleted lines                                                  | 35                     |
| `kalfa/records/src/cli.ts`                                                                                                                                                                             | `search` and `list` verbs, `NoHistory`, `History.layer` in the subcommand             | 130                    |
| `kalfa/records/package.json`                                                                                                                                                                           | `./Search` and `./History` entry points, `test:integration`, description              | 8                      |
| `kalfa/records/vitest.integration.config.ts`                                                                                                                                                           | new, as `kalfa/git`'s                                                                 | 5                      |
| `kalfa/records/src/Search.test.ts`, `cli.search.test.ts`, `cli.search.test-support.ts`, `History.test.ts`, `History.integration.test.ts`, `Settings.test.ts`, `cli.list.test.ts`, `RecordKind.test.ts` | the laws                                                                              | 0                      |
| `kalfa/records/GLOSSARY.md`                                                                                                                                                                            | Deleted record, Private kind, Wording, Hit                                            | 0                      |
| `kalfa/records/README.md`, `docs/reference/the-records-command.md`, `docs/reference/Settings.md`, `docs/reference/Records.md`, `docs/how-to/` (one new page: search what is settled)                   | the command, settings, service                                                        | 0                      |
| `.changeset/<name>.md`                                                                                                                                                                                 | `@kalfa/records` minor                                                                | 0                      |
| `.kalfa/kalfa.toml`                                                                                                                                                                                    | `[search]` with `left-out` = the old plan folders, found from full history            | 3                      |
| `AGENTS.md`                                                                                                                                                                                            | C15                                                                                   | 0                      |
| `.kalfa/guidelines/practice/designing.md`                                                                                                                                                              | C15                                                                                   | 0                      |
| `.agents/skills/plan/SKILL.md`, `.agents/skills/guidelines/SKILL.md`, `.agents/skills/write-pattern/SKILL.md`                                                                                          | C15                                                                                   | 0                      |

The old plan folders for `left-out`: the build lists them from full history with
`git log --diff-filter=D --name-only --format= -- '*.md' | rg -i 'quests/|plan/' | sed 's#/[^/]*$#/#' | sort -u`, reads
the list, and keeps only folders that held plans (3461 names `.kalfa/quests/` and `docs/plan/quests/`).

## Size

About 560 product lines, 900 test lines, 7 agent hours.

1. Settings and the search over repo kinds: `Wording`, `Search.ts`, `search.lines`, reserved names, the `search` verb
   without the deleted group. Laws L1 to L7, L18, L21, L22. Lands whole: a working search with no history.
2. The deleted group: `History`, its adapter, `search.deleted`, `search.left-out`, the warning. Laws L8 to L12, L16,
   L20.
3. Private kinds: `records.repos`, `HomePath`, `sameRepo`, `HOME`. Laws L13 to L15, L23.
4. `list <kind>` and the no-git guard on the listing verbs. Laws L17, L19.
5. Words, docs, changeset, `.kalfa/kalfa.toml`, and the wording change (C15). `pnpm lint-prose`.
6. Pull-request evidence: items 1 to 5 above, the paid run last.

## New words for `kalfa/records/GLOSSARY.md`

- **Deleted record**: a record's old path that git names as deleted, a renamed file's old path included, found in the
  repo's history with the commit that deleted it. `kalfa records search` lists them last. _Avoid_: removed record,
  archived record, old record.
- **Private kind**: a record kind a person names in their own settings file for one repo, matched by its git remote,
  whose folder is under their home. Only the search reads it. _Avoid_: personal kind, user kind, local kind.
- **Wording**: one argument to `kalfa records search`: plain text, case ignored. _Avoid_: query, pattern, term (a term
  is a glossary entry).
- **Hit**: a record a wording is found in, with how many times. _Avoid_: match, result.

**Record kind** is reworded by the glossary ticket, not here.

## Unresolved questions

The lead's calls, written on the ticket (none is the owner's answer):

1. User file: the engine's `~/.kalfa/kalfa.toml`, as C9 says. The engine already owns the person's file for every
   kalfa setting; a second path would be a second reader. The owner's laptop step 1 uses this path. (75%)
2. Private kinds: search only, as C10 says. (80%)
3. Paid run: the ticket asks for it with estimate, one try, then all. Go, cap $25, real dollars in the pull request.

## Findings

- **F1. `kalfa` takes 0.73 s to start on this cloud box.** `kalfa --version` measured 0.73 s, `kalfa records decisions`
  0.80 to 0.87 s, `kalfa records quests` 1.15 s (4 cores, `fabrikalfa/app/node_modules/.bin/kalfa`). A bare
  `import('effect'); import('effect/cli')` takes 0.29 s. The search's 1 s goal leaves about 0.25 s for the search
  itself here. Not this ticket's to fix; worth its own ticket on `kalfa`'s start.
- **F2. 3453 and the spec say two things about git in `@kalfa/records`.** 3453's "better than before" item 3:
  "`@kalfa/records` starts no process: nothing in it runs git." The spec's Seam 2 and user story 33: "run no git for
  listing". The deleted group needs git, so this plan follows the spec (C12). The `check` delete ticket should check
  its item 3 against `History.ts`.
- **F3. 3451's resolution says "A `[search]` table with `deleted = true` turns it off".** `true` turning it off reads as
  a slip; C7 uses `deleted = false`.
- **F4. This clone is shallow** (`git rev-parse --is-shallow-repository` is `true`, 50 commits). Any deleted-records
  count made here is wrong until `git fetch --unshallow`.
- **F5. The designing guideline's settled check names `experiments/`,** which left the repo in #1678 (3451's answer).
  C15 removes it.
