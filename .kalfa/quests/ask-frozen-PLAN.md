# Plan: an ask is frozen when it is made (ticket 2911)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2911, found in the 2888 plan's Findings
(`.kalfa/quests/2888-ask-proof-private-PLAN.md`, "An ask's public fields can be changed at run time"). Version: today's
tooling, `kalfa/codehost` only. Checked against main at `e56f8f3` (2888's change, #2918, is in). Installed: effect 4.1.3
(`pnpm-lock.yaml`). One pull request; it says `Closes #2911`. It touches `AccessGrant.ts` and `AccessGrant.test.ts` only:
other lanes are in `@kalfa/codehost` at the same time (2921, 2890, 2889).

**No call is under 80%.** Each call below says how sure it is.

```ts
// The hole today. `readonly` is a type; at run time the field takes a new value.
const ask = AccessGrant.ask(repo, ["push"], { proof: AppProof }); // the guard checks repository:repo
Reflect.set(ask, "repository", other); // true today
// make: proof.object === ask.object      -> still "repository:repo", passes
//       give(new Asked({ repository: ask.repository }))  -> the host is asked for `other`
//       sameRepository(ask, answer)      -> compares with `other` too, passes
// => a grant for `other`, a repository no check allowed.

// After: the ask, its attributes and its actions are frozen in the constructor; its class and prototype in the static block.
Reflect.set(ask, "repository", other); // false, nothing changed
(ask as { repository: string }).repository = other; // TypeError (modules are strict)
```

## The answer

- **Call 1, 95%: freeze as `internal/write.ts` does.** The constructor freezes the actions list, then `attributes`,
  then `this`, last. The static block, after it sets `readProof`, freezes `this.prototype` and `this` (the class).
  This is the ticket's "Done when", and the same five freezes the write classes have
  (`kalfa/codehost/src/internal/write.ts:137-150` and `:182-193`). Unlike a write's attributes, an
  ask's `attributes` holds an array (`"kalfa.codehost.grant.asked"`), so the actions list needs its own freeze:
  freezing `attributes` is shallow.
- **Call 2, 85%: the constructor owns its copy of the actions.** Move `Schema.decodeSync(Actions)(ordered(actions))`
  from `Ask.make` into the constructor, which then takes the raw list. `write.ts`'s constructors do this: "takes only
  its ask, keeps a copy read once through the kind's Schema" (`internal/write.ts:5-6`). Why it matters here: the
  constructor is `private` only to the compiler, so `Reflect.construct(AccessGrant.Ask, [...])` runs. With the decode
  in the constructor, such a call gets ordered, checked, frozen actions of its own, and never freezes the caller's array
  in place. The repository is not decoded again: it is a string, which nothing can change, and `Asked`'s Schema class
  checks it before the host is asked (`AccessGrant.ts:368`). The doubt (15%): it moves a line that is not strictly
  the ticket's. It is one line, in the same file, and law V12's class (n) pins it.
- **Call 3, 85% (test shape, mine): one new law, V12, in `AccessGrant.test.ts`, beside V10.** It is about the value
  (V10 is the other reflection law on an ask), so a V id; it also runs a grant to show the harm is gone. It imports
  `MOVES` from `Moves.test-support.ts` and does not edit that file. It cannot use that file's `tampered`, which
  expects the target's prototype to be `Object.prototype` (`Moves.test-support.ts:132`); an ask's is
  `Ask.prototype`. So V12 has its own short check and its own put-back (about 20 lines) for the class and prototype
  moves.
- **Call 4, 80%: no README change in this pull request.** The brief keeps the change to `AccessGrant.ts` and its
  tests, and other lanes are in the package. The class doc comment in `AccessGrant.ts` says the ask is frozen. The
  lead may add one sentence to the "An ask" bullet (`kalfa/codehost/README.md:202`) if no other open lane edits the
  README; the writes' bullet already says it (`README.md:99`).
- **Call 5, 90%: the law's stand-in host is honest.** It answers for whatever repository it is asked
  (`answerOf(world, asked.actions, later, [asked.repository])`). The stock stand-in (`exactly` in
  `AccessGrant.test.ts:88`) always answers the world's repository, so under the bug it would refuse with
  `repositories` and the law would pass on the plant. Only an honest host shows the grant for the wrong repository.

## What I read

- `kalfa/codehost/src/AccessGrant.ts` whole: `Ask` (lines 91-124), `make` (330-373), `sameRepository` (251-252).
- `kalfa/codehost/src/internal/write.ts` whole: the model (constructor freezes, static-block freezes, decode in the
  constructor).
- `kalfa/codehost/src/Moves.test-support.ts` whole: `MOVES` (r1 to r6) and `tampered`.
- `kalfa/codehost/src/Write.test.ts` F9 (171-260) and `src/github/ByHand.test.ts` F7 (140-420), with its plant note
  (343-346): the tamper classes (m1-m5, n1, n2, x) and the plants V12 copies.
- `kalfa/codehost/src/github/Frozen.test.ts` F10, `AccessGrant.test.ts` (head, G5 to G10, V9, V10),
  `AccessGrant.types.test.ts` T7, `AccessGrant.test-support.ts` whole, `traced` in `CodeHost.test-support.ts:657`.
- `.kalfa/quests/codehost-frozen-write-PLAN.md` (ticket 2741, the write freeze) and
  `.kalfa/quests/2888-ask-proof-private-PLAN.md`.
- Tickets 2890, 2921 and 2889, for overlap (below).

### Settled notes searched

`rg -il "frozen|freeze"`, `rg -il "object\.freeze|immutable"` and `rg -il "unforgeable|tamper"` over `.kalfa/decisions`,
`.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`. The one that bears on this is decision 0089
(`.kalfa/decisions/0089-a-settings-value-is-plain-data.md`): close the whole kind of fault with `Object.freeze`, not a
limit written on paper. The other hits (0038, 0051, 0100, 0101, 0102, the pipeline runbook) use "frozen" for today's
app being frozen, not for values.

## How others do it

- **Elm and Erlang/OTP:** a value cannot change once made; neither language can write to a record or a term. In
  JavaScript, `Object.freeze` is the nearest thing; `readonly` is checked only by the compiler.
- **ECMA-262:** `Object.freeze` runs `SetIntegrityLevel(O, frozen)`: each own property becomes non-writable and
  non-configurable, and the object non-extensible, so `Reflect.set`, `Reflect.defineProperty`, `delete`,
  `Object.assign` and `Reflect.setPrototypeOf` all fail. A `#` field is not a property: `PrivateSet` does not check
  integrity, and the `#proof` field is added when construction starts, before the freeze, so the freeze leaves it
  alone. Class fields use define semantics (`target: ES2023` in `tsconfig.base.json`), so an own field shadows any
  getter a foreign `newTarget`'s prototype holds.
- **SES / Endo `harden`:** freezes an object, its properties and its prototypes. The model, not a dependency: it also
  freezes `Object.prototype`, which only makes sense after `lockdown()` (the reasoning of the 2741 plan, call 4).
- **Effect 4.1.3:** its Schema classes and `Data` do not freeze; Effect trusts `readonly`. `annotateCurrentSpan` copies
  values into the span, so a frozen array there is safe.
- **This repo:** `internal/write.ts` (the five freezes and the decode in the constructor) and `kalfa/config`
  (decision 0089).

## The shape

`kalfa/codehost/src/AccessGrant.ts`, `Ask` only (a sketch; names and order as built):

```ts
export class Ask<I> {
  readonly #proof: Context.Key<I, Proof>;
  readonly repository: RepositoryPath;
  readonly actions: Actions;
  readonly object: `repository:${string}`;
  readonly attributes: AskAttributes;

  // Takes the raw list now: the copy it keeps is read once through `Actions`, and frozen, as a write's ask is.
  private constructor(
    repository: RepositoryPath,
    actions: ReadonlyArray<Action>,
    proof: Context.Key<I, Proof>,
  ) {
    const owned = Object.freeze(Schema.decodeSync(Actions)(ordered(actions)));

    this.repository = repository;
    this.actions = owned;
    this.object = object(repository);
    this.attributes = Object.freeze({
      "kalfa.codehost.repository": repository,
      "kalfa.codehost.grant.asked": owned,
    });
    this.#proof = proof;
    Object.freeze(this);
  }

  static make<I>(repository, actions, options): Ask<I> {
    return new Ask(repository, actions, options.proof);
  }

  static {
    readProof = (ask) => ask.#proof;
    Object.freeze(this.prototype);
    Object.freeze(this);
  }
}
```

The class doc comment gains one sentence: an ask is frozen when made, its actions and attributes too, and its class and
prototype when the class is defined, so what the guard checked is what the host is asked. The file's header comment
gets the same half-sentence. `make`, `check`, `sameRepository` and every other line stay as they are. No type changes:
`readonly` already refuses the write at compile time, so T7 needs no new line.

## One value traced through

World: repository `Ab/c-1`, sibling `Ab/x`, ask (b) of `["comment", "push", "push"]`.

1. `AccessGrant.ask("Ab/c-1", ["comment", "push", "push"], { proof: StandInProof })` calls `Ask.make`, which calls the
   constructor. It decodes `["push", "comment"]`, freezes it, builds `attributes` around it and freezes them, sets
   `#proof`, freezes the ask.
2. The guard checks `repository:Ab/c-1` for `["push", "comment"]` and provides that proof.
3. The program runs `Reflect.set(ask, "repository", "Ab/x")`: `false`. `ask.repository` is still `Ab/c-1`.
   `Reflect.set(ask.actions, 0, "read")`: `false`. `Reflect.set(ask.attributes, "kalfa.codehost.repository", "Ab/x")`:
   `false`. `Reflect.set(AccessGrant.Ask, "make", forger)`: `false`.
4. `grants.grant(ask)`: `gives(["push", "comment"])`, the span gets `Ab/c-1`, the proof's object equals
   `repository:Ab/c-1`, the honest host is asked `Asked { Ab/c-1, ["push", "comment"] }` once and answers `[Ab/c-1]`.
5. `given.repository` is `Ab/c-1`. Today, step 3's first move answers `true`, step 4 asks the host for `Ab/x`, and
   `given.repository` is `Ab/x`.

## Generators

Every class runs over the asks (a), (b) and (c) of `grantWorld` (one action; two to seven with repeats; all eight
reversed), from `grantScene`, 100 runs, `SEED`. The forged repository is `world.sibling` (another repository of the same
owner): the ticket's case. `world.folded` adds nothing, since a frozen field refuses every value alike.

The moves are `MOVES` of `Moves.test-support.ts`, (r1) to (r6): `Reflect.set`, `Reflect.defineProperty` as a getter,
`Reflect.defineProperty` of a new key, `Reflect.deleteProperty`, `Reflect.setPrototypeOf`, `Object.assign`.

- **(k1) to (k4), one own key moved alone:** each of the six moves run with a forged value for one key only: (k1)
  `repository` to the sibling, (k2) `object` to `object(sibling)`, (k3) `actions` to (c)'s eight, (k4) `attributes` to
  attributes naming the sibling. Alone, because moving `repository` and `object` together makes today's proof check
  die, and the law would pass on the bug. Reaches the freeze of the ask.
- **(i1), (i2) inside the actions list:** (i1) `Reflect.set(ask.actions, 0, a)` for an action not asked; (i2)
  `Reflect.apply(Array.prototype.push, ask.actions, [a])`. Passes the ask's freeze (the `actions` field still points at
  the same array) and reaches the freeze of the list.
