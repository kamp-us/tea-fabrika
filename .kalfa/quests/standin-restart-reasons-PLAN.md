# Plan: stand-ins write the supervisor's restart and down words (ticket 2965)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2965, found by the plan for
https://github.com/kamp-us/tea-fabrika/issues/2932. Version: `next/`, `@kampus/libfabrika` only. Test and test-support
files only: 0 product lines, no law loosened, nothing new from effect or fast-check, no new random draw. Read on main
at a2f9562, the merge of https://github.com/kamp-us/tea-fabrika/pull/2964. The pull request says `Closes #2965`.

```ts
// The whole idea, a sketch. One test-support file holds the supervisor's words as types; every stand-in site
// writes its body or request `satisfies` one of them, so a wrong word fails tsc where it is written.
export type CrashWord = Extract<ExitReason, { readonly _tag: "crashed" }>["phase"]; // step | saved_letter | interrupted
export type RestartReason = "restart" | CrashWord;

Start.cases.again.make({ id, name, after, code, reason: "restart" } satisfies RestartRequest);
p.down(pid, { reason: "step", crashes: 1, until: 0 } satisfies DownPolicy, from());
```

## The answer

Fix every stand-in that plays the supervisor, not only the ones the ticket lists, and tie each to the supervisor's
words by type, the way https://github.com/kamp-us/tea-fabrika/pull/2964 tied the follow brain's `restarted` fact.
Add one law, S11, for the follow brain's `down` fact, the ticket's first bullet, which is still open on main
(`client/WindowMachineFollow.test-support.ts:308` writes `reason: "too_many"`).

The real words, read on main:

- **A `restarted` fact's reason** is the `again` request's `reason`, copied unchanged by the `ProcessManager`
  (`processes/ProcessManager.ts`, schema `processes/internal/processTable.ts:72`, plain `Text`). The supervisor
  writes it in two ways: `"restart"` for a person's restart, whatever the exit before it
  (`runtime/internal/supervisor.ts:524`, and `:656` when the life was already ended), or `crashReason(failure)`
  (`:236`), one of `step`, `saved_letter`, `interrupted`, for a crash recovery (`:540`, `:583`).
- **A `down` fact's reason** is the brake's `recovery.reason` (`supervisor.ts:561`, written by `Runner.ts:1033`),
  the same `crashReason`, so only a crash word. A `down` is written only after a crashed exit.

So the rule, said once: **a restart's reason is `"restart"`, or the crash's phase when the life before it crashed. A
down's reason is a crash's phase, never `"restart"`.** The crash words are the `phase` literals of `ExitReason`'s
`crashed` case (`processes/ExitReason.ts:20`), which `fromFailure` and `crashWord` build
(`runtime/internal/exitReason.ts`), so the type can read them from there and never drift.

Nothing a person sees changes. The window's fold and the `Client` door read only `process` and `name` from these
facts (`runtime/Client.ts:361` to `:385`), and no law reads the old words: `rg -n '"crashed"'` over
`next/packages/libfabrika/src`, past the `ExitReason` tag uses, finds only the sites below and the two
`ProcessLifecycle` expectations that echo the input back.

## The calls

**Call 1, 85%: fix every supervisor stand-in, not only the ticket's list.** Reading found 13 more sites the ticket
did not list, same class: `again` requests with `"shutdown"` (5 sites) and `down` policies with `"brake"` or
`"intensity"` (3 sites). "Done when" says "each stand-in", and each fix is one line. Leaving them means a second
ticket for the same rule. Doubt: about 20 files touched; each is a one-line change, and none is held by another lane.

**Call 2, 85%: every `again` request site writes `"restart"`.** It is real whatever the exit before it: the
supervisor writes it for a person's restart of an ended name (`supervisor.ts:643` to `:660`), and for a live one
after writing its `shutdown` exit (`Runner.ts:1015`). A crash word would be real only after a matching crashed exit,
which each site would then have to keep in step. One word, always real, nothing to keep in step. The follow brain
keeps writing both kinds, as S10 already holds.

