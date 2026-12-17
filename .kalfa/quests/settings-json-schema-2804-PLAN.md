# Plan: ci and secrets settings get an exact JSON Schema form (ticket 2804)

The kalfa packages (`kalfa/`), today's tooling: not `next/` and not the frozen `packages/`. Ticket:
https://github.com/kamp-us/tea-fabrika/issues/2804. One pull request, `Closes #2804`, three slices, in `kalfa/ci` and
`kalfa/secrets`. Git is out (see "Git is out").

```ts
// The whole idea. JSON Schema has no "each name once" for a list, so the file holds a table keyed by name. A table
// cannot hold a name twice (TOML refuses it), and the value the app reads stays today's list, so no reader changes.
const Table = Schema.Record(JobName, Schema.Struct({ counts: Schema.Boolean })).check(
  atLeastOneCounts,
);
export const Jobs = Table.pipe(
  Schema.decodeTo(JobList, SchemaTransformation.transform({ decode: toList, encode: toTable })),
);

// .demo/demo.toml                          what CI.layer gets, as today
// [ci.jobs]
// lint = { counts = true }          ->     [{ name: "lint", counts: true }, { name: "e2e", counts: false }]
// e2e = { counts = false }
SettingGroup.jsonSchema(SettingGroup.make("demo", ...Settings.all), "repo"); // written (today: throws)
```

## Doubts, read first

One call is under 80%, and four are lane calls the lead should see. Leans are taken so the build can start.

- **`ci.github.lookback` joins this pull request as slice 3, 75%.** The brief lists three files. A fourth bare filter
  sits in the same package: `kalfa/ci/src/github/Settings.ts:46` (at most 400 days). Probed: its group throws today.
  Without it, the ticket's "each package has a law that writes its group's JSON Schema" is not met for `@kalfa/ci`.
  The fix is one pattern, probed exact (below). The other way: its own ticket, and slice 3 drops out whole.
- **The file shape changes from a list to a table, 85%.** `ci.jobs` and `secrets.routes` become TOML tables keyed by
  name. This is the one exact form (see "Why a table"). Decision 1981 rules out the looser one: "the editor's JSON
  Schema takes exactly what the start takes". No file in the repo sets either setting, and no app joins either group
  (searched). A person who wrote the old list shape gets a clear refusal at start.
- **The lane grows by four small edits, 85% to 90%.** Each is needed, and each is named in the files table:
  1. `kalfa/secrets/src/Name.ts`, one annotation (90%). `SecretName`'s 256 cap makes any routes shape throw, because
     Effect writes a string `maxLength` as lossy (JSON Schema counts code points, JavaScript counts UTF-16 units). The
     name's pattern is ASCII only, so the two counts are equal and the cap is exact.
  2. `kalfa/secrets/src/Fetch.test-support.ts`, one line: it decodes routes "as the group decodes them", and the group
     now decodes a table.
  3. `ajv` as a dev dependency of `@kalfa/ci` (`catalog:`, 8.20.0, already in the catalog for libfabrika), with
     `pnpm-lock.yaml` (85%). Effect's own JSON Schema reader refuses `not` and `contains` (probed), so ci's read-back
     law needs a real 2020-12 validator.
  4. The two READMEs, where they show or describe the old shape.
