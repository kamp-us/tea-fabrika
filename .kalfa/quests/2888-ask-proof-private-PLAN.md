# Plan: an ask's proof key stays inside `AccessGrant.ts` (ticket 2888)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2888. Version: today's tooling, `kalfa/codehost` only. Found on
https://github.com/kamp-us/tea-fabrika/pull/2879. Paths and lines are checked against main at `2f01934`. Installed:
effect 4.1.3 (`pnpm-lock.yaml`, with the repo's patch, which touches neither `Context` nor `Effect`).

**No call is under 80%.** Each call below says how sure it is.

```ts
// The whole idea. Today any holder of an ask can fill its proof with no check, and it compiles:
Effect.provideService(ask.proof, { object: ask.object, actions: ["read"] }); // the guard skipped

// After: the getter is gone. A module-level reader, set by Ask's own static block and never exported, is the one way
// to read `#proof`, and only `make` in the same file calls it. Only the app, which made the key, can fill it.
let readProof: <I>(ask: Ask<I>) => Context.Key<I, Proof>;
class Ask<I> {
  readonly #proof: Context.Key<I, Proof>;
  static {
    readProof = (ask) => ask.#proof;
  }
}
// in make: const proof = yield* readProof(ask);
```

## The answer

- **Read `#proof` through a static-block reader (95%).** `make` is a function outside the class body, so it cannot
  write `ask.#proof`. A `static { }` block runs inside the class, with access to its `#` fields, and hands a reader to a
  module-level `let` that the file never exports. This package already does exactly this twice:
  `kalfa/codehost/src/internal/write.ts:108-152` (`commitAskOf`, `commentAskOf`) and
  `kalfa/codehost/src/MemoryHost.ts:549-563` (`open`). Same shape, same comments, so a reader of the package sees one
  pattern.
- **The types law pins all three ways out (90%).** Code outside the file could reach the key through an instance
  member, a static member, or an exported function. T7 gets one line for each, plus the ticket's own
  `@ts-expect-error ask.proof`.
- **One small run-time law, V10, for what types cannot see (85%).** A key set with `Object.defineProperty` or under a
  `Symbol.for` name is invisible to `keyof` but readable by any holder. V10 reads an ask's own keys and its
  prototype's keys over drawn asks. The doubt: it is a guard against a plant nobody would write by accident. It costs
  about 25 test lines, and the write classes it copies already claim "no reflection finds the ask", so the ask should
  hold the same line.
- **The README sketch changes (95%).** `kalfa/codehost/README.md:249` shows the app's guard filling the key with
  `Effect.provideService(ask.proof, proof)`: the very read this ticket removes. The sketch becomes the app's own key,
  as fabrikalfa really does it.
- **Nothing else reads `ask.proof`.** `rg '\.proof\b'` over `kalfa/` and `fabrikalfa/` finds only
  `AccessGrant.ts:348`. Every other hit passes `{ proof: Key }` into `ask` (a write, not a read), which stays.

## What I read

- `kalfa/codehost/src/AccessGrant.ts` whole. `Ask` (lines 86-115) has `readonly #proof` and a public getter
  `get proof()` at 103-105. The only reader is `make` at 348, `const proof = yield* ask.proof;`. `check` and
  `sameRepository` read only `ask.repository`, `ask.actions`, `ask.object`.
- `kalfa/codehost/src/AccessGrant.types.test.ts` (T7). It already proves an object with every public key is no ask
  (line 79-80, through `#proof`) and that the constructor is private (81-82). Its `forged` object (66-73) carries a
  `proof` key, because `proof` is a public key today.
- `AccessGrant.test-support.ts`: `StandInProof` (265-268), `proven` (271-274) provides `StandInProof` by its own
  name, never through an ask. `askOf` (277-279) and `granted` (282-285) read no proof. No change.
- `AccessGrantTest.ts` (the shared adapter laws, `/test`): lines 458 and 675 make asks with `{ proof: StandInProof }`;
  it reads no proof key. No change.
- `github/Grants.test.ts:216`, `github/Grants.test-support.ts:448`, `github/CodeHostGitHub.try.integration.test.ts:220`:
  make asks only. No change.
- `fabrikalfa/src/Grant.ts` is not on main; it lives on the open https://github.com/kamp-us/tea-fabrika/pull/2879
  (branch `fabrikalfa/app-login-grants`). Read there: it makes the ask with `{ proof: Checked }` (line 294) and fills
  the key as `Effect.provideService(Checked, passed.value)` (line 345), by its own unexported key. Its
  `Grant.types.test.ts` reads no `ask.proof`. So 2879 compiles before and after this change, in either merge order.
- `Package.test.ts` K2 and K3: K3 pins the root's module names, not `AccessGrant`'s own exports. Left alone (see the
  T7 law below for why the export check goes in the types file instead).
- `kalfa/codehost/README.md:186-266`, the access grant section.

### Settled notes searched

`rg -il` over `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/glossary`, `.kalfa/runbooks` for "proof key",
"ask.proof", "the proof"; then "opaque", "private field", "static block", "# field". Hits read:

- `1796-secrets-checks-a-proof-is-for-this-secret.md`: a proof is checked by its `object`. Unchanged here: `make` still
  compares `proof.object` with `ask.object`.
- `2731-a-grant-records-what-the-host-really-opens.md`: the proof carries the allowed actions. Unchanged.
- `.kalfa/patterns/effect-services-and-layers.md`: no static member on a service class. `Ask` is a value class, not a
  service, so a static block on it keeps the pattern, as the 2663 writes plan already argued
  (`.kalfa/quests/codehost-unforgeable-writes-PLAN.md:121-123`).
- `0080`, `0073`, `0085`, `0089`: other proofs (paging, passkeys, settings), no rule on this.

No note rules on how a module reads its own class's private state; the two in-package precedents above are the
decided way in practice.

## How others do it

- **Elm: an opaque type.** A module exports a type and not its insides, so only that module can open one
  (https://package.elm-lang.org/help/design-guidelines, "opaque types"). Here `Ask` is the opaque type and `make`
  is the one code in its module that opens it. A getter is the same as exporting the insides.
- **Erlang/OTP: a capability is handed over, never built or read back.** A reference from `make_ref()` cannot be made
  from data, only passed (https://www.erlang.org/doc/system/data_types.html, "Reference"). The key here is the right
  to fill a proof; whoever made it (the app) holds it, and the ask must not hand it to every holder.
- **JavaScript: `#` fields and static blocks.** A `#` field is unreachable by reflection and gives a brand check
  (https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Classes/Private_properties). TC39's static-block
  proposal gives this exact use as its example: `let getX; class C { #x; static { getX = (obj) => obj.#x; } }`,
  "privileged access to private state" (https://github.com/tc39/proposal-class-static-block). `tsconfig.base.json`
  targets ES2023, so both are native, and both pass `erasableSyntaxOnly`.
- **Effect** ships no sealed key: `Context.Key` is a string id and anyone who holds the key object can provide it
  (`node_modules/effect/src/Context.ts`). So the only fix is not to hand the key out, which is this ticket.

## The shape

`kalfa/codehost/src/AccessGrant.ts`, the class and `make` only. A sketch of the diff:

```ts
// The reader of an ask's proof key. `Ask`'s static block sets it when the class is defined, before any ask exists; the file never exports it,
// so only `make` reads the key, and no holder of an ask can fill the proof with no check.
let readProof: <I>(ask: Ask<I>) => Context.Key<I, Proof>;

export class Ask<I> {
  // A `#` member, so no object made by hand can match an `Ask` (only `make` gives one), and no code outside this file reads the key.
  readonly #proof: Context.Key<I, Proof>;
  readonly repository: RepositoryPath;
  readonly actions: Actions;
  readonly object: `repository:${string}`;
  readonly attributes: AskAttributes;

  private constructor(/* unchanged */) {
    /* unchanged */
  }

  // `get proof()` is deleted.

  static make<I>(/* unchanged */): Ask<I> {
    /* unchanged */
  }

  static {
    readProof = (ask) => ask.#proof;
  }
}

// in make, line 348:
const proof = yield * readProof(ask);
```

Calls, each the code's own pick (no owner question):

- **`let` before the class, not after (95%).** `write.ts:108-110` and `MemoryHost.ts:549-550` both declare the reader
  above the class with a one-line comment. Same here.
- **Name `proofOf`?** No: the design reference says never `<thing>Of`. The precedents are `commitAskOf`, older names
  that stay. **Call: `readProof` (85%).** A verb, short. The doubt is only taste; any verb works.
- **The `static` block goes last in the class**, after `make`, as in `write.ts:147` and `MemoryHost.ts:560`.
- **No `Object.freeze` on `Ask` here.** That closes a different hole (see Findings) and would widen this pull request.
- **The file's header comment (lines 7-8)** gains one clause: "only the app, which made the key, can fill it; an ask
  does not give it back." Doc text only.

The contextual type works: assigning `(ask) => ask.#proof` to the generic `<I>(ask: Ask<I>) => Context.Key<I, Proof>`
makes the arrow generic, and `ask.#proof` is legal inside the class body. `yield*` of a `Context.Key` is what line 348
already does, so `yield* readProof(ask)` has the same type: `Proof`, with `I` in the needs.

## One value traced through

A drawn world: `repository = "Ab/c-d"`, ask case (b) with `drawn = ["comment", "read", "read"]`.

1. `AccessGrant.ask("Ab/c-d", ["comment", "read", "read"], { proof: StandInProof })` calls `Ask.make`, which calls
   the private constructor with actions `["read", "comment"]` and the key `StandInProof`, kept in `#proof`.
2. The holder looks for the key: `ask.proof` is now a compile error (property does not exist), and at run time
   `ask.proof` is `undefined`. `Reflect.ownKeys(ask)` gives `repository`, `actions`, `object`, `attributes`;
   `Reflect.ownKeys(Ask.prototype)` gives `constructor`. No path leads to `StandInProof`.
3. `granted(ask)` runs `grants.grant(ask)`, provided by `proven(ask.object, gives)`, which names `StandInProof` itself.
4. In `make`: `gives = ["read", "comment"]`, `givenFor` holds, the span gets the attributes, then
   `yield* readProof(ask)` reads `#proof` (which is `StandInProof`) and yields `{ object: "repository:Ab/c-d", actions: [...] }`.
5. The object and actions match, `give` is called once, and the rest is as today. G5 to G10 and V9 hold unchanged.

## Generators

V10 reuses the existing `grantScene` and `grantWorld` from `AccessGrant.test-support.ts`, no new generator:

- **(a)** one drawn action, **(b)** `comment` and drawn picks, with repeats and out of order, **(c)** every action
  reversed with `putHostSettings` twice, each as
  `askOf(world, world.asks.<x>)`. An ask's keys do not depend on its values, so the classes are there to show the
  check holds for every ask `make` builds, not to reach a branch. `reachedGrants(world)` stays asserted, as V9 does.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                  | Kind | Generated inputs                                  | Plant (product change that turns it red)                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **T7, extended**: (1) `ask.proof` does not compile (`@ts-expect-error`); (2) `keyof AccessGrant.Ask<StandInProof>` is exactly `"repository" \| "actions" \| "object" \| "attributes"`; (3) `keyof typeof AccessGrant.Ask` is exactly `"prototype" \| "make"`; (4) no export of the module is a function from an `Ask<StandInProof>` to `Context.Key<StandInProof, Proof>` (a mapped type over `keyof typeof AccessGrant` is `never`) | type | No: `tsc` checks types, not values                | (1) and (2): keep `get proof()`, or add any public member that returns the key. (3): make the reader a public `static`, such as `static readProof`. (4): `export let readProof`, or export a `const` function from an ask to its key |
| **T7's forged ask** loses its `proof` key, so it is again "an object with every public key of an ask"                                                                                                                                                                                                                                                                                                                                | type | No                                                | None of its own: the forged object lacks `#proof` with or without the getter, so this line stays a compile error either way. Restoring the getter is caught by lines (1) and (2)                                                     |
| **V10 reflection**: over drawn asks (a), (b), (c), `Reflect.ownKeys(ask)` sorted is the four public fields, `Reflect.ownKeys(Object.getPrototypeOf(ask))` is `["constructor"]`, and no own value is the key (`Object.values(ask)` holds no `StandInProof`)                                                                                                                                                                           | test | Yes: `grantScene` (a), (b), (c), 100 runs, `SEED` | In the constructor, `Object.defineProperty(this, "proof", { value: proof })` (invisible to types, so T7 stays green); or add `get [Symbol.for("kalfa.proof")]()` returning `#proof`. Either turns V10 red                            |
| **G5 to G10, V9, and the shared `/test` grant laws** stay as they are                                                                                                                                                                                                                                                                                                                                                                | test | Yes, as today                                     | Make `readProof` return another key (say `StandInProof` swapped for a fresh one): G5's proven grants die, red                                                                                                                        |

Lint or type for the export check? A lint rule ("no export of a reader") would need a custom rule for one file; the
mapped type does it with the compiler. It checks one shape, not a name: an exported function from an `Ask` to its key.
It misses a reader that wraps the key in an object, takes `Ask<unknown>`, or sits inside an exported object; the
stronger pin on the module's export names is https://github.com/kamp-us/tea-fabrika/issues/2919. That is why it sits in T7 and not in K3: K3 would pin `AccessGrant`'s export names, and ticket 2890 is about to add one.

Sketch of the T7 additions, for the builder:

```ts
// T7 (added). Plant: keep `get proof()`; make the reader a public static; export the reader.
expectTypeOf<keyof AccessGrant.Ask<StandInProof>>().toEqualTypeOf<"repository" | "actions" | "object" | "attributes">();
expectTypeOf<keyof typeof AccessGrant.Ask>().toEqualTypeOf<"prototype" | "make">();

type Module = typeof AccessGrant;
type Readers = {
  [K in keyof Module]: Module[K] extends (ask: AccessGrant.Ask<StandInProof>) => Context.Key<StandInProof, AccessGrant.Proof>
    ? K
    : never;
}[keyof Module];
expectTypeOf<Readers>().toEqualTypeOf<never>();

// in `refused`:
// @ts-expect-error the proof key is the module's own: code outside it cannot read it from an ask
ask.proof,
```

The builder checks each plant by hand once (put the getter back, export the reader, add `defineProperty`), sees each
go red, and reverts.

## Files

| File                                           | What changes                                                                                                                                                    | Product lines expected   |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `kalfa/codehost/src/AccessGrant.ts`            | Delete the getter; add the module `let` and the static block; `make` reads through it; two comment lines                                                        | about +6 / -4            |
| `kalfa/codehost/src/AccessGrant.types.test.ts` | T7: the four type lines, `forged` drops `proof`, the `it` title names the new lines, the plant comment adds the three plants                                    | 0 (about +15 test lines) |
| `kalfa/codehost/src/AccessGrant.test.ts`       | V10, one `it.prop` after V9; the header comment names V10                                                                                                       | 0 (about +25 test lines) |
| `kalfa/codehost/README.md`                     | The guard sketch (243-252) takes the app's own key, `AskProof`, and provides it by name; one sentence in "The proof" bullet: the ask does not give its key back | 0 (prose, about 6 lines) |

Not changed: `AccessGrant.test-support.ts`, `AccessGrantTest.ts`, `github/*`, `Package.test.ts`, `GLOSSARY.md`, and
everything in `fabrikalfa/`.

The README sketch, after:

```ts
const granted = (subject: `asker:${string}`, ask: AccessGrant.Ask<AskProof>) =>
  AccessGrant.AccessGrants.use((grants) => {
    const gives = grants.gives(ask.actions);

    // The guard checks every action in `gives`, records each decision, and gives the proof only when all are allowed.
    return guard(subject, ask.object, gives).pipe(
      Effect.flatMap((proof) =>
        grants.grant(ask).pipe(
          Effect.onExit((exit) =>
            recordGrant(
              subject,
              { ...ask.attributes, gives },
              Exit.map(exit, (grant) => grant.given),
            ),
          ),
          // The app fills its own key, by name: an ask does not give the key back.
          Effect.provideService(AskProof, proof),
        ),
      ),
    );
  });
```

### Overlap with 2889 and 2890

- https://github.com/kamp-us/tea-fabrika/issues/2889 is `@kalfa/github/test` and fabrikalfa's stand-in: no file in
  common.
- https://github.com/kamp-us/tea-fabrika/issues/2890 changes `Actions` (`AccessGrant.ts:33-51`) and `RepositoryPath`,
  and likely `AccessGrant.test-support.ts` and `AccessGrant.test.ts`. Our `AccessGrant.ts` lines are 86-115 and 348,
  far from 33-51. If both add a law at the end of `AccessGrant.test.ts`, git sees two appends at one place: a
  two-sided keep, no logic to merge. README: 2890 may touch line 209; ours is 243-252 and the bullet at 207-208. Close,
  so whichever lands second rebases by hand.

## Size

1. One slice, one pull request, `Closes #2888`: the four files above. About 0.5 agent hours to build and check.
   Checks: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec vitest run kalfa/codehost/src/AccessGrant.test.ts kalfa/codehost/src/AccessGrant.types.test.ts`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, then the end checks `AGENTS.md` names.

## Glossary

No new domain word. "Proof" and "ask" are already used as they are in `kalfa/codehost/README.md`; `readProof` is a
private name, not a domain word.

## What this plan cannot tell

- Whether `tsc` reads the mapped-type check (4) as `never` with no false hit. By reading, no export today takes a
  lone `Ask`, so it should be `never`; the builder's plant run proves it.
- A run-time holder with `as any` can still call things `make` calls, but nothing it can reach returns the key. Only a
  change to this file can leak it again, which is what the laws pin.

## Open questions

None for the owner. Every call above picks how the code does what the ticket's "Done when" already says.

## Findings

- **An ask's public fields can be changed at run time, after the guard checked it.** `Ask` is not frozen (`write.ts`'s
  classes freeze themselves, `internal/write.ts:144` and `:147-151`; `Ask` does not). `readonly` is a type, so
  `(ask as { repository: string }).repository = "other/repo"` runs. Then in `make`: the proof check compares
  `proof.object` with `ask.object` (line 350), which still names the old repository and passes; `Asked` is built from
  `ask.repository` (line 364), the new one; and `sameRepository` (line 247-248) compares the answer with the same new
  one, so it passes too. The result is a grant for a repository no check allowed. Needs a cast, so no typed program
  hits it, and fabrikalfa never lets an ask leave `Grant.ts`. The fix is `Object.freeze(this)` in the constructor (and
  on `attributes`), with a law over drawn asks, as the write classes have. Not fixed here: it is outside this ticket.
  Worth its own ticket.
