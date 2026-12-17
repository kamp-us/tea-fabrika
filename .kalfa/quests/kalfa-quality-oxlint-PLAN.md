Approved by the lead agent, builds ticket 2242 pull request 1, the lead named the plugin @kalfa/quality; body 909d2b98f625
Plancheck-Version: 3

# Plan: the Effect rules from `@kalfa/quality/oxlint` (ticket 2242)

This is new work in the kalfa packages, in `kalfa/quality`. It is neither today's frozen version nor `next/`, though the
second pull request renames disable comments in both, and changes two CI tools that live in `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2242, under
[Code quality's protocol](https://github.com/kamp-us/tea-fabrika/issues/1763) and
[the owner's answers on its own gaps](https://github.com/kamp-us/tea-fabrika/issues/1763#issuecomment-7084076309).
Words: `kalfa/quality/GLOSSARY.md` (Rule, Diagnostic) and Diagnostics' glossary (Code).

Eleven lint rules leave our own plugin (`oxlint-plugins/`, named `fabrika`) for a new entry point, `@kalfa/quality/oxlint`:
`effect-functions`, `no-cause-squash`, `no-context-tag`, `no-data-taggederror`, `no-effect-promise`,
`no-effect-run-outside-edge`, `no-hand-tag`, `no-promises`, `no-raw-try-catch`, `no-throw-in-effect-gen` and
`no-type-assertions`. Each keeps what it refuses. Its messages lose our paths and ticket numbers. The one path a rule
held (`no-hand-tag`'s log file) becomes a rule option that our settings fill. Our settings load the package by name,
and the 670 or so disable comments that name these rules move to the new name in one command the lead runs. Two pull
requests: the package first, then the switch.

```ts
// The whole idea, a sketch. Nothing here was type-checked.

// kalfa/quality/src/oxlint/index.ts: what any repo loads.
import type { Plugin } from "@oxlint/plugins";
const plugin: Plugin = {
  meta: { name: "@kalfa/quality" }, // the lead's answer, below; every code reads `@kalfa/quality(<rule>)`
  rules: { "effect-functions": effectFunctions, "no-promises": noPromises, /* ...the other nine */ },
};
export default plugin;

// .oxlintrc.json, ours
"jsPlugins": ["./oxlint-plugins/index.ts", "@kalfa/quality/oxlint", /* anti-slop, unchanged */],
"@kalfa/quality/no-hand-tag": ["error", { "allow": ["next/packages/libfabrika/src/ledger/Log.ts"] }],

