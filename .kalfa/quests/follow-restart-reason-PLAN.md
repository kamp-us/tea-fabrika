# Plan: the follow stand-in brain writes the supervisor's restart reasons (ticket 2932)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2932, found by the plan for
https://github.com/kamp-us/tea-fabrika/issues/2854. Version: `next/`, `@kampus/libfabrika` only. Test files only: 0
product lines, no law loosened, nothing new from effect or fast-check, no new random draw. Read on main at 1ef796c.
The pull request says `Closes #2932`.

```ts
// The whole idea, a sketch. The stand-in's `place` writes the word the real supervisor would.
type RestartReason = "restart" | Extract<ExitReason, { readonly _tag: "crashed" }>["phase"];

const restartReason = (exit: ExitReason, asked: boolean): RestartReason =>
  asked
    ? "restart"
    : ExitReason.match(exit, {
        normal: () => "restart",
        shutdown: () => "restart",
        kill: () => "restart",
        crashed: ({ phase }) => phase,
      });
```

## The answer

Make the stand-in write the real words, and add one law, S10, that holds it there. The ticket's other option, a note
saying why it need not, is cheaper by about 50 lines but leaves the stand-in wrong for the next law that reads the
reason, which is the exact risk the ticket names. The fix is small and fully inside the two follow test files.

The real supervisor writes a `restarted` fact's `reason` from one of two places:

- A person's restart: `"restart"` (`runtime/internal/supervisor.ts:524`, and `:656` when the process was already
  down). Before it, the runner writes the old life's exit as `shutdown` (`runtime/Runner.ts:1015`), or, when the
  process was already down, its exit was whatever ended it.
- A crash recovery: `crashReason(failure)` (`supervisor.ts:236`, used at `:536` and `:583`), which is `"step"` for a
  fresh letter, `"saved_letter"` for a saved one, and `"interrupted"`. The exit the runner writes for the same failure
  is `fromFailure(failure)` (`runtime/internal/exitReason.ts:12`), `crashed` with the same word as its `phase`. Law
  T2853 L2 (`runtime/internal/supervisor.limit.laws.test.ts:142`) already holds `crashWord` and `fromFailure` to the
  same word.

So the rule, said once: **a restart's reason is `"restart"`, or, when the life before it crashed, that crash's
`phase`.** The `ProcessManager` copies `request.reason` into the fact unchanged (`processes/ProcessManager.ts:383`), and
the fact's schema keeps it as plain `Text` (`processes/internal/processTable.ts:72`).

Nothing a person sees changes: the window's fold reads only `process` and `name` from a `restarted` fact
(`runtime/Client.ts:361` to `:385`), so S1 to S9 and the connection laws walk the same way and stay green.

## The calls

**Call 1, 85%: fix the stand-in, not a note.** "Done when" allows either. A note keeps a known-wrong value in a world
whose header says it "keeps what the ledger would" (`WindowMachineFollow.test-support.ts:52`). The fix is about 15
support lines and one law.

**Call 2, 75%: the stand-in also writes `"restart"` after a crash, half the time it places a name.** The real
supervisor writes that pair when a person restarts a name that is waiting out its backoff or is down
(`supervisor.ts:643` to `:660`). Without it the stand-in covers every word but not every pair. It costs one boolean on
`place`, read from `c.aux % 2` in `brainStep`'s place branch (`k` 2 or 3), which draws nothing new, so every other
law's walks are the same walks. Doubt: a reviewer may call it more than the smallest change; dropping it is one line
and one count in S10.

**Call 3, 90%: the stand-in keeps each ended life's exit in a new world field `exits: Map<string, ExitReason>`,
pid to exit, set in `crash`.** `place` reads it for `after`. The other way, finding the brain's `exited` fact for
`after` in the stream, needs a decode of an untyped body. A missing exit for `after` cannot happen (`place` runs only
when the name is not live, and only `crash` makes it not live), so `place` throws on one: a bug in the stand-in
should fail loudly, not write a default word. Name `exits`, not `ended`, since `ended` is already a reach case.

