# Plan: the delivery limit is worked out once, and a saved letter's phase has one source (ticket 2853)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2853. The pull request says `Closes #2853`. Version: `next/`,
product code in `next/packages/libfabrika` only. Lines are checked against `origin/main` at `a6901ed`. Installed:
effect 4.1.3, vitest 5.1.2. `Runner.ts` has 3288 lines under a cap of 3291 (`.oxlintrc.json:229`); this plan makes it
shorter.

**Doubt first (call 2, 75%).** `begin` keeps taking `phase`, and `step` takes the phase instead of a crash word. The
lead's brief floated the other way, `begin` taking the reason; the reasons for not doing it are under "The calls".

**Read this first.** Half of the ticket is already true. A saved letter's phase has a reader (the supervisor), and
laws do go red when a saved letter is begun as fresh. The ticket came from the 2843 review, which only searched the
four runner contract files in `next/apps/fabrika`. I ran the plants in libfabrika:

| Plant (temporary, undone)                                              | Laws that went red                                                                                                                                              |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Runner.ts:1705` saved fold calls `step("step", ...)` (the 2843 plant) | 25 in `RunnerSupervision.integration.test.ts`, among them "L4: a crash records its phase ... saved letter" and "p80 p55 plant, skip or dead-letter saved input" |
| `Runner.ts:1321` `const phase = "fresh"` (begin only)                  | 25 in `RunnerSupervision.integration.test.ts`                                                                                                                   |
| `supervisor.ts` `begin` makes every attempt `checking`                 | J3 in `supervisor.laws.test.ts`                                                                                                                                 |
| `Runner.ts:787` limit + 1                                              | 2 in `RunnerSupervision.integration.test.ts` (T319 at :2118, "reset by process or allow try four")                                                              |
| `supervisor.ts` `failed` ignores the program's limit                   | J3 in `supervisor.laws.test.ts`, T319                                                                                                                           |

So "done" for phase is the law route, and the laws exist. What is still wrong is the shape: the reason-to-phase rule
is written three times in `Runner.ts` (:1321, :1347, :1393), its inverse twice more (`exitReason.ts:13`,
`supervisor.ts:215`), and the limit twice (`Runner.ts:787`, `supervisor.ts:262`). This plan moves each rule into the
domain module once, and adds two fast law files that do not depend on the integration file the 2891 lane is speeding
up. No saved shape changes, and no Msg shape changes either.

## Settled notes searched

`rg -il` over `.kalfa/decisions .kalfa/glossary .kalfa/patterns .kalfa/runbooks` for "delivery limit",
"maxDeliveries", "deliveries", "saved letter", "fresh letter", "phase", "poison", "dead letter", "supervisor".

- `.kalfa/runbooks/write-a-next-program.md:121`: `maxDeliveries` is optional; left out, the wiring's limit, else 3.
  This plan keeps that rule exactly.
- 0007 (supervision follows OTP, one tree per program) and 0065 (processes follow OTP's words): the supervisor is the
  domain object that owns restart and delivery decisions. The runner performs; it does not decide.
- `next/AGENTS.md`: every state machine is a tea machine; a tagged value is matched. The owner's rule: domain logic
  lives in domain objects, not services. `Runner.ts` is the service; `internal/supervisor.ts` is the domain module.
- No glossary entry names the delivery limit or the phase. `kalfa/program/GLOSSARY.md` is the `kalfa` package's, not
  libfabrika's, and avoids "letter". No word here reaches a caller, so no glossary change.

## How others do it

These four are from the sources named, as I know them; I did not fetch the pages this session. The repo precedent I
read.

- **Elm.** A module owns its type and the functions over it ("modules are built around a type", the Elm guide's
  [Modules](https://guide.elm-lang.org/webapps/modules) and Evan's "life of a file" talk). A rule about `Supervision`
  is a function in the module that defines `Supervision`, and every caller uses it. A `Msg` reports a fact; `update`
  decides what it means.
- **Erlang/OTP.** The supervisor owns its intensity and period and decides restarts; the worker only reports how it
  ended ([supervisor docs, "Restart intensity"](https://www.erlang.org/doc/system/sup_princ.html)). Our supervisor
  machine already follows this for restarts; this plan makes the delivery limit follow it too.
- **Message brokers.** The limit is one property on the queue, and the broker alone counts against it: RabbitMQ
  quorum queues' `delivery-limit` with the `x-delivery-count` header
  ([docs](https://www.rabbitmq.com/docs/quorum-queues#poison-message-handling)); Amazon SQS's redrive policy
  `maxReceiveCount` ([docs](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html)).
  The dead-letter record reports the count the broker charged, not a second computation.
- **The repo's own precedent.** https://github.com/kamp-us/tea-fabrika/pull/2796 moved the resend letter check out of
  `Runner.ts` into `runtime/internal/resend.ts` to keep the runner thin and under its cap. Same move here.

## The calls

1. **The limit: one exported function in `supervisor.ts`.** 90%. `failed` and the dead row both call it. The other
   option, saving the limit in the `writing_dead` journal case so the dead row reports the limit at the moment of
   death, changes a saved shape (old rows in `writing_dead` would need an optional field). It buys nothing today: the
   limit only changes through `limited`, which `load` sends, and `load` runs after `ensure` has finished recovery, so
   `writing_dead` is always written under the limit that charged it. Not worth a saved-shape change.
2. **The phase: `step` takes the phase, not a crash word.** 75%. `begin` keeps its `phase` field. I weighed letting
   `begin` take the reason (`"step" | "saved_letter"`) and having the supervisor work out the phase. It is the more
   Elm-looking move, but the reason is the wrong fact: `"step"` and `"saved_letter"` are crash words (ProgramDown and
   ExitReason vocabulary), while the fact the runner knows is "this letter is new" or "this letter was accepted
   before", which is exactly `phase`. Making `begin` take the crash word would also put `"saved_letter"` on the init
   attempt (`Runner.ts:1449`), a lie, and edit six test sites in `supervisor.laws.test.ts` and
   `RunnerAdmissionTest.ts`. So the plan goes the other way: `step(phase, ...)`, the phase goes to `begin` and to
   `StepFault` as given, the captured failure is built from the attempt the supervisor began, and the one place a crash
   word is needed (wrapping a defect into `ProgramDown`) asks `exitReason.ts`, which already owns that map.
3. **The inverse map, phase to crash word, lives once in `exitReason.ts`.** 85%. `supervisor.ts:215` `crashReason`
   and `exitReason.ts:13` say the same thing; the runner's wrap needs it too. One function, three callers.

## The shape

### `internal/supervisor.ts` (a sketch)

```ts
// recovery.ts:
/** @internal Whether an attempt steps a new letter or folds one accepted before. */
export const Phase = Schema.Literals(["fresh", "saved"]);

