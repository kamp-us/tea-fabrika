Approved by the lead agent, builds 0054, 0555, 0579, 0584, 0589 and 0594; body 5b83e3719c18
Plancheck-Version: 3

# The mock sweep in `oxlint-plugins/`: its one `vi.fn` becomes a plain list, and the folder is locked at zero

```ts
// oxlint-plugins/no-question-word-key.test.ts:260, today
const report = vi.fn();
const context: Pick<Context, "report"> = { report };
// ...
expect(report.mock.calls).toEqual(keys.map((key) => [{ node: key, message }]));

// after: the test owns a plain list of what the rule reported
const reports: Array<Diagnostic> = [];
const context: Pick<Context, "report"> = { report: (diagnostic) => void reports.push(diagnostic) };
// ...
expect(reports).toEqual(keys.map((key) => ({ node: key, message })));
```

```jsonc
// .oxlintrc.json: one new override. The folder list grows as each folder reaches zero.
{
  // 0555, 0579: no test makes a stand-in or watches a call with vi. A folder joins `files` in the
  // slice that takes it to zero; the last one makes the list next/ and the three tooling folders.
  "files": ["oxlint-plugins/**"],
  "rules": {
    "vitest/no-restricted-vi-methods": [
      "error",
      {
        "fn": "Watch calls with a Recorder, or keep a plain list the test owns.",
        "mock": "Give the code a service and provide a test layer.",
        "doMock": "Give the code a service and provide a test layer.",
        "spyOn": "Put the call behind a service and record it in the law's layer.",
        "stubEnv": "Read through Config and provide a ConfigProvider layer.",
      },
    ],
  },
}
```

All of this is our tooling, the `oxlint-plugins/` folder. Today's app is not touched, and `next/`
is not touched. It builds (no `vi` mock,
spy or env stub in a test) (the
Recorder replaces `vi.fn`)
(a test gets its tools from our test package), on
(no list lets broken code pass)
and (one pull request per
sweep). (Amendment 2026-11-15: the decisions named here.)

## The answer first

- **One slice on the sweep's one fold branch, `fabrikalfa/mock-fold`, about 45 lines, no product
  code** (amended 2026-11-15; first "one pull request"). It rewrites the folder's one `vi.fn`, adds
  the lock rule for the folder, plants it, and notes it in the folder's README.
- **The count, again on main at `f7169af`** with `nice -n 19 rg --hidden -g '!node_modules' -o`
  for `\bvi\.(fn|spyOn|mock|doMock|stubEnv)\(` and `toHaveBeenCalled\w*`: 1 `vi.fn(` call
  (`oxlint-plugins/no-question-word-key.test.ts:260`), 0 `toHaveBeenCalled*`, 0 `vi.spyOn(`.
  The other 2 matches are text in plants (`oxlint-plugins/builtin-plants.ts:699-700`), not calls.
  The recorder plan's row (1, 0, 0) holds.
- **What the `vi.fn` watches:** an oxlint `report` callback, the one `Context` member the rule
  calls. It is a callback handed to a rule, not a service, so there is nothing for the Recorder to
  wrap. The recorder plan's row says what replaces it: a plain list the rule test owns. No product
  change comes first.
- **The lock exists in oxlint, and no folder has it on yet.** `vitest/no-restricted-vi-methods` is
  the rule 0555 names. Probed in this session on the installed oxlint 1.90.0 (the lockfile): it
  refuses `vi.fn()` and `vi.spyOn(...)` with the given message, and it also refuses `v.fn()` after
  `import { vi as v } from "vitest"`, the gap 0555 said the lint pull request plants to find out.
- **Call, 85%: the lock bans `fn` too, beside 0555's four.** 0579 says the Recorder replaces the
  `vi.fn` uses, so a folder at zero keeps no `vi.fn`; banning it is that ruling applied, not a new
  one. The doubt: 0555's sketch lists only four methods. What would settle it: the lead reading
  0579's "It replaces" line as covering a callback with no service, which the recorder plan's row
  already does.
- **Open questions: none.**

## How others do it

- **oxlint and eslint-plugin-vitest.** `vitest/no-restricted-vi-methods` is a port of
  `vitest/no-restricted-vi-methods` in `eslint-plugin-vitest`, itself after Jest's
  `jest/no-restricted-jest-methods`: an object of method name to message. Read in this session by
  running it, not from its docs page (not fetched).
