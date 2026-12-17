# Plan: @kalfa/codehost, a grant's span names the ask only after the proof is checked (ticket 2925)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2925. Today's tooling, `kalfa/codehost`, not `next/`.

```ts
// The whole idea. kalfa/codehost/src/AccessGrant.ts, `make`, the order inside `grant`.
// Before (main): gives check, then the span names the ask, then the proof is read and checked.
const gives = host.gives(ask.actions);
if (!givenFor(ask.actions, gives)) return yield * Effect.die(/* ... */);
yield * Effect.annotateCurrentSpan({ ...ask.attributes, "kalfa.codehost.grant.gives": gives }); // too early
const proof = yield * readProof(ask);
if (proof.object !== ask.object) return yield * Effect.die(/* ... */);
if (unchecked.length > 0) return yield * Effect.die(/* ... */);
const asked = yield * DateTime.now;

// After: the same line moves down, below the last proof check and above the clock read and `give`.
const proof = yield * readProof(ask);
if (proof.object !== ask.object) return yield * Effect.die(/* ... */);
if (unchecked.length > 0) return yield * Effect.die(/* ... */);
yield * Effect.annotateCurrentSpan({ ...ask.attributes, "kalfa.codehost.grant.gives": gives }); // checked
const asked = yield * DateTime.now;
```

One line moves. Every grant that gets past the proof still ends with the same span attributes as today, so N7
(`kalfa/codehost/src/AccessGrantTest.ts:606`) stays green on every host. A grant that dies on its `gives`, its proof's
object, its proof's actions, or because it is not a real ask at all, ends a span with no `kalfa.codehost.*` attribute.

## Calls

- **Attributes only after the checks, not "unchecked" names (90%).** The ticket allows either. Moving the line is the
  plain fix and matches the neighbor in `kalfa/secrets` (below). "What fact is lost?" (design reference): none. On a
  wrong proof the defect message already names both objects, the proof's and the ask's (G5 holds that), and that
  message is the span's exit cause. So the asked repository is still on record, as part of the fault report, and no
  longer as a span attribute a reader would take as "this grant was asked for this repository". A look-alike ask dies
  with a `TypeError` that names nothing, which is right: it is a fault in the code, not an ask.
- **Extend G5, no new law id (90%).** G5 is already the proof law, and its plants already include "call `give` before
  the check". The revoke lane (https://github.com/kamp-us/tea-fabrika/pull/2945, plan
  `.kalfa/quests/revoke-refused-grant-PLAN.md` on that branch) claims G11 in this same file. Reusing G5 avoids an id
  clash and keeps the proof's rules in one law.
- **Read the span with the existing `traced` (95%).** `kalfa/codehost/src/CodeHost.test-support.ts:675` already
  records every span through `Effect.withTracer`. `AccessGrant.test.ts` already imports from that file. No support
  file changes, so the diff stays in the two files the brief allows.
- **Lint, type or test? Test (95%).** The rule is about the order of two calls at run time inside one generator. No
  oxlint rule reads "this call comes after that one", and a type cannot see it: `annotateCurrentSpan` needs nothing
  from the proof.

## What I read

- `kalfa/codehost/src/AccessGrant.ts` whole on main. The fault is at line 338 (`annotateCurrentSpan`), before
  `readProof` at 340 and the two checks at 342 to 352. `make`'s doc at 316 says "The span holds the repository, the
  asked actions and what the host gives", with no word on when.
- `kalfa/codehost/src/AccessGrant.test.ts` (G5 at 104 to 189, the helper `grantOnStandIn` at 52 to 76),
  `AccessGrant.test-support.ts` (`wrongObjects`, `proven`, `askOf`, `countingGive`, `grantTroubles`, `pairedGives`),
  `AccessGrantTest.ts` N7 (606 to 750, the span law every host passes), `CodeHost.test-support.ts` (`traced`, `shown`).
- `kalfa/secrets/src/internal/use.ts:111-118`: `secrets.fetch` runs `prove(secret, proof)` first and only then
  `annotateCurrentSpan({ "kalfa.secrets.name", "kalfa.secrets.store" })`. Same for sign (148 to 152), make (261 to 265)
  and rotate (310 to 314). Codehost is the odd one out.
- Effect 4.1.3 (`pnpm-lock.yaml:5864`, patched). `dist/Tracer.js` `NativeSpan`: `attribute(key, value)` sets a map
  entry, `end(endTime, exit)` keeps the exit in `status`; nothing copies the cause into attributes. So a died span's
  attributes are exactly what the code annotated. `dist/internal/effect.js:2869`: `Effect.fn` gives the span a stack
  frame through the context, not as an attribute.
- Decisions: [1796](../decisions/1796-secrets-checks-a-proof-is-for-this-secret.md) (a proof for another object is a
  defect, before the host is asked), [2731](../decisions/2731-a-grant-records-what-the-host-really-opens.md) (the
  proof must cover `gives`), [1807](../decisions/1807-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md)
  (every step traced; spans live on their own log). None says when a grant's span gets its attributes; this plan
  decides nothing new.
