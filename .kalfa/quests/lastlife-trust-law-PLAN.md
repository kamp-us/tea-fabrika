# Plan: a law holds the follow brain's trust check in `lastLife` (ticket 2854)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2854, found by the review of https://github.com/kamp-us/tea-fabrika/pull/2837.
Version: `next/`, `@kampus/libfabrika` only. Test files only: 0 product lines, no law loosened, nothing new from
effect or fast-check. Read on main at c6dec35. The pull request says `Closes #2854`.

```ts
// The whole idea, a sketch. One new law reads the stand-in brain's own streams after each walk.
it("S9 property: the walk's brain writes a name's lives as the brain does: ...", () => {
  fc.assert(
    fc.property(follows, (list) => {
      const world = follow(list, () => {});
      for (const [name, facts] of world.names) {
        // fold the name's facts; at each brain `restarted`, check it against the brain's own lives only
      }
    }),
    opts,
  );
});
```

## The answer

The check at `client/WindowMachineFollow.test-support.ts:185` (`trusted(f.by) &&` inside `lastLife`) decides one thing
only: which pid the stand-in brain writes as a `restarted` fact's `after`, and whether it writes a `restarted` at all.
The window never reads `after` (`runtime/Client.ts:360`, `foldEntry`, reads `process`, `name` and `reason` only), and a
`restarted` right after its own `started` names the same pid, so the window's fold is the same either way. That is why
all the follow and connection laws stay green without the check: no law reads what it guards.

So the new law reads the stand-in itself. It says the walk's brain writes lives the way the real brain does: a
restart's `after` is the newest life the brain itself wrote for that name, never another writer's start. The real
brain's rule is in the code: the process table folds only entries whose `by` is the brain's own writer
(`processes/internal/processTable.ts:186`), the supervisor builds a restart from the process it watched end
(`runtime/internal/supervisor.ts:244`, `:523`), and the manager writes `started`, then `restarted` with that `after`
(`processes/ProcessManager.ts:375`).

## The calls

**Call 1, 90%: a new law S9 in `WindowMachine.follow.laws.test.ts`, not a check folded into S3.** The laws-and-build
skill says extend the law that covers a class first, but no law covers this class: S1 to S8 hold the window, and this
holds the stand-in the window is tested against. Folding it into S3 would make S3's title say two unrelated things.
Cost: one more set of 300 walks, with no per-step checks, so cheaper than any S law.

**Call 2, 90%: the law tells a brain fact by `by === BRAIN_BY`, never through the support file's `trusted`.** The
stand-in writes every one of its facts as `BRAIN_BY` (`WindowMachineFollow.test-support.ts:68`), so the exact match is
the brain's whole set. It keeps the law independent of `trusted`, the function under the plant, and needs no new
export. The other forger in the walk writes `PERSON_BY` (`:70`).

**Call 3, 85%: the law checks the whole world once at the end of each walk, not step by step.** Facts are only
appended (`append`, `:159`), so the end state holds every fact ever written, in order. `follow` already returns the
world (`:406`), whose `names` map holds each name's stream.

**Call 4, 80%: no new forged case in the generator.** `brainStep`'s `k === 5` already draws a forged `started` by
another writer (`:269`), which is all the plant needs. A forged `restarted` would reach the same `trusted` check through
the same branch, and the window's own fold trusts every life tag through one check (`Client.ts:365`). Adding a case
shifts the draw for all eight S laws for no new break.

## How others do it

- **Erlang/OTP:** a supervisor restarts the child it started and watched, from its own child spec and state
  (`supervisor` docs, "Restart strategy"). A message from another process that claims a child started does not enter
  the supervisor's state. The stand-in models this: only the brain's own lives count.
- **Property testing with a model (QuickCheck state machines, fast-check `fc.commands`):** the model must agree with
  the real system, or a law green on the model proves nothing. A small law that pins the model to the real rule is the
  usual guard; John Hughes' "Experiences with QuickCheck" (2016) describes model bugs found this way.
