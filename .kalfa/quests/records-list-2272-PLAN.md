# Plan: ticket 2272, `kalfa records` and `kalfa records <kind>`

Ticket https://github.com/kamp-us/tea-fabrika/issues/2272. Version: kalfa (`kalfa/records`), neither `next/` nor
today's app, plus record files under `.kalfa/`. Branch `fabrikalfa/records-list-2272`, read against `origin/main` at
`2aa0a7962` (https://github.com/kamp-us/tea-fabrika/pull/3473 merged). Installed: effect 4.2.0 (what
`kalfa/records` resolves), vitest and fast-check from the catalog. Parent: https://github.com/kamp-us/tea-fabrika/issues/1761
(closed), with the owner's answers in
https://github.com/kamp-us/tea-fabrika/issues/1761#issuecomment-7084069179 and decision 0087.

**Blocker first (sure).** This ticket is blocked by https://github.com/kamp-us/tea-fabrika/issues/2268, still open.
2268 builds the `Records` service (`kinds`, `list`), the `[records]` setting group and the summary rule; none of that
is on main. Its plan, `.kalfa/quests/records-service-2268-PLAN.md` on branch `fabrikalfa/records-service-2268`, wins
where the two differ, and this plan follows it (its section "Where this plan and 2272's differ"). 2268 lands first, as
its own pull request. The summaries land ahead of both, in their own pull request (see Size).

**Doubt second (75%).** The owner decided (2026-12-06, relayed by the lead) that this pull request writes a `summary`
for every record that lacks one, guidelines included, "one plain line each, from the page's own first paragraph".
That reads as a frontmatter `summary` field, so the guidelines kind names `summary = "summary"`. It walks back the
earlier answer on 1761 ("guidelines get no frontmatter `summary` field"; a guideline's summary is its first `# `
heading). The newer answer wins. If the owner meant a `# ` heading instead, only slice 1 changes: 23 pages get a
heading line, the two pages that have one keep it, and the guidelines kind names no field.

```text
$ kalfa records
decisions	.kalfa/decisions/	The ADR format in the `domain-modeling` skill. Before you change ...
guidelines	.kalfa/guidelines/	One design area's rules, approved by the owner. ...
...
$ kalfa records research
The research format in the `research` skill: one file per question, ...
.kalfa/research/acp-client-surface.md	What the Agent Client Protocol (ACP) gives a client today, ...
.kalfa/research/ledger-metadata-prior-art.md
$ echo $?
1                    # stderr: .kalfa/research/ledger-metadata-prior-art.md: error records/no-summary: ...
$ kalfa records retros
$ echo $?
1                    # stderr: .: error records/unknown-kind: No record kind is named `retros`. Hint: The kinds are decisions, glossary, ...
```

## Which acceptance lines hold, and which no longer fit

