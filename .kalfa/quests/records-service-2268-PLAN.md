# Plan: ticket 2268, `Records.kinds` and `Records.list`, read from disk

Ticket https://github.com/kamp-us/tea-fabrika/issues/2268. Version: kalfa (`kalfa/records`), neither `next/` nor
today's app, plus `.kalfa/kalfa.toml`. Branch `fabrikalfa/records-service-2268`, read against `origin/main` at
`5e138b115`. Installed: effect 4.2.0 (what `kalfa/records`, `kalfa/config` and `kalfa/markdown` resolve),
`mdast-util-to-string` 4.0.0 (in the lockfile today only as a dependency of `mdast-util-from-markdown`). Parent:
https://github.com/kamp-us/tea-fabrika/issues/1761 (closed), its gaps answer
https://github.com/kamp-us/tea-fabrika/issues/1761#issuecomment-7084069179, and decision 0087. Its three blockers
(https://github.com/kamp-us/tea-fabrika/issues/1839, https://github.com/kamp-us/tea-fabrika/issues/1926,
https://github.com/kamp-us/tea-fabrika/issues/1928) are closed. The next ticket's plan,
`records-list-2272-PLAN.md` on branch `fabrikalfa/records-list-2272`, builds on this one; where the two differ is in
"Where this plan and 2272's differ".

**Doubts first (each 75 to 80%, the lead's to settle, none the owner's).**

1. `Records.layer` is a function, `Records.layer({ version, repo? })`, not a plain value (80%). The settings group's
   start must be told the running app's version, and only the caller knows it. It still needs only `FileSystem` and
   `Path`.
2. A kind named `check` stops the start (75%). 2272's plan asks for it: `kalfa records check` is a verb, so such a kind
   could never be listed.
3. A kind's folder is written with a trailing `/` and no `./` start (75%). One spelling per folder, and every folder in
   `.kalfa/kalfa.toml` is written that way today.

```text
.kalfa/kalfa.toml                      Records.kinds   (span records.kinds)
[records]                              -> [ { name: "research", path: ".kalfa/research/",
[[records.kinds]]                             prompt: "The research format ...", summary: some("summary") }, ... ]
name = "research"
path = ".kalfa/research/"              Records.list("research")   (span records.list)
summary = "summary"                    -> [ { path: ".kalfa/research/a.md",     summary: some("Why A") },
prompt = "The research format ..."          { path: ".kalfa/research/old/b.md", summary: none } ]
                                       Records.list("retros")  -> fails UnknownKind { name: "retros" }
```

## Which acceptance lines hold, and which no longer fit

| #   | Line (short)                                                                                                                                         | State on main                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | This PR                                                                                                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `Records` is one service with `kinds` and `list(kind)`; `list` fails only with `UnknownKind`                                                         | Not built: `kalfa/records/src` holds only the old checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Builds it (L1, L8)                                                                                                                                                                                                                                               |
| 2   | A kind has name, path, prompt, optional summary value name; a record has path and optional summary                                                   | Not built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Builds it (L1, L2)                                                                                                                                                                                                                                               |
| 3   | One setting group, the `[records]` table, kinds in `[[records.kinds]]`, nothing else yet                                                             | Not built. Nothing reads `[[records]]` on main: no code opens `.kalfa/kalfa.toml`                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Builds it (L2)                                                                                                                                                                                                                                                   |
| 4   | Answer: does @kalfa/config read a list of tables as one setting?                                                                                     | **Already answered yes on main.** `fabrikalfa/src/Settings.ts` reads `[[askers]]` and `[[relationships]]` as one setting each, and config's own law RC7 (`kalfa/config/src/SettingGroup.record.test.ts`) covers `[[name]]` blocks                                                                                                                                                                                                                                                                                                       | L2 shows it once more for a dotted name, `records.kinds`, in both TOML forms                                                                                                                                                                                     |
| 5   | A mistyped key under `[records]` or in one kind stops the start, naming file and line                                                                | **Half fits.** In one kind: yes, config refuses "a member its value does not name" (`kalfa/config/docs/reference/names-and-files.md`, law SH2) at a line. Directly under `[records]` (`kind = ...` beside `[[records.kinds]]`): no. A package's group leaves out every key no setting of it names, typo or not, by config's settled rule (`kalfa/config/GLOSSARY.md`, "Setting group"; `internal/check.ts`, `keep`). The joined `kalfa config`, https://github.com/kamp-us/tea-fabrika/issues/2081, is the reader that names such a key | L3 for the kind's half. The `[records]` half goes to 2081 (sure: changing it walks back config's glossary). A misspelled header, `[[records.kind]]`, leaves `kinds` unset, and since it is required the start stops with `missing`, naming the file with no line |
| 6   | The repo configuration moves to the new shape, same kinds and prompts, retro aside                                                                   | Old shape, eight `[[records]]` blocks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Moves all eight, retro too: its folder exists (`.kalfa/retro/2026-12-02-landing-pass.md`), and dropping it is 2273's. Patterns `summary = "where"`, runbooks and research `summary = "summary"`                                                                  |
| 7   | A record is every `.md` under the folder, subfolders too, except the top `README.md`                                                                 | Not built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Builds it (L5)                                                                                                                                                                                                                                                   |
| 8   | Summary rule: the named frontmatter value, else the body's first level-one heading; code-block `# ` is no heading; blank or missing gives none       | Not built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Builds it (L6, L7)                                                                                                                                                                                                                                               |
| 9   | No frontmatter is not an error                                                                                                                       | Not built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | L6, L7                                                                                                                                                                                                                                                           |
| 10  | Code reads nothing else from a body                                                                                                                  | n/a                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | L7                                                                                                                                                                                                                                                               |
| 11  | No frontmatter split or Markdown reader of Records' own; the new code never imports the old files                                                    | The old `Markdown.ts` and `Frontmatter.ts` serve today's checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | L12 (lint)                                                                                                                                                                                                                                                       |
| 12  | The folder is read through `FileSystem`, never git                                                                                                   | Today's checks read through `Tracked` (git)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | L5, L13 (Records' layer cannot need `Tracked`)                                                                                                                                                                                                                   |
| 13  | `Records.layer` needs only `FileSystem` and `Path`; a test Layer over a map of paths to text                                                         | Not built                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Builds it as `Records.layer(options)` (doubt 1); test Layer in `Records.files.test-support.ts` (L13)                                                                                                                                                             |
| 14  | A repo test lists every kind, and a few quests' summaries are their heading after two header lines; the PR says whether they read well               | Not built. Counted for this plan: 190 of 405 quests start with header lines (`Plancheck-Version: 3`, `Approved by ...`), and all 405 have a `# ` line                                                                                                                                                                                                                                                                                                                                                                                   | L14, with three named quests                                                                                                                                                                                                                                     |
| 15  | Spans only through `Effect.fn("records.kinds")` and `Effect.fn("records.list")`; no Telemetry import                                                 | n/a                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | L11, L12                                                                                                                                                                                                                                                         |
| 16  | New code imports only @kalfa/config and @kalfa/markdown; boundary rules allow markdown; no provider entry; no name, path or kind of our repo in code | `kalfa/records/boundary-rules.json` lists cli, config, diagnostics. The old `cli.ts` imports cli and diagnostics and keeps them                                                                                                                                                                                                                                                                                                                                                                                                         | Adds `kalfa-markdown` (L12, L15). No repo name: generator (a) uses our repo's kind names with random settings (L2, L6)                                                                                                                                           |

