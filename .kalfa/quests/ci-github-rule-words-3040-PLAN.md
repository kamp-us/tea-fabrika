# Plan: Say what a GitHub workflow name and branch prefix can contain

[Ticket 3040](https://github.com/kamp-us/tea-fabrika/issues/3040), existing `@kalfa/ci` in `kalfa/`, not `next/`.
One pull request, `Closes #3040`. Keep both checks exactly as they are. Change only the words that explain them.

```ts
// Sketch: Settings.ts
export const Workflow = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.-]+\.ya?ml$/u))
  .annotate({
    title: "a YAML workflow file name",
    description:
      "Before the lowercase .yml or .yaml extension, use one or more ASCII letters, digits, underscores (_), dots (.) or hyphens (-). Give the file name, not a path, as in check.yaml.",
  })
  .pipe(Schema.brand("@kalfa/ci/github/Workflow"));

// Sketch: Branch.ts
export const BranchPrefix = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9-]+(?:\/[A-Za-z0-9-]+)*$/u),
)
  .annotate({
    title: "a branch prefix with one or more nonempty parts",
    description:
      "Separate parts with a single slash (/), as in kalfa-ci or build/check-2. Use only ASCII letters, digits and hyphens (-) in each part.",
  })
  .pipe(Schema.brand("@kalfa/ci/github/BranchPrefix"));
```

## How others do it

- [Elm's JSON decoder](https://github.com/elm/json/blob/1.1.3/src/Json/Decode.elm) lets the author explain a bad
  value in words with `fail` after decoding. [Erlang/OTP's `erl_error`](https://github.com/erlang/otp/blob/OTP-28.0/lib/stdlib/src/erl_error.erl)
  formats structured failures separately from the code that raises them. There is no UI or process design here:
  keep the existing separation between the check and the words a person reads.
- [GitHub's workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)
  names `.yml` and `.yaml` and puts workflows in `.github/workflows`. This setting takes only the file name, not
  that directory or a workflow ID. [W3C's error suggestion guidance](https://www.w3.org/WAI/WCAG22/Understanding/error-suggestion.html)
  recommends giving a known correction. Give both the character rule and a usable example, without relying on
  formatting or color. This is a start error, not a new screen; no mockups or screen captures apply.
- The direct precedent is [`Lookback` in PR 3028](https://github.com/kamp-us/tea-fabrika/pull/3028/files):
  `check(...).annotate({ title, description }).pipe(Schema.brand(...))`. Use that seam; no new helper, formatter,
  package or wrapper. Config's `wanted` reads the two annotations from the schema, not the separate description
  on the setting declaration. A title on its own still falls back to the pattern for the tail.

## What main does and what stays put

Read main at `e7fc8ee1126b016ecac1ea875a9282a7d949eccd`, [the issue and its comment](https://github.com/kamp-us/tea-fabrika/issues/3040),
[PR 3028](https://github.com/kamp-us/tea-fabrika/pull/3028) and [seed PR 3094](https://github.com/kamp-us/tea-fabrika/pull/3094/files).
A read-only probe of `started(toToml(...))` on main confirmed the issue comment: `a.json` and `a//b` both fail
with `SettingsError`, reason `invalid`, `.demo/demo.toml` (lines 2 and 3, respectively), and
“Expected a string matching the RegExp” followed by the raw pattern. On main the checks in
[`Settings.ts`](../../kalfa/ci/src/github/Settings.ts) and [`Branch.ts`](../../kalfa/ci/src/github/Branch.ts) have
neither annotation. B2 checks the key and reason; A15 rules out “Its schema names no rule.” for both keys but only
rules out `RegExp` for look-back. Neither existing law catches the reported wording.

Read the [lockfile](../../pnpm-lock.yaml) and the installed Effect 4.1.3 `AGENTS.md`, `src/Schema.ts`,
`src/SchemaAST.ts` and `src/internal/schema/annotations.ts`: `isPattern` uses the same RegExp for the check and writes
its `pattern` for JSON Schema; `.annotate` after `.check` supplies the check's metadata; `brand` keeps the AST and
the existing branded string type. [`check.ts`](../../kalfa/config/src/internal/check.ts) already chooses the title
and description and does not quote the refused value. [`internal/error.ts`](../../kalfa/config/src/internal/error.ts)
keeps the `SettingsError` tag, `invalid` reason, place and closing separate. The test stack is the existing
`@effect/vitest` 4.1.3, Vitest 5.1.2 and fast-check 4.10.2. No package change.

The search for branch prefixes, workflow file names, schema patterns and refusal words found
[decision 0089](../decisions/0089-a-settings-value-is-plain-data.md): settings remain branded plain data and the
editor's schema must take exactly what start takes. [The settings pattern](../patterns/settings.md) is `next/` only.
[CI's glossary](../../kalfa/ci/GLOSSARY.md) and [the settings table](../../kalfa/ci/README.md) keep their names.
No new domain word or `_Avoid_` entry. Is the new wording a setting? No: it explains a fixed rule, not a choice.

Keep the patterns and flags, brands, keys, scopes, defaults, public types, declarations, branch naming and workflow
lookup exactly as built. No edits to settings files, variables, workflows, secrets or permissions, no network calls
in the laws, and no new validation of files or Git refs. Editor validation stays exact; adding schema metadata is
not a change to what the editor accepts.

## Trace: a prefix with two slashes

```toml
[ci.github]
workflow = "check.yaml"
branch-prefix = "a//b"
```

1. The in-memory repo file parses as TOML and the workflow passes. The prefix reaches `BranchPrefix`, where an
   empty part fails the same pattern as before.
2. Config finds the setting and line 3. `wanted` uses the title and description instead of the `RegExp` fallback.
3. The error still stops start with `SettingsError`, reason `invalid`, the repo file and line 3, and the existing
   closing. Its `fault` begins `ci.github.branch-prefix is not a branch prefix with one or more nonempty parts.`
   It then says how to separate parts and what they may contain; it does not echo `a//b`. With `a/b`, the start
   succeeds and returns that exact prefix. In a file with only `workflow = "a.json"`, the workflow fault gives the two
   lowercase extensions, the character rule and a file-name example.

## Generators

Use `settingsTexture`, `goodPrefixes`, `badPrefixes`, `started` and `toToml` from
[`Settings.test-support.ts`](../../kalfa/ci/src/github/Settings.test-support.ts), unchanged. Use `it.effect.prop`
with 100 draws and no explicit seed. PR 3094 removes `SEED` as well as its imports in `Branch.test.ts` and
`Settings.test.ts`; do not depend on it. Pin a witness for every class so each plant is tested on every run.

- **(w1) Accepted workflow names:** append each of `.yml` and `.yaml` to a drawn `file`; pin `A0_.-z.yml`,
  `check.yaml` and `..yml` (the stem can be a dot).
- **(w2) Refused workflow suffix or missing stem:** use the valid drawn stem with `.json`, `.YAML` or no extension;
  pin `a.json`, `a.YAML`, bare `.yml` and empty text. With the exception of the empty and bare names, the stem passes
  the character rule.
- **(w3) Refused workflow stem or path:** keep the lowercase suffix and insert a slash, space or non-ASCII letter,
  such as `dir/check.yaml`, `a b.yml` and `é.yml`. Include backslash and trailing whitespace as pinned boundaries.
- **(p1) Accepted prefixes:** `goodPrefixes(drawn.branch)`, plus `A0/-b`, `-` and a part over 200 characters to
  preserve the prefix schema's lack of a length limit. These are schema cases, not claims about what Git accepts.
- **(p2) Refused prefix shape:** reuse empty text, `a//b` and `-a/` from `badPrefixes`; add `/a` and a doubled slash
  between drawn valid parts. All nonempty parts use allowed characters.
- **(p3) Refused part characters:** reuse `.a`, `a.lock` and `a:b` from `badPrefixes`; include an underscore, space
  and non-ASCII letter. Pin a bad character in the second part after a valid first part, such as `ok/a_b`.
- **(t) Non-text inputs:** pin a number, a boolean, null and an object at the direct schema boundary. No generation
  needed: these exercise the single base-string rejection before the patterns. Do not route these through `toToml`.

## Laws

Both laws go in `kalfa/ci/src/github/Settings.rule-words.test.ts`. They check behavior, not source shape. Keep B1,
B2, A14 and A15 as they are. No new lint or type law; there is no new interface or brand.

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Kind and inputs                                        | Plant (wrong product code that turns it red)                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A16: Each refusal gives the rule, not the pattern.** Start the in-memory repo file for each refused text in (w2), (w3), (p2), (p3). Vary one setting at a time; give prefix cases a valid workflow and let workflow cases use the default prefix. Inspect the typed failure as in `Settings.test.ts`, using `Exit.isFailure` and `Cause.findError`. Assert `SettingsError`, `invalid`, the repo place `.demo/demo.toml` and its line (2 for workflow, 3 for prefix), and the title and actionable description in `fault`. Assert no `RegExp`, raw pattern, “Its schema names no rule.” or refused input (use `a.json` and `a//b` for the last assertion, since other samples may overlap the advice). | In-memory property test                                | (w2)/(p2): leave either schema bare or put words only on `Setting.withDescription`: that key prints a regex. (w3)/(p3): drop the description: regex returns; drop the title: “a valid value” returns. Say “a path”, omit the allowed characters, or tell a person to enter a single part: the affected advice fails.                                   |
| **A17: Only the words change.** Compare `Schema.is(Workflow)` and `Schema.is(BranchPrefix)` to test-local copies of the two main patterns, with a string type check in the oracle; never import the product patterns as the expected answer. Also compare the standalone schemas' emitted JSON Schema `pattern` to those copies' `.source` via `Schema.toJsonSchemaDocument`. B2 already checks that the group reads valid values back as written.                                                                                                                                                                                                                                                      | Property test, (w1), (w2), (w3), (p1), (p2), (p3), (t) | (w1): remove the `a?` or ban a dot in the stem; (w2): drop the suffix requirement, allow an empty stem or add `i`; (w3): permit a path or a space; (p1): disallow `/` or cap a part at 200; (p2): accept an empty part; (p3): permit `_` in a part; (t): accept a number alongside text. Drop the emitted pattern and the JSON Schema assertion fails. |

## Files

| File                                              | Product lines expected      | What                                                        |
| ------------------------------------------------- | --------------------------- | ----------------------------------------------------------- |
| `kalfa/ci/src/github/Settings.ts`                 | About 6 added               | `Workflow` title and description only.                      |
| `kalfa/ci/src/github/Branch.ts`                   | About 6 added               | `BranchPrefix` title and description only.                  |
| `kalfa/ci/src/github/Settings.rule-words.test.ts` | 0 (about 80–110 test lines) | A16 and A17, with existing support imports and local cases. |

## Size

1. **Name both rules at startup.** Three files, about 12 product lines and 80–110 test lines, roughly half an
   agent hour. One slice: write the laws first, see A16 fail for both settings on main and A17 pass, then apply the
   annotations and see both pass. Check the plants without keeping any of them in the diff.

Builder checks: format and lint, then run
`nice -n 15 pnpm exec vitest run kalfa/ci/src/github/Settings.rule-words.test.ts kalfa/ci/src/github/Settings.test.ts kalfa/ci/src/github/Branch.test.ts`.
Run `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ci`; use the normal affected and repo gates at
handoff. No host-only law or real GitHub run is needed.

## Calls and limits

- Follow `Lookback` and leave the checks in place (99%): it fixes the exact fault without copying validation.
- Use a separate test file and keep support unchanged (99%): the seed PR changes the two current suites and removes
  `SEED`; it does not edit the fixture support this plan uses.
- Use literal correction text with examples (95%): the examples are accepted by the current checks, and the words
  cover the exact alphabets and shapes. This is proposed user-facing copy for plan review, not a new owner policy.
  No owner-only question.
- The plan does not show that a workflow file exists or that Git can create every branch with an accepted prefix.
  Tests cover the repo-file start path, the schema and what it emits, not every diagnostic source or editor.

## Findings

`BranchPrefix` does not impose Git ref or file-system length limits. Its pattern has `+` with no upper bound;
`Branch.ts` applies `PART = 200` to build-id chunks later, not to the supplied prefix. The plan preserves this
boundary and does not promise that a valid setting is a valid Git ref in every repository.