| #   | Line (short)                                                                                         | State on main                                                                                                                                                                                 | This PR                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 1   | `kalfa records`: one line per kind, name, folder, prompt                                             | Not built                                                                                                                                                                                     | Builds it (L1)                                                                                     |
| 2   | `kalfa records <kind>`: prompt, then `path<TAB>summary`                                              | Not built                                                                                                                                                                                     | Builds it (L2)                                                                                     |
| 3   | Unknown kind reports `records/unknown-kind`, hint lists kinds                                        | Not built                                                                                                                                                                                     | Builds it (L4)                                                                                     |
| 4   | `records/no-summary` and `records/no-folder`, errors, exit 1                                         | `records/no-summary` is declared, for runbooks only (`kalfa/records/src/cli.ts`)                                                                                                              | Reuses that one declaration, widens its long text to every kind; adds `records/no-folder` (L3, L5) |
| 5   | Each code declared once, listed on `Subcommand.make`, `kalfa explain <code>` prints it               | Declaring and listing work. `kalfa explain` is not on main: `kalfa/cli/src` has no `explain`                                                                                                  | Declares and lists (L11). "`kalfa explain` prints it" no longer fits here: it is the CLI ticket's  |
| 6   | Five fields on every diagnostic, no shape of Records' own                                            | Met by `@kalfa/diagnostics`' `Reported` schema                                                                                                                                                | Keeps it; L12 shows Records prints none                                                            |
| 7   | Listing on stdout through `Console`, diagnostics on stderr, `--format json` changes only diagnostics | `kalfa` prints diagnostics on stderr (`kalfa/cli/src/internal/print.ts`). No `--format` flag on main                                                                                          | Listing through `Console` (L1, L2, L12). The `--format json` half no longer fits here: CLI's       |
| 8   | `kalfa.cli` field back, pointing at `./cli`, which exports `subcommand`                              | **Met** by https://github.com/kamp-us/tea-fabrika/pull/3406 (`kalfa/records/package.json`)                                                                                                    | Nothing                                                                                            |
| 9   | Pass the `records` setting group to `Subcommand.make`                                                | **No longer fits**: `Subcommand.make` takes only `layer` and `diagnostics` (`kalfa/cli/src/Subcommand.ts`); the `settings` option is https://github.com/kamp-us/tea-fabrika/issues/2081, open | Exports the group from 2268's module so 2081 can pass it; passes nothing now                       |
| 10  | Both verbs only read, stay local, no `--direct` (0072, 0081)                                         | n/a                                                                                                                                                                                           | L9                                                                                                 |
| 11  | Tests use `TestDiagnostics.layer` over Records' test Layer                                           | Today's tests use `TestDiagnostics`; Records' test Layer comes from 2268                                                                                                                      | Uses both                                                                                          |
| 12  | `pnpm lint`'s two old parts run as before                                                            | **Met**: `lint:records` and `lint:runbooks` run `kalfa records check` and `kalfa records check runbook`                                                                                       | Keeps it (L10)                                                                                     |
| 13  | Spans `records.kinds`, `records.list`; to the app's span log; no Telemetry (0063, 0079)              | The two spans are 2268's. No package on main has a `kalfa.spans` field, so `kalfa` sends spans nowhere today                                                                                  | The verbs call the service, so its spans show (L16). The span-log half is CLI's, not this PR's     |
| 14  | Imports only config, markdown, diagnostics, cli (for `Subcommand`); nothing in kalfa imports Records | `boundary-rules.json` allows cli, config, diagnostics; only the root `package.json` lists `@kalfa/records`                                                                                    | 2268 adds `kalfa-markdown`; L13 keeps the list                                                     |

The ticket's "What to build" also says `check` runs "through its old edge": the old `bin.ts` is gone since 3406, and
`check` runs through `kalfa`. That line is met.

## How others do it

- **kubectl.** `kubectl api-resources` lists the kinds a cluster knows, one per line, and `kubectl get <kind>` lists
  that kind's objects; an unknown kind is an error that names it ("the server doesn't have a resource type").
  https://kubernetes.io/docs/reference/kubectl/generated/kubectl_api-resources/ (from memory, not re-read this
  session). Our two verbs are the same split, which is also the one the protocol picked (1761, "Designed twice").
- **git.** `git ls-files -s` prints one tab-separated line per file, and a path with an unusual character is quoted
  with C-style escapes (`core.quotePath`), so a line never breaks. https://git-scm.com/docs/git-config#Documentation/git-config.txt-corequotePath
  (from memory). We escape each field the way `kalfa` already escapes a diagnostic
  (`kalfa/cli/src/internal/print.ts`, `escape`): JSON's escapes for control, format and surrogate characters,
  U+2028, U+2029 and backslash.
- **Erlang/OTP.** `file:list_dir/1` answers `{error, enoent}` for a folder that is not there, apart from an empty
  folder. Our protocol keeps `list` failing only with `UnknownKind` (1761), so the command checks the folder itself
  before it lists; see the call in "Shape".
- **Effect.** effect/cli 4.2.0 runs a parent command's own handler when no subcommand is given
  (`effect/src/cli/Command.ts`, the `handle` in `withSubcommands`, about line 1937), and the first value token opens a
  subcommand only when it matches one's name, else it is the parent's positional argument
  (`effect/src/cli/internal/parser.ts`, `resolveFirstValue`). So `records [kind]` with the subcommand `check` is one
  command tree. `Console.log` writes standard output.