**Call 3, 85%: every `down` stand-in writes `"step"`, except the follow brain, which spreads all three crash words.**
`"step"` is `CRASHED`'s phase (`processes/Process.test-support.ts:113`), and each fixed-word down site crashes with
`CRASHED` first or stands for a crash. The follow brain picks the word from `c.ms % 3`, a draw it already has, so
S11 can see each word.

**Call 4, 90%: one new test-support file, `processes/RestartReason.test-support.ts`, holds the types.** It imports
only `ExitReason` and `Start`, so `client/` and `runtime/` tests can import it without pulling in
`Process.test-support.ts`'s node files and SQLite (the layer rules already carry an exception for that file,
`layer-rules.json:894`). The follow support file's private `RestartReason`, `RestartedBody` and `restartReason` move
there. `processes/` is layer 4; `client/` (7) and `runtime/` (6) may import it (`layer-rules.json:198`, `:250`).

**Call 5, 85%: `satisfies` at each site, not a builder.** It is the shape PR 2964 used and the lead asked for. A
plant at a site (`reason: "crashed"`) fails tsc at that site (TS1360). A builder would hide `Start.cases.again.make`
but holds no more. Neither stops a brand-new site that writes `Start.cases.again.make` with no `satisfies`; only a
schema on `Start.again.reason` in product code would, and that needs `supervisor.ts`'s `again` to change. See
Findings.

**Call 6, 80%: laws whose subject is the manager's or table's own handling of text need not change.** The manager's
`reason` is `Text` by design, and these laws feed it arbitrary or fixed text on purpose to prove it is kept, bounded
or refused. They are not stand-ins for the supervisor. The note goes in the new file's header, plus one comment at
`processTable.laws.test.ts`'s `REASONS`, the only one whose fixed words look like a mistake. The list is under
"Need not change" below.

**Call 7, 70%: a law S11 for the follow brain's `down`, beside S10.** The type already stops `"too_many"`. S11 holds
it at run time against a cast, and shows the brain writes each crash word, so a later law that reads a `down`'s
reason has all three to meet. It is about 30 lines. Doubt: the window ignores `down` facts, so S11 guards the world,
not the product; dropping it leaves the type alone holding the word.

**Call 8, 90%: the `down` branch keeps choosing its pid as today** (`live ?? lastLife ?? processAt(0)`), even
though a real `down` comes only after a crashed exit. Changing the pid changes nothing the window reads but widens
the change past the ticket. Listed in Findings.

## How others do it

- **Erlang/OTP:** a supervisor's restart follows the child's exit reason. A `transient` child restarts only after an
  abnormal exit, and when restarts pass the intensity in the period the supervisor itself exits with `shutdown`
  (`supervisor` docs, "Restart intensity and period"). The words come from the exit, never from the caller. Ours: a
  person's restart says `restart`, a crash's says its phase, and the brake's `down` says the crash's phase.
- **Model-based testing (QuickCheck state machines, fast-check `fc.commands`):** a law over a model is worth what the
  model's agreement with the real system is worth (Hughes, "Experiences with QuickCheck", 2016). S10 and now S11 pin
  the follow model; the types pin the other stand-ins.
- **TypeScript `satisfies` (4.9 release notes):** checks a value against a type at the site without widening it,
  which is what a stand-in body needs when its parameter type is only `string` or `object`.

## Searched first

- `rg -il "restart reason|crash word|crashWord|down reason|stand-in"` and `rg -il "test-support|satisfies"` over
  `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks`: no note rules on these words. Hits read:
  `2638-land-is-fabrikalfas-last-job.md` (a GitHub stand-in, unrelated), `a-law-watches-calls-with-a-recorder.md`
  (a platform stand-in, unrelated), `effect-reach-for-what-ships.md` (use what effect ships: the `phase` literals).