// a line in next/, before and after
// oxlint-disable-next-line fabrika/no-promises -- edge: a Durable Object answers a Promise
// oxlint-disable-next-line @kalfa/quality/no-promises -- edge: a Durable Object answers a Promise
```

## The lead's answer: the plugin is named `@kalfa/quality`

The plan waited on this one question, and the lead answered it so the build can start. The plugin's `meta.name` is
`@kalfa/quality`, so a rule reads `@kalfa/quality/<rule>` in a config and a disable comment, and its code prints as
`@kalfa/quality(<rule>)`.

- **Why:** it matches the package that ships it, so a reader who sees the code knows what to install. It also leaves
  `kalfa/` free for other kalfa plugins later.
- **Cost:** 7 more characters than `fabrika/` on each of the about 670 disable lines.
- **Undo:** easy before release. A new name changes `index.ts`, law O13, and the rename command's target, and the
  second pull request's rename runs again. After the second pull request lands, a change is one more mechanical rename.
- No config alias can keep `fabrika/` names working instead (the review's tryout): `fabrika` is our own plugin's
  name, so the old names have to move either way.

Where it lands in this plan: `index.ts`'s `meta.name`; law O13, which pins it in the first pull request; law M1, which
reads it from the real oxlint in the second; the rename command's target; every config key, disable line and ledger
code in the second pull request; the package README's load section.

## Calls under 80%, read these first

- **Two pull requests, not one, 75% sure.** The first adds about 1,000 lines of rule code, nearly all copied. The
  second is the switch plus a mechanical rename across about 190 files. In one diff the rename hides the new code from
  the review. The review of this plan kept the split.

## Ticket 2369 landed first

https://github.com/kamp-us/tea-fabrika/issues/2369 landed on main in
https://github.com/kamp-us/tea-fabrika/pull/2381, before this plan's build. This branch has merged it. What it means
here:

- `oxlint-plugins/config-blocks.test.ts` now asks oxlint whether every import ban still holds for every tracked file.
  It reaches the new files in `kalfa/quality/src/oxlint/` with no edit, so it is a second guard on law O15: O15's
  block must repeat every ban of every earlier block that reaches its files (Q8 and the root), or that test is red.
- The kalfa product block is now `kalfa/*/src/**` (law K1 in that test), so the Effect rules this plan moves are on in
  `kalfa/quality/src/**`, including the new rule files themselves. The first finding of the earlier draft is fixed
  (Findings).
- M2 reads its on and off paths from the config as it is on main after #2369, not from the older block list.

## Main's root links, after pull request 2384

https://github.com/kamp-us/tea-fabrika/pull/2384 made `lint:reach` treat every `kalfa/*` package as a start and
dropped the root `package.json` links that no root code imports. Checked against this plan:

- **Pull request 1** adds no root line and needs none. `kalfa/quality` is a start, so it passes `lint:reach` with no
  user.
- **Pull request 2** still adds `"@kalfa/quality": "workspace:*"` to the root. 90% sure. The root `.oxlintrc.json`
  names `@kalfa/quality/oxlint` in `jsPlugins`, and oxlint resolves that name from the repo root through
  `node_modules/@kalfa/quality`. That is root-level code loading the package by name, which is the case #2384 keeps a
  link for. Without it, `pnpm lint` cannot load the config (M1's second plant). The doubt: a later cleanup that only
  greps imports may drop it, so the line's reason goes in the pull request body.

## How others do it

- **Elm:** elm-review rules ship as packages, each rule configured in the user's `ReviewConfig.elm`, and a file a rule
  must skip is named there, `Rule.ignoreErrorsForFiles [ "src/Log.elm" ]`, never in the rule. Read from memory; not
  fetched.
- **Erlang/OTP:** Elvis, Erlang's style reviewer, configures each rule in `elvis.config` with an options map, and a
  module a rule must skip goes in that rule's `ignore` option, such as `{elvis_style, no_debug_call, #{ignore =>
  [my_mod]}}`. Read from memory; not fetched. The ticket picks this shape: a path of ours is a rule option.
- **ESLint and typescript-eslint:** a plugin is a package. A package `@scope/eslint-plugin` names its rules
  `@scope/<rule>` (`@typescript-eslint/no-explicit-any`, `@stylistic/indent`), and `@scope/eslint-plugin-name` names
  them `@scope/name/<rule>`. A rule declares its options as JSON Schema in `meta.schema`, reads them from
  `context.options`, and is tested on its own with `RuleTester`. Read from memory; not fetched. Oxlint follows ESLint
  here, checked below.
- **Effect** keeps its lint rules in their own package, `@effect/eslint-plugin`, beside the library. Read from memory;
  not fetched.
- **Oxlint 1.90.0, as installed** (`pnpm-workspace.yaml` catalog: `oxlint` and `@oxlint/plugins` 1.90.0, Effect 4.1.3,
  vitest 5.0.5). Tried in a scratch folder, with a scratch package linked into `node_modules/@kalfa/quality` the way
  pnpm links a workspace package:
  1. A config entry `"jsPlugins": ["@kalfa/quality/oxlint"]` loads a `.ts` file through the package's `exports` and
     the link. Each of the names `@kalfa/quality`, `kalfa` and `kalfa-quality` works: the code prints as
     `@kalfa/quality(demo)`, and a disable comment naming `@kalfa/quality/demo` silences its line with no unused
     report.
  2. A rule with no `meta.schema` refuses any option and the whole run fails: "Rule ... does not accept options". With
     a schema, oxlint checks the options against it and fails the run on a bad one, before any file.
  3. `context.id` is the rule's full name as the config wrote it. A config alias (`{ "name": "q", "specifier": ... }`)
     makes it `q/demo`, and oxlint's `RuleTester` (`oxlint/plugins-dev`) makes it `rule-to-test/<rule>`.
  4. A disable comment that names a rule which no longer exists is reported as unused, and the line's fire comes back.
     So a stale `fabrika/no-promises` fails `pnpm lint` by itself.
- **Effect 4.1.3, as installed.** Every name the rules match exists: `Context.Service`, `Schema.TaggedError`,
  `Cause.findErrorOption`, `Exit.findErrorOption`, `Cause.findDefect`, `Effect.try`, `Effect.fail`, `Effect.die`,
  `Effect.catch`. `Context.Tag`, `Context.GenericTag` and `Effect.Service` do not exist in v4, which is why the rule
  bans them. `effect/Effect`'s `run*` exports are exactly the twelve run names `no-effect-run-outside-edge` lists, and
  `FiberSet`, `FiberMap` and `FiberHandle` each export the two runner makers. Schema's `*Promise` exports and Stream's
  `*AsyncIterable*` exports are exactly the ones `no-promises` lists.
- **This repo:** the protocol on issue 1763 settled what moves and how: neutral messages, our values as options, own
  tests, Effect v4, no kalfa import. `oxlint-plugins/no-sleep-on-test-clock.test.ts` and
  `oxlint-plugins/one-machine-per-file.test.ts` already test rules in process with `RuleTester` and generated code.
  `oxlint-plugins/inner-cause.ts` is the one rule of ours that reads an option, `allow`. A rename with a command takes
  the lead skill's mechanical branch (`.agents/skills/lead/SKILL.md`, "The mechanical branch").

## The shape

### Files and the entry point

```text
kalfa/quality/src/oxlint/
  index.ts                      the plugin: meta.name and the eleven rules
  internal/Syntax.ts            what the rules share: dotted, plainCall, isWritten, grouped, pathIn, imported,
                                effectNames, ancestors, banNames (copied from oxlint-plugins/match.ts)
  effect-functions.ts ... no-type-assertions.ts    one file per rule, named for its rule
  <rule>.test.ts                each rule's laws, in process through RuleTester
  Tester.test-support.ts        one RuleTester wired to vitest, and one firing line per rule for law O12
  index.test.ts                 the plugin's own laws: O12 (neutral messages) and O13 (its name and its rules)
```

`package.json` gains `"./oxlint": "./src/oxlint/index.ts"`, a description that names `/oxlint`, and `oxlint` and
`@oxlint/plugins` as optional peer dependencies and dev dependencies. That is the shape it gives Stryker already, and
decision 0048 asks it: a tool's package is a peer needed only by the entry point that uses it. The rule files import
`@oxlint/plugins` for types only and `effect` (a peer already) for `Array` and `Predicate`.

Each rule file is a copy of its file in `oxlint-plugins/`, with four kinds of edit and no other:

1. **Imports** come from `./internal/Syntax.ts`, never from `oxlint-plugins/match.ts`.
2. **Messages are neutral.** No `fabrika`, no ticket or issue number, no path of ours, no `FateWireCode`, no `Tier`
   or `P35`-style plan item, no "the owner reads". Each reason stays in words. A message that shows how to mark an
   exception builds the rule's name from `context.id`, so it stays right under any plugin name or alias.
3. **Comments are neutral**, as the vitest copy did: the top comment keeps what the rule refuses, what passes and what
   it misses, and loses ticket numbers, experiments and our folder names. Each exported rule gets the doc block that
   kalfa's `fabrika/jsdocs` block asks of `kalfa/*/src/**`.
4. **`no-hand-tag` reads its edge from an option** in place of its `EDGE` constant.

```ts
// A sketch of no-promises' message. Nothing here was type-checked.
const refuse = (node: Node, what: string) =>
  context.report({
    node,
    message: `${what}: this code is Effect all the way. Write it as an Effect, or mark the one line the platform demands with \`// oxlint-disable-next-line ${context.id} -- edge: <why>\`.`,
  });

// no-data-taggederror's reason, neutral: the repo's wire-code annotation goes.
("`class ... extends Data.TaggedError` is banned: an error is a `Schema.TaggedError`, so it is a schema that can be encoded, decoded and annotated. Fix: `class MyError extends Schema.TaggedError<MyError>()('MyError', { ...fields }) {}`.");

// effect-functions' message, rewritten. Today's "Keep recovery and recording flushes outside the failed span" is
// advice about how our own code flushes its records, not about what the rule refuses, so it goes.
('A named function\'s returned Effect gets its span from `Effect.fn("name")`, not from `Effect.withSpan` around the whole body. An `Effect.withSpan` on a step inside the body, and a `Stream.withSpan` that measures consumption, are fine.');
```

### What `no-promises` sees, and what it misses

`no-promises` matches Effect's Promise calls by how they are written, not by type. It sees four spellings:

- (h1) the module name as written: `Effect.promise(...)`, `Schema.decodePromise(...)`, `Stream.toAsyncIterable(...)`;
- (h2) a renamed named import: `import { Effect as E } from "effect"`, then `E.promise(...)`;
- (h3) a module namespace: `import * as E from "effect/Effect"`, then `E.promise(...)`;
- (h4) the member imported by its own name: `import { tryPromise } from "effect/Effect"`, then `tryPromise(...)`.

It misses a call two names deep, `import * as X from "effect"`, then `X.Effect.promise(...)`: the object of the call
is a member, not a name. Today's rule misses it too, and `pnpm lint:promise-types` (the typed half, which stays ours)
catches it in `next/`. The package README writes it down as a known miss. Widening the rule is a change of behavior,
which this move does not make.

### `no-hand-tag`'s option

```ts
// A sketch. Nothing here was type-checked.
export const noHandTag: CreateRule = {
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          // Files from where oxlint runs, as `pnpm lint` names them: no leading `./`, no absolute path.
          allow: { type: "array", items: { type: "string", pattern: "^(?!\\./|/)" } },
        },
        additionalProperties: false,
      },
    ],
  },
  create(context) {
    const [given] = context.options; // oxlint already checked it against meta.schema
    const allow: ReadonlyArray<string> = isAllow(given) ? given.allow : [];
    if (allow.includes(pathIn(context))) return {};
    // ...the copied visitors
  },
};
```

The schema is the guard. A bad option fails the whole run before any file is read, which the tryout showed, so no
option shape gets through quietly. The only option forms are: none (`"error"`), `["error"]`, `["error", {}]`,
`["error", { "allow": [] }]` and `["error", { "allow": [<paths>] }]`. Law O7 runs each, and the bad ones.

### Our side, in the second pull request

```jsonc
// .oxlintrc.json, a sketch
"jsPlugins": ["./oxlint-plugins/index.ts", "@kalfa/quality/oxlint", /* anti-slop, unchanged */],
"rules": { "@kalfa/quality/no-effect-promise": "error", /* ...every `fabrika/<moved>` key renamed in place */ },
// the next/** block, the only one whose files hold the log:
"@kalfa/quality/no-hand-tag": ["error", { "allow": ["next/packages/libfabrika/src/ledger/Log.ts"] }],
```

- **The root `package.json`** gains `"@kalfa/quality": "workspace:*"`, so the config's specifier resolves from the top
  of the repo. The root config loads the package by name, so this is a link #2384's rule keeps (its own section).
- **Our plugin** loses the eleven rules from `oxlint-plugins/index.ts`, their files, and their five test files. Their
  rule laws are the package's now. Their settings laws, which paths each rule is on in, move to one new file,
  `oxlint-plugins/quality-rules.test.ts`.
- **The shared plants test** (`oxlint-plugins/plants.test.ts`) drops the six `PLANTS` entries for moved rules. Its L1
  keeps `DATA_TAGGEDERROR`'s type lines under the new code, since L1 checks our settings in every folder, not the rule.
  Its `lint.ts` laws keep their two example rules under the new codes.
- **Every temp-folder copy of the config** (`plant.ts`, the tests that copy `.oxlintrc.json`, and `replay.ts`) links
  `node_modules/@kalfa/quality` to the real package, or the copied config no longer loads.
- **CI's change map and vitest's triggers** treat `kalfa/quality/src/oxlint/` as lint code, as they treat
  `oxlint-plugins/`: a change there changes what every lint-reading test sees.
- **Two CI tools learn that our plugin's rules moved** (next section).
- **The rename is the lead's mechanical branch.** One command rewrites `fabrika/<moved>` to `@kalfa/quality/<moved>`
  and `fabrika(<moved>)` to `@kalfa/quality(<moved>)`, for the eleven names only, over every tracked file. That reaches
  the disable comments, `.oxlintrc.json`'s keys and comments, `agents-ledger.json`'s 44 rows, the names in
  `edge-comment.ts`, `promise-types.ts` and `advice.ts`, the codes in tests, and the docs. It leaves
  `.kalfa/quests/*-PLAN.md` (records of what was planned then) and `*.fixture` files (bytes a test reads as they are):

```sh
# The declared command. NAMES is the eleven names joined with |.
NAMES='effect-functions|no-cause-squash|no-context-tag|no-data-taggederror|no-effect-promise|no-effect-run-outside-edge|no-hand-tag|no-promises|no-raw-try-catch|no-throw-in-effect-gen|no-type-assertions'
git grep -lzE "fabrika[/(]($NAMES)([^a-z-]|$)" -- . ':!.kalfa/quests' ':!*.fixture' \
  | xargs -0 perl -pi -e "s{fabrika([/(])($NAMES)(?![a-z-])}{\@kalfa/quality\$1\$2}g"
```

### The order of the second pull request, so lint is never red between steps

1. **Tests step, commit 1.** The package joins `jsPlugins`, the root depends on it, the lockfile follows, the
   temp-folder copies link it, `changes.mjs` and `vitest.config.ts` name its folder, and the two CI tools learn the
   move. It writes M1 to M12. Both plugins load side by side and no key names a package rule yet, so `pnpm lint`
   stays green; the M laws that expect `@kalfa/quality` codes are red, as a tests step's laws are. No file this commit
   adds or edits writes an old name as a literal: the laws build `fabrika(...)` from parts (`${OLD}(${rule})`), so the
   rename command does not touch them.
2. **Lead, the mechanical branch.** The lead runs the command above as one commit, then checks it as the branch says:
   the same command on the pull request's base gives the same per-file changes (the commit's diff and the base run's
   diff, compared without line numbers); `git grep -nE "fabrika[/(]($NAMES)([^a-z-]|$)" -- . ':!.kalfa/quests' ':!*.fixture'`
   prints nothing; `pnpm lint` is green. Our plugin still holds the eleven, unused, which oxlint allows. M1 to M3 and
   M5 to M12 go green; M4 is still red.
3. **Tests step, commit 2.** It deletes the eleven rules and the five old test files from `oxlint-plugins/`, drops the
   six `PLANTS` entries and trims `oxlint-plugins/README.md`. These are exam paths, so the tests step owns them, and
   they can only go once no key names them. M4 goes green.
4. **Build.** `replay.ts`, `AGENTS.md`'s trigger row and `next/AGENTS.md` if the command left any line to reword.
5. **Review**, then the lead lands it.

### Two CI tools that key on a rule's full code

Both are in `next/apps/fabrika/src/exam/`, an exam path, so the tests step owns them. They stay where they are: they
are this repo's CI, and no client of libfabrika would write them.

- **The ratchet** (`ratchet.ts`) refuses a ledger row the head holds beyond the base, keyed by file, rule and code.
  Renaming 44 rows from `fabrika(no-promises)` to `@kalfa/quality(no-promises)` reads as 44 added rows, and CI fails.
  The ratchet already treats a file git renamed as the same row. It now also reads a base row's rule through a
  one-entry map of moved plugins, `fabrika` to `@kalfa/quality`. Only that pair is one plugin. Any other pair stays
  two rules: `jest(no-hooks)` and `vitest(no-hooks)` both exist, and `next-ledger.json` holds 12 `vitest(no-hooks)`
  rows, so a key on the rule name alone would let a swap to `jest(no-hooks)` through. The map is safe because the two
  plugins share no rule name (M4), so a `fabrika` rule that stays reads as a name no row uses.
- **The edge ask** (`edges.ts`) asks the owner about each edge comment the head has that the base lacks, keyed by
  path, rules as written and reason. The rename rewrites 417 edge comments under `next/`, so each would ask once. It now
  reads each rule a comment names through the same one-entry map before it checks the edge set and builds the key.
  A moved edge asks nothing; a new one asks as before; an edge under a third plugin's `x/no-promises` is no edge, as
  today.

```ts
// A sketch, for both files. Nothing here was type-checked.
/** Our plugin's rules that moved: an old code or name reads as the new one. #2245 drops it once no base holds one. */
const MOVED: ReadonlyMap<string, string> = new Map([["fabrika", "@kalfa/quality"]]);