/** @internal */
export type Phase = typeof Phase.Type;

// supervisor.ts:
const Attempt = Schema.Struct({ ...AttemptFields, phase: Phase, at: Millis }); // the same encoded shape as today

/** @internal Which delivery limit wins: the program's own, else the policy's. */
export const deliveryLimit = (s: Supervision): number =>
  s.maxDeliveries ?? s.policy.maxDeliveries;

/** @internal The failure an attempt's throw becomes: fresh or saved, as the attempt began. */
export const capture = (
  attempt: typeof Attempt.Type,
  error: string,
): Failure => {
  const { phase, at: _at, ...fields } = attempt;

  return (phase === "fresh" ? Failure.cases.fresh : Failure.cases.saved).make({
    ...fields,
    error,
  });
};

// failed(): `const failure = capture(attempt, error);` and `errors.length >= deliveryLimit(s)`.
// crashReason(): `failure._tag === "interrupted" ? "interrupted" : crashWord(failure._tag)`.
```

`capture` sits below `Attempt`; `deliveryLimit` sits below `Supervision`.

### `internal/exitReason.ts` (a sketch)

```ts
/** @internal The crash word for an attempt's phase: a new letter's step, or a saved letter's fold. */
export const crashWord = (phase: Phase): "step" | "saved_letter" =>
  phase === "fresh" ? "step" : "saved_letter";