- **In this repo:** the follow world's header (`WindowMachineFollow.test-support.ts:52` to `:61`) says the brain
  "keeps what the ledger would". S9 is the first law that checks that claim on the lives it writes.

## Searched first

- `rg -il "harness|test-support|stand-in"` and `rg -il "trusted writer|brain's own writer|untrusted"` over
  `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/glossary`: no hit rules on laws over a test world. Read
  `a-law-watches-calls-with-a-recorder.md`: it is about recording calls, not this.
- `.agents/skills/laws-and-build/SKILL.md` and decision 0096: laws first with a plant per law; here the plant goes in a
  test support file, since there is no product code.
- `plancheck.sh` is gone (`.kalfa/research/custom-tooling-inventory.md:66`), so the plan has no check header.

## The code as built

On main (c6dec35), `next/packages/libfabrika/src/client/`:

- `lastLife` (`WindowMachineFollow.test-support.ts:183`) finds the newest fact for a name that is trusted and is a
  `started` or `restarted`, and returns its `process`.
- `place` (`:212`) reads `lastLife` before it writes, then writes `started` for a new pid and, only when `lastLife` was
  not null, `restarted` with `after` set to it. The two facts are next to each other in the stream.
- `brainStep` (`:235`): `k <= 1` crashes a name, `k <= 3` places a name that is not live, `k === 4` churns many lives,
  `k === 5` forges a life fact (`aux % 3 === 1` is a forged `started` by `PERSON_BY` with a fresh pid), `k <= 7`
  forges an inbox letter.
- `follow` (`:406`) places `NAMES[0]` and `NAMES[1]` before the walk; `NAMES[2]` has no life until the walk places it.
- Without the check, a forged `started` newer than the brain's last life becomes the next `restarted.after`, and a
  forged `started` on `NAMES[2]` makes its first brain life write a `restarted`.

## One value, traced

Walk on `checklist:1` (`NAMES[0]`), which starts live as `P0` (`started`, by `BRAIN_BY`, rev 1).

1. `brainStep` with `k === 5`, `aux % 3 === 1`: appends `started` by `PERSON_BY` with process `P5`.
2. `k <= 1`: crash. `exited` for `P0` by `BRAIN_BY`; `live` is null.
3. `k === 2`: place. `lastLife` skips `P5` (not trusted) and returns `P0`. Writes `started` `P6`, then `restarted`
   `{process: P6, after: P0}`.
4. S9 folds the stream: brain lives `P0`, then `P6`. At the `restarted` it sees the fact before it is the brain's
   `started P6` (same process), and `after` is `P0`, the brain's life before `P6`. Green. It counts one `(b)`.

With the plant, step 3 writes `after: P5`; S9 says `checklist:1's restart of P6 is after P0` and gets `P5`. Red.

## Generators

Nothing new is drawn: `follows` and `brainStep` as today. S9 counts each class it meets and asks each count to be
above 0 at the end, as S3 and S8 do with `seen`.

- `(a)` a brain restart with no forged start since the brain's previous life: the plain case.
- `(b)` a brain restart with another writer's `started` between the brain's previous life and this restart's
  `started`. It passes the tag check in `lastLife` and reaches the trust check. This is the class the plant needs.
- `(c)` a name's first brain `started` with another writer's `started` before it (only `NAMES[2]` can be this, since
  the other two start before the walk). It reaches the trust check with no brain life behind it.

Reach estimate, by reading: `(b)` needs a forged start on a name (about 1 step in 48 over the three names), then that
name's next brain place, which always follows its next crash, so a few per walk of up to 240 steps. `(c)` needs the forged start on `NAMES[2]` before its first place, about
1 walk in 7, so about 40 of 300. If a count is 0, the builder raises nothing and reports it as a plan gap.

## Laws