// ratchet.ts: `fabrika(no-promises)` reads as `@kalfa/quality(no-promises)`.
const current = (code: string) => {
  const at = code.indexOf("(");
  const plugin = code.slice(0, at);
  return at > 0 && MOVED.has(plugin) ? `${MOVED.get(plugin)}${code.slice(at)}` : code;
};
Arr.map(entries, (row) =>
  JSON.stringify([renames.get(row.file) ?? row.file, current(row.rule), row.code]),
);

// edges.ts: `fabrika/no-promises` reads as `@kalfa/quality/no-promises`.
const EDGE_RULES: ReadonlySet<string> = new Set([
  "@kalfa/quality/no-promises",
  "@kalfa/quality/no-effect-run-outside-edge",
]);
const current = (rule: string) => {
  /* the same, split at the last "/" */
};
// edgesIn keeps `rules` as written for the ask's text, and adds `names: Arr.map(rules, current)` for the set check
const matchKey = (edge: Edge) => JSON.stringify([edge.path, edge.names, edge.reason]);
```

Is the map a setting? No: it is a fact of this repo's history, true for every run, and a value nobody would set
another way. It holds one entry; #2243 to #2245 move more rules from the same plugin to the same package and need no
new entry. #2245, the last move, deletes it once main's ledgers and edges hold no old name.

### What stays

- **None of the eleven stays ours.** Each was read past its top comment. Only two held anything of ours: `no-hand-tag`
  its `EDGE` path, which becomes the option, and `no-promises` its message's "next/ is Effect all the way", which
  becomes "this code is Effect all the way". The rest held our paths, ticket numbers, plan items and one piece of our
  own practice (`effect-functions`' flush advice) in messages only. 90% sure.
- **`oxlint-plugins/match.ts`** stays whole: the fifteen rules that stay, and the 26 that move later, still import it.
- **`edge-comment` stays ours** until #2244 moves it. Here the rename gives it the two new names.
- **Spans: none.** Oxlint calls a rule's `create` and its visitors as plain functions. No rule runs an Effect, so there
  is no step to trace, and no law is written for it.

## One value traced

A line `await p;` in `next/packages/libfabrika/src/runtime/Execution.ts`, under
`// oxlint-disable-next-line @kalfa/quality/no-promises -- edge: a Durable Object answers a Promise`, after the second
pull request.

1. `pnpm lint` runs `oxlint-plugins/lint.ts`, which runs oxlint with `.oxlintrc.json`. Its `jsPlugins` names
   `@kalfa/quality/oxlint`. Oxlint resolves it from the top of the repo: `node_modules/@kalfa/quality` is pnpm's link to
   `kalfa/quality`, whose `exports["./oxlint"]` is `src/oxlint/index.ts`. Node strips its types, since the real path is
   not under `node_modules`.
2. The plugin's `meta.name` is `@kalfa/quality`, so its rules are `@kalfa/quality/<rule>`. The `next/**` block turns
   `@kalfa/quality/no-promises` on.
3. The rule's `AwaitExpression` visitor reports the line. Its message ends with the disable line, built from
   `context.id`: `// oxlint-disable-next-line @kalfa/quality/no-promises -- edge: <why>`.
4. The disable comment names that rule, so oxlint drops the fire and counts the comment as used. `fabrika/edge-comment`
   finds `@kalfa/quality/no-promises` in its edge set, and the reason starts `edge: `, so it passes.
5. In CI, `edges.ts` reads the file at the base and at the head. The base's comment names `fabrika/no-promises`, which
   the map reads as `@kalfa/quality/no-promises`; the head's names that already. Both key as
   `[path, ["@kalfa/quality/no-promises"], "a Durable Object answers a Promise"]`. They match, so nothing asks.
6. A line in `.agents/` with no edge comment fires as `@kalfa/quality(no-promises)`. `lint.ts` finds the ledger row the
   rename rewrote to that code and waives it. The ratchet reads the base row's `fabrika(no-promises)` through the map,
   so both rows key as `[file, "@kalfa/quality(no-promises)", code]`, and the list did not grow.

## Generators

- (a) Effect reached under another spelling: a renamed named import (`import { Effect as E } from "effect"`), a module
  namespace (`import * as E from "effect/Effect"`), the barrel as a namespace (`import * as X from "effect"`, then
  `X.Cause.squash`), and a member imported by its own name (`import { squash } from "effect/Cause"`). Each rule's law
  draws only the spellings that rule resolves today.
- (b) a look-alike that must pass: the same member on a local or another module (`const Cause = { squash }`,
  `other.promise()`, `Other.TaggedError("B")`), and `.catch` called on a name imported from Effect.
- (c) a firing form nested deeper: a `throw` inside an `if`, inside a nested arrow, inside the Effect body, at depth 0 to 4.
- (d) a file the `allow` option lists, which passes.
- (e) a file that reaches the `allow` check and is not listed: it holds a hand-written `_tag`, so it passes every
  earlier check, and it ends like a listed file but sits in another folder (`other/ledger/Log.ts`).
- (f) an option the schema refuses: `allow` that is not a list, an item that is not a string, an item starting with
  `./` or `/`, and an unknown key (`alow`).
- (g) every run name the installed Effect exports: each `run*` export of `effect/Effect`, read at test time, and
  `runtimePromise` and `makeRuntimePromise` of `FiberSet`, `FiberMap` and `FiberHandle`, as a bare call, a member call
  and a runtime's method.
- (h) every Promise call the installed Effect exports: `Effect.promise`, `Effect.tryPromise`, each `*Promise` export of
  `Schema` and each `*AsyncIterable*` export of `Stream`, read at test time, under each of the four spellings `no-promises`
  sees, (h1) to (h4) in the shape above, and never two names deep.
- (i) one firing line of each of the eleven rules, read for its message.
- (j) ledger rows at the base and the head that differ only in `fabrika` becoming `@kalfa/quality`.
- (k) a head ledger row whose rule or code the base lacks. It passes the map step, so it reaches the count, the
  ratchet's one guard.
