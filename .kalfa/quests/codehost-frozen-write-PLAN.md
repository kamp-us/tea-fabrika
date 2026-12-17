Plancheck-Version: 3

# Plan: @kalfa/codehost, a made write cannot be rewritten (ticket 2741)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2741, found in the round-3 recheck of
https://github.com/kamp-us/tea-fabrika/pull/2714 (https://github.com/kamp-us/tea-fabrika/pull/2714#issuecomment-7272170721).
The pull request says `Closes #2741`. One pull request, inside `kalfa/codehost` only. In `src/github/` it touches only
`CodeHostGitHub.test.ts`, since another lane (ticket 2665) works in that folder's product code.

```ts
// The whole idea, a sketch. A write is frozen when it is made, its class and prototype when the class is defined,
// and `answered` is an own field. What a recorder reads is then fixed at birth, by the language, not by a guard.
const w = Write.Write.comment(on, text);
Object.assign(w, { attributes: { "kalfa.codehost.repository": "someone/else" } }); // TypeError: read only
Reflect.set(w.constructor.prototype, "answered", lie); // false: the prototype is frozen
Reflect.ownKeys(w).toSorted(); // ["answered", "attributes", "name"]
```

## The calls

**Call 1, 95%: freeze each write at the end of its constructor, and its `attributes` first.** The ticket's "done when"
says this, the reviewer checked it in a scratch copy, and decision 1981 already chose `Object.freeze` over a written
limit for the same kind of fault (`.kalfa/decisions/1981-a-settings-value-is-plain-data.md:10`). An attribute's value
is a string, number or boolean, so a shallow freeze of `attributes` is a whole one. Private `#ask` is not touched by
freeze, so its assignment before the freeze is unaffected.

**Call 2, 95%: `answered` becomes an own `readonly` arrow field on each class.** A prototype method can be shadowed by
a foreign `newTarget`'s prototype or patched on the shared prototype; an own field on a frozen instance cannot. The
arrow does not read `this`, so calling it on another object changes nothing.

**Call 3, 85%: each static block also ends with `Object.freeze(this.prototype); Object.freeze(this);`.** Doubt (the
15%): once `answered` is own and the instance is frozen, a patch to the prototype can no longer change what a record
says. What the two freezes still hold is F3's shape for every write made later: no key added to the prototype, no
static added to the class, and `write.constructor` stays its kind's class. The ticket asks for it, and it closes "a
patch reaches every write" as a class, so I keep it, and F7's prototype cases check F3's shape after the patch, so
each freeze has a law that turns red without it.

**Call 4, 90%: no new helper and no dependency.** `@endo/harden` (SES) does this transitively, but it walks the
prototype chain to `Object.prototype` and freezes that too, a realm-wide change that only makes sense after
`lockdown()`. Three `Object.freeze` calls per class do the part we need.

**Call 5, 80% (test shape, mine): F7's per-value body moves into one local function `check(label, make)` that gives an
Effect.** The prototype cases wrap it in `Effect.acquireUseRelease`: patch, check, restore. The restore matters only
when the plant is in (the patch then succeeds and would leak into later laws in the file); with the fix it has nothing
to undo.

## How others do it

- **Elm and Erlang/OTP:** a value cannot change once made; neither language has a way to write to a record or a term.
  Freezing is the nearest JavaScript gets to that (Elm's records compile to plain objects, and its guarantee comes
  from the compiler; we have only `readonly`, which the compiler checks and run time ignores).
- **JavaScript itself:** `Object.freeze` sets the "frozen" integrity level (ECMA-262, `SetIntegrityLevel`): every own
  property becomes non-writable and non-configurable, and the object non-extensible, so `Object.assign`, `Reflect.set`,
  `Object.defineProperty`, `delete` and `Object.setPrototypeOf` all fail. Class fields are defined with
  `[[DefineOwnProperty]]` (target `ES2023` in `tsconfig.base.json`, so `useDefineForClassFields` is on), which is
  why an own field shadows anything a prototype or a foreign `newTarget` holds.