- **Job order: a name that is a whole number comes first, 80%.** A table is a JavaScript object, and JavaScript puts
  keys like `"7"` before the others (ECMA-262's own-keys order). So `[ci.jobs] lint = ..., 7 = ...` reads back as
  `7`, then `lint`. Nothing reads meaning into the order (CI uses it only to compare an ask with its own record, and
  both come from the same decode). The README's "kept in the setting's order" is reworded. The other way, keeping the
  written order, cannot be done with a table.

## Git is out, 95%

- Git has no setting group. `kalfa/git/src/Settings.ts` exports a plain `Schema.Struct` the app passes to the layer;
  no `Setting.make`, no `all`. Nothing calls `SettingGroup.jsonSchema` or `JsonSchema.make` on it (searched; the one
  reader outside git is codehost's C2, which compares the four time fields).
- Git imports no kalfa package (`kalfa/AGENTS.md`, law K1), so it cannot join a config group without a new edge.
- Its last bare filter, "stale above remote plus two kill waits", compares three parsed lengths of time. JSON Schema
  2020-12 has no keyword that reads one field against another, so no form is exact. If git's settings ever join a
  group, that rule needs a new shape first (say, `stale` written as a margin). Ticket 2723 (closed) took git's
  duration text; this ticket takes nothing in git.

## Searched first

- The ticket (no comments) and the brief: model on `Setting.DurationText`, PRs
  https://github.com/kamp-us/tea-fabrika/pull/2728, https://github.com/kamp-us/tea-fabrika/pull/2795,
  https://github.com/kamp-us/tea-fabrika/pull/2933, https://github.com/kamp-us/tea-fabrika/pull/2803 (A4), plan
  `github-api-url-schema-PLAN.md`.
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "json schema",
  "jsonschema|loosen", "unique|distinct|makeFilter": decision 1981 (the rule above), `.kalfa/patterns/settings.md`
  (`next/` only), 1914 and 0034 (not about this). Glossaries: `kalfa/ci/GLOSSARY.md` (Job), `kalfa/secrets/GLOSSARY.md`
  (Route). No word changes.
- Code read on main (`b06ff82`, branch base): `kalfa/ci/src/{Settings,Settings.test,Settings.test-support,Fact,Build,
  CI,Slots}.ts`, `kalfa/ci/src/github/Settings.ts`, `kalfa/secrets/src/{Settings,Settings.test,Name,Fetch.test-support,
  internal/start}.ts`, `kalfa/git/src/Settings.ts`, `kalfa/config/src/{JsonSchema,SettingGroup,Declaration}.ts`,
  `src/internal/{check,schema}.ts`, `src/SettingGroup.text.test-support.ts` (`editorFor`),
  `kalfa/codehost/src/Settings.test.ts` (C1), the ci and secrets READMEs.
- Effect 4.1.3 with the repo's patch (`pnpm-lock.yaml`), read in the installed `src/Schema.ts` (`isUnique`,
  `isUniqueKey`, `isPattern`, `isMaxLength`, `decodeTo`) and `dist/internal/schema/fromJsonSchemaDocument.js`.
- Other lanes: https://github.com/kamp-us/tea-fabrika/pull/2940 touches only `CI*.ts` files and `.oxlintrc.json`;
  ticket 2950 works in git's test stand-in. No open pull request touches a file this plan changes (all checked).

## The ticket still applies (hand probe)

Run by hand from a scratch script against this tree and the installed Effect:

```
ci all / ci.jobs, repo and user        THROWS  (classes, slots, conflicts: ok)
ci.github.lookback, repo and user      THROWS  (workflow, branch-prefix, page-size: ok)
secrets all, repo and user             THROWS
git Settings and Limits, JsonSchema.make THROWS (no group to write)
```

The "Also" note holds too. At start today:

```
ci.jobs = [lint, lint]            -> "ci.jobs is not a valid value. Its schema names no rule."
ci.jobs with none that counts     -> "ci.jobs is not a valid value. Its schema names no rule."
secrets.routes with a name twice  -> "secrets.routes is not a valid value. Its schema names no rule."
```

Every other setting of these groups names its rule today (`ci.classes` twice: "Expected each class once.").

## How others do it

- **Keyed tables, where a name must be unique.** GitHub Actions writes `jobs` as a map keyed by job id; Docker Compose
  writes `services` as a map; Cargo writes `[dependencies]` as a table keyed by crate name. In each, "each name once"
  is the shape, not a check. TOML 1.0 says "defining a key multiple times is invalid", so the parser refuses a twin
  before any schema runs. (All from memory of their docs, not re-read this session.) Elm's `Dict` and Erlang's maps
  are the same idea in code: a keyed value cannot hold one key twice.
- **JSON Schema 2020-12.** `uniqueItems` compares whole items, so `{lint, counts: true}` and `{lint, counts: false}`
  pass it: there is no keyword for "unique by one field". `patternProperties` and `propertyNames` check a table's keys;
  `contains` says "at least one item"; `not` with `additionalProperties` says "not every value". (From memory of the
  2020-12 validation spec.)
- **Effect 4.1.3, read.** A filter's `toJsonSchema` annotation returns a fragment for an exact form, or
  `[fragment, true]` for a lossy one. `isUnique` writes `uniqueItems: true`. `isUniqueKey` (unique by one part) has
  no `toJsonSchema` at all: the makers found no form either. `isMaxLength` on a string returns
  `[{ maxLength }, true]`. `fromJsonSchemaDocument` throws on `not`, `contains`, `if` and a few more ("Effect has no
  equivalent constraint", `fromJsonSchemaDocument.js:695`).
- **Config's writer, read.** `kalfa/config/src/JsonSchema.ts:21` (`loose`) refuses a filter with no `toJsonSchema`, or
  one that answers with an array (lossy). An object answer passes, so a filter can lie: `toJsonSchema: () => ({
  uniqueItems: true })` passes the writer and writes a schema the start disagrees with. Probed: the editor takes
  `[{lint, true}, {lint, false}]`, the start refuses it. That is the looser form 1981 rules out.

## Why a table: the shapes, probed

| Shape for `ci.jobs`                                                 | `jsonSchema` | Editor (ajv 2020-12) agrees with the start                     | Verdict                |
| ------------------------------------------------------------------- | ------------ | -------------------------------------------------------------- | ---------------------- |
| Today: list, two bare filters                                       | throws       | n/a                                                            | the bug                |
| List, "counts" as `contains`, uniqueness kept bare                  | throws       | n/a                                                            | uniqueness has no form |
| List, uniqueness annotated `{ uniqueItems: true }`                  | written      | no: a name twice with two `counts` is taken by the editor only | refused by 1981        |
| Table keyed by name, `not` over `additionalProperties` for "counts" | written      | yes, every class probed                                        | **chosen**             |

For secrets the same table works: `propertyNames` (the name's pattern and `maxLength`) and `additionalProperties`
(store and item). Effect's own reader reads it, so secrets needs no ajv.

Value side, two ways, both probed:

- **The value the app reads stays today's list** (chosen). `Schema.decodeTo` turns the table into the list on
  decode and back on encode. The JSON Schema is written from the file side only (probed: written). `Values`,
  `CI.ts:293-303`, `Slots.ts`, `internal/start.ts:74` and every test that builds values do not change. The list side
  keeps its "each name once" check, so encoding a hand-built list with a twin is refused instead of quietly dropping
  one (probed).
- The value becomes the table too. Rejected: every reader and about 15 test files change, `CI.ts` must turn it back
  into a list for the recorded fact anyway, and a lookup like `routes[name]` finds `constructor` on a plain object.

## The shape

`kalfa/ci/src/Settings.ts` (a sketch; the probe ran this shape):

```ts
// "At least one job counts", as JSON Schema says it: not every job's counts is false. An empty table fails it too.
const atLeastOneCounts = Schema.makeFilter(
  (table: Readonly<Record<string, { readonly counts: boolean }>>) =>
    Object.values(table).some((job) => job.counts),
  {
    expected: "at least one job that counts",
    toJsonSchema: () => ({
      not: { additionalProperties: { properties: { counts: { const: false } } } },
    }),
  },
);

// The list the app reads: each name once. A table never breaks it; a list built by hand and encoded can.
const JobList = Schema.NonEmptyArray(Job).check(
  Schema.makeFilter(
    (jobs: ReadonlyArray<Job>) => new Set(jobs.map((job) => job.name)).size === jobs.length,
    { expected: "each job name once" },
  ),
);

/**
 * Schema for the jobs a build runs: a table from each job's name to whether it counts, at least one that counts. ...
 * The app reads it as a list, in the table's order (a name that is a whole number first, as JavaScript keeps keys).
 */
export const Jobs = Schema.Record(JobName, Schema.Struct({ counts: Schema.Boolean }))
  .check(atLeastOneCounts)
  .pipe(
    Schema.decodeTo(
      JobList,
      SchemaTransformation.transform({
        decode: (table) => Object.entries(table).map(([name, { counts }]) => ({ name, counts })),
        encode: (jobs) => Object.fromEntries(jobs.map((job) => [job.name, { counts: job.counts }])),
      }),
    ),
  )
  .annotate({
    title: "a table of jobs, at least one that counts",
    description:
      "Write each job as its name = { counts = true } or { counts = false }, under [ci.jobs].",
  });
```

The `decode` keys are typed as `string`; the build brands them through `JobName` (the table's key schema already
checked them) without a cast, or says why one is needed. `jobs`' setting description says "a table" in place of "each
as { name, counts }". `Values` does not change.

`kalfa/secrets/src/Settings.ts`, the same move:

```ts
const RouteList = Schema.Array(Route).check(
  Schema.makeFilter(
    (routes: ReadonlyArray<{ readonly name: string }>) =>
      new Set(routes.map((r) => r.name)).size === routes.length,
    { expected: "one route for each name" },
  ),
);

export const Routes = Schema.Record(
  Name.SecretName,
  Schema.Struct({ store: Name.StoreId, item: Schema.NonEmptyString }),
)
  .pipe(
    Schema.decodeTo(
      RouteList,
      SchemaTransformation.transform({
        decode: (table) =>
          Object.entries(table).map(([name, { store, item }]) => ({ name, store, item })),
        encode: (routes) =>
          Object.fromEntries(routes.map(({ name, store, item }) => [name, { store, item }])),
      }),
    ),
  )
  .annotate({
    title: "a table of routes, one for each secret name",
    description:
      'Write each route as "<name>" = { store = "<store id>", item = "<item>" }, under [secrets.routes].',
  });
```

`kalfa/secrets/src/Name.ts`, one change:

```ts
// The pattern takes ASCII only, where a code point is one UTF-16 unit, so JSON Schema's maxLength is exact here.
Schema.isMaxLength(256, { toJsonSchema: () => ({ maxLength: 256 }) }),
```

`kalfa/ci/src/github/Settings.ts`, slice 3 (a sketch; the probed pattern was built this way):

```ts
// Whole numbers from 1 to `limit`, no leading zero: the shorter ones by length, the ones of the limit's length digit
// by digit, as config's `upTo` (kalfa/config/src/internal/schema.ts:11) builds them from 0.
const upTo = (limit: number): string => ...;

// At most `limit` of one unit: below it with up to three places, the limit itself with only zero places, or a part of one.
const atMost = (limit: number) => String.raw`(?:0*${upTo(limit - 1)}(?:\.\d{1,3})?|0*${limit}(?:\.0{1,3})?|${PART})`;

// Each unit's limit comes from LONGEST_LOOKBACK: 400 days, 9600 hours, 576000 minutes, 34560000 seconds, and so on.
// Weeks are 57 and a seventh, so at three places 57.142. Any 15-digit count of nanos is under 12 days, so nanos
// need no bound.
const BOUND = new RegExp(`^(?:${[...unitBranches, weeksBranch, nanosBranch].join("|")})$`, "u");

export const Lookback = Setting.DurationText.check(Schema.isPattern(BOUND, { message: `Expected ${RULE}` }))
  .annotate({ title: "a length of time above zero, at most 400 days", description: ... })
  .pipe(Schema.brand("@kalfa/ci/github/Lookback"));
```

Probed: against today's rule (`DurationText` plus decode and compare), the pattern agreed on 176,868 texts, with every
unit and spelling, each unit's limit and its neighbors (`400 days`, `400.000 days`, `400.001 days`, `57.142 weeks`,
`57.143 weeks`, `34560000000000 micros` and one more), fractions, leading zeros and random amounts up to 1.3 times the
limit. Zero differences. Written: `DurationText`'s pattern and this one. The `Duration` and `Option` imports go if
nothing else uses them.

## One value traced: `ci.jobs` in the repo file

```toml
[ci.jobs]
lint = { counts = true }
e2e = { counts = false }
```

1. The editor reads the group's JSON Schema: `ci.jobs` is an object whose keys match `JobName`'s pattern, each value
   `{ counts: boolean }` and nothing else, and not every `counts` is `false`. The file passes.
2. At start, the TOML reader gives `{ lint: { counts: true }, e2e: { counts: false } }`. A second `lint =` line would
   stop here: reason `syntax`, "this is not valid TOML." (probed).
3. The table's checks pass. `decode` gives `[{ name: "lint", counts: true }, { name: "e2e", counts: false }]`; the
   list's "each name once" passes.
4. `CI.layer` gets it in `Values.jobs`, as today. `request` with no named jobs runs both, `lint` counting.
5. Had every `counts` been `false`: "ci.jobs is not a table of jobs, at least one that counts. Write each job as ..."
   (probed with the sketch's words). Today: "is not a valid value. Its schema names no rule."
6. Had the file kept the old list `jobs = [{ name = "lint", counts = true }]`: the same refusal, which names the
   table shape (probed).

## Generators

ci draws use `settingsTexture`, `settingsFrom`, `BAD_JOBS`, `JOB_FIRST` from `kalfa/ci/src/Settings.test-support.ts` and
`BuildHost.test-support.ts`; secrets draws use `nameTexture`, `acceptedNames`, `refusedNames`, `acceptedStoreIds`,
`refusedStoreIds` from `Secrets.test-support.ts`. Each class is built once per draw.

- **(a)** ci tables the setting takes: `settingsFrom(texture).jobs` written as a table (1 to 5 jobs, a 100-character
  name, at least one that counts), plus a job named `constructor` and one named as a whole number (`7`), so the key
  order and an inherited key are both reached in every run.
- **(b)** ci values that pass TOML and reach the schema, and are refused: an empty table, a table with none that
  counts, a name from `BAD_JOBS`, a job with an extra key, `counts` that is not true or false, and today's list shape.
- **(c)** a ci file that writes one job name twice, next to itself and far apart: refused by the TOML reader.
- **(d)** lookback texts: each of the 16 unit spellings, amounts 1, half the unit's limit, the limit, one below and
  one above, each with no places, `.0`, `.000`, `.001`, `.1`, `.14`, `.142`, `.143`, `.15`, `.5`, `.999` and with 0
  to 2 leading zeros; parts of one (`0.5`, `0.001`, `00.9`); and drawn amounts up to 1.3 times the limit with 0 to 3
  places. Almost all pass `DurationText`, so they reach the bound. The oracle is today's rule, moved into
  `kalfa/ci/src/github/Settings.test-support.ts` as `boundedRule`.
- **(e)** secrets tables the setting takes: the names of `acceptedNames` (with a 64-character part and a
  256-character name) to stores from `acceptedStoreIds`, plus a name that is a whole number (`7`) and the empty
  table.
- **(f)** secrets values that reach the schema and are refused: each of `refusedNames` as a key (a 65-character part,
  a 257-character name among them), each of `refusedStoreIds`, an empty item, a missing item, an extra key, and
  today's list shape.
- **(g)** lists with a name twice, built by hand on the value side (for ci and for secrets): next to itself, far
  apart, and with two different `counts` or stores.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                    | Kind | Inputs      | Plant (wrong product code that turns it red)                                                                                                                                                                      | File                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| A7 (edited): `toToml` writes `[ci.jobs]` as a table; each of (a) is read back in the table's order; each of (b) stops the start, reason `invalid`, naming `ci.jobs`; each of (c) stops it, reason `syntax`; the rest as today                                                                                                                                                                                          | test | (a) (b) (c) | as today, plus: decode in sorted name order: the whole-number job of (a) is not first and `lint` order breaks, red; leave the old list shape taken (a union with today's list): (b)'s list is taken, red          | kalfa/ci/src/Settings.test.ts                                          |
| A11, ci.jobs has an exact JSON Schema: for a group of `Settings.all`, `SettingGroup.jsonSchema` is written for both files, and ajv's 2020-12 validator, compiled from it, takes `{ ci: { jobs: v } }` exactly when `Schema.toCodecJson(jobs.schema)` decodes `v` with excess keys refused                                                                                                                              | test | (a) (b)     | drop `toJsonSchema` from `atLeastOneCounts`: throws, red; write it as `{ minProperties: 1 }`: ajv takes (b)'s none-that-counts table, red; key schema `Schema.String`: (b)'s bad name taken by both, so A7 is red | kalfa/ci/src/Settings.test.ts                                          |
| A12, the list side keeps "each name once": encoding each of (g) with `jobs.schema` fails, and encoding (a)'s list gives back its table                                                                                                                                                                                                                                                                                 | test | (a) (g)     | drop `JobList`'s filter: (g) encodes to a table with one name gone, red                                                                                                                                           | kalfa/ci/src/Settings.test.ts                                          |
| A13, every refusal names its rule: for each setting of `Settings.all` and `GitHubSettings.all`, a refused value from its class ((b), a lookback over 400 days from (d), and today's refused values for the others) stops the start with a fault that holds the setting's name and does not hold "Its schema names no rule."; `ci.jobs`' fault holds "a table of jobs", `ci.github.lookback`'s holds "at most 400 days" | test | (b) (d)     | drop `Jobs`' `.annotate`: "names no rule", red; keep `Lookback`'s inherited title: `401 days` says "is not a length of time above zero", red                                                                      | kalfa/ci/src/Settings.test.ts and kalfa/ci/src/github/Settings.test.ts |
| A14, lookback is one exact pattern: `Lookback` takes each of (d) exactly when `boundedRule` does; for a group of `GitHubSettings.all`, `jsonSchema` is written for both files, and the editor read back by Effect's reader (`editorFor`, patterns applied) agrees with the setting on (d)                                                                                                                              | test | (d)         | weeks' last branch `14[0-3]`: `57.143 weeks` taken, red; days' limit as `0*400(?:\.\d{1,3})?`: `400.001 days` taken, red; keep today's bare filter: throws, red; bound from 401 days: `400.5 days` taken, red     | kalfa/ci/src/github/Settings.test.ts                                   |
| B2 (unchanged): the github settings read back                                                                                                                                                                                                                                                                                                                                                                          | test | as today    | as today                                                                                                                                                                                                          | kalfa/ci/src/github/Settings.test.ts                                   |
| V1 (edited): routes are written as tables, read back in the table's order; refused names, store ids, an empty or missing item are refused as today; the "two routes for one name" cases move to V3                                                                                                                                                                                                                     | test | (e) (f)     | as today, minus the duplicate plant                                                                                                                                                                               | kalfa/secrets/src/Settings.test.ts                                     |
| V2, secrets.routes has an exact JSON Schema: for a group of `SecretsSettings.all`, `jsonSchema` is written for both files, and the editor read back by Effect's reader agrees with `Schema.toCodecJson(routes.schema)` on (e) and (f)                                                                                                                                                                                  | test | (e) (f)     | drop `Name.ts`'s `toJsonSchema` on the cap: throws, red; write it as `[{ maxLength: 256 }, true]` or `{}`: throws, or the editor takes (f)'s 257-character name, red; keep today's list: throws, red              | kalfa/secrets/src/Settings.test.ts                                     |
| V3, one route for each name, by shape and by name: encoding each of (g) fails; a file that writes one name twice stops the start, reason `syntax`; a file with each of (f) stops it, reason `invalid`, the fault holding "secrets.routes is not a table of routes" and not "Its schema names no rule."                                                                                                                 | test | (f) (g)     | drop `RouteList`'s filter: (g) encodes, red; drop `Routes`' `.annotate`: "names no rule", red                                                                                                                     | kalfa/secrets/src/Settings.test.ts                                     |

Lint, type or test: each law reads what a schema takes, writes or says, which no lint rule sees, so each is a test.
The value types do not change, and their readers hold that already: `CI.ts:293-303` calls `.some` and `.filter` on
`values.jobs`, and `internal/start.ts:74` calls `.find` on `routes`, so a value that turned into a table fails the
typecheck. No new type law.

A11 compiles with `new Ajv2020({ strict: false })` from `ajv/dist/2020`. A14 and V2 copy config's six-line `editorFor`
(`kalfa/config/src/SettingGroup.text.test-support.ts:704`), as A4 did. V3 needs a group start over a file held in
memory, as ci's `started` (`kalfa/ci/src/Settings.test-support.ts:214`); about 20 lines in a new
`kalfa/secrets/src/Settings.test-support.ts`.

Test support keeps the CI tests' models right without touching them: `settingsFrom` returns its jobs in the order a
table keeps them (`Object.values(Object.fromEntries(jobs.map((job) => [job.name, job])))`; names are distinct by
construction). So `CI.test-support.ts` and `Slots.test-support.ts`, which compare against `raw.jobs`, stay as they
are, and https://github.com/kamp-us/tea-fabrika/pull/2940 is not touched.

## Files

| File                                         | Product lines expected | What                                                                                                                                                                   |
| -------------------------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/ci/src/Settings.ts                     | about +25 net          | `atLeastOneCounts`, `JobList`, `Jobs` as a table decoded to the list, title and description; `jobs`' description; module doc                                           |
| kalfa/ci/src/Settings.test-support.ts        | 0 (about 30 test)      | `toToml` writes a table; `settingsFrom` in table order; (a) gains `constructor` and `7`; (b) gains the extra key, non-boolean `counts` and the old list; (c) split out |
| kalfa/ci/src/Settings.test.ts                | 0 (about 110 test)     | A7 edited, A11, A12, A13 for ci's group                                                                                                                                |
| kalfa/ci/package.json, pnpm-lock.yaml        | 0 (1 line, lockfile)   | `ajv: catalog:` in devDependencies                                                                                                                                     |
| kalfa/ci/README.md                           | 0 (about 6 prose)      | line 44's order sentence; the settings table's `ci.jobs` row; a TOML example                                                                                           |
| kalfa/ci/src/github/Settings.ts              | about +30, -10         | `upTo`, `atMost`, the unit limits from `LONGEST_LOOKBACK`, `BOUND`, `Lookback` as a pattern with title and description                                                 |
| kalfa/ci/src/github/Settings.test-support.ts | 0 (about 40 test)      | `boundedRule` (today's rule), class (d)                                                                                                                                |
| kalfa/ci/src/github/Settings.test.ts         | 0 (about 50 test)      | A13 for the github group, A14                                                                                                                                          |
| kalfa/secrets/src/Settings.ts                | about +20 net          | `RouteList`, `Routes` as a table decoded to the list, title and description                                                                                            |
| kalfa/secrets/src/Name.ts                    | +2                     | the cap's `toJsonSchema` and its comment                                                                                                                               |
| kalfa/secrets/src/Settings.test-support.ts   | 0 (about 25 test, new) | a group start over a file in memory; `toTable`                                                                                                                         |
| kalfa/secrets/src/Settings.test.ts           | 0 (about 90 test)      | V1 edited, V2, V3                                                                                                                                                      |
| kalfa/secrets/src/Fetch.test-support.ts      | 0 (1 test line)        | `settings` decodes the table made from its routes                                                                                                                      |
| kalfa/secrets/README.md                      | 0 (about 6 prose)      | the TOML example as `[secrets.routes."transport/turn-key"]`; line 71                                                                                                   |

Nothing in `kalfa/git`, `kalfa/config`, `CI*.ts` or `Slots*.ts`. No changeset (the repo has none).

## Size

1. **ci.jobs is a table.** `kalfa/ci/src/Settings.ts`, its test support and test, `package.json`, the lockfile, the
   README. Lands whole: about 25 product lines, 140 test lines, one agent hour. After it, `ci.all`'s group writes.
2. **secrets.routes is a table.** The five secrets files. Lands whole: about 22 product lines, 115 test lines, under
   an agent hour.
3. **ci.github.lookback is one pattern.** The three `kalfa/ci/src/github/Settings*` files and A13's github half. Lands
   whole: about 30 product lines, 90 test lines, one agent hour. Drops out whole if the lead moves it to its own
   ticket.

Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run <the Settings test files>`, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ci --filter=@kalfa/secrets` and, at the end, `--affected`
and `pnpm check` (codehost, github and every package that imports secrets are reached).

## New names

None for a glossary. "Table" is TOML's own word. `atLeastOneCounts`, `JobList`, `RouteList`, `upTo`, `atMost` and
`BOUND` are private; `boundedRule` is test support. The titles reuse the glossaries' Job and Route.

## What this cannot tell us

- A person's own user file that still writes the old list now stops the start, with a message that names the table.
  The repo holds no such file; machines outside it were not looked at.
- A setting given by an environment variable or a flag takes the encoded shape too, so a variable for `ci.jobs`
  now holds a table. Not probed; no law covers a variable for these two settings today.
- A11 proves ajv agrees with the start; A14 and V2 prove Effect's reader does. Other editors' validators were not
  run. The `not` form is plain 2020-12 and ajv is the common validator, but an editor that skips `not` would show
  the none-that-counts table as fine; the start still refuses it.
- The lookback probe compared 176,868 texts, not every text. A14 holds the edges by name.
- The table hides the written order of whole-number job names. Nothing reads meaning into it today; a reader that
  does later must say so.

## Open questions

None for the owner. For the lead, with leans taken: slice 3 in this PR (75%), the table shape (85%), the four lane
edits (85% to 90%), the job order rule (80%). Git is out (95%).

## Findings

1. **An empty list for a non-empty list setting says the wrong words.** `ci.classes = []` and today's `ci.jobs = []`
   stop the start with "is not a valid value. Expected a table with every key it needs." (probed). Effect reports an
   empty non-empty array as a missing key at index 0, and config's `rule` says every `MissingKey` as "a table with
   every key it needs" (`kalfa/config/src/internal/check.ts:213`). This plan gives `ci.jobs` a title, which hides it
   there; `ci.classes` and any other `NonEmptyArray` setting with no title keep the wrong words. A config fix, its own
   ticket.
2. **A filter can lie to config's writer.** `loose` (`kalfa/config/src/JsonSchema.ts:35`) trusts any object a
   `toJsonSchema` returns. A filter annotated `{ uniqueItems: true }` for "unique by name" passes and writes a looser
   schema (probed). Only a law like A11 catches it. Worth a note in `JsonSchema.ts`'s gotchas, or a check that
   compares against a validator, in config's own ticket.