- (n) ledger rows at the base and the head that differ only in a third plugin (`vitest(no-hooks)` becoming
  `jest(no-hooks)`, or `fabrika(x)` becoming `eslint(x)`). It passes the map step untouched and reaches the count.
- (l) edge comments at the base and the head that differ only in `fabrika` becoming `@kalfa/quality`.
- (m) a head edge comment, under the new name, whose file or reason the base lacks.
- (o) a head edge comment under `@kalfa/quality/no-promises` whose base comment, same file and reason, named a third
  plugin (`other/no-promises`).

## Laws

Laws O1 to O13 and O15 are the first pull request's, M1 to M12 the second's. Each generated law runs 100 cases in
memory on every pull request. Each rule law runs in process through `RuleTester` with neutral file names (`src/a.ts`),
the rule's cases copied from today's tests and from `plants.test.ts`, never the repo's config.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Kind (lint, type or test?) | Generator                                                                                                              | Plant                                                                                                                                                                                                                                                                                                                           | Where                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| O1, `effect-functions` refuses a span wrapper returned by a named function (a direct `Effect.withSpan(...)`, one inside a `.pipe(...)` at any place, a curried one) and passes an inner span, a consumed `Stream.withSpan`, `Effect.fn` and unnamed callbacks, for each (a) spelling it resolves. 100 runs                                                                                                                                                              | test                       | fc.record: the wrapper form, its place in the pipe and an (a) spelling                                                 | (a) match the written name `Effect` only: the renamed import passes, red; read only the pipe's last argument: a span first in the pipe passes, red                                                                                                                                                                              | kalfa/quality/src/oxlint/effect-functions.test.ts           |
| O2, `no-cause-squash` reports exactly Effect's `squash`, through every (a) spelling and use form (a call, a reference, `?.`, a string-literal member, a destructured pattern, a named import), and never a (b) look-alike, a comment, a string or a type position. The copied law 2. 100 runs                                                                                                                                                                           | test                       | fc.record: an (a) spelling or a (b) look-alike, and a use form                                                         | (b) resolve `Cause` by name, not by scope: a local `Cause` fires, red; drop the import-declaration visitor: `import { squash } from "effect/Cause"` passes, red                                                                                                                                                                 | kalfa/quality/src/oxlint/no-cause-squash.test.ts            |
| O3, `no-context-tag` and `no-data-taggederror` refuse their forms in value and type positions, and pass `Context.Service`, a (b) look-alike, a comment and a string                                                                                                                                                                                                                                                                                                     | test                       | pinned: the two rules' lines in plants.test.ts and their type forms, copied                                            | stop visiting `TSQualifiedName` in `banNames`: the type lines pass, red; drop the `isWritten` check: the planted `Data.TaggedError = f` fires, red                                                                                                                                                                              | kalfa/quality/src/oxlint/no-context-tag.test.ts             |
| O4, `no-effect-promise` refuses `Effect.promise` and every `Effect.tryPromise` that is not one plain object literal: an arrow, a name, a parenthesized object, no argument, two arguments                                                                                                                                                                                                                                                                               | test                       | pinned: each call shape once                                                                                           | drop the `grouped` check: `Effect.tryPromise(({ try: f, catch: g }))` passes, red; take two arguments when the first is an object: red                                                                                                                                                                                          | kalfa/quality/src/oxlint/no-effect-promise.test.ts          |
| O5, `no-effect-run-outside-edge` refuses every (g) name, and passes `NodeRuntime.runMain` and a line under its disable comment. 100 runs                                                                                                                                                                                                                                                                                                                                | test                       | fc.constantFrom: the (g) names read from the installed `effect`, by call form                                          | (g) drop `runSyncExitWith` from the list: red; match member calls only: a bare `runFork(e)` passes, red                                                                                                                                                                                                                         | kalfa/quality/src/oxlint/no-effect-run-outside-edge.test.ts |
| O6, `no-hand-tag` refuses a hand-written `_tag` key, type member, class field and computed key (a literal, a template with no hole, a same-file constant), passes a read, a maker, the schema tools and a computed key it cannot read, and skips exactly the files its `allow` option lists. 100 runs                                                                                                                                                                   | test                       | fc.record: the key form, and a file in (d) or (e)                                                                      | (d) ignore the option: the listed file fires, red; (e) compare the path's last part only: `other/ledger/Log.ts` passes, red; skip the file's constants: `{ [TAG]: x }` passes, red                                                                                                                                              | kalfa/quality/src/oxlint/no-hand-tag.test.ts                |
| O7, `no-hand-tag`'s options: no option, `[]`, `{}`, `{ allow: [] }` and a list of paths are taken, and every (f) option fails the run before any file is read. 100 runs                                                                                                                                                                                                                                                                                                 | test                       | fc.oneof: an (f) option or one of the five good forms                                                                  | (f) drop `additionalProperties: false`: `{ alow: [...] }` is taken, red; drop the item pattern: `./x.ts` is taken, red                                                                                                                                                                                                          | kalfa/quality/src/oxlint/no-hand-tag.test.ts                |
| O8, `no-promises` refuses every Promise shape (`async`, `await`, `for await`, `new Promise`, `Promise.x(...)`, `.then`, `import()`, a `.catch` off a name not from Effect) and every (h) call in each of its four spellings, (h1) the module name as written, (h2) a renamed import, (h3) a module namespace and (h4) the member imported by name, and passes a (b) look-alike. The two-deep `X.Effect.promise()` is not drawn: it is the README's known miss. 100 runs | test                       | fc.constantFrom: the (h) calls read from the installed `effect`, by spelling (h1) to (h4), with the copied shape lines | (h) drop `toAsyncIterableEffect` from the list: red; (h) read only the names in `MODULES`, not the file's Effect imports: the (h2) and (h3) spellings pass, red; (b) refuse every `.catch`: `Effect.catch(...)` fires, red                                                                                                      | kalfa/quality/src/oxlint/no-promises.test.ts                |
| O9, `no-raw-try-catch` refuses a `try/catch` only in a file that imports Effect (the barrel, a subpath, a string-named specifier), and passes `try/finally` and a file with no Effect import                                                                                                                                                                                                                                                                            | test                       | pinned: each import form once, with and without a catch                                                                | drop the import gate: a plain file's `try/catch` fires, red; report `try/catch/finally` too: red                                                                                                                                                                                                                                | kalfa/quality/src/oxlint/no-raw-try-catch.test.ts           |
| O10, `no-throw-in-effect-gen` refuses a `throw` at any (c) depth inside `Effect.gen(...)`, `Effect.fn(...)` and `Effect.fn("name")(...)`, and passes one outside any Effect body. 100 runs                                                                                                                                                                                                                                                                              | test                       | fc.record: a (c) depth and a body form                                                                                 | (c) look at the nearest call only: a `throw` inside a nested arrow passes, red; drop the curried form: `Effect.fn("n")(function* ...)` passes, red                                                                                                                                                                              | kalfa/quality/src/oxlint/no-throw-in-effect-gen.test.ts     |
| O11, `no-type-assertions` refuses `as any`, `as unknown as T` and `as never as T` with at most one pair of parentheses around the inner cast, and `<T>x`; it passes `as const`, one `as T` and `as (any)`                                                                                                                                                                                                                                                               | test                       | pinned: each form once                                                                                                 | make `grouped(...) <= 1` into `=== 0`: `(x as unknown) as T` passes, red; drop the `TSTypeAssertion` visitor: red                                                                                                                                                                                                               | kalfa/quality/src/oxlint/no-type-assertions.test.ts         |
| O12, every message is neutral: for each (i) fire, the message holds none of `fabrika`, `owner`, `FateWireCode`, `ticket`, `Tier`, a `#` followed by digits, a `P` followed by digits (a plan item), `next/`, `packages/`, `apps/`, `.kalfa/`, `oxlint-plugins/`; and a message that shows a disable line names the rule as `context.id` gives it (`rule-to-test/<rule>` under RuleTester). 100 runs                                                                     | test                       | fc.constantFrom: (i) the eleven firing lines                                                                           | (i) write `@kalfa/quality/no-cause-squash` into its message by hand: red; put `(#2736)` back into `no-throw-in-effect-gen`'s message: red; put "which the owner reads" back into `no-effect-run-outside-edge`'s: red                                                                                                            | kalfa/quality/src/oxlint/index.test.ts                      |
| O13, the plugin is named `@kalfa/quality` (the lead's answer) and holds exactly the eleven rules: `index.ts`'s default export has `meta.name` equal to `@kalfa/quality` and its `rules` keys equal the eleven names                                                                                                                                                                                                                                                     | test                       | pinned: the name and the eleven names                                                                                  | name the plugin `kalfa` in `index.ts`: red; name it `@kalfa`: red; drop `no-hand-tag` from `rules`: red; add a twelfth key: red                                                                                                                                                                                                 | kalfa/quality/src/oxlint/index.test.ts                      |
| O15, what `/oxlint` ships imports no kalfa package and no path into `oxlint-plugins/`, and keeps every entry of Q8 and the blocks before it                                                                                                                                                                                                                                                                                                                             | lint                       | lint                                                                                                                   | add `import * as Hidden from "@kalfa/diagnostics/Hidden"` to `no-promises.ts`: `pnpm lint` red; import `../../../../oxlint-plugins/match.ts` from `internal/Syntax.ts`: red; the same kalfa import in a test file of the folder stays green; write O15's block without Q8's entries: `oxlint-plugins/config-blocks.test.ts` red | .oxlintrc.json                                              |
| M1, the real oxlint loads the package by name through our config and reports its rules under `@kalfa/quality`: a planted `await` in a `next/` file fires as `@kalfa/quality(no-promises)`, a disable naming `@kalfa/quality/no-promises` silences its line with no unused report, and nothing fires as `fabrika(<moved rule>)`                                                                                                                                          | test                       | scenario: one `plant.ts` run over M2's planted files                                                                   | drop `@kalfa/quality/oxlint` from `jsPlugins`: the config does not load, red; drop the `node_modules/@kalfa/quality` link from `plant.ts`: red; name the plugin `kalfa` in the package's `index.ts`: the code reads `kalfa(no-promises)`, red                                                                                   | oxlint-plugins/quality-rules.test.ts                        |
| M2, our settings scope each moved rule as before: for each of the eleven, one firing line at a path where today's config turns it on fires, and the same line at a path where it is off (a test file, today's version, a folder no block names) does not. A rule missing from the package's `index.ts` fails here, since the config names it                                                                                                                            | test                       | pinned: one on-path and one off-path per rule, read from today's `.oxlintrc.json` blocks                               | drop `@kalfa/quality/no-promises` from the `next/**` block: red; leave `@kalfa/quality/effect-functions` on in kalfa's test block: red; drop `no-hand-tag` from the package's `index.ts`: the config does not load, red                                                                                                         | oxlint-plugins/quality-rules.test.ts                        |
| M3, our settings give `no-hand-tag` its one allowed file: `next/packages/libfabrika/src/ledger/Log.ts` passes, and `next/packages/libfabrika/src/ledger/Other.ts` with the same line fires                                                                                                                                                                                                                                                                              | test                       | scenario: the two files in one run                                                                                     | drop the option from the `next/**` block: `Log.ts` fires, red                                                                                                                                                                                                                                                                   | oxlint-plugins/quality-rules.test.ts                        |
| M4, our plugin and the package share no rule name: `oxlint-plugins/index.ts`'s rule names and the package's are disjoint. The CI tools' map relies on it                                                                                                                                                                                                                                                                                                                | test                       | pinned: both plugins' rule names                                                                                       | leave `no-promises` in our `index.ts`: red                                                                                                                                                                                                                                                                                      | oxlint-plugins/quality-rules.test.ts                        |
| M5, no disable comment names a moved rule under `fabrika`: oxlint reports such a comment as unused, and the line's fire comes back                                                                                                                                                                                                                                                                                                                                      | lint                       | lint                                                                                                                   | put one `fabrika/no-promises` disable back on a line in `next/`: `pnpm lint` red                                                                                                                                                                                                                                                | .oxlintrc.json                                              |
| M6, the ratchet counts a ledger row whose rule moved from `fabrika` to `@kalfa/quality` as the same row, and nothing else: for drawn bases, a head that differs only by (j) rows has not grown, and each (k) and (n) row is added. 100 runs                                                                                                                                                                                                                             | test                       | fc.record: base rows, then (j) moved copies, (k) extra rows and (n) third-plugin copies                                | (j) key on the code as written: the moved rows count as added, red; (n) key on the rule name without any plugin: `jest(no-hooks)` for `vitest(no-hooks)` passes, red; (k) drop the code from the key: a new code passes, red                                                                                                    | next/apps/fabrika/src/exam/ratchet.test.ts                  |
| M7, the edge ask counts an edge whose rule moved from `fabrika` to `@kalfa/quality` as the same edge, and nothing else: for drawn bases, a head that differs only by (l) edges asks nothing, and each (m) and (o) edge asks once. 100 runs                                                                                                                                                                                                                              | test                       | fc.record: base edges, then (l) moved copies, (m) new edges and (o) edges whose base named a third plugin              | (l) key on the rules as written: every moved edge asks, red; (o) match any plugin's `no-promises`: the third-plugin base hides the new edge, red; (m) know only the `fabrika/` names: a new edge under `@kalfa/quality/no-promises` asks nothing, red                                                                           | next/apps/fabrika/src/exam/edges.test.ts                    |
| M8, `edge-comment` holds a disable naming `@kalfa/quality/no-promises` or `@kalfa/quality/no-effect-run-outside-edge` to `-- edge: <why>`, at the existing law's own count (default runs)                                                                                                                                                                                                                                                                               | test                       | fc.constantFrom: the two edge rules under their new names, in the existing law                                         | keep the `fabrika/` names in `EDGE_RULES`: a bad edge comment under the new name passes, red                                                                                                                                                                                                                                    | oxlint-plugins/edge-comment.test.ts                         |
| M9, `promise-types` skips a line under an edge comment with a new name, and prints its own finding as `@kalfa/quality(no-promises)`, at the existing law's own count (default runs)                                                                                                                                                                                                                                                                                     | test                       | fc.constantFrom: the two edge rules under their new names, in the existing law                                         | keep the old names in its edge check: a line under a new-name edge is reported, red                                                                                                                                                                                                                                             | oxlint-plugins/promise-types.test.ts                        |
| M10, advice reads its two moved rules under their new codes: a `no-effect-promise` fire in a folder a warn block names advises, and in a folder at zero it blocks                                                                                                                                                                                                                                                                                                       | test                       | scenario: the existing advice laws with the new codes                                                                  | keep `fabrika(no-effect-promise)` in `advice.ts`: the warn-folder fire blocks, red                                                                                                                                                                                                                                              | oxlint-plugins/advice.test.ts                               |
| M11, a change under `kalfa/quality/src/oxlint/` counts as lint code: CI's change map runs the lint-reading tests for it, and `vitest.config.ts`'s `forceRerunTriggers` names it                                                                                                                                                                                                                                                                                         | test                       | pinned: one path in the folder and one beside it                                                                       | drop the prefix from `changes.mjs`'s `lint`: red; drop the trigger line: red                                                                                                                                                                                                                                                    | .github/ci/changes.test.ts                                  |
| M12, replay lays this version's rules over an old tree: its lint world links `node_modules/@kalfa/quality` to this checkout's package, and a change under `kalfa/quality/src/oxlint/` picks the oxlint check                                                                                                                                                                                                                                                            | test                       | scenario: replay's own world law                                                                                       | drop the link: the replayed config does not load, red; drop the prefix from the check's `matches`: red                                                                                                                                                                                                                          | .agents/skills/lead/scripts/replay.test.ts                  |

