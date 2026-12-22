---
where: "Tagged values in Kalfa and repo tooling"
when: "Branching on a value's `_tag`, a tea Msg's included: an `if`, a ternary, a `switch`, or a tea machine's `update` handler"
---

# A tagged value is matched by its union, never compared by hand

[Transport uses its target union's matcher to distinguish a tag from a connection](../../kalfa/transport/src/cloudflare/Gateway.ts). The Fabrika examples and audit findings below describe the [retired sources](https://github.com/kamp-us/tea-fabrika/tree/dc2143ffa8e2481efa8d882e0d82360c844724e2/fabrika/).

```mermaid
flowchart TD
  value["code that branches on a tagged value"] --> known{"is the value's type known?"}
  known -- "no, it is unknown" --> guard["Predicate.isTagged"]
  known -- yes --> own{"is the value its whole union, and has the union a matcher?"}
  own -- yes --> first["1. Union.match, Union.matchOrElse, Union.isAnyOf"]
  own -- "no, or it is already narrowed" --> second["2. Match.valueTags"]
  first --> inner["3. each inner answer: its own union's match"]
  second --> inner
```

```ts
// fabrika/packages/libfabrika/src/telemetry/Trace.ts:42: the union's own match, one key per case.
export const chainName = (chain: Chain): string =>
  Chain.match(chain, { job: ({ process }) => `job/${process}`, spans: () => "spans" });

// fabrika/packages/libfabrika/src/transport/Answer.ts:76 and :88: Effect's own guard for an Exit,
// then the answer inside it matched by its own union.
  if (Exit.isFailure(exit)) {
    // ...
  }

  return Answer.match(exit.value, {
    ok: ({ result }) => ({ send: JSON.stringify({ jsonrpc: "2.0", id, result }), attached }),
    refused: ({ reason, retryAfter }) => ({ /* ... */ }),
    parked: ({ stream, after }) => ({ /* ... */ }),
```

Every union we define is a `Schema.TaggedUnion`, and each one carries its own `match`,
`matchOrElse`, `isAnyOf` and `guards` (`node_modules/effect/src/Schema.ts:6436-6448`). Code that
branches on a tagged value uses them, in this order. A tea Msg is a tagged value like any other:
since tea 0.28.0 it is keyed by `_tag` (`pnpm-workspace.yaml:43`), and tea's own glossary says so
(`node_modules/@demlik/tea/docs/glossary.md:196`).

## The four points

1. **The union's own matcher first.**
   - `Union.match(value, {...})`: one key per case. A case with no key does not compile, and the
     error names it. In use at `fabrika/packages/libfabrika/src/access/Access.ts:358`,
     `fabrika/packages/libfabrika/src/ledger/internal/ledgerStore.ts:353` and across `fabrika/`.
   - `Union.matchOrElse(value, {...}, orElse)`: some cases, then the rest
     (`Schema.ts:6444`). The fallback gets the value narrowed to the cases that have no key. In use
     at `fabrika/programs/pipeline/src/Merger.ts:88`.
   - `Union.isAnyOf([...])`: a yes or no for a subset of cases, which also narrows
     (`Schema.ts:6436`). A check for one case is a subset of one. Its keys must be the union's tags,
     so a misspelled tag does not compile. In use at
     `fabrika/packages/libfabrika/src/runtime/internal/supervisor.ts:105`.
   - One of Effect's own types uses its own module: `Exit.match` and `Exit.isSuccess`
     (`Exit.ts:776`, `:406`), `Option.match` and `Option.isSome` (`Option.ts:418`, `:385`),
     `Result.match` and `Result.isSuccess` (`Result.ts:1218`, `:744`). In use at
     `fabrika/packages/libfabrika/src/transport/Answer.ts:76`.
2. **The `Match` module second.**
   - `Match.valueTags(value, {...})` (`Match.ts:476`), where the value is already narrowed to some
     of the union's cases, or the union has no matcher of its own. `Union.match` wants a key for
     every case of the union, the ones the value can no longer be included. In use at
     `fabrika/programs/pipeline/src/Merger.ts:150`, on a narrowed state.
   - A tea Msg: the machine's `update` table is itself keyed by the Msg's `_tag`, one handler per
     Msg (`fabrika/programs/pipeline/src/Merger.ts:406`), so the table is the Msg's match: give each
     Msg its own entry. A handler that must still branch on the Msg uses `Match.valueTags` with
     a key for every case, or `Match.value(m).pipe(Match.tag(...), Match.orElse(...))`, since a
     Msg union built with `Schema.Union` (`Merger.ts:130`) has no matcher of its own.
3. **Each inner answer is matched by its own union,** inside the case that holds it: the outer
   matcher picks the state, and the answer the Msg carries is matched with that answer's union.
   In use at `fabrika/packages/libfabrika/src/transport/Answer.ts:88`.
4. **Never `Predicate.isTagged` on a value whose type is known.** Its input is `unknown`
   (`Predicate.ts:1452`), so it checks nothing about the tag you wrote. It is for a value from
   outside, as at `fabrika/apps/fabrika/src/local-instance.ts:16`, where the error is `unknown`.

## Points 1 and 3 in one handler

A sketch, not on main, and written against the retired `Merger.ts`. It is the old merge
machine's `update_ok` Msg (`fabrika/programs/pipeline/src/Merger.ts:291`, inside one `reduce`
that compares by hand), rewritten as its own entry in the `update` table, so the Msg needs no
check. `check(...)` and the comments stand for the original `ask(...)` calls.