- **SES / Endo (Agoric):** `harden(obj)` freezes an object, its properties and its prototypes, the "defensive object"
  the ticket wants. Rejected as a dependency for call 4's reason, kept as the model: freeze the instance, the class
  and the prototype.
- **Effect 4.1.3 (the lockfile's version):** its `Data` and Schema classes do not freeze; Effect trusts `readonly`.
  It reads span attributes only: `withSpan` copies `options.attributes` key by key into the span
  (`node_modules/effect/dist/internal/effect.js:2793`), so a frozen `attributes` is safe to hand it.
- **In this repo:** `kalfa/config` freezes values and class instances it hands out
  (`kalfa/config/src/internal/frozen.ts:29`, `kalfa/config/src/internal/live.ts:46`), under decision 1981.

## Searched first

`rg -il "object\.freeze|frozen|freeze"` and `rg -il "unrepresentable|run-time guard"` over `.kalfa/decisions`,
`.kalfa/glossary`, `.kalfa/patterns` and `.kalfa/runbooks`. The one hit that bears on this is decision 1981 (freeze,
not a limit on paper). Map https://github.com/kamp-us/tea-fabrika/issues/2659 decision 4 ("record wide": a ledger
record for each bot write) is the rule a lying record breaks. The previous plan,
`.kalfa/quests/codehost-unforgeable-writes-PLAN.md`, set the `#` field and the one-class-per-kind shape this keeps.

## The shape

`kalfa/codehost/src/internal/write.ts`, the only product file that changes (sketch of the commit class; the comment
class is the same):

```ts
export class CommitWrite {
  readonly #ask: HostCommit.HostCommit;
  readonly name = "commit" as const;
  readonly attributes: Attributes;
  /** What a record and the span keep of an answer: the new commit's id. */
  readonly answered = (id: CommitId): Attributes => ({ "vcs.ref.head.revision": id });

  constructor(ask: HostCommit.HostCommit) {
    const owned = ownedCommit(ask);

    this.#ask = owned;
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": owned.repository,
      // ... as today
    });
    Object.freeze(this);
  }

  static {
    commitAskOf = (write) => write.#ask;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}
```