- **A plain list for a callback is how ESLint's own rule tests watch `report`.** ESLint's
  `RuleTester` collects every `context.report` into a list of messages and compares the list
  (`lib/rule-tester/rule-tester.js` in `eslint/eslint`, from memory, not fetched). This folder's
  own laws do the same through oxlint's `RuleTester` (`oxlint-plugins/plants.test.ts:310`).
- **Effect's own tests** use `vi.fn` in places (0555's Context counted their `vi.spyOn`); we are
  stricter, as 0555 says.

## The shape

The one law that changes is the `format` law at `oxlint-plugins/no-question-word-key.test.ts:259`.

```ts
import type { Context, Diagnostic, ESTree } from "@oxlint/plugins";
import { expect, it } from "vitest"; // `vi` leaves the import

it("format: diagnostic names the five words and offers no autofix", () => {
  const reports: Array<Diagnostic> = [];
  // This diagnostic check supplies only the Context method this rule calls.
  const context: Pick<Context, "report"> = {
    report: (diagnostic) => void reports.push(diagnostic),
  };
  const visitor = noQuestionWordKey.create(context as Context);
  // ... the same keys and the same loop as today ...
  expect(reports).toEqual(
    keys.map((key) => ({
      node: key,
      message:
        "Name this key with the noun for the value it holds: where, why, what, who and how are question words, never names.",
    })),
  );
});
```

- `Diagnostic` is exported by `@oxlint/plugins` 1.90.0 (`index.d.ts:4114`), and `report` takes
  exactly one argument (`report(this: void, diagnostic: Diagnostic): void`, `index.d.ts:3891`). So
  the list of single values loses nothing that `mock.calls`' list of argument lists held.
- The law keeps every part it has: the five words reported once each, in order, the `Identifier`
  key `why` not reported, the exact message, and no `fix` or `suggest` field (`toEqual` on the
  whole object refuses an extra key).
- The `context as Context` cast stays as today, with its comment: the rule reads only `report`.
- The lock is the override in the second block at the top, placed after the `oxc/no-accumulating-spread`
  override (the first in `overrides`, `.oxlintrc.json:423`). It is an error, with no warn line and
  no list of leftovers.
- **Is this a setting?** No: a lint rule's scope is the repo's own code rule, not a choice a
  person makes in `fabrika.toml`.