```ts
    update_ok: (s, m) =>
      Model.matchOrElse(s, {                          // point 1: one case, then the rest
        updating: (s) =>
          CodeHost.Updated.match(m.value, {           // point 3: the answer's own union
            current: (v) => (s.checked === null ? check(v, false) : /* ask to merge */),
            updated: (v) => (s.round === settings.rounds ? /* behind */ : check(v, true)),
            conflict: (v) => finish(s, Reply.cases.conflict.make({ ...identity(s), main: v.main, paths: v.paths })),
            moved: (v) => finish(s, Reply.cases.moved.make({ ...identity(s), head: v.head })),
            closed: (v) => finish(s, Reply.cases.closed.make({ ...identity(s), state: v.state })),
          }),
      }, (s) => [s, []]),
```

## Where it applies

Kalfa, its callers and our tooling, including tests. It
covers every branch on a `_tag`, a tea Msg's included, and a tea machine's `update` handler like
any other code. It stops at a value of unknown type (point 4).

**Retired examples of comparisons by hand:**

- `fabrika/packages/libfabrika/src/runtime/BrainLife.ts:41`: `s._tag === "braked" || s._tag === "stopped"`,
  which is `BrainState.isAnyOf(["braked", "stopped"])`.
- `fabrika/packages/libfabrika/src/transport/Answer.ts:84`: `exit.value._tag === "refused"`, four
  lines above that value's own `match`.
- `fabrika/packages/libfabrika/src/runtime/Runner.ts:2387`: `exit._tag === "Failure"`, which is
  `Exit.isFailure(exit)`.
- `fabrika/programs/pipeline/src/Merger.ts:199`, the merge machine's `reduce`: its Msg checks
  (`m._tag === "land"`) and its state checks, the branch rewritten above among them.

## Intended scope

The cleanup goes state side first: the `_tag` checks on our states and answers and on `Exit`,
`Option` and `Result`. The checks on a Msg come last. A Msg is keyed by `_tag` now, so they are
`_tag` checks like the rest.

## Decision

No record in `.kalfa/decisions/` holds this rule yet, and no lint rule blocks a hand comparison:
`no-hand-tag` lets a read such as `x._tag === "a"` through
(`kalfa/quality/src/oxlint/no-hand-tag.ts:5`).

## Why it is not obvious

- **A plain `===` is what most code does,** Effect's own source included, and it is what an agent
  writes first, and lint does not stop it yet.
- **`Predicate.isTagged(s, "idle")` looks like the fix and is the wrong one.** It takes
  `unknown`, so a misspelled tag compiles.
- **`Union.match` does not take a narrowed value.** It wants every case of the union, so a reader
  who knows point 1 gets a type error on a value that is already narrowed, and may fall back to
  `===`. `Match.valueTags` is the answer there.
- **`isAnyOf` and `matchOrElse` stay silent when the union gains a case.** Only a full
  `Union.match` makes the compiler point at every place that must handle it.

> Derived from `effect@4.2.0` and `@demlik/tea@0.40.1`; re-verify on pin bump.