| Law                                                                                                                                                                                                                                                                                                                     | Kind                                                          | File                                                                                       | Inputs                                 | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Plant that turns it red                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S9 property: the walk's brain writes a name's lives as the brain does: each brain `restarted` comes right after the brain's own `started` of the same process and names as `after` the brain's previous life of that name; another writer's `started` never counts, and a name's first brain life writes no `restarted` | test, `fc.property` over `follows`, `opts` (300 runs, `SEED`) | `client/WindowMachine.follow.laws.test.ts`                                                 | `follows`, classes `(a)`, `(b)`, `(c)` | for each name in `world.names`, fold its facts in order. Keep `last`, the process of the newest `BRAIN_BY` `started` or `restarted`, and `before`, the value `last` had before the newest brain `started`. At each `BRAIN_BY` `restarted`: the previous fact is a `BRAIN_BY` `started` of the same `process`, `before` is not null, and `body.after === before`. At each `BRAIN_BY` `started` with `before === null` (a first life), the next fact is no `BRAIN_BY` `restarted`. Counts of `(a)`, `(b)`, `(c)` each above 0 | (P1) the ticket's: delete `trusted(f.by) &&` at `WindowMachineFollow.test-support.ts:185`: `(b)` gives `after` = the forged pid and `(c)` gives a `restarted` on a first life, red. (P2) in `place`, read `lastLife` after the `started` append: `after` is the new pid itself and every first life writes a `restarted`, red on `(a)` |
| S1 to S8 and the connection laws (existing)                                                                                                                                                                                                                                                                             | test                                                          | `client/WindowMachine.follow.laws.test.ts`, `client/WindowMachine.connection.laws.test.ts` | as today                               | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | none new: the support file does not change                                                                                                                                                                                                                                                                                             |

The law is green on main as written. The builder writes it, plants P1 and P2 by hand one at a time in a scratch copy,
not committed, runs `nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/client/WindowMachine.follow.laws.test.ts`,
and puts one `Plant:` line per plant in the laws commit body. There is no build commit: the support file is right as
it is. No type law, no lint rule, no host-only law; all of it runs on the stand-in.

Reading a fact's body: `loose(f.body).process` and `loose(f.body).after`, as the support file does (`loose` is
already imported by the laws file).

## Files

| File                                                                      | What changes                                                                                                    | Product lines expected |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `next/packages/libfabrika/src/client/WindowMachine.follow.laws.test.ts`   | one new law S9, about 45 lines; `BRAIN_BY`, `follow`, `follows`, `loose`, `opts` and `Rec` are already imported | 0 (test)               |
| `next/packages/libfabrika/src/client/WindowMachineFollow.test-support.ts` | none                                                                                                            | 0                      |
| `next/packages/libfabrika/GLOSSARY.md`                                    | none: no new word                                                                                               | 0                      |

## Size

One pull request, about 45 test lines, 0 product lines, under one agent hour. One slice, lands whole:

1. **S9.** The law, green; P1 and P2 each seen red; the three counts above 0. Then `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kampus/libfabrika`, and `--affected` once at the end.
   Run the file once with `FABRIKA_TEST_DEPTH=full` if its helpers read it.

## What this plan cannot tell

- **That `(c)` is reached in 300 runs.** The 1-in-7 figure is from reading `brainStep`, not a run. If its count is 0
  with the fixed seed, P1 still goes red through `(b)`, but the `(c)` check is then unproven: the builder reports it,
  and does not change the run count or the seed to force it.
- **S9's run time.** Not run here. It walks without per-step checks, so it should be under any existing S law's time.

## Open questions

For the owner: none. Each call picks how the law does what the ticket's "done when" already says.

## Findings

- **The stand-in's `restarted.reason` is always `"crashed"`** (`WindowMachineFollow.test-support.ts:227`), while the
  real supervisor writes `"restart"` or a crash word (`runtime/internal/supervisor.ts:523`, `:539`, `:582`). No law
  reads it and the window ignores it, so nothing is wrong today; it matters only if a later law reads the reason.
  Proof by reading only.