**Call 4, 90%: the reason's type is the union `"restart" | <crashed phase>`, built from `ExitReason`, not `string`.**
The `restarted` body in `place` is written `satisfies RestartedBody`, a type whose `reason` is a `RestartReason`,
since `Fact.body` is only `object`. The stand-in then cannot write `"crashed"` or any other word: the old line stops
compiling (TS2322). The crash words come from
the same `ExitReason` schema the real `fromFailure` builds, so they cannot drift from it. `"restart"` is a literal in
both places; the supervisor exports no constant for it, and adding one means editing `supervisor.ts`, which another
lane holds now (ticket 2957). See "What this plan cannot tell".

**Call 5, 90%: the branch is `ExitReason.match`, never a `_tag` compare,** by
`.kalfa/patterns/effect-tagged-value-is-matched.md` point 1. `ExitReason` is a `Schema.TaggedUnion`
(`processes/ExitReason.ts:16`), so it has `match` in effect 4.1.3 (the lockfile's version).

**Call 6, 85%: a new law S10, not a check folded into S9.** S9 holds who a restart follows; S10 holds why. One law,
one rule, one set of plants, as the 2854 plan did for S9.

**Call 7, 90%: S10 states the rule in its own words in the laws file.** It reads the brain's `exited` facts from the
stream, not the support file's `exits` map or `restartReason`, so the plants in the support file cannot also bend
the law.

## How others do it

- **Erlang/OTP:** the supervisor restarts a child after it exits with an abnormal reason, and a `transient` child is
  not restarted after `normal` or `shutdown` (`supervisor` docs, "Child specification", `restart`). A restart by hand
  is `supervisor:restart_child/2` or `terminate_child` then `restart_child`. The reason a restart happened is the
  exit reason of the child before it, as the supervisor's `child_terminated` report carries it. Ours keeps the same
  split: a crash's own word, or `restart` for a person's.
- **Model-based property testing (QuickCheck state machines, fast-check `fc.commands`):** a law on the model is only
  worth what the model's agreement with the real system is worth. A small law that pins the model to the real rule is
  the usual guard (John Hughes, "Experiences with QuickCheck", 2016). S9 started this for the follow world; S10 does
  it for the restart's reason.

## Searched first

- `rg -il "restart reason|restarted.reason|stand-in"` and `rg -il "crash word|crashWord|\"restart\""` over
  `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/glossary`: no note rules on restart reasons. Read
  `0007-otp-supervision-per-program.md` (OTP supervision per program, no word list) and
  `effect-tagged-value-is-matched.md` (Call 5).
- The last plan on this file, `.kalfa/quests/lastlife-trust-law-PLAN.md`, found this ticket in its Findings.
- No glossary word: `reason` already means why, and `restart` is the real code's own word.

## The code as built

On main (1ef796c), `next/packages/libfabrika/src/client/WindowMachineFollow.test-support.ts`:

- `Follow` (`:97`) is the world: `names`, `live`, `inbox`, `watches`, `sessions`, `monitors`, `next`, `cuts`.
- `crash` (`:191`) writes the brain's `exited` with the given `ExitReason`, sets `live` to null, and writes one DOWN
  per live watch.
- `place` (`:212`) writes `started`, then, when `lastLife` was not null, `restarted` with `reason: "crashed"` (`:227`).
- `brainStep` (`:235`): `k <= 1` crashes with `EXITS[aux % 6]`; `k <= 3` places a name that is not live; `k === 4`
  with `aux % 4 === 0` churns: crash, then 1 to 233 times place and crash with `EXITS[n % 6]`, then maybe place.
- `follow` (`:406`) builds the world and places `NAMES[0]` and `NAMES[1]` before the walk.
- `EXITS` (`:78`) holds all six exit shapes: `normal`, `shutdown`, `kill`, and `crashed` with `step`, `saved_letter`
  and `interrupted`.

## The shape

A sketch of the support file's change; the builder may name locals differently.

```ts
type Follow = World & {
  // ...as today
  exits: Map<string, ExitReason>; // each ended brain life's exit, by pid
};

/** The supervisor's word for a restart: a person's `restart`, or the crash's own phase (supervisor.ts crashReason). */
type RestartReason = "restart" | Extract<ExitReason, { readonly _tag: "crashed" }>["phase"];

const restartReason = (exit: ExitReason, asked: boolean): RestartReason => /* as at the top */;

const crash = (w: Follow, name: string, reason: ExitReason) => {
  // ...as today, plus:
  w.exits.set(pid, reason);
};

const place = (w: Follow, name: string, asked = false) => {
  // ...as today, and in the restarted body:
  //   reason: restartReason(Option.getOrThrow(Option.fromNullishOr(w.exits.get(after))), asked)
};

// brainStep, the place branch:
} else if (k <= 3 && live === null) {
  place(w, name, c.aux % 2 === 0); // half the time a person asked for it
}
```

`follow` initializes `exits: new Map()`. The churn loop and `follow`'s two first places keep `asked` false. The
header comment (`:52` to `:61`) gains one sentence: "A restart's reason is the supervisor's: the crash's phase word,
or `restart` when a person asked or the life before it did not crash." `Option.fromNullishOr` is in effect 4.1.3 and used 24 times in libfabrika.

## One value, traced

`checklist:1` (`NAMES[0]`) starts live as `P0`.

1. `brainStep`, `k = 0`, `aux = 3`: `crash(w, name, EXITS[3])`, a `crashed {phase: "step", error: "TypeError"}`.
   The stream gets `exited P0`; `exits` gets `P0 -> crashed step`.
2. `brainStep`, `k = 2`, `aux = 1`: `place(w, name, false)`. `after` is `P0`. Writes `started P6`, then
   `restarted {process: P6, after: P0, reason: "step"}`.
3. S10 folds the stream: at `exited P0` it keeps `P0 -> crashed step`; at the restart it reads `after = P0`, finds the
   crash, and accepts `"restart"` or `"step"`. `"step"` is in; it counts one `(c)`.
4. Had `aux` been 2 at step 2, `asked` is true and the reason is `"restart"`; S10 accepts it and counts one `(b)`.

With the old line (`reason: "crashed"`), S10 at step 3 says `checklist:1's restart of P6 after a step crash` and gets
`"crashed"`. Red.

## Generators

Nothing new is drawn: `follows` and `brainStep` as today; `asked` reads the `aux` the place branch already has. S10
counts each class and asks each count to be above 0, as S9 does with `seen`.

- `(a)` a brain restart whose life before it ended `normal`, `shutdown` or `kill`: reason must be `"restart"`.
- `(b)` a brain restart whose life before it crashed, with reason `"restart"`: a person's restart after a crash.
  Reached only through Call 2's `asked`.
- `(c)` `(d)` `(e)` a brain restart whose life before it crashed in phase `step`, `saved_letter` or `interrupted`,
  with that phase as reason: one class per word, so a plant that drops or swaps one word is seen.

Reach, by reading: every churn writes 1 to 233 restarts with the exits cycling through all six shapes, so `(a)`,
`(c)`, `(d)`, `(e)` each come many times per churning walk, and a churn starts about once in 64 steps. `(b)` needs a
crash then a place with even `aux` on that name, a few per walk. If a count is 0 with the fixed seed, the builder
reports it as a plan gap and does not raise the runs or change the seed.

## Laws

| Law                                                                                                                                                                                                                   | Kind                                       | File                                                                                       | Inputs                            | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                          | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S10 property: the walk's brain writes each restart's reason as the supervisor does: `restart` when the life before it did not crash, and when it crashed either `restart` or that crash's phase, never any other word | test, `fc.property` over `follows`, `opts` | `client/WindowMachine.follow.laws.test.ts`                                                 | `follows`, classes `(a)` to `(e)` | for each name in `world.names`, fold its facts in order. At each `BRAIN_BY` `exited`, keep `process -> reason`, the reason decoded with `Schema.decodeUnknownSync(ExitReason)`. At each `BRAIN_BY` `restarted`, look up its `after`: the exit is there (not undefined), and `body.reason` is `"restart"`, or the exit is `crashed` and `body.reason` equals its `phase`. Match the exit with `ExitReason.match`. Counts of `(a)` to `(e)` each above 0 | (P1) the ticket's: put back `reason: "crashed"` in `place` (with a cast past Call 4's `satisfies RestartedBody`): red on every class. (P2) `restartReason` ignores `asked`: `(b)` count is 0, red. (P3) `restartReason` returns `"restart"` always: `(c)`, `(d)`, `(e)` counts 0, red. (P4) `kill: () => "step"`: a `"step"` after a `kill` exit, red on `(a)`. (P5) in `place`, read the exit of the new pid or of `lastLife` after the `started` append instead of `after`: the lookup is missing and `place` throws, red |
| S1 to S9 and the connection laws (existing)                                                                                                                                                                           | test                                       | `client/WindowMachine.follow.laws.test.ts`, `client/WindowMachine.connection.laws.test.ts` | as today                          | as today                                                                                                                                                                                                                                                                                                                                                                                                                                               | none new: no draw changes, and the window reads no restart reason                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| The reason's type (Call 4)                                                                                                                                                                                            | type                                       | `client/WindowMachineFollow.test-support.ts`                                               | none                              | `place` writes only a `RestartReason`, through its body's `satisfies RestartedBody`                                                                                                                                                                                                                                                                                                                                                                    | P1 without its cast does not compile (TS2322 at the body); that is the type holding, so P1 is planted with the cast to reach the test                                                                                                                                                                                                                                                                                                                                                                                       |

S10 is red on main as written (main writes `"crashed"`), so the laws commit comes first, red, then the support-file
change turns it green. The builder plants P2 to P5 by hand one at a time in a scratch copy, not committed, runs
`nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/client/WindowMachine.follow.laws.test.ts`, and puts
one `Plant:` line per plant in the build commit body. No lint rule (no shape of code to hold), no host-only law.

S10 imports `ExitReason` from `../processes/ExitReason.ts`; the laws file already imports from `../processes/`.

## Files

| File                                                                      | What changes                                                                                                                                                                                 | Product lines expected |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `next/packages/libfabrika/src/client/WindowMachine.follow.laws.test.ts`   | one new law S10, about 50 lines; one new import                                                                                                                                              | 0 (test)               |
| `next/packages/libfabrika/src/client/WindowMachineFollow.test-support.ts` | `RestartReason`, `restartReason`, the `exits` field, `crash` keeps the exit, `place` takes `asked` and writes the real word, `brainStep` passes `asked`, one header sentence: about 20 lines | 0 (test support)       |
| `next/packages/libfabrika/GLOSSARY.md`                                    | none: no new word                                                                                                                                                                            | 0                      |
| `runtime/internal/supervisor.ts`, `runtime/Runner.ts`                     | none: other lanes hold them                                                                                                                                                                  | 0                      |

## Size

One pull request, about 70 test lines, 0 product lines, under one agent hour. Two slices, each lands whole:

1. **S10, red.** The law alone, committed red on main's stand-in, with the counts.
2. **The stand-in's reasons.** The support-file change; S10 green; P2 to P5 each seen red; S1 to S9 and the
   connection laws still green. Then `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kampus/libfabrika`, and `--affected` once at the end.

## What this plan cannot tell

- **That `"restart"` stays the supervisor's word.** It is a literal in `supervisor.ts:524` and `:656` and again in the
  stand-in; nothing ties the two. If the supervisor renames it, S10 stays green on a stale word. Tying them needs an
  exported constant in `supervisor.ts`, which another lane holds now (ticket 2957). The crash words have no such gap:
  both sides take them from `ExitReason`.
- **That `(b)` is reached in 300 runs.** Read, not run. If it is 0, Call 2 is unproven and the builder says so.
- **S10's run time.** Not run here. It walks without per-step checks, like S9.

## Open questions

For the owner: none. Each call picks how the code does what the ticket's "done when" already says.

## Findings

- **The follow stand-in's `down` fact writes `reason: "too_many"`**
  (`WindowMachineFollow.test-support.ts:279`, in `brainStep`'s `k === 5` branch, under `BRAIN_BY`). The real
  supervisor's `down` carries the same crash word as the restart (`supervisor.ts:561`, written by `Runner.ts:1033`),
  so `"too_many"` is never a real one. The window ignores `down` facts today, so nothing is wrong yet. Same class as
  this ticket, left out to keep the change to what "done when" names. Proof by reading only.
- **Other stand-ins write `reason: "crashed"` too:** `processes/Process.test-support.ts:182` (`again`),
  `runtime/Client.laws.test.ts:800`, `runtime/MonitorTest.ts:831`, `runtime/RecoveryJournalTest.ts:662`,
  `processes/ChildrenTest.ts:879`, `processes/ProcessLifecycle.integration.test.ts:378` and `:386`,
  `runtime/internal/recovery.integration.test.ts:119`, and as a `down` reason in
  `processes/ProcessStreams.integration.test.ts:76` and `processes/ProcessManagerMemo.integration.test.ts:177`, `:192`.
  Not checked whether any law there reads the word. Proof by `rg -n 'reason: "crashed"' next/packages/libfabrika/src`.