// fromFailure: `{ phase: crashWord(failure._tag), error: failure.error }`
```

`Phase` is defined in `internal/recovery.ts`, beside `Failure`, not in `supervisor.ts`: `supervisor.ts` imports
`crashWord` from `exitReason.ts`, and `exitReason.ts` already imports from `recovery.ts`, so no import cycle forms.
`supervisor.ts` re-exports nothing new; it and `exitReason.ts` and `Runner.ts` import `Phase` from `recovery.ts`.

### `Runner.ts` (a sketch of the changed lines)

```ts
import type { Phase } from "./internal/recovery.ts";
import { capture, deliveryLimit /* , ... */ } from "./internal/supervisor.ts";
import { crashWord, fromFailure } from "./internal/exitReason.ts";

// :786-787 `deliveries` is deleted; :986 becomes
limit: deliveryLimit(s),

// :1305 the step's first parameter
const step = Effect.fnUntraced(function* (phase: Phase, letter: string, f: ..., receipt?: Receipt) {
  // :1321 deleted; begin gets `phase` as given
  // :1347 `phase,` as given
  // :1384 `new ProgramDown({ reason: crashWord(phase), cause: ... })`
  // :1393 `const failure = capture(j.attempt, error);`
});

// :1705 `step("saved", letter.id, () => state.loaded.execution.fold(model, m))` (stepped keeps "saved_letter")
// :3091 `step("fresh", input.id, ...)`
// :1463 booted: `const failure = capture(j.attempt, error);`
```

After this, `rg 'reason === "step" \? "fresh"' next/packages/libfabrika/src` finds nothing, and
`rg "maxDeliveries \?\? s\.policy" next/packages/libfabrika/src` finds only `deliveryLimit`. `Runner.ts:1193`
(`wiring.maxDeliveries ?? defaultPolicy.maxDeliveries`) stays: it builds the policy, a different rule.

### What does not change

- Saved shapes: `Supervision`, `Journal`, `Attempt` (still `phase: "fresh" | "saved"` on the wire), `Failure`,
  `Observation`, `Receipt`, `DeadInput`. Every saved row decodes as before; J1 and J11 keep holding that.
- Msgs: `begin` keeps `{ process, letter, build, phase, at }`. Msgs are not saved; only the model is.
- `StepFault.Before.phase` keeps its type. `ProgramDown.reason` and `ExitReason` keep their literals.

## One value traced

A program with `maxDeliveries: 2` (policy 3). One saved letter `L1` is in the inbox; a new letter `L2` arrives.

1. Open: catch-up folds `L1`: `step("saved", "L1", fold)`. `begin { phase: "saved" }`: the supervisor opens
   `stepping` (no admission). `StepFault.before { phase: "saved" }`. The fold returns; `finished`; `idle`.
2. `runner.msg(L2)`: `step("fresh", "L2", ...)`. `begin { phase: "fresh" }`: `checking`. The hook dies.
   `wrapped = new ProgramDown({ reason: crashWord("fresh") = "step" })`. `failure = capture(checking attempt)`:
   `Failure.fresh`. `check_threw`: `failed` charges one try; `1 >= deliveryLimit(s) = 2` is false: `writing_exit`.
3. The successor retries `L2`, dies again: `2 >= 2`: `writing_dead`. `resume` writes the dead row with
   `tries: 2, limit: deliveryLimit(s) = 2`. Both numbers come from one function.
4. Had `L1`'s fold died in step 1: `capture` of the `stepping` attempt with phase `"saved"` gives `Failure.saved`; no
   receipt is charged; the exit says `saved_letter`; `L1` stays in the inbox.

## Generators

- **(a)** saved letters: 1 to 6 bodies of 0 to 64 characters, seeded and opened, so catch-up folds each as saved.
- **(b)** new letters: 0 to 6 bodies, sent through `runner.msg` after the open (`append: "send"`).
- **(c)** where the hook dies: nowhere, at one saved letter of (a), or at one new letter of (b), with an error class
  from `TypeError | RangeError | URIError`. Each case passes the begin guard (journal idle, same process) and reaches
  the capture.
- **(d)** limits: a policy `maxDeliveries` 1 to 32 (intensity 32, a wide window, so the brake never trips first), and
  a program limit none or 1 to 32, given through `limited`.
- **(e)** an attempt: phase `fresh | saved`, letter, build, seq 1 to 1000, error text, at 0 to 10^9.

## Laws

| #   | Law                                                                                                                                                                                                                                                                                                                        | Kind                                           | Inputs                                                                     | Plant that turns it red                                                                                                                                                                   |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | `deliveryLimit(s)` is the program's limit, else the policy's; a new letter's failures turn its receipt dead at exactly `deliveryLimit(s)` tries, never before, and the dead journal names that letter                                                                                                                      | test, `internal/supervisor.limit.laws.test.ts` | (d), 100 runs, seed 119120                                                 | `deliveryLimit` returns `s.policy.maxDeliveries` only; `failed` compares with `deliveryLimit(s) + 1`                                                                                      |
| L2  | `capture(a, e)._tag === a.phase`, its fields are `a`'s without `phase` and `at`, plus `e`; `crashWord` maps fresh to `step`, saved to `saved_letter`, and `fromFailure(capture(a, e))` has phase `crashWord(a.phase)`                                                                                                      | test, same file                                | (e), 100 runs                                                              | `capture` makes `Failure.fresh` for every phase; `crashWord` swaps the two words                                                                                                          |
| L3  | A saved attempt that throws charges no receipt, records an observation with phase `saved`, and exits `saved_letter`; a new one charges one try and exits `step`                                                                                                                                                            | test, same file                                | (e) through `begin` then `threw` or `check_threw` on the real `supervisor` | `begin` opens `checking` for a saved phase (also J3); `failed` charges saved failures                                                                                                     |
| L4  | In a real runner, the step hook sees every saved letter with phase `saved` and every new letter with phase `fresh`, in order, one call per step                                                                                                                                                                            | test, `RunnerPhase.laws.test.ts`               | (a), (b), runs `runsFor({ fast: 5, full: 30 })`, seed 119120               | `Runner.ts:1705` passes `"fresh"` (the 2843 plant, a saved letter begun as fresh); `:3091` passes `"saved"`                                                                               |
| L5  | In a real runner, a hook that dies on a new letter makes `runner.msg` fail with `ProgramDown` whose `reason` is `step` and whose `errorClass` is the hook's class; one that dies on a saved letter makes `open` fail with `ProgramDown` reason `saved_letter`, and the saved letter is still in the inbox on the next read | test, same file                                | (a), (b), (c)                                                              | the wrap at `Runner.ts:1384` uses `crashWord("saved")` for every phase; the throw at `:1393` builds `Failure.cases.fresh` for every attempt                                               |
| L6  | The delivery limit has one owner                                                                                                                                                                                                                                                                                           | review, not a law                              | none                                                                       | `rg` lines above. A lint rule for one expression would be a custom rule with no false-alarm data (design reference, "checks a plan picks"); the behavior is pinned by L1 and T319 instead |

Existing laws that keep guarding and must pass unedited: J1, J3, J8, J11 (`supervisor.laws.test.ts`), T319 and the 25
listed above (`RunnerSupervision.integration.test.ts`), `exitReason.test.ts`, `RunnerFreshLetter.laws.test.ts` L9 (its
counts must not move: the hook option is off by default), `RunnerResend.laws.test.ts`, the four runner contract files
in `next/apps/fabrika/src/exam`.

L5's saved half is weaker than its new half: `ready` (`Runner.ts:1833`) also returns `ProgramDown("saved_letter")` while
recovering, so a wrong wrap word on a saved fold may be masked there. The builder runs the L5 plant on both halves and
says in the laws commit body which half went red. The saved half is also held by "L4: a crash records its phase" in the
integration file.

Each plant is run, seen red, and undone before the laws commit; the commit body names each one.

## Files

| File                                                 | Change                                                                                                                            | Product lines expected                    |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `src/runtime/internal/recovery.ts`                   | add `Phase`                                                                                                                       | +3                                        |
| `src/runtime/internal/supervisor.ts`                 | `Attempt` uses `Phase`; add `deliveryLimit`, `capture`; `failed` and `crashReason` call them                                      | +12, -6                                   |
| `src/runtime/internal/exitReason.ts`                 | add `crashWord`; `fromFailure` uses it                                                                                            | +4, -1                                    |
| `src/runtime/Runner.ts`                              | delete `deliveries` and the three ternaries; `step` takes `Phase`; two callers; `booted` uses `capture`                           | +4, -9 (net about -5, under the 3291 cap) |
| `src/runtime/internal/supervisor.limit.laws.test.ts` | new: L1 to L3                                                                                                                     | tests                                     |
| `src/runtime/RunnerPhase.laws.test.ts`               | new: L4, L5                                                                                                                       | tests                                     |
| `src/runtime/RunnerWorld.test-support.ts`            | **existing file, lead to clear with the 2891 lane**: one optional `before` option that adds a `StepFault` layer to `dependencies` | about +6, test support                    |
| `layer-rules.json`                                   | add `RunnerPhase.laws.test.ts` to the `next-runner-world` row's `paths` (as 2864 did for `RunnerFreshLetter.laws.test.ts`)        | +1                                        |

`StepFault` must reach the runner's layer build in `open`; the world's `dependencies` context is what `open` provides,
so the hook goes there, not around the law. If `supervisor.limit.laws.test.ts` needs a layer-rules row, it joins
whatever row `supervisor.laws.test.ts` is in.

No existing law file is edited. No StartChildBoundary file is touched. The only existing test-side file edited is
`RunnerWorld.test-support.ts`.

## Size

1. **Laws commit.** The two new law files and the world option. L1 to L3 are red on main only because
   `deliveryLimit`, `capture` and `crashWord` do not exist yet. L4 and L5 pass on main (the behavior is right today),
   and each of their plants is seen red on main's code. About 1 agent hour.
2. **Build commit.** The four product files. All laws and the existing ones green; `pnpm lint` including `lint:dead`
   (the deleted `deliveries`) and the max-lines cap. About 1 agent hour.

Both land in one pull request.

## Checks

```sh
pnpm format
pnpm lint
nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/runtime/internal/supervisor.limit.laws.test.ts next/packages/libfabrika/src/runtime/RunnerPhase.laws.test.ts
nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/runtime/internal/supervisor.laws.test.ts next/packages/libfabrika/src/runtime/RunnerSupervision.integration.test.ts next/packages/libfabrika/src/runtime/RunnerFreshLetter.laws.test.ts
nice -n 15 pnpm exec turbo run test typecheck --affected
```

## Records

No new domain word for a glossary: `deliveryLimit`, `capture`, `crashWord` and `Phase` are `@internal`. The names
follow the design reference: a verb (`capture`) or a plain word (`deliveryLimit`, `crashWord`), never `<thing>Of`.

## What this plan cannot tell us

- The plants ran on this cloud box only, one run each, with the default fast run counts.
- The claim that the limit cannot change between the charge and the dead row rests on reading `ensure`, `resume` and
  `load` (`Runner.ts:1178`, `:942`, `:1499`), not on a law. If `limited` could ever land while the journal is
  `writing_dead`, the dead row would report the new limit. Findings 1 names the guard that would close it.
- L5's saved half may be masked by `ready`; the builder reports which half the plant reached.

## Open questions

None that needs the owner: every call picks how the code does what 0007, 0065 and the domain-logic rule already say.
The one call under 80% is call 2; the lead may overrule it without a design change.

Unresolved:

- Phase via `step(phase)`, not `begin(reason)`? Lean yes, 75%.

## Findings

1. **`limited` has no journal guard** (`supervisor.ts`, the `limited` handler). Every other handler checks the journal
   state; `limited` changes `maxDeliveries` in any state, `writing_dead` included. Today `load` runs after recovery
   finishes, so I found no path that reaches it mid-recovery, but nothing in the machine says so. Proof: the handler's
   body reads only `s.maxDeliveries` and `m.maxDeliveries`. Not fixed here.
2. **The 2843 plan named plants its laws could not see.** Its review (Finding 1) is right for the contract files, but
   the libfabrika integration laws do see both plants (table at the top). A plan that names a plant should name the
   law file it expects to turn red, from a run, not a read.
3. **`Runner.ts:1820` and `:2407` read `error.reason === "step"`** on `ProgramDown` to turn a failed fresh check into a
   refusal or a `bad_cmd`. That is a third reader of the crash word, outside `step`. It is right today; after this plan
   it could read `crashWord("fresh")`, but that is a style change with no bug behind it, so it is left.