- `.kalfa/quests/follow-restart-reason-PLAN.md`: this plan follows its Calls 4, 5 and 7.
- Open issues: `restart reason` and `again Start reason` searches find only this ticket.
- `next/` has no `GLOSSARY.md`. No new word: `reason`, `restart` and `down` are the code's own.

## The shape

A sketch of the new file; the builder may word comments and locals differently.

```ts
// processes/RestartReason.test-support.ts
// The supervisor's words, for stand-ins that play it (runtime/internal/supervisor.ts). A restart's reason is a
// person's `restart` or the crash's phase; a down's reason is the crash's phase. A law whose subject is the
// manager's or the table's own handling of text (bounds, copying, refusal) may write any text: it is no stand-in.
import { ExitReason } from "./ExitReason.ts";
import type { Start } from "./Process.ts";

/** A crash's phase, as the supervisor's `crashReason` writes it: step, saved_letter or interrupted. */
export type CrashWord = Extract<ExitReason, { readonly _tag: "crashed" }>["phase"];

/** Each crash word, read from the schema so it cannot drift from it. */
export const CRASH_WORDS: ReadonlyArray<CrashWord> = ExitReason.cases.crashed.fields.phase.literals;

/** The supervisor's word for a restart: a person's `restart`, or the crash's own phase. */
export type RestartReason = "restart" | CrashWord;

export const restartReason = (exit: ExitReason, asked: boolean): RestartReason => /* moved as is */;

/** A `restarted` fact's body as a stand-in writes it (moved from the follow support file). */
export type RestartedBody = { process; after; name; reason: RestartReason; build };

/** A `down` fact's body as a stand-in writes it. */
export type DownBody = { readonly process: string; readonly reason: CrashWord; readonly crashes: number; readonly until: number };

/** A `down` call's policy as a stand-in passes it. */
export type DownPolicy = Omit<DownBody, "process">;

/** An `again` request as a stand-in makes it. */
export type RestartRequest = Omit<typeof Start.cases.again.Type, "_tag" | "reason"> & { readonly reason: RestartReason };
```

`ExitReason.cases.crashed.fields.phase.literals` is in effect 4.1.3 (`Schema.d.ts:4182`, `readonly literals`), and
`.cases.<case>.fields` is already used here (`processes/ProcessStreams.integration.test.ts:73`). If `RestartRequest`'s
`Omit` over `.Type` does not line up with `make`'s input (readonly or branded fields), the builder uses
`Omit<Parameters<typeof Start.cases.again.make>[0], "reason">` instead; either is fine.

The follow brain's `down` branch, `brainStep` `k === 5`, kind 2:

```ts
body: { process: pid, reason: CRASH_WORDS[c.ms % CRASH_WORDS.length]!, crashes: 1, until: 0 } satisfies DownBody,
```

## One value, traced

1. `brainStep` with `brain % 16 === 5`, `aux % 3 === 2`, `ms = 4`. `pid` is the live pid of `checklist:1`, say `P3`.
2. The brain appends `down {process: P3, reason: CRASH_WORDS[1] = "saved_letter", crashes: 1, until: 0}` by
   `BRAIN_BY`. The `satisfies DownBody` accepts it.
3. The window's fold sees a `down` and ignores it, as today. S1 to S10 walk the same steps.
4. S11 folds `checklist:1`'s facts, finds the `down` by `BRAIN_BY`, checks `"saved_letter"` is in `CRASH_WORDS`, and
   counts one `(g)`.

On main the same step writes `"too_many"`: S11 says `checklist:1's down of P3 gives a crash word` and gets
`"too_many"`. Red. Without the cast, the line does not compile.

