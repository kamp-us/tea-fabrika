# Plan: one generic `Laws` type for the shared laws and the laws of fetch (#2863)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2863. Today's tooling, `kalfa/git` only. Test-support code only:
no product line changes, and no law's claim changes.

## The answer

Make `Laws` in `kalfa/git/src/SharedChecks.test-support.ts` generic, with the Repository `Subject` as its default.
Delete `FetchLaws` from `Fetch.subject.test-support.ts`. The four fetch groups write `Laws<FetchSubject>`.

```ts
// SharedChecks.test-support.ts, replacing line 360-361
/** One group of laws, registered for one subject at one run setting. The shared laws of Repository take `Subject`. */
export type Laws<S = Subject> = (subject: S, run: Run) => void;
```

```ts
// Fetch.holds.test-support.ts (answers, remotes, credentials the same)
import { recorder, type Hold, type FetchSubject } from "./Fetch.subject.test-support.ts";
import type { Laws } from "./SharedChecks.test-support.ts";

export const holds: Laws<FetchSubject> = (subject, run) => {
```

The 11 `SharedLaws.<group>.test-support.ts` files, `SharedLaws.test-support.ts` (`satisfies Record<string, Laws>`) and
the K7 text guard in `Package.test.ts:325` (`export const ${own}: Laws = (`) stay as they are: bare `Laws` still means
`Laws<Subject>`.

## How others do it

- A generic type alias with a default type parameter is plain TypeScript (TypeScript handbook, "Generics", generic
  parameter defaults, since TS 2.3). It is the known way to widen a type that has one common use without touching that
  use.
- In Elm terms a law group is just a function `subject -> run -> tests`; the subject is the only thing that varies,
  so it is the type parameter. Nothing here touches tea or Effect.

## Where the type lives, and does lint mind

Checked on main, by reading the configs, not by running them:

- **`lint:layers`**: `layer-rules.json:574-577` puts all of `kalfa/git/src` in one layer, `kalfa-git`. An import inside
  one layer is never an edge "up the stack", so a Fetch file importing SharedChecks is fine.
- **`lint:boundaries`**: `boundary-rules.json:134` maps `kalfa/git` to one scope, `kalfa-git`, with no features, so
  there is no B1/B3/B4 edge to break.
- **`lint:dead`**: `Laws` stays exported and used (now by 15 files). `FetchLaws` is deleted, not left behind, so no
  unused export appears.
- **Cycles**: no lint script runs `code-graph --cycles`, and oxlint has no import-cycle rule on. The new edge is
  `import type`, erased at run time. A type-only loop already exists today and nothing flags it:
  `SharedChecks -> (type) RepositoryTest -> SharedLaws.test-support -> SharedLaws.* -> SharedChecks`, and
  `Fetch.subject -> (type) RepositoryTest -> Fetch.test-support -> Fetch.* -> Fetch.subject`. This change adds
  `Fetch.* -> (type) SharedChecks`, which is the same kind.

Homes weighed:

1. **SharedChecks, generic with a default (picked, 80% sure).** Smallest diff, no edits to the 11 group files or K7.
   Cost: SharedChecks' header says it serves "the shared laws of Repository", so the header gains one clause saying the
   laws of fetch take its `Laws` too.
2. Beside `Run` in `Rebase.test-support.ts:48`. Every caller already imports `Run` from there, so no new edges. But
   that file is the rebase group; putting a second shared type there deepens a misplacement (see Findings).
3. `Laws.test-support.ts`. The name fits, but it would need `Run` from `Rebase.test-support.ts`, which imports values
   from `Laws.test-support.ts`: a new two-file loop for no gain.
4. No default, `Laws<Subject>` written out in all 11 group files. Clearer at each site, but 11 more files, a `Subject`
   import in most, and the K7 guard's text changes. The default reads fine because Repository's laws are the common
   case.

## One value traced

