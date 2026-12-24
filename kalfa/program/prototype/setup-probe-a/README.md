# Probe A: setup inside `Program.implement`

Throwaway, for ticket 4078. It is a study on revision `29564882732f35c52261b0a7784c49e70954f832`. No product file changed.

**Question:** can the original `.of` with private closures live inside `Program.implement`, while a mismatched handler is still refused before
setup runs?

**Answer:** not in any form tried here. A form that keeps `.of` and its closures whole (`of`, `names`, `table`) lets some mismatched table
past `bind`. The two forms that refuse every mismatch before setup (`given`, `yield`) move the handlers out of the closure.

Every form ends in the real `Program.implement`, and the real `Program.bind` judges it.

| Form         | What the author writes                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------- |
| `today`      | the control                                                                                        |
| `of` (A1)    | `implement(D, Effect.gen(function* () { ...; return D.of({ ... }) }))`                             |
| `names` (A2) | `implement(D, { inputs: ["a", "b"] }, <the same Effect>)`                                          |
| `table` (A2) | `implement(D, setup, (use) => D.of({ ... }))`, called once at bind time with a stand-in for `use`  |
| `each` (A2)  | `implement(D, setup, { inputs: { a: (use) => (data, given) => ... } })`                            |
| `given` (A2) | `implement(D, setup, { inputs: { a: (data, given, use) => ... } })`                                |
| `yield` (A2) | today's `implement`; a handler does `const { ... } = yield* mine`, where `mine = privately(setup)` |

## Cases, all by a run

"Refused" is by the real `bind`, with 0 setup calls. "Late" means `bind` accepts, setup runs once, and the first message dies.
Every bad table is one an untyped caller could write, so N1 to N3 are N8 too.

|                                          | today        | of          | names       | table           | each                   | given        | yield        |
| ---------------------------------------- | ------------ | ----------- | ----------- | --------------- | ---------------------- | ------------ | ------------ |
| V1 three programs, same trace            | yes          | yes         | yes         | yes             | yes                    | yes          | yes          |
| V2 setup apart, types inferred           | no setup     | yes         | yes         | yes             | yes                    | yes          | yes          |
| V3 one closure for both                  | a module's   | yes         | yes         | yes             | yes                    | yes          | yes          |
| V4 an input named `outputs`              | yes          | yes         | yes         | yes             | yes                    | yes          | yes          |
| N1 missing                               | refused      | **late**    | **late**    | refused         | refused                | refused      | refused      |
| N2 one too many                          | refused      | **late**    | **late**    | refused         | refused                | refused      | refused      |
| N3 not a function                        | refused      | **late**    | **late**    | refused         | refused                | refused      | refused      |
| N4 second path, bad                      | no such path | **late**    | **late**    | **late**        | no such path           | no such path | no such path |
| N5 spread or computed, bad               | refused      | **late**    | **late**    | refused         | refused                | refused      | refused      |
| N6 a twin's table                        | refused      | **late**    | **late**    | refused         | refused                | refused      | refused      |
| N7 undeclared service, untyped           | at the step  | at the step | at the step | at the step     | at the step            | at the step  | at the step  |
| N8 untyped caller                        | refused      | **late**    | **late**    | refused, but N4 | refused, but see below | refused      | refused      |
| N9 loaded declaration has one more input | refused      | **late**    | refused     | refused         | refused                | refused      | refused      |

- Not in the pinned cases: a table with an `init`. A declaration does not name `init` or `timeout`, so `of` cannot tell `bind` that there is
  one. My `of` dies late with `handler init`. `names` lists it, `table`, `each` and `given` show it. In `yield` an `init` or an output cannot
  reach the private value: the types ask for a step. `timeout` was not run.
- `names`: the list was right in N1 to N6 and the table wrong. The list is checked, and it proves nothing about the table.
- `each`: the entry is checked. The handler it makes is not: an entry that makes no function is late (`holes.test.ts`).
- N5, good names by spread or computed key: accepted and run in every form.
- N4, two good tables: accepted in every form.
- N7: `bind` never sees it, today neither. The types refuse it.

## The smallest counterexamples

`holes.test.ts`. They type-check with no `any`, no cast and no `!`. All use one trick: a property may be read as optional, and an optional one
may be deleted.

## How the first errors read

`diagnostics.json` has the whole text of each. "Runtime" is what `bind` answers, or for a late one what the process dies of.

|                                                 | Runtime, refused at `bind`                                                                   | Runtime, late                                                              |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| missing, extra, not a function                  | `InvalidProgram`, reason `handler`, path `inputs.second`                                     | the same, as a defect of the first step, after setup, with 4 records saved |
| another declaration                             | reason `implementation`, path `implementation`; `table` says reason `handler`, path `inputs` | reason `implementation`, path `implementation`                             |
| what setup made lacks a part (`given`, `yield`) | none                                                                                         | `TypeError: use.second is not a function`                                  |

## Counts

Setup, handler and service calls on `inspect` and `bind`: 0 in each case of each form. `table` calls the author's table function once there.
Setup runs once for each life, at its first step, and again after each restart. It does not run on a wake with no message.

## To repeat

```sh
pnpm install --frozen-lockfile
cd kalfa/program
pnpm exec tsc --noEmit -p prototype/setup-probe-a
VITEST_MAX_WORKERS=2 nice -n 15 pnpm exec vitest run prototype/setup-probe-a
python3 prototype/setup-probe-a/diagnostics.py   # the compile errors
python3 prototype/setup-probe-a/size.py          # code size, and SIDE-BY-SIDE.md
```

| File                                        | Holds                                                                                    |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `lib.ts`                                    | the six forms                                                                            |
| `author/`, `author/apart/`                  | the three programs in each form, and with setup apart; `SIDE-BY-SIDE.md` shows the first |
| `history.ts`, `trace.test.ts`, `trace.json` | V1 and V2: the histories, and the pack's own trace                                       |
| `cases.ts`, `cases.test.ts`, `cases.json`   | V3 to N9                                                                                 |
| `holes.test.ts`                             | the counterexamples                                                                      |
| `extra.test.ts`                             | a supervised restart, outputs read before any message, `init`, what the stand-in refuses |

## What this cannot tell

- It ran on the raw run call and the memory journal. The Ledger, the Cloudflare host and the process registry were not run.
- Setup runs inside the first step here. A library could run it at start, before a message is saved. That is a sketch, and still after setup.
- A host that reads the outputs before any message makes setup run in `of`, `names`, `table`, `each` and `given`. Whether each host has the
  services at hand then was not checked.
- Other forms may exist that nobody here thought of. `Function.toString` on setup was left out: it reads source, which is probe B's part.