## Shape

Records' service is 2268's, as its ticket fixes it (sketch, not this PR's code):

```ts
// @kalfa/records, from ticket 2268 (sketch)
class Records extends Context.Service<
  Records,
  {
    readonly kinds: Effect.Effect<ReadonlyArray<RecordKind>>; // span records.kinds
    readonly list: (kind: string) => Effect.Effect<ReadonlyArray<Record>, UnknownKind>; // span records.list
  }
>()("@kalfa/records/Records") {}

type RecordKind = { name: string; path: string; prompt: string; summary: Option<string> };
type Record = { path: string; summary: Option<string> };
class UnknownKind extends Schema.TaggedError<UnknownKind>()("UnknownKind", {
  name: Schema.String,
}) {}
```

This PR adds the command and three codes (sketch):

```ts
// kalfa/records/src/cli.ts (sketch)
const NoSummary = Diagnostic.make("records/no-summary", {
  explain: "A record has no summary: ...",
}); // the one there today, text widened
const NoFolder = Diagnostic.make("records/no-folder", {
  explain: "A record kind's folder is not there: ...",
});
const UnknownKindCode = Diagnostic.make("records/unknown-kind", {
  explain: "No record kind has the name typed: ...",
});

const records = Command.make(
  "records",
  {
    kind: Argument.string("kind").pipe(
      Argument.withDescription("A record kind's name"),
      Argument.optional,
    ),
  },
  ({ kind }) =>
    Option.match(kind, { onNone: () => showKinds, onSome: showKind }).pipe(
      Effect.provide(recordsLayer),
    ),
).pipe(Command.withSubcommands([check])); // check: as today, with Tracked provided to it alone

export const subcommand = Subcommand.make(records, {
  layer: Layer.empty, // each verb provides what it reads; see the call below
  diagnostics: [
    MapTooLong,
    NoSummary,
    MissingHeading,
    UnlinkedRunbook,
    DanglingLink,
    NoFolder,
    UnknownKindCode,
  ],
});
```

```ts
// kalfa/records/src/Listing.ts (sketch): the lines, as plain functions, so the rule lives in one place
export const escape: (text: string) => string                     // print.ts's character class and escapes
export const kindLine: (kind: RecordKind) => string                // `${name}\t${path}\t${prompt}`, each escaped
export const recordLine: (record: Record) => string                // `${path}\t${summary or ""}`, each escaped
```

Calls I made, each the code's "how", not a new rule:

- **No folder is checked by the command, not by `list`** (85%). The protocol gives `list` one error, `UnknownKind`
  (1761, 2268's first criterion), and 2268's plan has `list` answer `[]` for a missing folder and for a path that names
  a file. So `showKind` asks `FileSystem.stat(path.resolve(kind.path))` before it lists, and reports
  `records/no-folder` unless it answers `type === "Directory"`; a `NotFound` counts as no folder. `exists` would pass
  a path that names a file, which then lists nothing and reports nothing. The other way (`list` also fails with
  `NoFolder`) changes a decided protocol.
- **A record with no summary still gets its line,** `path<TAB>` with an empty second field (80%). The list stays
  whole, every line has two fields, and the error says what is missing.
- **Order** (sure): kinds in the settings file's order, which a person chose; records by path, in code-unit order,
  so two runs print the same bytes. Diagnostics in the same path order.
- **Each field is escaped** with `escape` (80%). A prompt or a frontmatter summary can hold a tab or a line break, and
  a file name can hold a control character that rewrites a terminal, the same risk `kalfa`'s own printer guards. The
  escape is copied from `kalfa/cli/src/internal/print.ts` (it is not exported, and Records may import `@kalfa/cli`
  only for `Subcommand`, decision 0084). See Findings.
- **Places.** `no-summary` at the record's path; `no-folder` at the kind's folder with its trailing `/` dropped
  (`Diagnostic.Place` refuses a trailing `/`); `unknown-kind` at `.`, the whole repo, since no file is wrong. A kind's
  folder always fits `Place` once its `/` is dropped: 2268's folder rule refuses `./`, a leading `/` and `..`, and
  copies `Place`'s path rule. A record path `Place` refuses (a file name with `\`) falls back to `.` with the path
  named in the message, through today's `at` helper in `cli.ts`.
- **Each verb provides only what it reads** (80%). `check` keeps `Tracked.layer` and reads no settings, so a broken
  `[records]` table cannot stop `pnpm lint`'s two old parts (acceptance line 12). The listing verbs get
  `Records.layer({ version, repo: path.resolve() })`, 2268's layer, at the repo root that `kalfa` roots `Path` at.
  So `Subcommand.make`'s `layer` is `Layer.empty`.
- **A kind named `check` is refused at start** (75%): `kalfa records check` always runs the check, so such a kind
  could never be listed. 2268's plan puts the refusal in its kind schema (its L3); the start then fails as any bad
  setting does, naming file and line. Here only L15 shows the command reports that failure.
- **The version the setting group is started with** is Records' own package version, since `Subcommand` hands no
  `kalfa` version to a subcommand (Findings).

## One value traced through

`kalfa records research`, on a repo whose `[[records.kinds]]` holds `research` (`path = ".kalfa/research/"`,
`summary = "summary"`), with `.kalfa/research/a.md` (frontmatter `summary: Why A`), `.kalfa/research/README.md` and
`.kalfa/research/old/b.md` (no frontmatter):

1. `kalfa` finds `@kalfa/records/cli`, roots `Path` at the repo, and runs `records research`.
2. effect/cli: `research` is not `check`, so it is the parent's `kind` argument, and the parent handler runs.
3. The handler provides `Records.layer({ version, repo: path.resolve() })`: the setting group reads
   `.kalfa/kalfa.toml` and gives the kinds.
4. `showKind("research")`: `Records.kinds` (span `records.kinds`) finds the kind; `FileSystem.stat` on
   `<root>/.kalfa/research/` answers `type: "Directory"`.
5. `Console.log(escape(prompt))`.
6. `Records.list("research")` (span `records.list`) answers `[{ path: ".kalfa/research/a.md", summary: some("Why A") },
   { path: ".kalfa/research/old/b.md", summary: none }]`; the top `README.md` is not a record.
7. The handler sorts by path and logs `.kalfa/research/a.md\tWhy A` and `.kalfa/research/old/b.md\t`.
8. For `b.md` it calls `Diagnostics.report(NoSummary, { severity: "error", message: "The record has no summary: its
   kind reads it from the frontmatter field `summary`.", place: { _tag: "repo", path: ".kalfa/research/old/b.md" },
   hint: "Add a `summary` field to its frontmatter that says in one line what the record is." })`.
9. The handler ends. `kalfa` prints the one diagnostic on stderr, counts one error, exits 1.

## Laws

All tests run the `records` command with `Command.runWith` under `TestDiagnostics.layer` and Records' test Layer from
2268 (a plain map of paths to text) plus a settings text, as `kalfa/records/src/cli.test.ts` does today, reading lines
from `TestConsole`. Generated inputs use fast-check through `@effect/vitest`, seeded, `runsFor({ fast: 25, full: 100 })`.

| Law | Kind                                                            | What holds                                                                                                                                                                                                 | Inputs                                           | Plant (the wrong rule that turns it red)                                                                                                |
| --- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | test                                                            | `records` with no kind prints one line per kind, in settings order, `name\tfolder\tprompt`, each escaped; reports nothing; stdout empty when there are no kinds                                            | (a), (b)                                         | Kinds sorted by name; or the folder joined to the root; or the prompt not escaped                                                       |
| L2  | test                                                            | `records <kind>` prints the prompt first, then one `path\tsummary` line per record, in path order, and the record set is every `.md` under the folder, subfolders too, except the folder's top `README.md` | (a), (c)                                         | The top `README.md` listed; or a nested `README.md` dropped; or lines in the order `list` gave them                                     |
| L3  | test                                                            | Each record with no summary gets its line `path\t` and exactly one `records/no-summary` error at its path                                                                                                  | (d)                                              | The line left out for a record with no summary; or the report made a warning                                                            |
| L4  | test                                                            | An unknown kind prints nothing on stdout and reports one `records/unknown-kind` error whose hint names every kind                                                                                          | (e)                                              | Kind names matched case-insensitively; or the hint lists only the first kind                                                            |
| L5  | test                                                            | A kind whose folder is not there, or whose path names a file, prints its prompt only and reports one `records/no-folder` error at the folder, no trailing `/`                                              | (f)                                              | An empty `list` answer taken as clean, with no folder check; or `exists` in place of `stat(...).type === "Directory"`, so a file passes |
| L6  | test                                                            | A record path `Diagnostic.Place` refuses is reported at `.`, its path named in the message, and the run finishes                                                                                           | (g)                                              | The `at` fallback removed, so `Diagnostics.report` dies on the bad place                                                                |
| L7  | test                                                            | Every printed line has exactly the fields its verb promises (3 for a kind, 2 for a record), and undoing the escape on each field gives back the original text                                              | (b)                                              | `escape` that handles only `\t`; or no escape of `\\`, so the undo is wrong                                                             |
| L8  | test                                                            | `records <kind>` reports only that kind's diagnostics, never another kind's                                                                                                                                | (a), (d), (f)                                    | The handler walks every kind as `check` will                                                                                            |
| L9  | test                                                            | `records --direct` and `records <kind> --direct` stop with effect/cli's unknown-flag error and report nothing                                                                                              | fixed flag, no generator: the flag is one string | A `--direct` flag added to the command                                                                                                  |
| L10 | test                                                            | Today's laws in `cli.test.ts` for `check` and `check runbook` pass unchanged, and `records check` runs the check, not a kind                                                                               | (h)                                              | The `kind` argument parsed before subcommands, so `check` lists a kind                                                                  |
| L11 | test                                                            | `subcommand.diagnostics` holds `records/no-summary`, `records/no-folder` and `records/unknown-kind`, each once, and every code starts with `records/`                                                      | none: one fixed list                             | `NoFolder` left off the list; or `records/no-summary` declared a second time for the listing                                            |
| L12 | test                                                            | Over every class above, `TestConsole`'s error lines stay empty: Records prints no diagnostic itself                                                                                                        | (a) to (g)                                       | A `Console.error` of the diagnostic in the handler                                                                                      |
| L13 | lint                                                            | `kalfa/records/boundary-rules.json` lists `kalfa-cli`, `kalfa-config`, `kalfa-diagnostics`, `kalfa-markdown` and `next-vitest` only (`pnpm lint:boundaries`)                                               | n/a                                              | An import of `@kalfa/github` in `cli.ts`                                                                                                |
| L14 | test (`Records.repo.test.ts`, the `repo` project, `pnpm check`) | On this repo, `records` and `records <kind>` for every kind report nothing. Needs the summaries pull request merged                                                                                        | the real repo                                    | One guideline page's `summary` deleted                                                                                                  |
| L15 | test                                                            | `records <kind>` on settings with a kind named `check` stops with the start's settings failure, and lists nothing                                                                                          | (h)                                              | The handler catches the layer's `SettingsError` and lists the other kinds                                                               |
| L16 | test                                                            | `records` makes a `records.kinds` span and `records <kind>` a `records.list` span, under a tracer held in memory                                                                                           | (a)                                              | The handler reads kinds from the setting group directly, past the service                                                               |

L14 is a whole-repo read, so it lives in the root `repo` project, which a package's own `test` script excludes. Once it
lands, a new record with no summary fails `pnpm check`. That is the owner's "clean on main"; 2273 later moves the same
guard into `pnpm lint`.

## Generators

- **(a) kinds:** 0 to 5 kinds with distinct names drawn from Records' test words, each with a folder that exists and a
  one-line prompt; a random mix of field kinds (`summary = "summary"`) and heading kinds.
- **(b) unsafe text:** a prompt, summary or file name that holds a tab, `\n`, `\r`, `\\`, ESC (U+001B), U+2028 or a
  character outside the first plane. Passes the settings schema (2268 does not refuse these in a prompt) and reaches the
  escape.
- **(c) files under a folder:** `.md` records at depth 0 to 3, the top `README.md`, a nested `README.md`, and files
  of another type (`.png`, `.txt`) that are not records.
- **(d) no summary:** for a field kind, frontmatter without the field, with it blank, and no frontmatter at all; for a
  heading kind, no `# ` line, or one only inside a fenced code block. Each passes the record-set rule of (c) and reaches
  the summary rule.
- **(e) unknown name:** a word not among the kinds, a kind's name in another case (`Patterns`), and a kind's name
  with one letter dropped (`pattern`). Each passes effect/cli's argument parse and reaches the kind lookup.
- **(f) no folder:** a kind whose `path` names nothing in the map, and one whose `path` names a file, beside kinds
  whose folders exist. Both pass 2268's folder rule and reach the `stat` check.
- **(g) bad place:** a record whose file name holds `\`. It passes the settings schema and the record-set rule, and
  reaches `Diagnostic.Place`'s check. A folder written `./notes/` is not in this class: 2268's folder rule refuses it at
  start (2268's L3).
- **(h) the verb's name:** a kind named `check`, beside the plain `check` and `check runbook` calls.

## Summaries (slice 1, its own pull request, decided by the owner)

Counted on `origin/main` at `2aa0a7962` with 2268's rule: every `.md` under the folder except its top `README.md`;
the summary is the frontmatter field the kind names (patterns `where`; runbooks, research and, after this PR,
guidelines `summary`), else the first `# ` heading outside a code block.

| Kind       | Records | Missing a summary                                                                                                                                                            |
| ---------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| decisions  | 117     | 0                                                                                                                                                                            |
| glossary   | 1       | 0                                                                                                                                                                            |
| guidelines | 25      | 25 (23 have neither field nor heading; `practice/designing.md` and `practice/changing-the-product.md` have a heading but no field, and the field is what the kind will read) |
| patterns   | 16      | 0                                                                                                                                                                            |
| runbooks   | 5       | 0                                                                                                                                                                            |
| quests     | 405     | 0                                                                                                                                                                            |
| research   | 24      | 3: `codehost-watch-and-issue-catch-up.md`, `ledger-metadata-prior-art.md`, `ledger-plain-durable-object.md`                                                                  |
| retro      | 1       | 0 (`.kalfa/retro/2026-12-02-landing-pass.md` exists, so the retro kind has its folder and stays)                                                                             |

The 25 guideline pages: `components/` layers-and-popovers, palette-and-picker, window-and-chassis; `foundations/`
color, keys, themes-and-design-language, typography; `patterns/` customization, hot-reload, programs, settings,
shared-panes; `practice/` agent-hours, changing-the-product, designing, loops-and-queues, pipeline, react-compiler,
rules-and-records, saved-state, ui-verification; `programs/` areas, fabsh, inbox, labels.

Who writes them: the laws-and-build agent, one plain line each, taken from the page's own first paragraph (for the
research files, from the question the file answers). It recounts with the built `kalfa records <kind>` before it
commits, since records land every day. What else changes with them:

- `.kalfa/kalfa.toml`: the guidelines kind names `summary = "summary"`. The guidelines and research prompts each get
  one sentence: a record starts with a `summary` frontmatter field, one line that says what it holds. The other kinds'
  prompts are 2273's.
- A guideline page's line one was its status (`.kalfa/guidelines/README.md`, "Changing a page", and
  `.agents/skills/guidelines/references/guideline-page.md`). Both now say the status is the first line after the
  frontmatter, and the page template shows the frontmatter. No rule on any page changes, so no page needs a new yes.