**Amendment (2026-11-16, lead ruling): the lock is a pair.** oxlint's
`vitest/no-restricted-vi-methods` does not refuse a call chained onto the `vi` call, in oxlint
1.90.0 (the lockfile's) and 1.93.0 alike: `vi.spyOn(console, "warn").mockImplementation(() => {})`
and `vi.fn().mockReturnValue(1)` pass, while the same call in parentheses is refused. The proof is
the last `false` lines of `VI_METHODS` in `oxlint-plugins/builtin-plants.ts` on
`fabrikalfa/mock-app-e2e-s1` at `f02b31948`, and the row
`field/runs/2026-11-15-mock-app-e2e-tests1.json`. So every block of the lock sets two of oxlint's
own rules over the same files: `vitest/no-restricted-vi-methods`, kept on as it is, and the
built-in `eslint/no-restricted-properties` with one `object: "vi"` entry for each member the
block bans, each with the same message as that member's entry in the vitest rule.
`no-restricted-properties` matches the member access `vi.spyOn` itself, so it refuses the call
with another call chained on; the vitest rule keeps what only it sees, such as `v.spyOn` after
`import { vi as v }`. Both are trusted rules, as
asks, and no rule of ours is
written. The upstream issue is [oxc#29656](https://github.com/oxc-project/oxc/issues/29656),
filed by the lead: `vitest/no-restricted-vi-methods` misses chained calls. The
`no-restricted-properties` half stays until oxc fixes it.

```jsonc
// .oxlintrc.json, the lock as a pair (amendment 2026-11-16, lead ruling). A sketch; one block.
{
  "files": ["oxlint-plugins/**"],
  "rules": {
    // Kept on as it is: the same members, with the same messages as below.
    "vitest/no-restricted-vi-methods": ["error", {/* fn, mock, doMock, spyOn, stubEnv */}],
    "eslint/no-restricted-properties": [
      "error",
      // Written out again, since an override replaces options: the four Reflect entries (`Reflect.get`, `Reflect.set`, `Reflect.has`, `globalThis.Reflect`), of the Reflect ban's tooling block, which has no `JSON.parse` entry.
      {
        "object": "vi",
        "property": "fn",
        "message": "A stand-in for a platform object is Stub.make; a watched call is a Recorder.",
      },
      {
        "object": "vi",
        "property": "mock",
        "message": "Give the code a service and provide a test layer.",
      },
      {
        "object": "vi",
        "property": "doMock",
        "message": "Give the code a service and provide a test layer.",
      },
      {
        "object": "vi",
        "property": "spyOn",
        "message": "Put the call behind a service and record it with a Recorder.",
      },
      {
        "object": "vi",
        "property": "stubEnv",
        "message": "Read through Config and provide a ConfigProvider layer.",
      },
    ],
  },
}
```

- **The `vi` entries join the list these files already take.** A block's options for a rule
  replace an earlier block's, they do not merge, and oxlint takes the last matching block's. So the
  lock's `no-restricted-properties` list writes out again every entry its files take today, at that
  block's level, and the lock's block sits after that block, the way the Reflect ban's blocks write
  out the `JSON.parse` entry (`.oxlintrc.json` on main at `b490a3203`). On main `oxlint-plugins/**` takes the Reflect ban's tooling block (the three tooling folders, at `error`, the four Reflect entries), so the lock is one block for `oxlint-plugins/**`, as the sketch shows; the other two tooling folders keep that block as it is. At `warn`, a `vi`
  fire still blocks: `pnpm lint` lets only a `JSON.parse` fire of this rule advise
  (0523, the advice map `pnpm lint` reads). No file loses an entry, and no file gains one but the
  `vi` entries. Whichever slice lands later carries the entries the others landed first: another folder's `vi` entries, or any new set.
- **The plant, red first.** The lock's law runs a second plant beside node's `VI_METHODS`:
  `VI_PROPERTIES`, under the code `eslint(no-restricted-properties)` as `REFLECT` is, in every
  path of every block that sets the vitest rule, through the same scenario. Refused:
  `vi.spyOn(console, "warn").mockImplementation(() => undefined)`, `vi.fn().mockReturnValue(1)`,
  and one plain call of each banned member. Taken: `vi.hoisted(() => 1)`, `vi.waitFor(() => 1)`,
  a comment, a string and `other.fn()`. A line is held by the lock when either plant refuses it.
  Red first: drop the block's `vi` entries from `no-restricted-properties`, and the two chained
  lines are not refused, so the law is red; with them back, it is green. The plants of the entries
  written out again, such as `REFLECT`, still pass in each locked path, which shows no entry was
  lost.
- **`VI_METHODS`' chained lines.** `VI_METHODS` keeps recording what the vitest rule does alone,
  so its chained lines stay `false` under its own code. They are no longer a miss of the lock: the
  pair refuses them, through `VI_PROPERTIES`.
- **The `vitest(hoisted-apis-on-top)` plant** keeps its `vi.mock("./b.ts")` line. The pair now also fires `eslint(no-restricted-properties)` on it, and `plants.test.ts` reads each plant's lines under its own code only, so that plant stays as it is, as the bullet below says for the vitest rule.

## One value traced

The key `"what"` goes through the rewritten law: the visitor's `Property` handler sees a `Literal`
key whose value is a question word, calls `context.report({ node, message })`, the arrow pushes
that one object, and `reports[2]` is `{ node: keys[2], message: "Name this key ..." }`. The
`Identifier` key `why` reaches the same handler, is left to `eslint(id-denylist)`, and adds
nothing, so `reports.length` is 5.

## Laws

Current rule for new or rewritten properties: use `it.prop` or `it.effect.prop`
with Schema inputs. The `fc.*` names in the rows below describe the source read for this plan,
not a future runner choice. Keep every input range, size, run count, pinned case and failure
check. Keep a fast-check input only with an explicit nearby 0411 reason for unsupported data
or an edge case. Set the shared seed 119120 once in package setup, never on a law, and verify
that moving a runner keeps the same first failing case.

| Law                                                                                                                                                                                                                                                                                                                                                                                                      | Kind (lint, type or test?) | Generator                                                                                                          | Plant                                                                                                                                                                                                                                                                                                                                                                      | Where                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| M1, the `format` law: the rule reports each of the five question-word keys once, in order, with the one message and no autofix, and does not report an identifier key                                                                                                                                                                                                                                    | test                       | format: the one exact message, over the five fixed words; the generated laws above it in the file stay as they are | in `oxlint-plugins/no-question-word-key.ts`, add `fix: () => null` to the report object, or skip the report for `"how"`: `reports` differs from the expected list and M1 is red                                                                                                                                                                                            | `oxlint-plugins/no-question-word-key.test.ts` |
| M2, the lock refuses `vi.fn`, `vi.spyOn`, `vi.mock`, `vi.doMock` and `vi.stubEnv`, and `v.fn` after `import { vi as v }`, in a test file under `oxlint-plugins/`, and takes a plain list. Amendment 2026-11-15 (merge session ruling 2): this is node's M1 run under `oxlint-plugins/`, and its plant lines are node's shared `VI_METHODS` set, with this plan's `v.fn` and plain-list lines added to it | test, of a lint rule       | scenario: the real oxlint over the planted file through the repo's own config, as every built-in plant runs        | delete the new override: the six refused lines stop firing and M2 is red. Before the override exists M2 is red the same way. Amendment 2026-11-16 (lead ruling): the lock is the pair, and this law also runs `VI_PROPERTIES` (see the lock's amendment): drop the block's `vi` entries from `eslint/no-restricted-properties`, and its chained lines are not refused, red | `oxlint-plugins/builtin-plants.ts`            |
| M3, the lock is on only where the folder is at zero: it fires on a planted `vi.fn()` under `oxlint-plugins/` and not on the same line under `next/` or `packages/`                                                                                                                                                                                                                                       | test, of a lint config     | scenario: the "rules that apply by path" block's `plantIn`                                                         | (a) move the rule to the root `rules`: the `next/` and `packages/` rows turn red. (b) drop `oxlint-plugins/**` from `files`: its row turns red                                                                                                                                                                                                                             | `oxlint-plugins/plants.test.ts`               |
| M4, the folder is at zero: `pnpm lint` passes with the lock an error, and no `oxlint-disable` line names it                                                                                                                                                                                                                                                                                              | lint                       | lint                                                                                                               | put back `const report = vi.fn();`: `pnpm lint` exits 1 and names `no-question-word-key.test.ts`                                                                                                                                                                                                                                                                           | `oxlint-plugins/no-question-word-key.test.ts` |

- **The plant entry for M2,** a sketch, in the `vitest` group of `BUILTIN_PLANTS`:

  ```ts
  {
    code: "vitest(no-restricted-vi-methods)",
    file: "planted.test.ts",
    prelude: [TEST, 'import { vi as v } from "vitest";'],
    lines: [
      ["const a = vi.fn();", true],
      ["const b = v.fn();", true],
      ['vi.spyOn(console, "log");', true],
      ['vi.mock("./c.ts");', true],
      ['vi.doMock("./d.ts");', true],
      ['vi.stubEnv("E", "f");', true],
      ["const g: Array<string> = []; g.push(\"h\");", false],
    ],
  },
  ```

- **The `vitest(hoisted-apis-on-top)` plant** (`builtin-plants.ts:699`) plants `vi.mock("./b.ts")`
  as its allowed line. Its planted file sits under `oxlint-plugins/`, so the lock now fires on that
  line too. `plants.test.ts` reads each plant's lines under its own code only
  (`plants.test.ts:77`), so that plant stays as it is; 0555's "the plant changes when the lint rule
  lands" does not apply to a per-code read. The tests step checks this by running the file, and if
  it is wrong it reports it rather than weakening the plant.
- **The plants are this plan's expectation from reading and one probe, not a run** of
  `plants.test.ts`. The tests step runs each one, sees it red, and takes it out again.
- Lint, type or test? M4 is the shape check, and it is lint. M2 and M3 test that the config does
  what it says. M1 is a test. No type law.
- No host-only law, no `.integration.` or `.visual.` file, no secrets.

## Steps

**Amendment (2026-11-15, merge session ruling 1).** The slice opens no pull request of its own. It
lands on the mock sweep's one fold branch, `fabrikalfa/mock-fold`, in its one pull request (0589,
amended 2026-11-15), after these steps, one fresh agent each, in its own box.

1. **Tests:** writes M1 to M4: the rewritten law, the override, the plant, the path rows and the
   README line. Every changed file is an exam path or the lint config, so it owns them all.
2. **Build:** no product code to write. It runs the checks (`pnpm lint`, the two test paths) at the
   tests step's head and reports green, or sends back. Expected to change no file.
3. **Review:** the one review of the whole diff against this plan, 0555 and 0579.

## Files

| File                                          | Owner | Product lines expected | Change                                                                                                                                                                                                            |
| --------------------------------------------- | ----- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oxlint-plugins/no-question-word-key.test.ts` | tests | tests                  | M1: the `vi.fn` becomes a plain list, `vi` leaves the import, about 6 lines                                                                                                                                       |
| `.oxlintrc.json`                              | tests | none                   | M2 to M4: the one override after the `oxc/no-accumulating-spread` one, about 15 lines                                                                                                                             |
| `oxlint-plugins/builtin-plants.ts`            | tests | tests                  | M2: the plant entry, about 14 lines                                                                                                                                                                               |
| `oxlint-plugins/plants.test.ts`               | tests | tests                  | M3: three rows in the "rules that apply by path" block, about 10 lines                                                                                                                                            |
| `oxlint-plugins/README.md`                    | tests | docs                   | one paragraph after the `oxc/no-accumulating-spread` one: the lock went on for this folder on its slice, by an override whose `files` grows per folder, with `fn` banned too, and the renamed-import probe result |
| `oxlint-plugins/**`, `oxlint-plugins/`        | tests | none                   | not changed beyond the files above: named by the override's `files` and by the text                                                                                                                               |
| `oxlint-plugins/no-question-word-key.ts`      | tests | none                   | not changed: M1's plant is made here and taken out again                                                                                                                                                          |

## Validation

Every local test selection first needs the lead to read its actual code, helpers and cleanup under 0594. A listed filename or an old no-host-only statement is not local clearance. Protected resource laws run only on an eligible disposable CI runner; preserve the guard and obtain their actual proof before the first review.

With concurrent workers, local safe test runs use `nice -n 19 pnpm exec vitest run
--maxWorkers=1` on the named narrow paths. Keep the repo's shared-resource caps. Planned doc
comments carry no `@stability` before the first release; citations of Effect's own source
tags are historical source facts.

- The tests step, under `nice -n 19 pnpm exec vitest run --maxWorkers=1`, one path at a time:
  `oxlint-plugins/no-question-word-key.test.ts`, then `oxlint-plugins/plants.test.ts`.
- `pnpm format`, then `pnpm lint` with `NODE_OPTIONS=--max-old-space-size=6144`. Lint is M4.
- The lead, not a step, runs the changed tests once at the end and the one type check, which
  covers the new `Diagnostic` type import.
- The lead reads the diff for any `oxlint-disable` line that names the lock. There must be none.

## Size

Confidence in the line counts: 90%; the doubt is how many path rows M3 needs.

1. The rewrite, the lock, its plants and its README line, one slice on the fold branch (amended
   2026-11-15; first "one pull request"): 0 product lines, about
   30 test lines, about 15 config lines and 3 lines of docs. 45 lines.

Priced from the rows in `field/runs/` for 2026-11-10 to 2026-11-15 at list price, as the recorder
plan priced them, scaled down for a slice this small: a tests step about $4, a build that only runs
checks about $2, a review about $2, and one likely send-back about $3.

Estimate: 4 steps, $11

## Records

- **What is lost if not written now:** the before count (1, 0, 0 at `f7169af`) and the probe that
  the lock catches a renamed `vi` import. Both go in the tests run row and the pull request body.
- `oxlint-plugins/README.md`, as in the files table.
- `field/runs/` rows for each step.
- No glossary row: no word is coined. No pattern doc: the Recorder pattern doc already covers the
  service case, and a plain list for a callback is too small a shape to need one.

## What this cannot tell us

- **Whether the rewrite type-checks.** It was read, not compiled. The likeliest miss is the arrow's
  `void reports.push(...)` against `report`'s `void` return, which should be fine.
- **The other two tooling folders.** The lead scripts' folder and the CI scripts' folder have 0 real calls on main too;
  their 6 and 0 matches are text in test data and a comment (0555's Context names them). Whether
  their own slices join the lock's `files` at once is the lead's call on those slices, not this plan.
- **Other ways around the lock:** `vi["fn"]()` or a `vi` passed through a variable. The probe did not
  try them, and M2 does not plant them.
- **When the hold moves:** 0555 says the ban may later be held by `@kalfa/vitest` exporting no `vi`,
  or by `anti-slop/no-module-mocking`. This override is the hold until then.

## Open questions

None.

## Findings

None.