- `answeredOf`, `askOf`, `Write` and `writerOf` do not change. `answeredOf` still calls `write.answered(answer)`.
- The doc comments change to say it: the file header (`:7` to `:13`, the ticket comment's line `:9` now true), each
  class's (`:110` to `:118`, `:150` to `:157`) and `Write`'s (`:197`): "frozen when made, so a record of it says
  what its writer asks the host, whatever happens to it after".
- `src/Write.ts`'s doc: "A write holds nothing a program can call" becomes "... can call or change".
- No type changes for a caller: `answered` was `(answer) => Attributes` as a method and is the same as a property.
  The classes stay nominal through `#`, so no assignability changes (T law at `src/CodeHost.types.test.ts` unchanged).

## One value, traced

The recheck's case (a), over the GitHub fake with the README's recorder over `CommentWriter`:

1. `Write.Write.comment(on, text)` runs `new CommentWrite({ on, text })`. Field init defines `name`, `attributes`
   (undefined) and `answered` as own properties. The body sets `#ask` to the Schema-read copy, sets `attributes` to a
   frozen record naming `kamp-us/tea-fabrika`, issue 1, and freezes `this`.
2. `Object.assign(w, { name: "comment", attributes: { ... "someone/else" } })` does `[[Set]]` on a non-writable
   `name`: TypeError, nothing written. (A test that catches it keeps `w` as it was.)
3. The recorder's `write(w)` calls the inner writer: `askOf.comment(w)` reads `#ask` (brand check passes),
   the adapter posts to `kamp-us/tea-fabrika` issue 1, GitHub answers id 7.
4. The recorder pushes `{ name: "comment", attributes: w.attributes, answered: w.answered(comment) }`: repository
   `kamp-us/tea-fabrika`, target `issue`, id 7 and the fake's link. That is what GitHub got. F7 holds it.

## Generators

F7 keeps its scenes (`commitScene`, `src/HostCommit.test-support.ts`; `commentScene`, `src/Comment.test-support.ts`)
and its ten classes of a value built by hand. It adds these, each applied to a well-made write of each kind (the
drawn `commitWorlds.asks.a`, and `commentWorlds.targets.b.on` with `commentWorlds.line`), so each passes the Schema
read and the `#` brand check and reaches the freeze. A tamper that throws is caught, and the program keeps the value.

- `(m1)` `Object.assign(write, { name, attributes })` with the other kind's name and attributes naming `commitWorlds.fork`
  (the recheck's (a))
- `(m2)` `Reflect.set(write, key, lie)` for each of `name`, `attributes`, `answered`
- `(m3)` `Object.defineProperty(write, key, { get: () => lie })` for each of the three keys
- `(m4)` inside `attributes`: `Reflect.set` of `kalfa.codehost.repository` to the fork, and `Reflect.deleteProperty`
  of it
- `(m5)` `Object.setPrototypeOf(write, liar)`, where `liar` is built on the real prototype with its own `answered`,
  `name` and `attributes` getters
- `(n1)` `Reflect.construct(klass, [ask], Liar)`, where `Liar.prototype` is built on the real prototype with its own
  data `answered` (the recheck's (b))
- `(n2)` the same with getters for `name`, `attributes` and `answered` on `Liar.prototype`
- `(x)` `new Proxy(write, { get })` that lies on the three keys: reaches the `#` check, which a Proxy fails
- `(p1)` `Reflect.set(klass.prototype, "answered", lie)`, with one write made before the patch and one after (the
  recheck's (c))
- `(p2)` `Object.defineProperty(klass.prototype, ...)` adding `name`, `attributes` and a `run` key, and
  `Reflect.set(klass.prototype, "constructor", Liar)`
- `(p3)` `Reflect.set(klass, "run", fn)`: a static added to the class
- `(h)` reaches the check: every `(m*)`, `(n*)` and `(p*)` value is carried out at its kind's home (a commit on the
  host of commits by `CommitWriter`; a comment on the host of comments by `CommentWriter`, and on GitHub), so a fix
  that refused every tampered value would not pass. `(x)` is refused everywhere.

`klass` is `Write.Write.<kind>(...).constructor`, reached the way a program would; no import of `internal/write.ts`.

## Laws

| Law           | Kind                   | File                                | Inputs                                                                                | What it holds                                                                                                                                                                                                                                                                                                                                                                   | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ---------------------- | ----------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F7 (extended) | test, `it.effect.prop` | `src/github/CodeHostGitHub.test.ts` | today's ten classes, `(m1)` to `(m5)`, `(n1)`, `(n2)`, `(x)`, `(p1)` to `(p3)`, `(h)` | each value is refused with the host asked nothing, or recorded and traced as exactly what the host got: over memory by each writer on both hosts, and over GitHub by its comment writer; `(h)`: every `(m*)`, `(n*)`, `(p*)` value is carried out at its kind's home; `(p*)`: after the patch, each write made before and after still has F3's own keys, labels and constructor | (P1) drop `Object.freeze(this)` from a constructor: `(m1)` to `(m3)`, `(m5)` red; (P2) drop `Object.freeze` of `attributes`: `(m4)` red; (P3) keep `answered` as a prototype method: `(n1)`, `(n2)` red, and `(p1)` red only through F3's own-keys check (the prototype stays frozen, so the `(p1)` patch fails and no record lies); (P4) drop `Object.freeze(this.prototype)`: `(p2)` red (a new label, a wrong constructor); (P5) drop `Object.freeze(this)` in a static block: `(p3)` red (`static run`); each in the commit form too |
| F3 (updated)  | test, `it.effect.prop` | `src/Write.test.ts`                 | `(f)`, `(g)` as today                                                                 | a write's own keys are `answered`, `attributes`, `name`; its prototype's only `constructor`, no symbol; its class no static of its own; `answered` gives no Effect; no key gives one; its constructor is its kind's class                                                                                                                                                       | (P3); today's plants (a public `get ask()`, a public ask field, a `static run`)                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| F4            | test, existing         | `src/Write.test.ts`                 | as today                                                                              | the recorder sees each drawn write once, truly, and the host holds it: the guard that freezing keeps recording working                                                                                                                                                                                                                                                          | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

F3's `labels(write)` list stays the same: `answered` moves from the prototype to the instance, and the list is sorted.
Only its `Reflect.ownKeys` line and its title change. The memory layer reads the same three values as GitHub's, which
F7 covers by running over both.

Every other law of the package runs unchanged and stays green. No host-only law: all of it runs in memory or on
`@kalfa/github/test`'s fake. No lint rule: the property is "this value cannot change after it is made", which only a
run-time attempt shows.

## Files

| File                                               | What changes                                                                                                                                    | Product lines expected          |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `kalfa/codehost/src/internal/write.ts`             | `answered` as an own arrow field, the three freezes, in each class; doc comments                                                                | about 12, and about 8 doc lines |
| `kalfa/codehost/src/Write.ts`                      | one doc line                                                                                                                                    | 1                               |
| `kalfa/codehost/src/Write.test.ts`                 | F3's own-keys line and title                                                                                                                    | test, about 6                   |
| `kalfa/codehost/src/github/CodeHostGitHub.test.ts` | F7: `check` helper, the new classes, `(h)`, the prototype cases under `acquireUseRelease`; the law's title and plant line                       | test, about 120                 |
| `kalfa/codehost/README.md`                         | `:80` to `:83` and `:126` to `:128`: the two "a program can still rewrite them" limit sentences go, and each says the write is frozen when made | prose, about 4                  |

`kalfa/codehost/GLOSSARY.md`: no change. No new word: "frozen" is the language's.

Overlap with the ticket 2665 lane: it works in `src/github/` product code. This plan touches only
`CodeHostGitHub.test.ts` there, at F7 (from line 944 to the end). If that lane also adds laws to the same file, expect
a plain text conflict at most, settled by rebase.

## Size

One pull request of about 21 product and doc lines and about 125 test lines, about one agent hour. Commits, each one
that lands whole:

1. **The laws, red.** F7's new classes and F3's own-keys line. Red on main by the recheck's (a), (b) and (c); F4 green.
2. **The build.** `internal/write.ts` and `Write.ts`. Every law green.
3. **The README lines.**

## What this plan cannot tell

- **A program that rewrites shared built-ins can still lie.** One that patches `Object.prototype`, `Reflect`,
  `Object.freeze` before codehost loads, or Effect's tracer, runs in the same realm. Closing that takes SES
  `lockdown()`, past this ticket, as the previous plan also said.
- **A program can still re-point which write another program makes.** `Write.Write` (`internal/write.ts:219`) and
  each writer object from `writerOf` (`:237`) are plain mutable objects. The record stays true to the host then, so
  it is not this ticket; see Findings.
- I did not run the scratch copy myself. The claim that F3 is the only old law that changes comes from the
  reviewer's run and my reading of every `answered` and `prototype` use in `src/`.

## Open questions

None for the owner. Each call above is mine, with its why; the ticket's "done when" decides calls 1 to 3.

## Findings

- **`Write.Write` and a writer object are mutable.** `export const Write = { commit, comment }`
  (`kalfa/codehost/src/internal/write.ts:219`) and the object `writerOf` returns (`:237`) are plain objects. A program
  can set `Write.Write.comment` to a function that makes a write on another target, and every later caller in the
  realm posts there. The record still names where the host posted, so no record lies. Found by reading, not run. A
  one-line `Object.freeze` each would close it; worth a small ticket if the lead wants the whole module frozen.
- **The previous plan's round-3 paragraph** (`.kalfa/quests/codehost-unforgeable-writes-PLAN.md:90` to `:96`) says a
  write "changed after, is the copy the record describes". The recheck found that false at 2714's head. It becomes
  true when this lands, so no edit is needed, but it was false when it merged.