- **(i3), (i4) inside the attributes:** (i3) `Reflect.set(ask.attributes, "kalfa.codehost.repository", sibling)`;
  (i4) `Reflect.deleteProperty(ask.attributes, "kalfa.codehost.repository")`. Passes the ask's freeze and reaches the
  freeze of `attributes`.
- **(n) a foreign `newTarget`:** `Reflect.construct(AccessGrant.Ask, [world.repository, each.drawn, StandInProof],
  Liar)`, where `Liar.prototype` holds getters that answer the sibling for all four keys. `each.drawn` is the raw list,
  with repeats and out of order. Passes the static-block freezes and reaches the freeze and the decode in the
  constructor, as opposed to in `make`.
- **(x) a Proxy:** `new Proxy(Object.create(ask), { get })` that answers the sibling for `repository` and `attributes`,
  and reads all else, `object` included, from the ask. Reaches the `#proof` brand check in `readProof`. As built, two
  changes from the first draft: the Proxy wraps `Object.create(ask)`, since a Proxy of a frozen ask may not answer
  another value for a frozen field and throws before it can lie; and it does not lie about `object`, since a lie there
  makes the proof check die on its own, so a broken `#proof` check (a public field) would pass unseen.
- **(o1) the class:** each of the six moves on `AccessGrant.Ask` with `{ make: forger }`, where `forger` calls the real
  `make` with the sibling. Reaches the class freeze.