The ticket's line that today's checks keep working on their own copies is met: https://github.com/kamp-us/tea-fabrika/pull/3406
put them behind `kalfa records check` (`kalfa/records/src/cli.ts`), and this PR does not touch `cli.ts`,
`Runbooks.ts`, `MapSize.ts`, `Markdown.ts`, `Frontmatter.ts`, `Tracked.ts` or `Finding.ts`. Summaries are not written
here: the owner put that in 2272's pull request (decided 2026-12-06). Ticket https://github.com/kamp-us/tea-fabrika/issues/3438
is not touched.

## How others do it

- **MkDocs** takes a page's title from its `title` metadata, else the first level-one heading of the body, else the
  file name (https://www.mkdocs.org/user-guide/writing-your-docs/#meta-data, from memory, not fetched this session).
  That is our summary rule, minus the file name: a missing summary is a hole 2272 reports.
- **Astro content collections** name a folder and a glob (`glob({ pattern: "**/*.md", base })`) and read each entry's
  frontmatter against a schema (https://docs.astro.build/en/guides/content-collections/, from memory). A record kind is
  that: a folder, a pattern and, later (2269), a shape.
- **Hugo** treats a section's own `_index.md` as the section's page, not one of its entries
  (https://gohugo.io/content-management/sections/, from memory). Our top `README.md` is left out the same way.
- **Effect.** `FileSystem.glob` (effect 4.2.0, `src/FileSystem.ts`, read) walks a folder for a `PathFilter`, returns
  `/`-separated paths relative to `root`, answers `[]` for a missing root, skips names starting with `.` unless
  `dot: true`, and follows a link to a folder only through a literal segment. `FileSystem.make` derives `glob` from
  `readDirectoryEntries`, `stat` and `readLink`, so a memory file system gets it for free. No hand-written walk.
- **mdast.** `mdast-util-to-string` is the unified collective's way to turn a heading's children into its text; it is
  what `mdast-util-from-markdown` itself uses. `@kalfa/markdown` gives no title call on purpose
  (`kalfa/markdown/docs/reference/Markdown.md`, "The first level-one heading"); its how-to shows the root-children
  search this plan uses.
- **@kalfa/config** as built: a setting holds plain data, a list of tables is one setting, and a strict decode refuses
  an extra key inside a setting's value (`internal/check.ts`, `onExcessProperty: "error"`).

## Shape

All sketches; names are the protocol's and the glossary's.

```ts
// kalfa/records/src/Settings.ts (sketch): Records' one setting group, app `kalfa`, table `[records]`
const KindName = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u), // as fabrikalfa's AskerName
  Schema.makeFilter(
    (name: string) => name !== "check" || "`check` is the name of `kalfa records check`",
  ),
).pipe(Schema.brand("@kalfa/records/KindName"));

// A folder from the repo root, written with a trailing `/`: no leading `/`, no `./`, no empty, `.` or `..` part, no
// backslash, first part not starting with `~` or `$` and holding no `:`. Diagnostic.Place's path rule, plus the `/`.
const KindPath = Schema.String.check(Schema.makeFilter(isFolder)).pipe(
  Schema.brand("@kalfa/records/KindPath"),
);

const KindSetting = Schema.Struct({
  name: KindName,
  path: KindPath,
  prompt: Schema.Trimmed.check(Schema.isNonEmpty()),
  summary: Schema.optionalKey(Schema.Trimmed.check(Schema.isNonEmpty())), // the frontmatter value's name
});

export const kinds = Setting.make(
  "records.kinds",
  Schema.Array(KindSetting).check(
    Schema.makeFilter(distinctNames), // "Expected record kinds of different names"
    Schema.makeFilter(noFolderInsideAnother), // "Expected record kinds in different folders, none inside another"
  ),
).pipe(
  Setting.withDescription(
    "The repo's record kinds: each one's name, folder, prompt and the frontmatter value its summary comes from.",
  ),
  Setting.files(["repo"]),
  Setting.fileOnly, // no default: a repo that runs Records names its kinds
);

export const all = [kinds] as const;
export const group = SettingGroup.make("kalfa", ...all);
```

```ts
// kalfa/records/src/RecordKind.ts (sketch): the domain object, with the two rules it owns
export const Summary = Schema.Trimmed.check(Schema.isNonEmpty()).pipe(
  Schema.brand("@kalfa/records/Summary"),
);

export class RecordKind extends Schema.Class<RecordKind>("@kalfa/records/RecordKind")({
  name: KindName,
  path: KindPath,
  prompt: Schema.String,
  summary: Schema.Option(Schema.String), // none: the first level-one heading
}) {
  /** Which files under the folder are records: every `.md`, dot names too, at any depth, but the top `README.md`. */
  static readonly files = PathFilter.select(["**/*.md", "!README.md"], { dot: true });

  /** The record's summary from its whole text. Never fails: no frontmatter, bad frontmatter, a value that is not text,
   *  a blank one and no heading each give none. */
  summarize(text: string): Effect.Effect<Option.Option<Summary>>;
  //   some(field) -> Frontmatter.read(text, Schema.Struct({ [field]: Schema.optionalKey(Schema.Unknown) }))
  //                  then the value only if it is a string; NoFrontmatter and BadFrontmatter -> none
  //   none        -> Markdown.parse(Frontmatter.split(text).body).children
  //                  .find(part => part.type === "heading" && part.depth === 1), then toString(heading)
  //   both        -> Schema.decodeOption(Summary)(text.trim())
}
```

```ts
// kalfa/records/src/Records.ts (sketch)
export class Record extends Schema.Class<Record>("@kalfa/records/Record")({
  path: Schema.String, // from the repo root: the kind's folder, then the path under it
  summary: Schema.Option(Summary),
}) {}

export class UnknownKind extends Schema.TaggedError<
  UnknownKind,
  { readonly brand: unique symbol }
>()("UnknownKind", {
  name: Schema.String, // the name asked for, as typed
}) {}

export class Records extends Context.Service<
  Records,
  {
    readonly kinds: Effect.Effect<ReadonlyArray<RecordKind>>;
    readonly list: (kind: string) => Effect.Effect<ReadonlyArray<Record>, UnknownKind>;
  }
>()("@kalfa/records/Records") {
  static readonly layer: (options: {
    readonly version: string;
    readonly repo?: string;
  }) => Layer.Layer<Records, SettingGroup.SettingsError, FileSystem.FileSystem | Path.Path>;
  // = Layer.effect(Records, make(root)).pipe(Layer.provide(SettingGroup.layer(Settings.group, options)))
}
```

Calls I made, each the code's "how" under a note that already says what:

- **A record is in path order** (sure): code-unit order of the whole path, so two runs give the same list. `glob`'s
  own order is depth-first by name, which puts `a/b.md` before `a-c.md`; code-unit order puts `a-c.md` first.
- **A missing folder lists nothing** (85%): `list` answers `[]`, as `glob` does. The protocol gives `list` one error
  (1761), and 2272 reports `records/no-folder` itself. A folder path that names a file also answers `[]` (the build
  catches the `glob` root's read failure for `NotFound` and for a non-folder only).
- **Any other read fault is a defect** (80%): a file that cannot be read for permissions, mid-list. `list`'s type has
  room for `UnknownKind` only, and that is the protocol's choice. The read runs 16 at a time, as `Tracked.read` does.
- **A summary value must be text** (90%). `summary: 42`, a list or `null` gives none, not `"42"`. A field kind never
  falls back to the heading: the ticket says the value, or else (only when no value is named) the heading.
- **A heading's text is `mdast-util-to-string` of it, trimmed** (85%). `` # Plan: `kalfa records` `` reads `Plan: kalfa
  records`. Added to the catalog at 4.0.0, the version already in the lockfile.
- **A file named `x.MD` or `x.markdown` is not a record** (85%): the rule says `.md`. A folder named `x.md` is not a
  record, though the `.md` files inside it are: the filter gets a `!**/*.md/` rule (a trailing `/` matches folders
  only), and L5 shows it. If `glob` turns out to prune below an excluded folder, the build `stat`s each hit instead.
- **`kinds` is fixed for the layer's life** (sure): the setting is a restart setting, read once at the start.
- **Spans** (sure): `list` is `Effect.fn("records.list")`, annotated with `kalfa.records.kind` (the name asked for);
  `kinds` is the effect `Effect.fn("records.kinds")` returns, so each run makes its own span. No file text, prompt or
  summary goes in a span. `Frontmatter.read`'s own `markdown.frontmatter.read` span sits under `records.list`.
- **Kinds in settings order** (sure): the order a person wrote.

## One value traced through

`Records.list("research")` on the memory repo `{ ".kalfa/kalfa.toml": <the research kind above>,
".kalfa/research/a.md": "---\nsummary: Why A\n---\n# Heading A\n", ".kalfa/research/README.md": "# Research\n",
".kalfa/research/old/b.md": "# B, not read\n", ".kalfa/research/old/c.png": "..." }`:

1. `Records.layer({ version: "0.0.0", repo: "/repo" })` starts `Settings.group`: `/repo/.kalfa/kalfa.toml`, no
   `kalfa-version`, the whole file checked, `records.kinds` decoded to one `KindSetting`. It becomes one `RecordKind`
   with `summary: some("summary")`.
2. `list("research")` opens span `records.list`, finds the kind by exact name.
3. `fs.glob(RecordKind.files, { root: "/repo/.kalfa/research" })` gives `a.md`, `old/b.md` (not `README.md`, not
   `old/c.png`).
4. Each is read with `readFileString`. `a.md`: `Frontmatter.read(text, { summary?: unknown })` gives
   `{ summary: "Why A" }`, a string, trimmed, non-empty: `some("Why A")`. `old/b.md`: `NoFrontmatter`, so none, and the
   `# B` heading is never looked at, since this kind names a value.
5. Paths are the folder without its last `/` plus the relative path, sorted:
   `[{ path: ".kalfa/research/a.md", summary: some("Why A") }, { path: ".kalfa/research/old/b.md", summary: none }]`.

## Laws

Every test but L14 runs on the memory file system of `Records.files.test-support.ts` (one map of path to text, the
settings file included) and `ConfigProvider.fromUnknown({})`, so no host, no git and no environment. Generated inputs
use Effect Schemas through `it.effect.prop`, seeded, `runsFor({ fast: 50, full: 200 })`, as `Runbooks.test.ts` does.

| Law | Kind                                                                                            | What holds                                                                                                                                                                                                                                                                                                                                           | Inputs        | Plant (the wrong rule that turns it red)                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | type (`Records.types.test.ts`)                                                                  | `kinds` is `Effect<ReadonlyArray<RecordKind>>`, `list` is `(kind: string) => Effect<ReadonlyArray<Record>, UnknownKind>` with no services; `RecordKind.summary` and `Record.summary` are `Option`s                                                                                                                                                   | none: types   | `list`'s error widened to `UnknownKind \| PlatformError`                                                                                                                                                  |
| L2  | test                                                                                            | `kinds` gives each kind of the settings text, in its order, each field as written, `summary` some exactly when the kind names one; the `[[records.kinds]]` form and the inline `kinds = [{...}]` form give the same kinds                                                                                                                            | (a)           | Kinds sorted by name; or a kind named `patterns` given `summary = "where"` when its text names none                                                                                                       |
| L3  | test                                                                                            | A fault in the setting stops `Records.layer` with one `SettingsError`, reason `invalid`, place `.kalfa/kalfa.toml` with a line inside the faulty kind's block                                                                                                                                                                                        | (b)           | The kind schema built with `Schema.Record(Schema.String, Schema.Unknown)` rest keys, so `sumary` passes; or the `distinctNames`, `check` or folder rule dropped                                           |
| L4  | test                                                                                            | `records.kinds` in the user file stops with `scope`; `KALFA_RECORDS_KINDS` in the environment stops with `scope`; no `records.kinds` anywhere stops with `missing`                                                                                                                                                                                   | (c)           | `Setting.fileOnly` or `Setting.files(["repo"])` dropped; or a default of `[]`                                                                                                                             |
| L5  | test                                                                                            | `list` gives exactly the `.md` files under the folder at any depth, dot names too, without the top `README.md` and without anything of another type or a folder, in code-unit path order, each path the folder plus the relative path                                                                                                                | (d)           | A nested `README.md` dropped; or the top one kept; or `dot` left out, so `.draft.md` is lost; or `glob`'s order kept                                                                                      |
| L6  | test                                                                                            | For a kind that names a value: the summary is that value when it is non-blank text, trimmed; none for missing, blank, `null`, a number, a list, no frontmatter, unclosed frontmatter and bad YAML; never the heading                                                                                                                                 | (e), (a)      | Fall back to the heading when the value is missing; or `String(value)` for a number; or a blank value kept                                                                                                |
| L7  | test                                                                                            | For a kind that names none: the summary is the text of the body's first level-one heading among the root's children, ATX or setext, after any header lines; none when the only `# ` is in a fenced or indented code block, a block quote or a list item, or is a YAML comment inside the frontmatter, or when there is no heading; a `##` is not one | (f)           | A line scan for `^# ` over the whole file (takes a code block's line, and a frontmatter comment line); or `Markdown.parse(text)` on the whole file, not the body; or a search that goes into block quotes |
| L8  | test                                                                                            | `list(name)` for a name no kind has fails with `UnknownKind { name }`, exactly as typed, and with nothing else; names match by exact code units                                                                                                                                                                                                      | (g)           | A case-insensitive lookup, so `Patterns` lists `patterns`                                                                                                                                                 |
| L9  | test                                                                                            | `list` of a kind whose folder is missing, or whose path names a file, succeeds with `[]`                                                                                                                                                                                                                                                             | (h)           | `glob`'s `NotFound` not caught at the root, so the list dies                                                                                                                                              |
| L10 | test                                                                                            | A record whose file disappears between the walk and the read is left out, not a defect                                                                                                                                                                                                                                                               | (h)           | A `NotFound` on read turned into a defect                                                                                                                                                                 |
| L11 | test                                                                                            | Under an in-memory tracer, each run of `kinds` makes one `records.kinds` span, each `list` one `records.list` span with `kalfa.records.kind`, and no Records span holds file text                                                                                                                                                                    | (a)           | `Effect.fnUntraced` for `list`; or `kinds` computed once at the layer start with its span there                                                                                                           |
| L12 | lint (root `.oxlintrc.json`, override for `kalfa/records/src/{Records,RecordKind,Settings}.ts`) | The new files import no `./Markdown.ts`, `./Frontmatter.ts`, `./Tracked.ts`, `./Finding.ts`, no `@kalfa/*` but `@kalfa/config` and `@kalfa/markdown`, no `@kalfa/telemetry`, no `effect/process`                                                                                                                                                     | n/a           | `import { split } from "./Frontmatter.ts"` in `RecordKind.ts`                                                                                                                                             |
| L13 | type (`Records.types.test.ts`)                                                                  | `Records.layer(options)` needs exactly `FileSystem \| Path` and fails with `SettingsError` only                                                                                                                                                                                                                                                      | none: types   | The layer built with `Tracked.layer` merged in                                                                                                                                                            |
| L14 | test (`Records.repo.test.ts`, the root `repo` project, `pnpm check`)                            | On this repo, on Node: `kinds` gives the eight kinds; `list` of each succeeds with at least one record; the summaries of `2829-codehost-test-cleanups-PLAN.md`, `accumulating-spread-PLAN.md` and `ci-changed-PLAN.md` are their `# ` headings                                                                                                       | the real repo | The heading search stops at the body's first child                                                                                                                                                        |
| L15 | lint (`pnpm lint:boundaries`)                                                                   | `kalfa/records/boundary-rules.json` lists `kalfa-cli`, `kalfa-config`, `kalfa-diagnostics`, `kalfa-markdown`, `next-vitest`                                                                                                                                                                                                                          | n/a           | An import of `@kalfa/github` in `Records.ts`                                                                                                                                                              |

L14 asserts no summary for any other record: 23 guideline pages and 3 research files have none until 2272 writes them,
and 2272's own repo law takes over then. The build prints the 405 quest summaries' first ten and any quest without
one into the pull request body, which answers the protocol's second open question.

## Generators

- **(a) kinds:** 0 to 6 kinds with distinct names drawn from Records' test words plus this repo's eight kind names,
  folders `<word>/` or `<word>/<word>/` with none inside another, prompts of words that may hold a tab, a line break,
  `"` or a character outside the first plane, and a random half naming `summary = "<word>"`. Written in both TOML
  forms. A repo name with random settings is what keeps repo names out of the code.
- **(b) setting faults:** one kind with an extra key (`sumary`, `prompts`), a missing `name`, `path` or `prompt`, two
  kinds of one name, a kind named `check`, a name with a capital or a space, a folder written `./notes/`, `/notes/`,
  `notes`, `a/../b/`, `a\b/`, `~/notes/`, a folder inside another's, a blank prompt. Each is valid TOML and passes
  config's key filter (it sits inside `records.kinds`), so it reaches the kind schema.
- **(c) wrong source:** `records.kinds` in the user file; `KALFA_RECORDS_KINDS` set; a repo file with no `[records]`;
  a header misspelled `[[records.kind]]`.
- **(d) files under a folder:** `.md` files at depth 0 to 3, the top `README.md`, a nested `README.md`, a dot file
  `.draft.md`, files `x.MD`, `x.markdown`, `x.md.bak`, `x.txt`, a folder `y.md/` holding `z.md`, and a `.md` file in a
  sibling folder whose name starts with the kind's folder name (`notes-old/a.md` beside `notes/`). Each passes the
  settings start and reaches the file filter.
- **(e) field values:** for a kind naming `<field>`: a non-blank text with spaces around it, `""`, `"   "`, `null`, `42`,
  `[a, b]`, `{x: 1}`, the key missing with another key present, no frontmatter with a `# ` heading below, an opening
  fence with no closing one, YAML with a tab indent. Each passes the file filter and reaches the value rule.
- **(f) bodies:** a `# ` heading first; after two header lines; setext `Title\n===`; a heading with inline code,
  emphasis and a link; `# ` only inside a ` ``` ` fence, a `~~~` fence or a four-space indent; `> # quoted`;
  `- # in a list`; only `## Second`; empty `#`; a frontmatter holding a `# comment` line and no body heading; two `# `
  headings (the first wins). Each passes the file filter and reaches the heading rule.
- **(g) unknown names:** a word no kind has, a kind's name in capitals, a kind's name with one letter dropped, `""`, a
  kind's name with a trailing space. Each reaches the lookup.
- **(h) folders that are not there:** a kind whose folder is missing, one whose path names a file, and one record that
  the walk finds and the read does not (the memory file system drops it between the two calls).

## Files

| File                                              | Change                                                                                                                                                                                           | Product lines expected |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/records/src/Settings.ts`                   | New: `KindName`, `KindPath`, `KindSetting`, `kinds`, `all`, `group`                                                                                                                              | ~70                    |
| `kalfa/records/src/RecordKind.ts`                 | New: `Summary`, `RecordKind` with `files` and `summarize`                                                                                                                                        | ~60                    |
| `kalfa/records/src/Records.ts`                    | New: `Record`, `UnknownKind`, `Records` with `layer`                                                                                                                                             | ~75                    |
| `kalfa/records/package.json`                      | Exports `./Records`, `./RecordKind`, `./Settings`; dependencies `@kalfa/config`, `@kalfa/markdown`, `mdast-util-to-string`; description                                                          | ~8                     |
| `pnpm-workspace.yaml`, `pnpm-lock.yaml`           | `mdast-util-to-string: 4.0.0` in the catalog                                                                                                                                                     | ~1                     |
| `kalfa/records/boundary-rules.json`               | Adds `kalfa-markdown`                                                                                                                                                                            | ~1                     |
| `.oxlintrc.json`                                  | Override for the three new files (L12), repeating the root's base paths                                                                                                                          | ~25 config             |
| `.kalfa/kalfa.toml`                               | `[records]`, eight `[[records.kinds]]`, three `summary` keys; prompts unchanged                                                                                                                  | 0 (~10 changed)        |
| `kalfa/records/src/Records.files.test-support.ts` | New: memory file system over a map (`readFile`, `readFileString`, `stat`, `readDirectoryEntries`, `readLink`, `access`, through `FileSystem.make`), `recordsLayer(files)`, generators (a) to (h) | 0 (~150 test)          |
| `kalfa/records/src/Settings.test.ts`              | L2, L3, L4                                                                                                                                                                                       | 0 (~150 test)          |
| `kalfa/records/src/Records.test.ts`               | L5, L8, L9, L10, L11                                                                                                                                                                             | 0 (~180 test)          |
| `kalfa/records/src/RecordKind.test.ts`            | L6, L7                                                                                                                                                                                           | 0 (~140 test)          |
| `kalfa/records/src/Records.types.test.ts`         | L1, L13                                                                                                                                                                                          | 0 (~30 test)           |
| `kalfa/records/src/Records.repo.test.ts`          | L14                                                                                                                                                                                              | 0 (~45 test)           |
| `kalfa/records/README.md`, `GLOSSARY.md`          | The service and its setting; Summary's definition sharpened                                                                                                                                      | 0 (~40 prose)          |

## Size

1. **The setting.** `Settings.ts`, the `.kalfa/kalfa.toml` move, the memory file system, L2 to L4. Lands whole: no code
   reads the old `[[records]]` shape. About 1 agent hour.
2. **The service.** `RecordKind.ts`, `Records.ts`, the catalog entry, L1, L5 to L11, L13. About 2.5 agent hours.
3. **Fences and words.** The lint override, boundary rule, L12, L14, L15, README and glossary. About 1 agent hour.

One pull request, about 215 product lines.

## Words for `kalfa/records/GLOSSARY.md`

No new word. **Summary** is sharpened, since "first heading" was looser than the rule:

**Summary**:
A record's one line in its kind's list, so an agent can pick a record without opening it. It is the frontmatter value
its kind names, or, when the kind names none, the first level-one heading of its body.
_Avoid_: gist, title, description

## Where this plan and 2272's differ

- **`./notes/` as a folder.** 2272's generator (g) says a kind written `./notes/` passes the settings schema. Here it is
  refused at the start (doubt 3), so (g) keeps only its `\` file name case.
- **The layer's name and call.** 2272 sketches "Records' layer, built from the setting group at the repo root". Here it
  is `Records.layer({ version, repo })`; 2272's `cli.ts` passes `path.resolve()` and a version, the same gap its
  Findings name.
- **A folder that is a file.** 2272 checks `FileSystem.exists` before listing; a path that names a file exists, lists
  `[]` here, and so would print no `records/no-folder`. 2272's check should be `stat(...).type === "Directory"`.
- **Agreed as 2272 asks:** `list` answers `[]` for a missing folder; a kind named `check` stops the start;
  `UnknownKind` carries `name`; the group is exported (`Settings.group`, `Settings.all`) for 2081; kinds come in
  settings order. 2272 still sorts the records; that is harmless, since `list` already gives path order.

## Open questions

None for the owner. The three doubts at the top are code "how" calls under decided notes, for the lead.

## Findings

- **Two packages' oxlint configs run in no check.** `kalfa/telemetry/.oxlintrc.json` and `kalfa/ledger/.oxlintrc.json`
  are read only by each package's own `lint` script. `turbo.json` has no `lint` task, the root `lint:oxlint` passes
  `--disable-nested-config`, and `.github/workflows/check.yaml` runs only `lint-pr` and `lint-queue`, which call the
  root scripts. So their import bans (Telemetry's "the core does not load the memory adapter") are enforced by nothing.
  Read from the files, not proven with a planted import. This plan puts L12 in the root config for that reason.
- **The kind's folder rule copies `Diagnostic.Place`'s path rule.** Records' new code may not import
  `@kalfa/diagnostics`, so `isFolder` restates the rule in `kalfa/diagnostics/src/Diagnostic.ts` (`isRepoPath`). A
  shared repo-path schema would live best in a package both already reach.
- **`SettingGroup.jsonSchema` and custom filters.** `kinds`' two list rules are `Schema.makeFilter`s with no JSON Schema
  form; `jsonSchema` throws for "a setting whose schema has no exact JSON Schema form"
  (`kalfa/config/docs/reference/setting-group.md`). Nothing calls it for app `kalfa` today; 2081's joined config may.
  fabrikalfa's `askers` has the same filter shape.

## What this plan cannot tell us

- Whether `PathFilter`'s `!README.md` matches only the top file and `!**/*.md/` keeps descent below an excluded folder:
  read from the docs, not run. L5 shows both, and the fallbacks are named above.
- The exact line config names for an extra key inside the third `[[records.kinds]]` block: the key's own line or the
  block's header. L3 asserts only that it falls inside the block.
- Whether a `Effect.fn` span on a stored effect is made per run: L11 shows it.
- The MkDocs, Astro and Hugo references are from memory; no page was fetched for this plan.