**Where they run.** Every law runs on every pull request: O15 and M5 in `pnpm lint`, the rest as plain tests. No law
needs an `.integration.` file: `RuleTester` is the stand-in for every rule law, and M1 is the thin check that the real
oxlint loads the package by name and prints the code the stand-in assumes. It runs through `plant.ts`, as the
`oxlint-plugins/` tests already spawn oxlint. So the first pull request has no real-oxlint law of its own; M1 gives it
one as soon as our config loads the package. No law is host-only.

The `oxlint-plugins/` laws (M1 to M4, M8 to M10) spawn oxlint as that folder's tests do today, through `plant.ts`.
The package's laws meet kalfa's test lint block (`fabrika/no-node-imports` and `fabrika/law-shape` are on there).
Where a copied law trips a rule, the tests step fixes the law, never the rule.

## Files

### Pull request 1: the package

| File                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Owner | Product lines expected | Change                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| kalfa/quality/src/oxlint/index.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | build | 45                     | new: the plugin, `meta.name: "@kalfa/quality"` (the lead's answer) and the eleven rules                                                                                                                                                                                                                     |
| kalfa/quality/src/oxlint/internal/Syntax.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | build | 150                    | new: the nine helpers the rules use, copied from `oxlint-plugins/match.ts`                                                                                                                                                                                                                                  |
| kalfa/quality/src/oxlint/effect-functions.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | build | 120                    | new: copy, neutral comment, the message rewritten                                                                                                                                                                                                                                                           |
| kalfa/quality/src/oxlint/no-cause-squash.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | build | 115                    | new: copy, neutral message naming `context.id`                                                                                                                                                                                                                                                              |
| kalfa/quality/src/oxlint/no-context-tag.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | build | 25                     | new: copy, neutral messages with the fix inline                                                                                                                                                                                                                                                             |
| kalfa/quality/src/oxlint/no-data-taggederror.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | build | 20                     | new: copy, neutral reason                                                                                                                                                                                                                                                                                   |
| kalfa/quality/src/oxlint/no-effect-promise.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | build | 55                     | new: copy, neutral messages                                                                                                                                                                                                                                                                                 |
| kalfa/quality/src/oxlint/no-effect-run-outside-edge.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | build | 60                     | new: copy, message naming `context.id`                                                                                                                                                                                                                                                                      |
| kalfa/quality/src/oxlint/no-hand-tag.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | build | 125                    | new: copy, `allow` option with its `meta.schema`                                                                                                                                                                                                                                                            |
| kalfa/quality/src/oxlint/no-promises.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | build | 105                    | new: copy, neutral reason, message naming `context.id`                                                                                                                                                                                                                                                      |
| kalfa/quality/src/oxlint/no-raw-try-catch.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | build | 50                     | new: copy, neutral message                                                                                                                                                                                                                                                                                  |
| kalfa/quality/src/oxlint/no-throw-in-effect-gen.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | build | 45                     | new: copy, neutral message                                                                                                                                                                                                                                                                                  |
| kalfa/quality/src/oxlint/no-type-assertions.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | build | 75                     | new: copy                                                                                                                                                                                                                                                                                                   |
| kalfa/quality/package.json                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | tests | 12                     | `exports["./oxlint"]`; `oxlint` and `@oxlint/plugins` as optional peers and dev dependencies; the description names `/oxlint`. The tests step owns it, since its laws import `oxlint/plugins-dev` and it writes the lockfile                                                                                |
| kalfa/quality/README.md                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | build | docs                   | the opening says three subpaths; a new `/oxlint` section: how a repo loads it, each rule in one line, `no-hand-tag`'s option, the edge disable shape, that the rules assume Effect v4, `no-promises`' four spellings and its known two-deep miss, the four oxlint facts from the tryout, and a row per file |
| kalfa/quality/GLOSSARY.md                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | build | docs                   | Edge, under Lint (New names)                                                                                                                                                                                                                                                                                |
| kalfa/quality/src/oxlint/effect-functions.test.ts kalfa/quality/src/oxlint/no-cause-squash.test.ts kalfa/quality/src/oxlint/no-context-tag.test.ts kalfa/quality/src/oxlint/no-effect-promise.test.ts kalfa/quality/src/oxlint/no-effect-run-outside-edge.test.ts kalfa/quality/src/oxlint/no-hand-tag.test.ts kalfa/quality/src/oxlint/no-promises.test.ts kalfa/quality/src/oxlint/no-raw-try-catch.test.ts kalfa/quality/src/oxlint/no-throw-in-effect-gen.test.ts kalfa/quality/src/oxlint/no-type-assertions.test.ts | tests | tests                  | new: O1 to O11 (`no-data-taggederror`'s lines sit in `no-context-tag.test.ts`, law O3)                                                                                                                                                                                                                      |
| kalfa/quality/src/oxlint/Tester.test-support.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | tests | tests                  | new: one `RuleTester` wired to vitest and the eleven firing lines; no law, since vitest runs no `*.test-support.ts` file                                                                                                                                                                                    |
| kalfa/quality/src/oxlint/index.test.ts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | tests | tests                  | new: O12 and O13                                                                                                                                                                                                                                                                                            |
| .oxlintrc.json                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | tests | tests                  | O15: one `no-restricted-imports` block for `kalfa/quality/src/oxlint/**`, test files left out, after V4                                                                                                                                                                                                     |
| pnpm-lock.yaml                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | tests | tests                  | the two new dev dependencies, written with one `pnpm install --offline`                                                                                                                                                                                                                                     |

### Pull request 2: the switch

| File                                                                                                                                                                                                                                                                                                                                                                                                      | Owner | Product lines expected | Change                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| .oxlintrc.json                                                                                                                                                                                                                                                                                                                                                                                            | tests | tests                  | commit 1: the package in `jsPlugins`. After the lead's rename: `no-hand-tag`'s `allow` in the `next/**` block (the rename gives every key its new name)                                                                                                                   |
| package.json                                                                                                                                                                                                                                                                                                                                                                                              | tests | tests                  | `"@kalfa/quality": "workspace:*"` beside the four kalfa links main keeps: the root `.oxlintrc.json` loads the package by name, so #2384's rule keeps this link                                                                                                            |
| pnpm-lock.yaml                                                                                                                                                                                                                                                                                                                                                                                            | tests | tests                  | the root's new link, with one `pnpm install --offline`                                                                                                                                                                                                                    |
| oxlint-plugins/index.ts                                                                                                                                                                                                                                                                                                                                                                                   | tests | tests                  | commit 2: the eleven imports and keys out                                                                                                                                                                                                                                 |
| oxlint-plugins/effect-functions.ts oxlint-plugins/no-cause-squash.ts oxlint-plugins/no-context-tag.ts oxlint-plugins/no-data-taggederror.ts oxlint-plugins/no-effect-promise.ts oxlint-plugins/no-effect-run-outside-edge.ts oxlint-plugins/no-hand-tag.ts oxlint-plugins/no-promises.ts oxlint-plugins/no-raw-try-catch.ts oxlint-plugins/no-throw-in-effect-gen.ts oxlint-plugins/no-type-assertions.ts | tests | tests                  | commit 2: deleted with `git rm`: the package holds them                                                                                                                                                                                                                   |
| oxlint-plugins/effect-functions.test.ts oxlint-plugins/no-cause-squash.test.ts oxlint-plugins/no-effect-run-outside-edge.test.ts oxlint-plugins/no-hand-tag.test.ts oxlint-plugins/no-promises.test.ts                                                                                                                                                                                                    | tests | tests                  | commit 2: deleted: rule laws are O1 to O11, settings laws are M2 and M3                                                                                                                                                                                                   |
| oxlint-plugins/quality-rules.test.ts                                                                                                                                                                                                                                                                                                                                                                      | tests | tests                  | new: M1 to M4; old names built from parts, never written whole                                                                                                                                                                                                            |
| oxlint-plugins/plants.test.ts                                                                                                                                                                                                                                                                                                                                                                             | tests | tests                  | commit 1: its copied config folder links the package; commit 2: six `PLANTS` entries out (the rename gives L1 and the `lint.ts` laws their new codes)                                                                                                                     |
| oxlint-plugins/edge-comment.test.ts oxlint-plugins/promise-types.test.ts oxlint-plugins/advice.test.ts                                                                                                                                                                                                                                                                                                    | tests | tests                  | M8 to M10 as the existing laws, after the rename gives them the new names; `advice.test.ts`'s copied config folders link the package                                                                                                                                      |
| oxlint-plugins/plant.ts oxlint-plugins/one-rule.test-support.ts oxlint-plugins/one-rule.test.ts oxlint-plugins/one-store-hook.test.ts oxlint-plugins/program-package-layout.test.ts oxlint-plugins/prefer-schema-arbitrary.test.ts                                                                                                                                                                        | tests | tests                  | each temp copy of the config links `node_modules/@kalfa/quality`; `oneRuleConfig` names the package's `index.ts` for an `@kalfa/quality/` rule                                                                                                                            |
| oxlint-plugins/anti-slop.test.ts                                                                                                                                                                                                                                                                                                                                                                          | tests | tests                  | draws a rule our plugin keeps (`fabrika/no-of`) in place of `fabrika/no-promises`, before the rename, since a generated config cannot name a rule of a plugin it does not load                                                                                            |
| oxlint-plugins/README.md                                                                                                                                                                                                                                                                                                                                                                                  | tests | tests                  | commit 2: each moved rule's section keeps only what is about our repo (where our settings turn it on, counts measured here) and points to the package's README                                                                                                            |
| next/apps/fabrika/src/exam/ratchet.ts next/apps/fabrika/src/exam/ratchet.test.ts                                                                                                                                                                                                                                                                                                                          | tests | tests                  | commit 1: `MOVED` and `current` in the lint key, M6                                                                                                                                                                                                                       |
| next/apps/fabrika/src/exam/edges.ts next/apps/fabrika/src/exam/edges.test.ts                                                                                                                                                                                                                                                                                                                              | tests | tests                  | commit 1: `MOVED`, the new edge names, the key on read names, M7 (`edges.test.ts` is new: the pure `asks` on maps)                                                                                                                                                        |
| .github/ci/changes.mjs .github/ci/changes.test.ts                                                                                                                                                                                                                                                                                                                                                         | tests | tests                  | commit 1: `lint` also takes `kalfa/quality/src/oxlint/`, M11                                                                                                                                                                                                              |
| vitest.config.ts                                                                                                                                                                                                                                                                                                                                                                                          | tests | tests                  | commit 1: `**/kalfa/quality/src/oxlint/**` in `forceRerunTriggers`                                                                                                                                                                                                        |
| .agents/skills/lead/scripts/replay.test.ts                                                                                                                                                                                                                                                                                                                                                                | tests | tests                  | commit 1: M12                                                                                                                                                                                                                                                             |
| next/packages/libfabrika/src/client/WindowMachine.ts next/packages/libfabrika/src/runtime/Runner.ts kalfa/cli/src/internal/packages.ts packages/pipeline/src/primitives.ts                                                                                                                                                                                                                                | lead  | none                   | the rename command's commit over every tracked file that names a moved rule (about 190 files, 670 lines, docs and `.kalfa/patterns/` included; the four named are examples, and `git grep` lists the rest); the lead's mechanical branch, so no step writes these by hand |
| agents-ledger.json next/apps/fabrika/src/exam/edge-config.test.ts next/apps/fabrika/src/exam/edges.integration.test.ts oxlint-plugins/edge-comment.ts oxlint-plugins/promise-types.ts oxlint-plugins/advice.ts oxlint-plugins/ledger.test.ts oxlint-plugins/no-stage-word.test.ts                                                                                                                         | tests | none                   | exam paths the lead's rename command rewrites (the 44 ledger rows, the edge names, the advice codes, the codes in tests); held by the tests step, which writes nothing in them by hand beyond the rows above                                                              |
| .agents/skills/lead/scripts/replay.ts                                                                                                                                                                                                                                                                                                                                                                     | build | 6                      | the oxlint check's `matches` and archive take `kalfa/quality/src/oxlint/`; the lint world links `node_modules/@kalfa/quality` to this checkout's package                                                                                                                  |
| AGENTS.md next/AGENTS.md                                                                                                                                                                                                                                                                                                                                                                                  | build | docs                   | the checks table's trigger row names `kalfa/quality/src/oxlint/**`; next/'s edge line reworded if the rename left it reading wrong                                                                                                                                        |
| .kalfa/quests/kalfa-quality-vitest-PLAN.md .github/ci/l11-source.fixture                                                                                                                                                                                                                                                                                                                                  | tests | none                   | not changed, nor any other `.kalfa/quests/*-PLAN.md` or `*.fixture`: records and saved bytes                                                                                                                                                                              |
| oxlint-plugins/config-blocks.test.ts                                                                                                                                                                                                                                                                                                                                                                      | tests | none                   | not changed: #2369's import-ban check, O15's second guard; it reaches the new files by itself                                                                                                                                                                             |
| oxlint-plugins/match.ts oxlint-plugins/inner-cause.ts oxlint-plugins/lint.ts oxlint-plugins/no-sleep-on-test-clock.test.ts oxlint-plugins/one-machine-per-file.test.ts pnpm-workspace.yaml vendor/anti-slop/src/effect vendor/anti-slop/src/effect/ next-ledger.json                                                                                                                                      | tests | none                   | not changed: named above as sources or prior art; the catalog already holds `oxlint` and `@oxlint/plugins` 1.90.0                                                                                                                                                         |
| next/apps/fabrika/src/exam/ oxlint-plugins/                                                                                                                                                                                                                                                                                                                                                               | tests | none                   | folders, named in the text; only the files listed above in them change                                                                                                                                                                                                    |
| .agents/skills/lead/SKILL.md                                                                                                                                                                                                                                                                                                                                                                              | lead  | none                   | not changed: cited for the mechanical branch                                                                                                                                                                                                                              |
| kalfa/quality/GLOSSARY.md                                                                                                                                                                                                                                                                                                                                                                                 | build | none                   | not changed in this pull request                                                                                                                                                                                                                                          |

**Beside other work in flight.** #2369 is above. #2243, #2244 and #2245 are blocked by this ticket and touch the same
files after it. The first pull request touches no file of #2235, which moves tests to `@kalfa/quality/vitest`. The
second renames disable comments in test files #2235 may also edit; whichever lands second reruns the rename command on
its own diff, which is safe to run twice.

## Existing tools

- kalfa/quality/src/oxlint/index.ts: searched the repo (`oxlint-plugins/index.ts`) and `@oxlint/plugins` 1.90.0's
  types for a plugin shape; the plugin is the `Plugin` object oxlint documents, as ours is. No helper fits:
  `definePlugin` only adds a type, which `Plugin` gives already.
- kalfa/quality/src/oxlint/internal/Syntax.ts: searched for the helpers in the repo (`oxlint-plugins/match.ts` holds
  all nine), in `@oxlint/plugins` (its `Context` has `sourceCode`, `getScope` and token reads, but no dotted-name or
  import lookup) and on npm (`@typescript-eslint/utils` has `ASTUtils`, built for ESTree from typescript-estree, and
  would add a dependency and a second AST type to a package that must load fast). The copy is the way: lint refuses a
  path into `oxlint-plugins/` from the package (O15), and `match.ts` must stay for the rules that stay.
- kalfa/quality/src/oxlint/effect-functions.ts: searched as below; the copy of `oxlint-plugins/effect-functions.ts`.
- kalfa/quality/src/oxlint/no-cause-squash.ts: searched as below; the copy of its rule.
- kalfa/quality/src/oxlint/no-context-tag.ts: searched as below; the copy of its rule.
- kalfa/quality/src/oxlint/no-data-taggederror.ts: searched as below; the copy of its rule. oxlint's own
  `no-restricted-properties` covers only the value forms (our settings keep that entry beside it), not the type forms.
- kalfa/quality/src/oxlint/no-effect-promise.ts: searched as below; the copy of its rule.
- kalfa/quality/src/oxlint/no-effect-run-outside-edge.ts: searched as below; the copy of its rule.
- kalfa/quality/src/oxlint/no-hand-tag.ts: searched as below; the copy of its rule. The option's reader follows
  `oxlint-plugins/inner-cause.ts`'s `allowIn`, the one rule of ours that reads an option.
- kalfa/quality/src/oxlint/no-promises.ts: searched as below; the copy of its rule.
- kalfa/quality/src/oxlint/no-raw-try-catch.ts: searched as below; the copy of its rule.
- kalfa/quality/src/oxlint/no-throw-in-effect-gen.ts: searched as below; the copy of its rule.
- kalfa/quality/src/oxlint/no-type-assertions.ts: searched as below; the copy of its rule. oxlint's
  `typescript/no-explicit-any` covers `any` in a type, not `as unknown as T`, so it does not replace the rule.
- What was searched for the eleven: the repo, for each rule in `oxlint-plugins/`, the one source; oxlint 1.90.0's
  built-in rules (`oxlint --rules`), for one that catches as much (a trusted rule replaces ours where it catches as
  much); and the vendored anti-slop plugins (`vendor/anti-slop/src/effect/`), whose Effect rules are other checks. None
  replaces one of the eleven.
- `MOVED` and `current` in next/apps/fabrika/src/exam/ratchet.ts and next/apps/fabrika/src/exam/edges.ts: searched the
  repo for a reader of an oxlint code (`oxlint-plugins/advice.ts` and `ledger.ts` match codes whole;
  `no-bare-disable.ts` has a name pattern, not a split) and Effect's `String` module; none maps a plugin. The ratchet's
  own `renames` map, which reads a renamed file as its new path, is the shape copied. A shared module between two CI
  scripts is not worth the import for one entry.
- The rename: a `git grep | perl` command, the mechanical branch's own tool. No script is written or committed.
- The temp-folder link in the config-copying tests: `fs.symlink` and `symlinkSync`, as each of those files already
  links `oxlint-plugins/`. No helper is written.
- `RuleTester` for the package's laws: `oxlint/plugins-dev`, already used by
  `oxlint-plugins/no-sleep-on-test-clock.test.ts`.

## Calls taken

- **All eleven move; none stays ours.** 90% sure. Read past each top comment; only two held a value of ours, and both
  become neutral (What stays).
- **`no-hand-tag`'s edge becomes `allow`, a list of exact paths from where oxlint runs.** 85% sure. The ticket asks
  for an option, the Elvis shape. `allow` is the name `inner-cause` already uses. Exact paths, not globs, keep "one edge"
  hard to widen; the schema refuses `./` and absolute paths, which could never match.
- **A message names its rule through `context.id`.** 90% sure. The tryout shows it follows an alias and `RuleTester`,
  so a message never names a plugin name the user did not write.
- **The `edge: <why>` shape stays in two messages.** 80% sure. It is advice in a message, not a check: the check is
  `edge-comment`, which moves to the package in #2244.
- **`effect-functions`' flush advice leaves its message.** 85% sure. It is about how our code flushes records, not
  about what the rule refuses; the rewritten message keeps what the rule refuses and what passes.
- **`no-promises` keeps its two-deep miss.** 85% sure. The move keeps behavior; the typed half catches it in `next/`,
  and the README names it so another repo knows.
- **Helpers are copied into `internal/Syntax.ts`; `match.ts` stays.** 85% sure. `internal/` keeps them off the public
  entry point and out of the doc rule; the doubt is a second copy of nine helpers that a later ticket could fold.
- **`RuleTester` for the rule laws; M1 for the real loading.** 90% sure. A separate integration law in the first pull
  request would test, on a temp folder, what M1 tests on our real config a pull request later.
- **`oxlint` and `@oxlint/plugins` are optional peers and dev dependencies.** 85% sure, by decision 0048 and the
  Stryker peers beside them.
- **The five old tests split: rule laws to the package, settings laws to `quality-rules.test.ts`.** 80% sure. Our
  settings are ours to test; the package must not read our config.
- **The ratchet and the edge ask read `fabrika` as `@kalfa/quality` through a one-entry map, and nothing else.** 90%
  sure. The review showed why a rule-name key is too wide (`jest(no-hooks)` and `vitest(no-hooks)`); M4 shows the
  two plugins share no rule name, so the map cannot merge two rules.
- **The rename is the lead's mechanical branch, between two tests commits.** 85% sure. It is a command, which is what
  the branch is for, and the order keeps `pnpm lint` green at every commit. The doubt is the tests step working in two
  commits around the lead's; the lead may instead hold the tests step's second commit back and send it as a fix round.
- **`promise-types` prints its finding as `@kalfa/quality(no-promises)`.** 80% sure. It is the typed half of that
  rule, and the line's waiver names that rule. The rename makes the change.
- **Quest plans and fixtures keep the old names.** 90% sure. A plan records what was planned then, and a fixture is
  bytes a test reads.
- **The plugin is named `@kalfa/quality`.** The lead's answer, not a plan call (its own section).
- **#2369 landed first, and this plan needs no change for it beyond M2's paths and O15's second guard.** 90% sure
  (its own section).
- **The root keeps an `@kalfa/quality` link in the second pull request, after #2384.** 90% sure (its own section).
- **Is this a setting?** `allow` is one, set in our `.oxlintrc.json`. The plugin's name is not: oxlint already lets a
  config rename it with an alias. The run names and Promise calls are not: they are Effect's API, and O5 and O8 pin
  them to the installed version. The messages are not: a setting that rewrites a message would hide what the rule
  means. The CI tools' map is not (its own section).

## Validation

- **Pull request 1, tests step:** `nice -n 15 pnpm exec vitest run` on the ten rule test files and `index.test.ts`, red
  on the branch head since the rule files do not exist; it says so in its plant record. `pnpm lint` shows O15's
  plants red once the build's files exist.
- **Pull request 1, build step:** the same files green, so O13 holds the name `@kalfa/quality`; each plant above run
  once and undone; `pnpm lint` green; `oxlint-plugins/config-blocks.test.ts` green, O15's second guard. The README's
  load section names the plugin `@kalfa/quality` and its codes `@kalfa/quality(<rule>)`.
- **Pull request 1, lead:** one typecheck; `--changed` is refused, since `.oxlintrc.json` and a manifest changed, so
  the lead names the files above.
- **Pull request 2, tests step, commit 1:** `pnpm lint` green. `nice -n 15 pnpm exec vitest run` on
  `oxlint-plugins/quality-rules.test.ts`, `next/apps/fabrika/src/exam/ratchet.test.ts`,
  `next/apps/fabrika/src/exam/edges.test.ts`, `.github/ci/changes.test.ts` and
  `.agents/skills/lead/scripts/replay.test.ts`: M6, M7, M11 and M12 green, M1 to M4 red until the rename, as its
  record says.
- **Pull request 2, lead:** the rename command as one commit; the same command on the base gives the same per-file
  changes; the grep for old names prints nothing; `pnpm lint` green.
- **Pull request 2, tests step, commit 2:** the deletions; `pnpm lint` green; the files above plus
  `oxlint-plugins/edge-comment.test.ts`, `oxlint-plugins/promise-types.test.ts`, `oxlint-plugins/advice.test.ts`,
  `oxlint-plugins/plants.test.ts` and `oxlint-plugins/ledger.test.ts` green.
- **Pull request 2, build step:** `replay.ts` and the docs; `pnpm lint` green; `replay.test.ts` green.
- **Pull request 2, lead:** CI's `edges` step asks nothing and its `ratchet` step passes: M6 and M7 on the real diff.
  One typecheck.

## Size

1. Pull request 1, the package: about 1,000 product lines (the eleven rules 795, `internal/Syntax.ts` 150,
   `index.ts` 45, `package.json` 12), nearly all copied, plus the README section, one glossary line, eleven new test
   files, one test-support file and one lint block. It lands whole: any repo can load the entry point, and nothing of
   ours changes yet.
2. Pull request 2, the switch: about 6 product lines written by a step (`replay.ts`), plus docs, the tests step's two
   commits (the config, the two CI tools, the deleted rules and tests, the laws) and the lead's rename command over
   about 190 files, which no step writes by hand. It lands whole: the rename and the switch must land together, or
   `pnpm lint` fails on every old disable comment.

About 4 agent hours across both rounds, 75% sure. The doubt is the second pull request's first tests commit, which
touches the CI tools and the config copies and may meet lint findings in that harness code. Basis: Opus steps at about
$8 each, as the vitest plan priced mostly copied code ($7). Pull request 1: tests, build, review and one likely
send-back, $32. Pull request 2: two tests commits ($8 and $6), a small build ($5), review ($8) and one likely
send-back ($8), $35. The lead's rename is the lead's own work, not a step.

Estimate: 9 steps, $67

## New names

- **Edge**, a domain word for `kalfa/quality/GLOSSARY.md`, under Lint: "One line where the platform demands what a
  rule refuses, such as running an Effect or answering a Promise, marked where it stands by a disable comment that
  gives its reason." _Avoid_: exception, escape hatch, boundary. Two of the package's messages use it, and
  `edge-comment` joins them in #2244.
- **`allow`**, a rule option: ESLint's word for a rule's list of what it lets through (`no-console`'s `allow`), and
  already the name in `oxlint-plugins/inner-cause.ts`. Not a domain word.
- **Plugin**, **rule option**, **`meta.schema`**, **`context.id`**, **`RuleTester`**: oxlint's and ESLint's words,
  cited, not glossary words. The glossary's Tool entry avoids "plugin" for a tool the package drives; here it is only
  oxlint's name for what a repo loads.
- `quality-rules.test.ts`, `Tester.test-support.ts`, `Syntax.ts`, `MOVED` and `current` are file and code names for
  what they hold.

## Records

- **The package README's `/oxlint` section**, in the first pull request: how to load it, the rules, the option,
  `no-promises`' known miss, and the four oxlint facts the tryout found.
- **The glossary line** for Edge.
- **`oxlint-plugins/README.md`**, trimmed in the second pull request; the pattern docs and `next/AGENTS.md` renamed by
  the command.
- No decision record: the protocol on issue 1763 and the owner's answers there are the decisions. The plugin's name
  is the lead's answer (its own section). The lead records it on the ticket, and the package README states it with
  its reason and that a config alias renames it locally. It rises to a decision only if the owner says so: it is easy
  to change before release.

## What fact is lost if it is not recorded now

What oxlint 1.90.0 does that its docs do not say plainly: a rule without `meta.schema` refuses every option and fails
the whole run, `context.id` follows a config alias and `RuleTester`, and a disable comment naming a removed rule fails
`pnpm lint`. The next three move tickets lean on all three. If they live only in this plan, each ticket's plan writer
runs the same tryout again. The package README keeps them. Also that the CI tools' map must go in #2245, which this
plan's map comment and a line on #2245 keep.

## What this cannot tell us

- Whether the moved rules fire exactly where they did across the whole repo, until the second pull request's
  `pnpm lint` runs: the laws plant one path per rule, and the rename's diff is the real check.
- Whether oxlint's JS plugin API, which is alpha, keeps `context.id` and `meta.schema` as they are in the next release.
  The catalog pins 1.90.0, and M1 fails if loading changes.
- Whether another repo can load the package from a registry. Node refuses to strip types under `node_modules`, so a
  published copy would need a build to JavaScript. That holds for every kalfa package today, which are private and
  ship `.ts`; here it only works through a workspace link.
- Whether the `edges` step's new key misses a real ask. M7 covers moved, new and third-plugin edges; a reworded
  reason on a moved line still asks, as before.
- Wrong, and corrected in the amendment: law O12 sat in `Tester.test-support.ts`, which vitest never runs (its
  include globs take `*.test.ts` only), so O12 would never have run. It moved to `index.test.ts`, beside O13.
- Wrong, and corrected after review: an earlier draft keyed both CI tools on a rule's name without its plugin and
  said no ledger holds two rules sharing a name. `next-ledger.json` holds 12 `vitest(no-hooks)` rows, and
  `jest(no-hooks)` exists, so that key would have let a swap through.

## Open questions

None.

## Findings

1. **Fixed on main since the first draft.** The draft found that five of the moved rules (`no-promises`,
   `no-effect-run-outside-edge`, `effect-functions`, `no-cause-squash` and `no-hand-tag`) never reached
   `kalfa/quality`, `kalfa/records` or `kalfa/secrets`: the kalfa product block listed ten packages by name and left
   those three out. #2369's pull request, https://github.com/kamp-us/tea-fabrika/pull/2381, made the block
   `kalfa/*/src/**` and added law K1 in `oxlint-plugins/config-blocks.test.ts`, which holds that every kalfa package's
   product files are reached. Nothing is left for a ticket. M2 reads the scope as main has it now.