- The research skill is not touched: it is a copy kept byte for byte from its upstream; its kind's prompt carries the
  rule instead.

## Files

| File                                                    | Change                                                                                                          | Product lines expected |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/records/src/cli.ts`                              | Parent handler with `kind`, `showKinds`, `showKind`, two new codes, `NoSummary`'s text widened, per-verb layers | ~90                    |
| `kalfa/records/src/Listing.ts`                          | New: `escape`, `kindLine`, `recordLine`                                                                         | ~35                    |
| `kalfa/records/src/cli.list.test.ts`                    | New: L1 to L9, L11, L12, L15, L16                                                                               | 0 (~300 test)          |
| `kalfa/records/src/Records.test-support.ts`             | Generators (a) to (h), a settings text maker                                                                    | 0 (~80 test)           |
| `kalfa/records/src/Records.repo.test.ts`                | New: L14                                                                                                        | 0 (~40 test)           |
| `kalfa/records/src/cli.test.ts`                         | Unchanged (L10); one law for `records check` beside a kind named like a word                                    | 0 (~15 test)           |
| `kalfa/records/README.md`, `package.json` (description) | The two verbs, the three codes, the listing lines                                                               | 0 (~35 prose)          |
| `kalfa/records/GLOSSARY.md`                             | **Listing**                                                                                                     | 0 (~4 prose)           |

The summaries (slice 1: the 28 `summary` fields, the guidelines `summary` key and prompt sentences in
`.kalfa/kalfa.toml`, the status-line wording) are not in this pull request: they land ahead of it on branch
`fabrikalfa/record-summaries-2272`. The section "Summaries" above is their spec.

## Size

1. **Summaries, its own pull request, first.** The 28 frontmatter fields, the two prompt sentences, the guidelines
   `summary` key, and the guidelines status-line rule moving to "the first line after the frontmatter". Lands ahead of
   2268 and of this pull request, on branch `fabrikalfa/record-summaries-2272`: no code reads `.kalfa/kalfa.toml` on
   main, and `pnpm lint-prose` covers it. About 1 agent hour.
2. **The listing verbs (this pull request).** `Listing.ts`, `cli.ts`, generators and laws L1 to L13, L15, L16. Needs
   2268 merged.
   About 3 agent hours.
3. **The repo law and the words.** L14, README, glossary. Lands after 1 and 2. About half an agent hour.

## Words for `kalfa/records/GLOSSARY.md`

**Listing**:
What `kalfa records <kind>` prints: the kind's prompt, then one line per record with its path and summary. `kalfa
records` alone prints the list of kinds.
_Avoid_: index, catalog, table of contents

## Open questions

None for the owner. The two doubts at the top are the lead's to settle: run 2268 first (85%), and a frontmatter field,
not a heading, for guideline summaries (75%).

## Findings

- **2273's text is behind.** https://github.com/kamp-us/tea-fabrika/issues/2273 says "a guideline's summary stays its
  first heading; guidelines get no frontmatter `summary`", that the retro kind's folder does not exist, and that one
  research file lacks a summary. On main the retro folder exists (`.kalfa/retro/2026-12-02-landing-pass.md`), three
  research files lack one, and the owner's newer answer gives guidelines a summary. Its body needs an edit before it is
  planned.
- **2274's note counts 23 pages.** With the field rule, 25 need one: the two pages added by
  https://github.com/kamp-us/tea-fabrika/pull/3473 have a heading but no field.
- **`Subcommand` gives no version.** A subcommand that starts a setting group must pass a `version`, which the
  group checks against the repo's `kalfa-version`; `kalfa`'s own version lives inside `kalfa/cli/src/internal/run.ts`
  (`VERSION`) and is not handed on. Records passes its own package version, which is not `kalfa`'s. Belongs with
  https://github.com/kamp-us/tea-fabrika/issues/2081.
- **A second copy of the line escape.** `escape` in `kalfa/cli/src/internal/print.ts` is not exported, so Records
  copies it. A shared line-safe escape could live in `@kalfa/diagnostics`, which both import.
- **The patterns prompt points at a README.** `.kalfa/kalfa.toml`'s patterns prompt says "Find one with README.md and
  `rg ...`"; https://github.com/kamp-us/tea-fabrika/issues/2274 already owns that change.

## What this plan cannot tell us

- 2268's built shape. This plan follows 2268's plan (`Records.layer({ version, repo })`, `list` answering `[]` for a
  missing folder or a file); if the build moves from it, `cli.ts`'s wiring changes, not the laws.
- Whether a one-line summary from a guideline's first paragraph reads well in the list. The build shows the 25 lines in
  its pull request body.
- The kubectl and git references are from memory; no page was fetched for this plan.