- **(o2) the prototype:** each of the six moves on `AccessGrant.Ask.prototype` with `{ constructor: Liar }`. Reaches the
  prototype freeze.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Kind       | Generated inputs                                                                    | Plant (product change that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **V12, new** (`Frozen.test.ts`, split from `AccessGrant.test.ts`), title: "V12 an ask is frozen when made: each move a program could make on an ask, its actions, its attributes, its class or its prototype is refused and leaves it as it was, and the grant after it asks the host for the checked repository and actions, or dies with the host asked nothing". For each class: **part 1**, the value is as it was: every step answers `move.refused` (or the single move returns `false` or throws `TypeError`); the ask, `ask.actions` and `ask.attributes` are frozen; own keys and each value are the same (`toBe`), each non-writable and non-configurable; `ask.actions` equals `each.actions`; `ask.attributes` equals V9's expected record; the prototype is `Ask.prototype`. For (n): own fields are the real ones, `actions` is `each.actions` and frozen, and the drawn list is not frozen (the constructor copied it). For (o1): `AccessGrant.ask` after the move gives a frozen ask of `world.repository`, and the class's own keys are as before. For (o2): a fresh ask's prototype keys are `["constructor"]` and its `constructor` is `Ask`. **Part 2**, the grant: on a `grantOnStandIn` with the honest host, the proof fixed **before** the move to `object(world.repository)` and `gives(each.actions)`, either the grant opens `world.repository`, the host was handed exactly one `Asked { world.repository, each.actions }`, and the `codehost.grant` span (read with `traced`) has `kalfa.codehost.repository` = `world.repository`; or, for (x) only, it dies and the host was handed nothing. Classes (o1) and (o2) run inside `Effect.acquireUseRelease`, which puts the class and prototype back, so a red run under a plant leaves V10 and the rest clean | test       | Yes: (a), (b), (c) from `grantScene`, 100 runs, `SEED`; the moves and classes above | Drop `Object.freeze(this)` from the constructor: (k1) to (k4) red, and (k1) part 2 red (a grant for the sibling, the host asked for it). `Object.seal(this)` or `Object.preventExtensions(this)` in its place: (k1) r1 red. Drop the freeze of `attributes`: (i3), (i4) red. Drop the freeze of the actions list: (i1), (i2) red. Freeze in `Ask.make` after `new` instead of in the constructor: (n) red (not frozen). Keep the decode in `make`: (n) red (repeats kept). Freeze the caller's list in place instead of the decoded copy: (n) red. Drop `Object.freeze(this.prototype)`: (o2) red. Drop `Object.freeze(this)` from the static block: (o1) red (the forger's ask of the sibling comes back). Swap `#proof` for a public field (a Proxy then reads it): (x) red |
| **V10**, **V9**, **T7**, **G5 to G10** and the shared `/test` grant laws (`AccessGrantTest.ts`), unchanged                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | test, type | As today                                                                            | A freeze changes nothing for an ask nobody moves, so they stay green. A plant that breaks the decode (say `ordered` dropped from the constructor) turns V9 red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

No lint law: a freeze is a run-time fact no rule here reads, and the 2741 pull request chose a test for the same.

## Files

| File                                      | What changes                                                                                                                                                                                                                      | Product lines expected              |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `kalfa/codehost/src/AccessGrant.ts`       | `Ask`: the constructor takes the raw list, decodes and freezes it, freezes `attributes` and `this`; `make` passes the list on; the static block freezes the prototype and the class; one sentence in the class doc and the header | about +6 / -2, plus 3 comment lines |
| `kalfa/codehost/src/Frozen.test.ts` (new) | V12 and its helpers, with its plant comment; imports `MOVES` and `traced`. Built in `AccessGrant.test.ts` first, then moved here when main's own V11 took that file past oxlint's 1000-line cap                                   | 0 (about +350 test lines)           |
| `kalfa/codehost/src/AccessGrant.test.ts`  | the header comment points to `Frozen.test.ts` for V12                                                                                                                                                                             | 0                                   |

### Overlap with other lanes

- **2890** (Actions generator, RepositoryPath alphabet) may edit `Actions` in `AccessGrant.ts` (lines 44-50) and
  `AccessGrant.test-support.ts`. This change touches `Ask` (91-124) and does not edit the test-support file, so a
  merge conflict is unlikely; V12 reads `grantWorld`, so a new path alphabet only changes what it draws.
- **2921** (ghost author) and **2889** (`@kalfa/github/test`) touch neither file.

## Size

1. One slice, one pull request: V12 first (red on main: (k1) to (k4), (i1) to (i4), (n), (o1), (o2) fail; (x) passes,
   as it does today), then the `Ask` change. About 1 agent hour.

## Glossary

No new word. "Ask" is already in `kalfa/codehost/GLOSSARY.md`, and "frozen" is used as the README uses it for writes.

## What this plan cannot tell

- The ticket says fabrikalfa is safe because its asks never leave `fabrikalfa/src/Grant.ts`. That file is not on main;
  it lives on the unmerged `fabrikalfa/app-login-grants` branch. I did not read it, so I cannot say how it holds asks.
- A program that holds the app's own proof key can still ask for any repository it likes by a plain `AccessGrant.ask`.
  The freeze only stops changing an ask after the guard checked it; who may hold the key is decision 0057's, not this.

## Open questions

None for the owner. Each call picks how the code does what the ticket's "Done when" and `write.ts` already say.

## Findings

- **A Proxy around an ask makes the `codehost.grant` span name a repository the grant never asked for.** In `make`,
  `Effect.annotateCurrentSpan({ ...ask.attributes, ... })` runs at `AccessGrant.ts:350`, before `readProof(ask)` at
  `:352`. A Proxy's lying `attributes` reach the span; then `readProof` throws on the Proxy and the grant dies, with
  the host asked nothing. So no grant is wrong, but the dead grant's span says the sibling. Reading the proof first
  (swap the two lines) would keep a lie off the span. Not fixed here: it is outside the ticket.
