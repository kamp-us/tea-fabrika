Approved by the lead agent, builds ticket 2057, a start keeps only its own keys and the config command stays strict; body 0d69d58cff6d
Plancheck-Version: 3

# Plan: a package's start ignores keys other packages own (ticket 2057)

This is the kalfa packages, `kalfa/config` (`@kalfa/config`), new work. It is neither today's frozen version nor
`next/`. The ticket is https://github.com/kamp-us/tea-fabrika/issues/2057. Its rule is the decision of 2026-11-23 on
[Configuration's protocol](https://github.com/kamp-us/tea-fabrika/issues/1749#issuecomment-7109433317), which answers
https://github.com/kamp-us/tea-fabrika/issues/1923. Words: `kalfa/config/GLOSSARY.md`.

Every kalfa package keeps its settings in the one `.kalfa/kalfa.toml`. Today a package's start refuses every key its own
group does not name, so the second package with a key in that file stops the first one with `unknown`. After this pull
request a group's start, its edits, its disk set and remove, and its file follower read only the keys on the way to one
of the group's own settings, or inside one. Every other key is left out before the strict check runs, so every fault on
an own key stops the start as it does today. The `config` command, which joins every group of the app, keeps the strict
check: it is where a key no installed package owns is reported, with the "Did you mean" hint. One pull request, about 75
product lines, plus a README paragraph and glossary lines. Most of the work is in the tests: a new law file, and about a
dozen older laws that expected a start to refuse a key it now ignores.

```ts
// The whole idea, a sketch. Nothing here was type-checked.
// .kalfa/kalfa.toml, shared by two packages of the app "kalfa"
//
//   1  [github]
//   2  api-url = "https://api.github.com"
//   3  poll-intervl = "5 seconds"        # a typo of github.poll-interval
//   4  [secrets]
//   5  routes = { token = "op://vault/item" }

const github = SettingGroup.make("kalfa", apiUrl, pollInterval, redirects); // github.*
const secrets = SettingGroup.make("kalfa", routes); // secrets.routes

SettingGroup.layer(github, { version }); // today: fails "line 4: there is no setting secrets.routes."
// after: starts; secrets.* and github.poll-intervl are left out
SettingGroup.layer(secrets, { version }); // today: fails "line 1: there is no setting github.api-url."
// after: starts; github.* is left out

config("kalfa", [github, secrets], { version, repo }); // `kalfa config list`, unchanged:
// .kalfa/kalfa.toml, line 3: there is no setting github.poll-intervl. Did you mean github.poll-interval?
//   kalfa would not start with these settings.
```

## Calls under 80%, read these first

- **`SettingGroup.jsonSchema(group, file)` stays strict (75%).** The per-group editor schema keeps refusing a key the
  group does not name, as its README says. A file several packages share is checked in an editor by the command's
  `schema`, which joins every group, so the editor marks only a key no package owns. The doubt: a package that commits
  its own per-group schema for the shared file would see the other packages' keys marked in the editor. The other way
  (open tables in the per-group schema) would make that schema stop catching typos at all, and two per-group schemas
  for one file cannot both be the file's. X1 keeps its meaning: its oracle becomes the strict check, the one the
  command reads with. Settled by the lead's read; striking it means adding `additionalProperties: true` at every table
  level of the per-group schema and one more X1 class.
- **The command's `set` and `remove` stay strict (80%).** `kalfa config set` over the joined groups still refuses to
  edit a file that holds a key no package owns, as the edit's whole-text check (E7) does today. The command is the
  one reader that knows every key, so it says so before it writes. The cost: a typo elsewhere in the file blocks an
  unrelated `set` until it is fixed, with the line and the hint in the message.

## How others do it

- **git config** (read, not fetched this session; from git's documentation of `git config`): one file is shared by
  git and every tool that wants a key in it (git-lfs, editors, credential helpers). Each program reads the keys it
  knows and ignores the rest. Nothing checks for typos at a program's start. This is our model at a start.
- **Erlang/OTP application environment** (from the OTP design principles, not fetched): `sys.config` holds one list of
  `{App, [{Key, Value}]}` entries for every application of a release. Each application reads its own keys with
  `application:get_env/2`. A key no application reads is never refused. OTP checks nothing at start; tools check.
- **Python's `pyproject.toml`** (PEP 518, not fetched): every tool owns `[tool.<name>]` and ignores the other tools'
  tables. Some tools (Ruff) are strict inside their own table. That only works because each tool owns a whole table.
  Our groups do not: `join` (`kalfa/config/src/internal/cli/join.ts`) lets two groups share a table, and the quiet
  window `config.watch.debounce` sits in every group that has a live setting. So a start cannot be strict inside a
  table it shares, and it is strict only on the keys it owns, as the decision says.
- **Cargo** (not fetched): Cargo reads `Cargo.toml`, and a key it does not know is a warning ("unused manifest key"),
  never a stop. Our command reports such a key, and the start says nothing.
- **Elm**: no Elm answer. Elm programs read no configuration files; `elm.json` is one tool's own file.
- **Effect 4.1.3** (read in `node_modules/effect/dist/SchemaAST.d.ts`, `ParseOptions`): `onExcessProperty` is one
  switch for the whole decode, `"ignore"` by default. There is no annotation that sets it for one node in 4.1.3
  (`parseOptions` appears only in `MakeOptions` and `toStandardSchemaV1` in `Schema.d.ts`). Turning it to `"ignore"`
  would also stop refusing an extra member inside an own setting's value, and would lose the `scope` fault, which is
  found as an excess key today. So the plan removes the other keys from the value first, and keeps the decode strict.

## The shape

### What a check does with the other keys

`kalfa/config/src/internal/check.ts` gains one type and one field. A check reads a `Reader`: a group plus what it does
with a key none of its settings names. `Group` itself stays as it is, since the schema, the reference, the snapshot
and the Worker's layer read a group with no file and do not care.

```ts
// kalfa/config/src/internal/check.ts, a sketch
/** What a file's check does with a key no setting of the group names. */
export type Others = "ignore" | "refuse";

/** A group as a file's check reads it: its settings, and what it does with the keys around them. */
export interface Reader extends Group {
  /**
   * `ignore` for one package's group: another package may own the key, so it is left out before the check.
   * `refuse` for every group of the app joined, as the config command reads: no installed package owns the key,
   * so it fails `unknown`, with the nearest name.
   */
  readonly others: Others;
}

export const check = Effect.fnUntraced(function* (
  group: Reader,
  file: Setting.File,
  found: Loaded,
  names: Names,
  options: Options = {},
) {
  const own = group.settings.filter((s) => s.files.includes(file));
  const version = `${group.app}-version`;
  const whole = file === "repo" ? Rec.remove(found.document.value, version) : found.document.value;
  // Every setting of the group counts, whatever its file scope, so a key outside its scope still fails `scope`, and the
  // app's own minimum version still fails `scope` in the user file.
  const read =
    group.others === "ignore"
      ? keep(whole, [...group.settings.map((s) => segments(s.name)), [version]])
      : whole;
  const value = options.without === undefined ? read : drop(read, options.without);
  // ...the strict decode and `explain`, exactly as today
});
```

`others` is required, with no default, so a caller that forgets it does not compile (SH7).

### What a start keeps

`keep` goes in `kalfa/config/src/internal/document.ts`, beside `put`, `drop` and `at`. It is pure and reads only own
keys.

```ts
// kalfa/config/src/internal/document.ts, a sketch
/**
 * The keys of `value` that lie on one of `paths` or inside one: a table on the way to a path keeps only the keys
 * that go on toward one, and the value at a path comes whole. Every other key is left out. A plain value where a path
 * needs a table stays, so the check can say it is a table of settings, not a value.
 */
export const keep = (value: Document["value"], paths: ReadonlyArray<Path>): Document["value"] =>
  Rec.fromEntries(
    Rec.toEntries(value).flatMap(([key, below]) => {
      const rest = paths.filter((path) => path[0] === key).map((path) => path.slice(1));

      if (rest.length === 0) {
        return []; // no path goes through this key: another package's, or none's
      }

      if (rest.some((path) => path.length === 0)) {
        return [[key, below]]; // a setting's own key: its value whole, members and all
      }

      return [
        [key, Predicate.isObject(below) && !Array.isArray(below) ? keep(below, rest) : below],
      ];
    }),
  );
```

### Who reads with which

| Caller                                                       | Reader             | Why                                                     |
| ------------------------------------------------------------ | ------------------ | ------------------------------------------------------- |
| `SettingGroup.layer` (start and file follower)               | `others: "ignore"` | one package's group                                     |
| `SettingGroup.edit(...).set` and `.remove`                   | `others: "ignore"` | one package's group, on a shared file                   |
| `SettingGroup.set` and `SettingGroup.remove` on disk         | `others: "ignore"` | the same edit                                           |
| `config(app, groups)`: `get`, `list`, `set`, `remove`        | `others: "refuse"` | every group joined: the one reader that knows every key |
| `SettingGroup.jsonSchema`, `reference`, `layerFromSnapshots` | a plain `Group`    | no file is checked                                      |

The threading is by type only. `Setup.group` (`internal/read.ts`) becomes a `Reader`, so `readRepo`, `readUser` and the
follower (`internal/follow.ts`, which spreads the start's `Setup`) carry it with no new line. `load` and `start`
(`internal/start.ts`), `change.set` and `change.remove` (`internal/change.ts`) and `disk.set` and `disk.remove`
(`internal/disk.ts`) take a `Reader` where they take a `Group` today. `kalfa/config/src/Cli.ts` builds
`{ ...join(app, groups), others: "refuse" }` once and reads, sets and removes with it; `schema` and `reference` keep the
plain joined group. `kalfa/config/src/SettingGroup.ts` builds `{ app, settings: watched(group.settings), others: "ignore" }`
in `layer`, `edit`, `set` and `remove`.

### What stays a fault at a start

Each of these is on an own key, so `keep` keeps it and the strict decode, `explain` or `resolve` stops the start
exactly as today: a value the setting's schema refuses (in either file, even one a stronger source hides); a plain
value where an own table belongs; a member inside an own setting's value its schema refuses or does not name; an own
setting set in a file outside its scope; `<app>-version` in the user file; a repo minimum version that is not a version
or is newer than the app; a file that is not TOML; a required setting nothing sets; a variable or a flag for a file-only
setting. `unknown` can no longer come from a group's start, edit or follower; it comes from the command only.

### Doc comments, README and glossary

- `check.ts`'s header and `check`'s comment say what is left out. `SettingGroup.layer`'s, `edit`'s, `set`'s and
  `remove`'s comments say: "Reads only the group's own keys: a key no setting of the group names is left out, since
  another package of the app may own it. The config command, which joins every group, reports a key no group names."
- `kalfa/config/README.md`: under "Declare and load settings" nothing changes, since that section is the older `Load`
  module, which stays strict (see Findings). One new section, "One file, many packages", after "When a start is
  refused, and why", with the trace's file and its two answers. "The config command" gains one sentence: it is where a
  key no installed package owns is caught, so run `kalfa config list` after editing the file by hand. "The schema and
  the reference" gains one sentence: for a file several packages share, commit the command's `schema`.
- `kalfa/config/GLOSSARY.md`: **Setting group** gains "Its start reads only its own keys in a configuration file, and
  leaves out every other key, since another package of the app may own it." **Repo configuration** and **User
  configuration** gain "Every package of the app shares it." No new term (see New names).

## One value traced

The file at the top, as `.kalfa/kalfa.toml` in `/work`, with no user file, no flag and no variable.

1. `SettingGroup.layer(github, { version: "1.0.0", repo: "/work" })` calls `start` with
   `{ app: "kalfa", settings: [apiUrl, pollInterval, redirects], others: "ignore" }`. No setting is live, so no window.
2. `readRepo` loads the text. The document's value is
   `{ github: { "api-url": "https://api.github.com", "poll-intervl": "5 seconds" }, secrets: { routes: { token: "op://vault/item" } } }`.
   No `kalfa-version`, so `supported` passes.
3. `check` removes `kalfa-version` (none) and calls `keep` with the paths `[github, api-url]`, `[github, poll-interval]`,
   `[github, redirects]` and `[kalfa-version]`. `secrets`: no path starts with it, left out. `github`: three paths go
   on, none ends here, and the value is a table, so `keep` goes in: `api-url` ends a path and is kept whole;
   `poll-intervl` starts no path, left out. The result is `{ github: { "api-url": "https://api.github.com" } }`.
4. The strict decode of `Struct({ github: optionalKey(Struct({ "api-url", "poll-interval", "redirects" })) })` with
   `onExcessProperty: "error"` passes.
5. `readUser` finds no home file; the empty document passes the same way.
6. `settle` resolves each setting from the whole document, not the kept one: `apiUrl` from the file, origin
   `{ _tag: "file", file: ".kalfa/kalfa.toml", line: 2 }`; `pollInterval` and `redirects` from their defaults, since
   `Sources.file` looks up only `github.poll-interval`, which the file does not hold.
7. The layer starts. The typo on line 3 is in no message, no log and no span: the cost the decision accepts.
8. `kalfa config list` with `config("kalfa", [github, secrets], ...)` calls `load` with
   `{ ...join("kalfa", [github, secrets]), others: "refuse" }`. `check` does not call `keep`. The decode's first
   excess key is `github.poll-intervl`; `explain` finds no own setting at the path, none outside its scope, and
   `near` gives `github.poll-interval` (one edit). The command fails with reason `unknown`, the message
   `.kalfa/kalfa.toml, line 3: there is no setting github.poll-intervl. Did you mean github.poll-interval?\n  kalfa would not start with these settings.`,
   the place `{ _tag: "repo", path: ".kalfa/kalfa.toml", line: 3 }` once
   https://github.com/kamp-us/tea-fabrika/pull/2378 has landed (the `file` and `line` fields before it), and prints
   nothing.
9. `SettingGroup.set(secrets, routes, { token: "op://vault/other" }, "repo", { repo: "/work" })` reads the text, checks
   it with `others: "ignore"` (the `github` table is left out, the old `routes` too, by `without`), replaces only the
   inline table on line 5, and checks the answer: its data must equal the old data with `secrets.routes` changed, the
   `github` keys included, which they are. Lines 1 to 4 are as they were, byte for byte.

## What fact is lost if it is not recorded now

None. A start writes nothing, and every key it leaves out is still in the file, under git for the repo
configuration; the command reads the same file again whenever it runs. A count of the keys a start left out could be a
span attribute, but it is derived from the file and rebuilds from it, so it can wait.

## Is this a setting?

`others` is not a setting. It follows from who reads: one package's group cannot tell another package's key from a
typo, and the command that joins every group can. Letting a person turn a package's start strict brings back the bug
this ticket fixes, the day a second package adds a key.

## Generators

`SharedDraw`, an Effect Arbitrary in the new `kalfa/config/src/SettingGroup.shared.test-support.ts`, draws an app, two
groups A and B of that app with disjoint setting names (some tables shared), a file (`repo` or `user`), comment and
blank lines between keys, and values both groups' schemas accept. Each run builds a shared text holding A's keys, B's
keys and, by class, one fault. The classes:

- (a) B's top-level table that A has none of, written under its own header, as an inline table, and as an array of
  tables (`[[name]]`, as Records' `[[records]]`).
- (b) B's key in a table A also has keys in, before and after A's keys.
- (c) B's key two levels down, beside A's nested table (A has `x.y.z`, B has `x.y.w` and `x.v`).
- (d) B's setting named `constructor`, at the top level and inside a table A shares.
- (e) the quiet window `config.watch.debounce` set in the file, where B has a live setting and A has none.
- (f) A's value its schema refuses, in the user file, while the repo file sets the same setting well, so the read
  never decodes it.
- (g) a plain value where A's table belongs (A has `x.y`, the file has `x = 1`).
- (h) a member A's setting's value does not name (a fixed-field table value with one more key).
- (i) A's setting set in the file its scope leaves out.
- (j) `<app>-version` in the user file.
- (m) an edit of A's key whose table also holds B's keys.
- (n) a set of A's key that the file lacks, into a table that holds only B's keys.
- (o) a remove of A's last key from a table B's keys share.
- (p) a key one or two edits from one of B's names, in a table A shares, owned by no group.
- (q) a key owned by no group and more than two edits from every name.
- (r) while A runs with a live setting, B's key changes, is added and is removed in the shared file.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Kind (lint, type or test?) | Generator                                   | Plant                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Where                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SH1, two groups share one file: for each run, `SettingGroup.layer(A)` and `SettingGroup.layer(B)` each start on the shared text with the other's keys of classes (a) to (e) present, in the repo file and in the user file. Each group's values equal its values on the same text with the other group's lines replaced by blank lines, and its origins are equal too (same kind, file and line). No warning is logged. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | test                       | Effect Arbitrary: SharedDraw                | (a) `keep` only below the top level (top-level keys pass through): A refuses B's table, red; (b) keep a whole table once any path goes through it: A refuses B's key in the shared table, red; (c) `keep` goes one level only: A refuses `x.y.w`, red; (d) test a path with a plain object index (`tree[key] !== undefined`): `constructor` is kept and refused, red; (e) keep the window's path for every group, as `<app>-version` is kept: A with no live setting refuses `config.watch`, red                                    | kalfa/config/src/SettingGroup.shared.test.ts                                                                                                                                                                                                                                                                                                                                                                                            |
| SH2, an own fault still stops the start: for each run and each class (f) to (j), plus a required setting of A that nothing sets and a variable that names a file-only setting of A, the shared text with B's keys of (a) to (d) around the fault makes `SettingGroup.layer(A)` fail with exactly one `SettingsError` and no defect, whose reason, place (or file and line) and message equal those of the same fault on a text with B's lines blanked: (f) `invalid`, (g) `invalid` ("is a table of settings, not a value."), (h) `invalid`, (i) `scope`, (j) `scope`, `missing`, `scope`. B's start on the same text succeeds for (f) to (i), which touch only A's keys. 100 runs                                                                                                                                                                                                                                                         | test                       | Effect Arbitrary: SharedDraw                | (f) in `ignore` mode skip the strict decode and pass the kept value on: the hidden bad value starts, red; (g) `keep` drops a key on the way to a path whose value is not a table: the start uses A's default, red; (h) `keep` goes on into a setting's value and drops members no path names: the extra member passes, red; (i) build the paths from the settings of the file's scope only: the key is left out and A starts, red; (j) leave `<app>-version` out of the paths: the user file's version is dropped and A starts, red | kalfa/config/src/SettingGroup.shared.test.ts                                                                                                                                                                                                                                                                                                                                                                                            |
| SH3, a typo is caught by the command, not at a start: for each run, with one key of class (p) or (q) added to SH1's text, both layers start as in SH1, and `config(app, [A, B])` `list` fails with exactly one `unknown` error at the key's line, its message `<file>, line <n>: there is no setting <typed>.` followed by ` Did you mean <name>?` for (p), with `<name>` B's (or A's) nearest name of the file's scope, and nothing more for (q), ending `<app> would not start with these settings.`, and prints nothing. The same command on SH1's text with no such key succeeds. 100 runs                                                                                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: SharedDraw                | (p) build the command's reader with `others: "ignore"`: `list` succeeds, red; (q) drop the two-edit bound in `near`: a far key gets a hint, red                                                                                                                                                                                                                                                                                                                                                                                     | kalfa/config/src/SettingGroup.shared.test.ts                                                                                                                                                                                                                                                                                                                                                                                            |
| SH4, an edit keeps the others' bytes: for each run and each of A's settings, `SettingGroup.edit(A, text, file).set` of a new value and `.remove`, and `SettingGroup.set` and `SettingGroup.remove` on the in-memory disk, succeed on the shared text of classes (m) to (o). The new text with the lines that name the edited setting taken out (its key line, and a header the set added) equals the old text with the same taken out, byte for byte; B's start on the new text gives the values and origins it gave on the old. `config(app, [A, B])` `set` and `remove` of the same setting give the same text. 100 runs                                                                                                                                                                                                                                                                                                                 | test                       | Effect Arbitrary: SharedDraw                | (m) build `SettingGroup.edit`'s reader with `others: "refuse"`: the edit fails `unknown` on B's key, red; (n) pass the kept document to the format's insert, so the new key goes under a second header of its table: the answer is refused `edit`, red; (o) compute the expected data from the kept value: the table B shares is expected gone, and the remove fails `edit`, red                                                                                                                                                    | kalfa/config/src/SettingGroup.shared.test.ts                                                                                                                                                                                                                                                                                                                                                                                            |
| SH5, the follower ignores the others' keys: for each run, A runs with a live setting on the shared text; B's key is changed, added and removed in turn, class (r): no warning is logged, no `config.update` span is marked refused, A's live value publishes nothing new and `SettingGroup.snapshots(A)` gives no new item. Then A's live key changes in the same text, beside B's keys: the new value is published once. 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | test                       | Effect Arbitrary: SharedDraw                | (r) build the follower's `Setup` with `others: "refuse"` in `take` (`internal/follow.ts`): each of B's changes is refused with a warning, red                                                                                                                                                                                                                                                                                                                                                                                       | kalfa/config/src/SettingGroup.shared.test.ts                                                                                                                                                                                                                                                                                                                                                                                            |
| SH6 [secrets], a value under another key stays out: for each run, a generated secret is the value of one of B's keys and of one key no group owns (class (q)). Under a recording tracer and logger, the secret appears in raw, JSON-escaped or URL-encoded form in none of: A's values, origins and first snapshot, any span attribute or log line of A's start, and the command's failure (`error.message`, `String(error)`, `JSON.stringify(error)`, `Cause.pretty`, its spans and what it printed). 100 runs                                                                                                                                                                                                                                                                                                                                                                                                                            | test                       | Effect Arbitrary: SharedDraw                | (q) log each key a start leaves out with its value at debug: the secret shows, red; print the left-out value in the command's `unknown` message: red                                                                                                                                                                                                                                                                                                                                                                                | kalfa/config/src/SettingGroup.shared.test.ts                                                                                                                                                                                                                                                                                                                                                                                            |
| SH7, a reader must say what it does with the others: a `Reader` literal with no `others` does not compile, nor one with `others: "maybe"`; `check`, `load` and `change.set` given a plain `{ app, settings }` do not compile (`@ts-expect-error` on each); `expectTypeOf<Reader["others"]>().toEqualTypeOf<"ignore" \| "refuse">()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | type                       | type                                        | make `others` optional with `"ignore"` as the default: the `@ts-expect-error` lines compile, tsc red                                                                                                                                                                                                                                                                                                                                                                                                                                | kalfa/config/src/internal/check.types.test.ts                                                                                                                                                                                                                                                                                                                                                                                           |
| X1, changed: its oracle, `startAccepts` in the text test support, calls `check` with `others: "refuse"`, the reader the command and the editor schema share. The law's words become "the editor schema agrees with the strict check". Its classes and plants stay                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | test                       | pinned: X1's own TextDraw, unchanged        | (a) build `startAccepts`'s reader with `others: "ignore"`: the `unknown` documents are accepted by the check and refused by the editor, red                                                                                                                                                                                                                                                                                                                                                                                         | kalfa/config/src/SettingGroup.text.test.ts, kalfa/config/src/SettingGroup.text.test-support.ts                                                                                                                                                                                                                                                                                                                                          |
| O1, the laws that expected a start, an edit or the follower to refuse a key no setting of the group names are rewritten, each to a fault the start still raises or to the command. B3 and B15: the `unknown` fault leaves `RepoFault` and `UserFault`. B4 ("a mistyped key stops the start") is replaced by SH3, its message and "Did you mean" checks moved there. B8: the `unknown` and `mistyped` places now start, and their secrets are checked in the started values, as SH6 does. FO4, F11, V4, V14, V15, E7's `near` and `far` faults, S1's and RC8's `unknown` flows, SN2's change (h): each swaps its other-key fault for an own-key one (a value its schema refuses) or drops it where another class already covers that reason. R1's third case (`[net]\npotr = 4100`) becomes `[net]\nport = 0`, `invalid` at line 2. C2 stays as it is: it is the command's side. Every other law of `kalfa/config` stays green with no edit | test                       | pinned: each law's own generator, unchanged | (f) as in SH2; (p) as in SH3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | kalfa/config/src/SettingGroup.test.ts, kalfa/config/src/SettingGroup.fileOnly.test.ts, kalfa/config/src/SettingGroup.flags.test.ts, kalfa/config/src/SettingGroup.live.test.ts, kalfa/config/src/SettingGroup.edit.test.ts, kalfa/config/src/SettingGroup.edit.test-support.ts, kalfa/config/src/SettingGroup.record.test.ts, kalfa/config/src/SettingGroup.snapshot.test-support.ts, kalfa/config/src/SettingGroup.integration.test.ts |

No law is host-only. R1 in `kalfa/config/src/SettingGroup.integration.test.ts` writes a real temp folder; the laptop
refuses it by name, so it runs in CI. It stays the thin check that the in-memory disk matches a real one, and every
behavior here is proved on the in-memory disk (`kalfa/config/src/MemoryFiles.test-support.ts`) on every pull request.

## Files

| File                                                   | Owner | Product lines expected | Change                                                                                                                                      |
| ------------------------------------------------------ | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/config/src/internal/document.ts                  | build | 18                     | `keep`; the header comment names it                                                                                                         |
| kalfa/config/src/internal/check.ts                     | build | 20                     | `Others`, `Reader`; `check` takes a `Reader` and calls `keep` when `others` is `ignore`; header and comments                                |
| kalfa/config/src/internal/read.ts                      | build | 2                      | `Setup.group` is a `Reader`                                                                                                                 |
| kalfa/config/src/internal/start.ts                     | build | 3                      | `load` and `start` take a `Reader`                                                                                                          |
| kalfa/config/src/internal/change.ts                    | build | 3                      | `change`, `set` and `remove` take a `Reader`                                                                                                |
| kalfa/config/src/internal/disk.ts                      | build | 3                      | `set` and `remove` take a `Reader`                                                                                                          |
| kalfa/config/src/Cli.ts                                | build | 6                      | one reader with `others: "refuse"` for `get`, `list`, `set` and `remove`; the doc comment                                                   |
| kalfa/config/src/SettingGroup.ts                       | build | 20                     | `others: "ignore"` in `layer`, `edit`, `set` and `remove`; their doc comments                                                               |
| kalfa/config/README.md                                 | build | docs                   | the new section "One file, many packages", and one sentence each in "The config command" and "The schema and the reference"                 |
| kalfa/config/GLOSSARY.md                               | build | docs                   | Setting group, Repo configuration and User configuration each gain a sentence                                                               |
| kalfa/config/src/SettingGroup.shared.test.ts           | tests | tests                  | new: SH1 to SH6                                                                                                                             |
| kalfa/config/src/SettingGroup.shared.test-support.ts   | tests | tests                  | new: `SharedDraw`, the shared-text builder, the blanked twin, runners for two layers, an edit, the disk calls, the command and the follower |
| kalfa/config/src/internal/check.types.test.ts          | tests | tests                  | new: SH7                                                                                                                                    |
| kalfa/config/src/SettingGroup.text.test-support.ts     | tests | tests                  | X1: `startAccepts` reads with `others: "refuse"`                                                                                            |
| kalfa/config/src/SettingGroup.text.test.ts             | tests | tests                  | X1: the law's name and comment                                                                                                              |
| kalfa/config/src/SettingGroup.test.ts                  | tests | tests                  | O1: B3, B15, B4, B8                                                                                                                         |
| kalfa/config/src/SettingGroup.fileOnly.test.ts         | tests | tests                  | O1: FO4                                                                                                                                     |
| kalfa/config/src/SettingGroup.flags.test.ts            | tests | tests                  | O1: F11                                                                                                                                     |
| kalfa/config/src/SettingGroup.live.test.ts             | tests | tests                  | O1: V4, V14, V15                                                                                                                            |
| kalfa/config/src/SettingGroup.edit.test.ts             | tests | tests                  | O1: S1                                                                                                                                      |
| kalfa/config/src/SettingGroup.edit.test-support.ts     | tests | tests                  | O1: E7's faults and S1's `unknown` scene                                                                                                    |
| kalfa/config/src/SettingGroup.record.test.ts           | tests | tests                  | O1: RC8                                                                                                                                     |
| kalfa/config/src/SettingGroup.snapshot.test-support.ts | tests | tests                  | O1: SN2's change (h)                                                                                                                        |
| kalfa/config/src/SettingGroup.integration.test.ts      | tests | tests                  | O1: R1's third case                                                                                                                         |
| kalfa/config/src/MemoryFiles.test-support.ts           | tests | tests                  | no change expected: the shared laws use it as it is                                                                                         |
| kalfa/config/src/Cli.test-support.ts                   | tests | tests                  | no change expected: SH3 and SH4 run the command through its `run`                                                                           |

## Existing tools

- `keep` in `kalfa/config/src/internal/document.ts`: searched `effect/Record` (no pick by a set of paths), Effect
  4.1.3's `ParseOptions` and `Schema.d.ts` (`onExcessProperty` is one switch for the whole decode, with no per-node
  annotation), this package's `document.ts` (`put`, `drop` and `at` each take one path) and `internal/edit.ts`
  (`keepEnd` is about line ends), and npm's `lodash.pick` (picks whole paths, keeps no plain value on the way, and is
  a new dependency). None fits, so a small pure function beside `drop`.
- `Others` and `Reader` in `kalfa/config/src/internal/check.ts`: searched the package for a flag on `Group` or on the
  check's `Options`: `Options.without` and `Options.closing` are per call, and nothing says who reads. A field on
  `Group` itself would reach the schema, the reference, the snapshot and the Worker's layer, which read no file.
- The tests' draws reuse `Reach`, `declare` and `forms` from the existing test supports, and `MemoryFiles` for the
  disk, the watcher and the environment.

## Calls taken

- **Leave the other keys out, then check strictly (90%).** Turning `onExcessProperty` to `"ignore"` instead would stop
  refusing an extra member inside an own value and would lose the `scope` fault; Effect 4.1.3 has no per-node switch.
  `keep` holds what the decision lists as still a fault, and nothing else.
- **The paths are every setting of the group, whatever its scope, plus `<app>-version` (90%).** An own setting in the
  wrong file must still fail `scope`, and the version in the user file must too: both are keys the group knows.
- **The quiet window counts only for a group that has a live setting (85%).** `watched` adds it only then, so a group
  with no live setting leaves `config.watch.debounce` out like any other key. Before this change, that key stopped
  such a group's start with `unknown`, which was the same bug.
- **A `Reader` type, not a field on `Group` nor an option on each call (80%).** "Who reads" is a fact of the reader,
  and the type makes it impossible to forget. Five product files change one type name each; no call site grows an
  argument.
- **No new glossary term (85%).** The phrase "a key no installed package owns" says it in everyday words, and the
  reason stays `unknown`. A term like "unowned key" would be one more word for the same thing.
- **The tests step starts after https://github.com/kamp-us/tea-fabrika/pull/2378 merges (95%).** It is in the merge
  queue and rewrites `SettingsError`'s fields and many of the same test supports (see below).

## Overlap with https://github.com/kamp-us/tea-fabrika/pull/2378

Read from its diff on 2026-11-28; it had not merged when this plan was written. It replaces `SettingsError`'s `file`
and `line` with `place` (`Diagnostic.Place`) and splits `message` into `fault` and `closing`.

- `kalfa/config/src/internal/check.ts`: 2378 changes `version`, `explain`'s `stopped`, `refused` and `unfit`, and the
  imports. This plan changes `check` and adds `Others` and `Reader`, in different lines. A text merge, no conflict of
  meaning.
- `kalfa/config/src/internal/read.ts`: 2378 changes `holder`, `resolve`, `supported`, `readRepo` and `readUser`'s
  `load` calls. This plan changes only `Setup.group`'s type.
- `kalfa/config/src/internal/change.ts`, `disk.ts`, `follow.ts`, `Cli.ts`, `SettingGroup.ts`: 2378 changes how
  errors are made; this plan changes only parameter types and one reader value.
- Tests: 2378 edits `Cli.refusals.test*`, `Cli.test.ts`, `SettingGroup.disk.test-support.ts`,
  `SettingGroup.edit.test-support.ts`, `SettingGroup.fileOnly.test.ts` and others to read `place`. This plan's laws
  name the place (or the file and line before 2378), so they are written against whichever is on main when the tests
  step starts. That is why it starts after 2378 lands.

## Validation

- Tests step: `nice -n 15 pnpm exec vitest run kalfa/config/src/SettingGroup.shared.test.ts` shows SH1, SH3's
  start half, SH4 and SH5 red on the branch head (each refuses `unknown` today), SH2 and SH6 green today (they are the
  guards that the build keeps), and X1 and the O1 files by path, green before the product change where the rewrite
  is to an own fault. SH7 is judged by the compiler run the lead allows. R1 runs in CI.
- Build step: the same paths green; each plant run once and undone, each seen red.
- The lead runs `--changed origin/main` and one `pnpm typecheck`.

## Size

1. One pull request: 75 lines (`SettingGroup.ts` 20, `check.ts` 20, `document.ts` 18, `Cli.ts` 6, `start.ts` 3,
   `change.ts` 3, `disk.ts` 3, `read.ts` 2), plus a README section, three glossary sentences, three new test files and
   edits to eleven. It lands whole: the start and the command change together, or a typo is caught nowhere.

About 4 agent hours across tests, build and review, 75% sure. The doubt is the test rewrites of O1, spread over nine
files with their own draws. Basis: `.kalfa/quests/kalfa-config-refusals-PLAN.md`, about 100 product lines at $45 for 5
steps. This one has fewer product lines and more test churn, so the same price: Opus steps for tests, build and review,
plus one likely send-back of tests and build.

Estimate: 5 steps, $45

## New names

- `Others` and `Reader`, in `kalfa/config/src/internal/check.ts`: what a file's check does with a key no setting of
  its group names, and a group as a file's check reads it. Internal code names, not domain words.
- `keep`, in `kalfa/config/src/internal/document.ts`: the keys of a document on the way to, or inside, a set of paths.
  Internal.
- `SharedDraw`, `SettingGroup.shared.test.ts` and `check.types.test.ts`: test names.
- No new domain word. `kalfa/config/GLOSSARY.md` changes only by sentences added to Setting group, Repo configuration
  and User configuration.

## Records

- No decision record: the choice was made on
  https://github.com/kamp-us/tea-fabrika/issues/1749#issuecomment-7109433317, where the kalfa suite's protocol
  decisions live, and this pull request builds it. The code and the README hold it once built.
- On https://github.com/kamp-us/tea-fabrika/issues/1847 (moving the callers onto the new API), the lead notes that a
  group's start no longer refuses another package's key, so two groups can meet in one file.

## Findings

- **The repo's own `.kalfa/kalfa.toml` holds `[[records]]`, which no setting declares.** `git grep` finds no code that
  reads that file today besides `kalfa/config/src/App.ts`'s doc comment, and `kalfa/records/src` declares no
  `Setting`. Once `kalfa config` is mounted in the `kalfa` command, `list` over every installed group will report
  `records` as a key no package owns. Either Records declares its tables as a setting, or they move out of the shared
  file. Proof: `git grep -n "Setting.make" -- kalfa/records/src` is empty, and the file's first line is `[[records]]`.
  It belongs to https://github.com/kamp-us/tea-fabrika/issues/1847 or a ticket of its own.
- **The older `Load` and `Files` modules stay strict.** `kalfa/config/src/Files.ts`'s `validate` decodes each file
  with `onExcessProperty: "error"`, and a settings test of the `fabrika` app in `next/` reads that API. It is not
  `SettingGroup.layer`, and the `fabrika` app has a file of its own, so no other package shares it today. The README's
  first section ("A wrong value, unknown key or key outside its file scope fails with its location.") is about that
  module and stays true. If a second group ever shares a file through `Load`, it has this ticket's bug.

## What this cannot tell us

- How often a person mistypes a key in the shared file and never runs `kalfa config list`: the start says nothing
  then, by the decision's own cost.
- Whether two packages that share a table will clash in ways `join` does not refuse (one package's key is a plain
  value where another's table belongs): SH2's (g) shows the start stops on it, as today, but which package's message a
  person sees depends on which starts first.
- Whether the sources in "How others do it" read as I remember them: none was fetched in this session.

## Open questions

None.

Each call picks how the code does what the decision of 2026-11-23 says; the two under 80% are for the lead's read, not
the owner's.