A request site, `runtime/MonitorTest.ts:831`: the walk's `restart` move makes `again {..., reason: "restart"}
satisfies RestartRequest`; the manager writes `restarted {..., reason: "restart"}`; nothing reads it. Planting
`"crashed"` there is TS1360 at the `satisfies`.

## Generators

Nothing new is drawn. S11 reads `follows` and `brainStep` as today; the word reads `c.ms`, which the `k === 5` branch
did not read before, so every walk is the same walk.

- `(f)` `(g)` `(h)`: a brain `down` fact whose reason is `step`, `saved_letter` or `interrupted`. One class per word,
  so a plant that drops or fixes one word is seen.

Reach, by reading: the branch runs when `brain % 16 === 5` and `aux % 3 === 2`, about 1 step in 48, walks are up to
240 steps, and `ms % 3` spreads evenly, so each word comes many times in S10's run count. If a count is 0 with the
fixed seed, the builder reports it as a plan gap and does not raise the runs or change the seed.

## Laws

| Law                                                                                                                                | Kind                                       | File                                           | Inputs                            | What it holds                                                                                                                                                                                                                                  | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S11 property: the walk's brain writes each `down` fact's reason as the supervisor does: a crash's phase word, never any other word | test, `fc.property` over `follows`, `opts` | `client/WindowMachine.follow.laws.test.ts`     | `follows`, classes `(f)` to `(h)` | for each name in `world.names`, each fact by `BRAIN_BY` with `_tag === "down"` has `body.reason` in `["step", "saved_letter", "interrupted"]`, written out in the law, not read from `CRASH_WORDS`. Counts of `(f)`, `(g)`, `(h)` each above 0 | (P1) the ticket's: put back `reason: "too_many"` (with a cast past `satisfies DownBody`): red. (P2) the word is always `CRASH_WORDS[0]`: `(g)` and `(h)` counts 0, red. (P3) `CRASH_WORDS` loses `interrupted` (a hand list `["step", "saved_letter"]`): `(h)` count 0, red                                                                                                                          |
| The stand-in words (Calls 2 to 5)                                                                                                  | type, `tsc` via `typecheck`                | the new file and every site in the files table | none                              | each site's body, request or policy is `satisfies RestartedBody`, `DownBody`, `RestartRequest` or `DownPolicy`, so its reason is a real word                                                                                                   | (P4) `reason: "crashed"` at one `RestartRequest` site (`processes/Process.test-support.ts`'s `again`): TS1360. (P5) `reason: "intensity"` at one `DownPolicy` site (`processes/MonitorsTest.ts`): TS1360. (P6) `reason: "too_many"` in `runtime/Client.laws.test.ts`'s down body: TS1360. (P7) `CrashWord` widened to `string`: P4 to P6 compile again, so each is planted with the narrow type kept |
| S10 (existing)                                                                                                                     | test                                       | `client/WindowMachine.follow.laws.test.ts`     | as today                          | as today, now reading its types from the new file                                                                                                                                                                                              | none new: the move changes no value                                                                                                                                                                                                                                                                                                                                                                  |
| S1 to S9, the connection laws, F1 and every changed file's own laws (existing)                                                     | test                                       | as today                                       | as today                          | as today: the words they now get are read by nothing                                                                                                                                                                                           | none new                                                                                                                                                                                                                                                                                                                                                                                             |

S11 is red on main as written (main writes `"too_many"`), so the laws commit comes first, red, then the support
change turns it green. The builder plants P2, P3 and P4 to P6 by hand one at a time in a scratch copy, not committed,
runs S11 with `nice -n 15 pnpm exec vitest run next/packages/libfabrika/src/client/WindowMachine.follow.laws.test.ts`
and the type plants with `nice -n 15 pnpm exec turbo run typecheck --filter=@kampus/libfabrika`, and puts one
`Plant:` line per plant in the build commit body.

No lint rule: a rule that every `Start.cases.again.make` carries `satisfies` would be a custom oxlint rule for a gap
the product schema closes better (Findings). No host-only law: the integration files touched use a temp SQLite
store, not a signal, `launchctl` or Electron.

## Need not change (Call 6)

Each feeds the manager or table text on purpose; none plays the supervisor.

- `processes/internal/processTable.laws.test.ts:40` `REASONS` (and its uses at `:146`, `:394`, `:418`): the table's
  model law, where one text stands for an exit, a restart and a down at once. Gets a one-line comment.
- `processes/ProcessWindow.integration.test.ts:203` and its generated `supplied` (p80, supplied policy events).
- `processes/ProcessTextCaps.integration.test.ts:347` (`over`, text past the cap).
- `runtime/internal/recovery.integration.test.ts:356` (`"saved_letter"` is already a real word) and its `generated`.
- `processes/ProcessLifecycle.integration.test.ts:128` to `:145` (generated `policy`).
- `runtime/RunnerSupervision.integration.test.ts:546` to `:554` (the wiring's `policy`).
- `node/dev/*` and `runtime/BrainEvent.ts`'s `"intensity"`: the dev runner's own brake word, another context.

## Files

| File                                                                            | What changes                                                                                                                                                | Product lines expected |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `next/packages/libfabrika/src/processes/RestartReason.test-support.ts`          | new: header note, `CrashWord`, `CRASH_WORDS`, `RestartReason`, `restartReason`, `RestartedBody`, `DownBody`, `DownPolicy`, `RestartRequest`, about 40 lines | 0 (test support)       |
| `next/packages/libfabrika/src/client/WindowMachineFollow.test-support.ts`       | import the types; drop the local copies; `down` body writes a crash word `satisfies DownBody`                                                               | 0                      |
| `next/packages/libfabrika/src/client/WindowMachine.follow.laws.test.ts`         | new law S11, about 30 lines                                                                                                                                 | 0                      |
| `next/packages/libfabrika/src/runtime/Client.laws.test.ts`                      | `:800` `"restart"` `satisfies RestartedBody`; `:802` `"step"` `satisfies DownBody`                                                                          | 0                      |
| `next/packages/libfabrika/src/processes/Process.test-support.ts`                | `:182` `again` writes `"restart"` `satisfies RestartRequest`                                                                                                | 0                      |
| `next/packages/libfabrika/src/processes/ProcessLifecycle.integration.test.ts`   | `:378`, `:386` expect `"restart"`; forged `:575` `"restart"`, `:585` `"step"`                                                                               | 0                      |
| `next/packages/libfabrika/src/runtime/MonitorTest.ts`                           | `:831`                                                                                                                                                      | 0                      |
| `next/packages/libfabrika/src/runtime/RecoveryJournalTest.ts`                   | `:662`                                                                                                                                                      | 0                      |
| `next/packages/libfabrika/src/runtime/internal/recovery.integration.test.ts`    | `:119`                                                                                                                                                      | 0                      |
| `next/packages/libfabrika/src/processes/ChildrenTest.ts`                        | `:879` `"restart"`; `:862` `"brake"` to `"step"`                                                                                                            | 0                      |
| `next/packages/libfabrika/src/processes/MonitorsTest.ts`                        | `:276` `"restart"`; `:289` `"intensity"` to `"step"`                                                                                                        | 0                      |
| `next/packages/libfabrika/src/processes/ProcessMonitors.integration.test.ts`    | `:474`, `:607`                                                                                                                                              | 0                      |
| `next/packages/libfabrika/src/processes/ProcessManagerMemo.integration.test.ts` | `:177` `"restart"`; `:192` `"step"`                                                                                                                         | 0                      |
| `next/packages/libfabrika/src/processes/ProcessStreams.integration.test.ts`     | `:76` `POLICY` `"step"` `satisfies DownPolicy`                                                                                                              | 0                      |
| `next/packages/libfabrika/src/processes/ProcessSpans.integration.test.ts`       | `:163` `"intensity"` to `"step"`                                                                                                                            | 0                      |
| `next/packages/libfabrika/src/processes/ExitReasonTest.ts`                      | `:221`                                                                                                                                                      | 0                      |
| `next/packages/libfabrika/src/processes/QuotasTest.ts`                          | `:475` `"shutdown"` to `"restart"`                                                                                                                          | 0                      |
| `next/packages/libfabrika/src/processes/ProgramMailTest.ts`                     | `:391`, `:978`, `:1239` `"shutdown"` to `"restart"`                                                                                                         | 0                      |
| `next/packages/libfabrika/src/node/RunnerLifecycle.test.ts`                     | `:401`, `:422` `"shutdown"` to `"restart"`                                                                                                                  | 0                      |
| `next/packages/libfabrika/src/node/IsolateUsage.integration.test.ts`            | `:765` already `"restart"`; add `satisfies`                                                                                                                 | 0                      |
| `next/packages/libfabrika/src/processes/internal/processTable.laws.test.ts`     | one comment at `REASONS`                                                                                                                                    | 0                      |
| `runtime/internal/supervisor.ts`, `runtime/Runner.ts`, `processes/Process.ts`   | none: other lanes hold the first two; the third is product (Findings)                                                                                       | 0                      |

Lines are main's at a2f9562. Each "`:N`" without a word means `"crashed"` to `"restart"` with `satisfies
RestartRequest`; each down policy gets `satisfies DownPolicy`.

## Size

One pull request, about 130 test lines across 21 files, 0 product lines, about one agent hour. Three slices, each
lands whole:

1. **S11, red.** The law alone, committed red on main's stand-in, with its counts.
2. **The types and the follow brain.** The new file; the follow support file imports from it and writes a crash
   word; S10 and S11 green; P1 to P3 seen red.
3. **Every other site.** The one-line changes and the `REASONS` comment; P4 to P6 seen failing tsc. Then
   `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kampus/libfabrika`, and
   `--affected` once at the end.

## What this plan cannot tell

- **That `"restart"` stays the supervisor's word.** It is still a literal in `supervisor.ts:524` and `:656` and in the
  new file; nothing ties them. The crash words have no such gap: both sides read them from `ExitReason`.
- **That a new site will write a real word.** The types hold the sites they are written at. A new
  `Start.cases.again.make` with no `satisfies` can still write `"crashed"`. Only the product schema closes that.
- **That `(f)` to `(h)` are reached in S10's run count.** Read, not run.
- **That the `Omit` type lines up with `make`'s input** in effect 4.1.3; the fallback is named in "The shape".

## Open questions

For the owner: none. Each call picks how the tests do what the ticket's "done when" already says.

## Findings

For the lead to file. Proof by reading only.

- **`Start.again.reason` and the `down` policy's `reason` are plain `Text` in product code**
  (`processes/Process.ts` `Start`, `processes/internal/processTable.ts:47`, `:57`, `:72`, `:73`,
  `processes/ProcessManager.ts:45` `Policy`). The supervisor only ever writes `"restart"` or a crash word, so the
  schema could be `Schema.Literals(["restart", ...crash phases])` for a restart and the crash phases for a down, and
  every stand-in in this plan would be held by the schema with no `satisfies`. It needs `supervisor.ts`'s
  `again(..., reason: string, ...)` (`:244`) typed to match, and an exported `RESTART` word there, so it waits for the
  lane on ticket https://github.com/kamp-us/tea-fabrika/issues/2957 to land. Saved rows already hold other words
  (tests only, as far as read), so the decode side needs a look before it narrows.
- **The follow brain writes a `down` for a pid that may be live** (`WindowMachineFollow.test-support.ts`, `brainStep`
  `k === 5`, `pid = live ?? lastLife(w, name) ?? processAt(0)`). The real `down` comes only after that life's crashed
  exit (`supervisor.ts:548` to `:563`). The window ignores `down`, so nothing is wrong yet; a law that reads `down`
  would see an unreal pairing.
- **`runtime/internal/recovery.integration.test.ts:356` pairs a `saved_letter` down with a `step` crash**
  (`CRASHED`, the exit at `:363`). Both words are real; the pair is not. Harmless today; same class as the finding
  above.
