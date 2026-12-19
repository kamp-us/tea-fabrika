# Replaying the Tracker experiments

[Start with the decision](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7864097813). These are small checks of individual claims.
Start with [the six ordinary scripts](calls/ordinary/README.md). The [older prompt](calls/outputs/README.md)
and [named calls](calls/README.md) show earlier designs we [walked back](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863361030).

Use Node.js 26.13.0, pnpm and Bash or zsh. Use the two checkouts from the
[experiment index at the top of the ticket](https://github.com/kamp-us/tea-fabrika/issues/3511). In each checkout run
`pnpm install --frozen-lockfile` at the root. The guide check reads a commit from main, so fetch
main too. The trials run locally. They need no GitHub credentials, live tracker or paid agent.

## What can the checker catch in land.fab?

Start at the root of the checkout that contains this file. Stay in `flow-run` for the next three sections.

```sh
cd kalfa/program/prototype/flow-run
git show 96cba9153c7c057237ad5dc739f799a73a3278ea:.kalfa/guidelines/programs/fabsh.md | node calls/ordinary/guide-check.mjs
node calls/ordinary/check.ts
node calls/ordinary/settle/check.ts
node calls/endings/recovery.mjs --ordinary
node calls/ordinary/import-check.mjs
node calls/ordinary/provider-check.mjs
node calls/ordinary/sync-check.mjs
(cd calls/ordinary/binding && node --test binding.test.mjs connections.test.mjs ledger-issues.test.ts)
```

- [Guide check](calls/ordinary/guide-check.mjs) reads the merged guide directly. It checks the reader,
  landing, the caller and two ways to supply a provider. Remove the caller's public fix input and the
  nested question has no answer. Replace the issue provider with the push listener and its inputs fail
  the check. The [conflict example](calls/ordinary/resolve_conflict.fab) comes from the ticket answer.
  Drop its stale route and the checker refuses it.
- The [six scripts](calls/ordinary) have 3, 16, 3, 10, 12 and 5 arrows, in the order printed.
  None needs a named call. The [two callers](calls/ordinary/settle) have 7 and 5 arrows.
  A commit alone fails the evidence check. Both verifiers here are declarations.
- [Recovery](calls/endings/recovery.mjs) compares saved answers, competing saves and late exits.
  Expect 33 cases, 98 database reopens, 32 rejected competing saves and 104 repeated deliveries.
  Run without `--ordinary` to compare the old reader. Both saved 16 requests to write and 17 stops.
- [Import](calls/ordinary/import-check.mjs) keeps a missing ticket missing until an explicit import.
  [Sync](calls/ordinary/sync-check.mjs) shows how blindly retrying a lost reply can post twice.
  [Provider selection](calls/ordinary/provider.md) includes a failure worth keeping. A missing ticket
  can turn into a builder fix in a well-typed example. Check the ticket [before paying for work](https://github.com/kamp-us/tea-fabrika/issues/3763).
- The [19 provider tests](calls/ordinary/binding) include 512 ways to connect three actors, with loops
  through different names for the same actor. GitHub and Linear are simulations. The
  [Ledger program](calls/ordinary/binding/ledger-issues.ts) uses Program's real SQLite journal.
  Close, reopen, close again, then repeat the first close. The stale receipt still fails.

## Why does a question name an input?

```sh
node landing/stuck-check.ts
node run/stuck.ts
node landing/stress.ts
node landing/instances.mjs
node run/cap.ts
node run/sequence.ts
node calls/order.ts
node calls/endings/check.ts
node calls/outputs/trace.ts
node calls/outputs/fabsh.ts --demo
```

Follow [the repeated question](landing/ask_builder_twice.fab) and [the review limit](landing/explicit_after.fab).
On the review line, two automatic fixes use the allowance. The third and fourth reviews each need fresh notes.
[Argument order](calls/order.ts) tries 16 pairs in both orders. [Each ending](calls/endings/README.md)
promises its own fields. The shell demo uses an older reader. For the interactive prompt omit `--demo`.
Try sending `@t7 finished --head c4` while it waits. It refuses that input. The [prompt notes](calls/outputs/README.md)
show how to give a real fix. [Question traces](README.md) include the original test limits.

## What failed with named calls and input replies?

These are historical comparisons. A successful command here can mean that it reproduced a failure.

```sh
node calls/check.ts
node calls/names.ts
node calls/actor.ts
node calls/reader.ts
node calls/races.mjs
node calls/runtime/read.ts
node calls/runtime/read.ts --spoof
node calls/replies/compare.ts
node calls/endings/recovery.mjs
(cd calls/portable && node run.ts && node publish.ts | node check.ts)
```

- The [child process trial](calls/runtime/README.md) accepted the wrong sender in the `--spoof`
  fixture. Matching a request id could never establish who answered.
- [Replies on inputs](calls/replies/README.md) could list possible events. Two fixes and two pushes
  still leave the cause of a particular push unknown.
- [Build through JSON](calls/portable/README.md) compares a direct handler, a Tea update loop and a
  silent handler. All three typecheck. The third can take a fix and say nothing. The pipeline passes
  declarations to a separate checker. It does not send the implementation.
- For the original visual comparisons open the local files for [questions](demo/index.html),
  [names](calls/demo/index.html), [the lab](calls/demo/lab.html), [replies](calls/replies/try.html),
  [Build](calls/portable/try.html) and [outputs](calls/outputs/try.html). Some use withdrawn syntax.

## Check the types and Program itself

Run these type checks in `flow-run`.

```sh
pnpm exec tsc -p calls
for suite in replies portable outputs; do pnpm exec tsc -p "calls/$suite"; done
pnpm exec tsc --ignoreConfig --strict --noEmit --module nodenext --target esnext --allowImportingTsExtensions --types node --skipLibCheck calls/ordinary/{check,settle/check}.ts calls/{runtime/read,endings/check}.ts calls/ordinary/binding/{evidence,ledger-issues,ledger-issues.test}.ts
```

Run the existing 56 Program tests from this checkout's **root**.

```sh
nice -n 15 pnpm exec vitest run kalfa/program/src/Tool.test.ts kalfa/program/src/InboxLedger.send.test.ts kalfa/program/src/JournalLedger.test.ts
```

## Where did the first examples break?

Use the [earlier checkout](https://github.com/kamp-us/tea-fabrika/tree/98246d3b8514708eb412be952ab074a20447e310/kalfa/program/prototype/flow-run/tracker) at `98246d3b8`.
Start at its root. The files in this section live on that branch only.

```sh
cd kalfa/program/prototype/flow-run/tracker
node demo.mjs
node questions/replay.mjs
node questions/reopen.mjs
node reservation.mjs
node outcomes/check.mjs
node complete/check.mjs
node outputs/check.mjs
node choices/check.mjs
node choices/nested.mjs
node choices/check-paths.mjs
node choices/check-ticket.mjs
node choices/direct.mjs
pnpm exec tsc --ignoreConfig --module nodenext --target esnext --noEmit --strict outcomes/result.mts
```

Open [the first demo](https://github.com/kamp-us/tea-fabrika/blob/98246d3b8514708eb412be952ab074a20447e310/kalfa/program/prototype/flow-run/tracker/try.html) and
[the two answer routes](https://github.com/kamp-us/tea-fabrika/blob/98246d3b8514708eb412be952ab074a20447e310/kalfa/program/prototype/flow-run/tracker/choices/replies.html)
locally. Try a duplicate start, a reply after a restart and two inputs that both take a side.
One close can hide two paid starts. An old holder must not release a new reservation.
Picking the only input of the right type could discard the choice. These tests also keep the
[abandoned results syntax](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7798860193) for comparison.

## What remains untested?

A checked connection says which fields can travel where. It cannot tell whether a provider applied
the change, a member really approved it or an agent did the work. These fixtures exercise parts of
the design separately. No end-to-end runner, live provider, real permission check or paid turn ran.