`Fetch.test-support.ts:38` builds `run` and calls `holds(subject, run)` with `subject: FetchSubject`. `holds` is typed
`Laws<FetchSubject>`, so `subject` in its body is `FetchSubject` and `subject.seed(remote, local, settings)` checks
against `FetchSubject.seed`, as it does today through `FetchLaws`. In `SharedLaws.reads.test-support.ts:27`,
`reads: Laws` is `Laws<Subject>`, so `subject` stays the Repository `Subject`. Same types as before, one name.

## Laws

No new laws: the claim of every law is unchanged, and the change is to a type name. What holds the line:

| Id  | Kind                                       | Claim                                                                                 | Generated inputs                 | Plant (turns it red)                                                                                                                                              |
| --- | ------------------------------------------ | ------------------------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | type (`tsc --noEmit`, kalfa/git typecheck) | Each fetch group's `subject` is a `FetchSubject`; each shared group's is a `Subject`. | No: a type check, not a run.     | Write `Laws<S = Subject> = (subject: Subject, run: Run) => void` (ignore `S`): `subject.seed(remote, local, settings)` in the fetch groups no longer type-checks. |
| K7  | test, existing, `Package.test.ts:296`      | Each group file defines its own group as `export const <g>: Laws = (`.                | No change.                       | Drop the default (`Laws<S>`): the 11 group files fail typecheck (missing type argument).                                                                          |
| Run | test, existing                             | Every law of fetch and every shared law still passes.                                 | Their own generators, unchanged. | None new; same laws, same seeds.                                                                                                                                  |

## Files

| File                                              | Change                                                                         | Product lines expected         |
| ------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------ |
| `kalfa/git/src/SharedChecks.test-support.ts`      | `Laws` gets `<S = Subject>`; header comment gains the fetch clause.            | 0 (about 3 test-support lines) |
| `kalfa/git/src/Fetch.subject.test-support.ts`     | Delete `FetchLaws` and its doc line (85-86).                                   | 0 (minus 2)                    |
| `kalfa/git/src/Fetch.holds.test-support.ts`       | Import `type Laws`, `type FetchSubject`; type `holds` as `Laws<FetchSubject>`. | 0 (about 3)                    |
| `kalfa/git/src/Fetch.answers.test-support.ts`     | Same for `answers`.                                                            | 0 (about 3)                    |
| `kalfa/git/src/Fetch.remotes.test-support.ts`     | Same for `remotes`.                                                            | 0 (about 3)                    |
| `kalfa/git/src/Fetch.credentials.test-support.ts` | Same for `credentials`.                                                        | 0 (about 3)                    |

## Size

1. One slice, one commit: the six files above. About 15 lines, under an agent hour. Checks: `pnpm format`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`, then `pnpm lint` (the full one, since a PR's
   CI skips `lint:dead`, `lint:layers` and `lint:boundaries`).

## Glossary

No new domain word. `kalfa/git/GLOSSARY.md` needs no edit.

## Findings

- `Run`, the run setting every law group takes, lives in `Rebase.test-support.ts:48`, the rebase group's own file, and
  `SharedChecks`, `SharedLaws.test-support.ts` and `Fetch.subject.test-support.ts` all import it from there. It and
  `Laws` belong together in a neutral file. Not fixed here; worth its own small ticket.
- The rebase and squash groups (`Rebase.test-support.ts:210, 292, 522`, and Squash's) are written as
  `(subject: Subject, run: Run): void` functions, not as `Laws` values, and only pass as `Laws` through
  `SharedLaws.test-support.ts`'s `satisfies`. Harmless; K7 exempts them on purpose.

## What this plan cannot tell us

I did not run `pnpm lint` or `code-graph`; the lint answers come from reading `layer-rules.json`,
`boundary-rules.json`, `.oxlintrc.json` and the `code-graph --help` text. The build step's `pnpm lint` run is the proof.

## Unresolved questions

None for the owner.