- Searches: `rg -il "span"`, `"proof"`, `"annotateCurrentSpan|before the (proof|check)"` over `.kalfa/decisions`,
  `.kalfa/patterns`, `.kalfa/glossary`. Hits read: the three decisions above, and
  `.kalfa/patterns/effect-swallowed-failures-leave-a-trace.md` (annotate, then swallow; not about order against a
  check). `.kalfa/quests/2888-ask-proof-private-PLAN.md` step 4 traces the old order ("the span gets the attributes,
  then...") as built, not as a choice.
- Other lanes. Open PRs that touch `AccessGrant.test.ts`: https://github.com/kamp-us/tea-fabrika/pull/2942 changes
  header line 5 only (V12 to V13). https://github.com/kamp-us/tea-fabrika/pull/2945 so far adds only its plan; its plan
  edits `Answer` and `make`'s last line and adds G11. Tickets
  https://github.com/kamp-us/tea-fabrika/issues/2921 and https://github.com/kamp-us/tea-fabrika/issues/2936 touch
  other parts. Expect line drift; at worst a two-line conflict in `make` with 2945.

## How others do it

- **The neighbor in this repo.** `kalfa/secrets` checks the proof, then annotates (above). This plan makes codehost
  do the same.
- **OWASP Logging Cheat Sheet and CWE-117** (from knowledge, not re-read this session; owasp.org was not fetched):
  validate data from an untrusted source before it goes into a log or a trace. An ask is checked by the proof; before
  that, its repository is a claim.
- **OpenTelemetry trace spec** (from knowledge): attributes known at span start should be given at start, so a sampler
  can see them. That pulls the other way. It does not apply here: `Effect.fn("codehost.grant")` starts the span with no
  attributes today either, and no sampler in this repo reads `kalfa.codehost.*`.
- Elm and Erlang/OTP have nothing to say on span attribute order; no tea or coordination question here.

## One value traced through

World: repository `ab/cd`, sibling `ab/ce`, an ask `ask("ab/cd", ["comment"], { proof: StandInProof })`, an exact host.

1. (p1) Proof `{ object: "repository:ab/cd", actions: ["comment"] }`. `gives = ["comment"]`, `givenFor` holds,
   `readProof` gives the key, the object matches, nothing unchecked. The span gets `kalfa.codehost.repository: ab/cd`,
   `kalfa.codehost.grant.asked: [comment]`, `kalfa.codehost.grant.gives: [comment]`. Clock read, `give` called once,
   `check` adds `opened`, `expires`, `wider`. Same as today.
2. (p2) Proof `{ object: "repository:ab/ce", ... }`. `readProof` passes, the object check dies with
   "the proof is for repository:ab/ce, not for repository:ab/cd". Today the span already has `ab/cd` as
   `kalfa.codehost.repository`. After: the span has no `kalfa.codehost.*` key. Its exit cause still names both objects.
3. (x) A look-alike: a Proxy whose target is a plain object `{ repository: "ab/ce", actions: ["comment"], object:
   "repository:ab/ce", attributes: { "kalfa.codehost.repository": "ab/ce", ... } }` and whose `getPrototypeOf` gives
   `AccessGrant.Ask.prototype`, proven for `repository:ab/ce`. `gives` passes (its actions are real). Today the span
   gets `ab/ce`, a repository nobody checked, then `readProof` throws a `TypeError` (`#proof` on an object without
   it), which `Effect.fn` turns into a defect. After: the same defect, and no `kalfa.codehost.*` key.
4. (f) Proof right, `give` fails with `HostUnavailable`. The span already has the three base keys, since the
   annotation sits above `give`. Same as today.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Kind               | Generated inputs?                                                                                                                                                           | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **G5, extended**: the name gains "and the span names the repository, the asked actions and what the host gives only once the proof passes: a grant that dies on its proof's object, its proof's actions, or because its ask is a look-alike, (x), ends `codehost.grant` with no `kalfa.codehost.*` attribute, while (p1) and a give that fails, (f), end it with all three". Each `grantOnStandIn` call runs under `traced`; the law reads the one span named `codehost.grant` | test               | Yes: `grantScene` draws the world; (a) and (b) asks, every (p2) to (p5) object from `wrongObjects`, both (p6) shapes, (x) over each ask, (f) over each of `grantTroubles()` | Annotate before `readProof`, as on main ((p2) to (p6) and (x) red). Annotate between the object check and the actions check ((p6) red only). Annotate after `give` ((f) red). Annotate inside `check`'s success path only ((f) red). Annotate `ask.attributes` before `readProof` and only `gives` after ((x), (p2) red) |
| **G8, unchanged name, one more line**: a `gives` that is no host's dies with no `kalfa.codehost.*` attribute on the span                                                                                                                                                                                                                                                                                                                                                       | test               | Yes, as G8 draws today                                                                                                                                                      | Annotate before the `givenFor` check (red). Cheap to add since the plant above moves the line near it                                                                                                                                                                                                                    |
| **N7, unchanged** (`AccessGrantTest.ts`): every proven grant on every host ends one span with the three base keys                                                                                                                                                                                                                                                                                                                                                              | test, on each host | Yes, as today                                                                                                                                                               | Already red if the line moves below `give` or into `check`. Stays green after this change: that is the check that no proven grant lost its attributes                                                                                                                                                                    |
| G5's existing lines (both objects named in the defect, `give` never called, no typed error)                                                                                                                                                                                                                                                                                                                                                                                    | test               | Yes                                                                                                                                                                         | Unchanged; (x) adds "give is never called" and "a defect, no typed error" for the look-alike                                                                                                                                                                                                                             |

Assert on keys, not on text: "no attribute key starts with `kalfa.codehost.`". A text search for the repository in
every attribute could hit a stack frame or a path by chance; the key check cannot.

## Generators

All drawn from `grantScene` through `grantWorld`, as G5 does today. The new ones are built in `AccessGrant.test.ts`
from the world, so no support file changes.

- **(p1)** the right proof: the ask's object and every action the host gives. Reaches the annotation.
- **(p2) to (p5)** `wrongObjects(world)`: another repository, another letter case, another type, a prefix, an
  extension. Each passes `givenFor` and `readProof` and reaches the object check.
- **(p6)** the right object, actions that leave one out: an asked action on an exact host, and `close` beside `open` on
  `pairedGives`. Passes the object check and reaches the actions check.
- **(x)** a look-alike ask over each drawn ask: a Proxy over a plain, unfrozen object that names `world.sibling`, with
  `getPrototypeOf` giving `AccessGrant.Ask.prototype`, cast through `unknown`. Proven for the sibling's object and its
  `gives`, so only `readProof` stops it. Passes `givenFor` and reaches `readProof`. (A Proxy over a real ask cannot
  lie: the ask is frozen, and a `get` trap that returns another value for a frozen field throws.)
- **(f)** the right proof, and a `give` that fails with each of `grantTroubles()`. Passes every proof check and
  reaches `give`.
- **(g8)** G8's own broken `gives` (drops, repeats, out of order), as drawn today. Stops before `readProof`.

Every plant above names at least one of these ids.

## Files

| File                                     | What changes                                                                                                                                                                                                                                                                                                                             | Product lines expected             |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `kalfa/codehost/src/AccessGrant.ts`      | In `make`, move the `annotateCurrentSpan` line below the actions check and above `// Before the host is asked`. `make`'s doc: "The span holds ..." becomes "Once the proof passes, the span holds ...; a grant that dies before that leaves them off." The header's span sentence, if it has one: it does not today, so no header change | 1 moved, about 2 doc lines changed |
| `kalfa/codehost/src/AccessGrant.test.ts` | `grantOnStandIn` runs under `traced` and returns the `codehost.grant` span; a small `codehostKeys(span)` helper; G5 extended with (x) and (f) and the span lines, name and plant comment updated; G8 gets its one span line; header line 1 to 2 says G5 also holds when the span names the ask                                           | 0 (tests, about +60)               |

No glossary word: "look-alike" lives only in a test. No decision: the order follows 1796 and the `kalfa/secrets`
neighbor.

## Size

1. **Laws, committed red on main.** G5 and G8 extended. On main, G5 is red for (p2) to (p6) and (x); (p1), (f) and
   G8's new line are green, since they already hold.
2. **The fix.** The one-line move and the doc in `AccessGrant.ts`. G5 turns green, G8 and N7 stay green.

Both slices land in one pull request. About one agent hour.

Checks: `nice -n 15 pnpm exec vitest run kalfa/codehost/src/AccessGrant.test.ts`, then
`nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, `pnpm format`, `pnpm lint`, `pnpm check`.

## What this plan cannot tell

- Whether any reader of the span log today relies on a died grant's `kalfa.codehost.repository`. I found none in
  `kalfa/codehost`; I did not search the app (`fabrikalfa/`) for readers of that key on died spans.
- (x) relies on `Effect.fn` turning a throw inside the generator into a defect. That is how Effect 4 runs a generator
  body; the law itself shows it, and if it ever escaped as a thrown error, the law would fail loudly, not pass.
- How (g8)'s new line behaves on main: it is green on main (the `gives` check is already above the annotation). It
  guards against someone moving the line up, not against today's fault.

## Findings

- None outside the ticket. The defect message on a wrong proof names the ask's object (`AccessGrant.ts:343`); that is
  by design (G5 asserts it) and is the fault's own report, not a span attribute.

## Open questions

None for the owner.
