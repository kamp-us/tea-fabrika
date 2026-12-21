# Bot handover experiments

Ada asks the old bot to close pull request 7. The reply disappears. The project switches to the new
writer, and Delivery reads an open pull request. Noor has separate work on pull request 8.

These experiments support [Who finishes an old bot write when a program takes over?](https://github.com/kamp-us/tea-fabrika/issues/3789).
That ticket owns the decisions. The code here is for trying the cases during planning.

## Repeat the trials

Use Node 26.13.0. Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
node fabrikalfa/app/prototype/bot-handover/orders.mjs
node fabrikalfa/app/prototype/bot-handover/old.ts
node fabrikalfa/app/prototype/bot-handover/gate.mjs
node fabrikalfa/app/prototype/bot-handover/handover.mjs
nice -n 15 pnpm exec vitest run \
  fabrikalfa/app/prototype/bot-handover/indistinguishable.test.ts \
  fabrikalfa/app/src/ChangeRequest.write.test.ts \
  fabrikalfa/app/src/LedgerWriter.test.ts \
  kalfa/codehost/src/github/ChangeRequestWrites.test.ts
```

Open [index.html](./index.html) directly in a browser. GitHub shows both pull requests as open.
Let the delayed message arrive. Only Ada’s pull request closes. This page illustrates the proposed
behavior with simulated data. The scripts above test the assumptions behind it.

## Compare four approaches

[orders.mjs](./orders.mjs) tries every allowed order of eleven events with two possible host outcomes.
There are 13,392 scenarios for each approach in this finite model.

| Approach                                       | Invalid scenarios | Unrelated work made to wait |
| ---------------------------------------------- | ----------------: | --------------------------: |
| Trust deployment and the cached open read      |            13,392 |                           0 |
| Check the selected writer at admission         |             1,890 |                           0 |
| Wait for all old writes of this kind to settle |                 0 |                       2,660 |
| Keep outstanding writes by pull request        |                 0 |                           0 |

Every scenario offers a stale old retry after the switch is requested. The cached approach always
admits it, so every scenario is invalid under the model's dispatch checks. The 100% count is a
property of this test setup. With the writer check alone, 1,890 scenarios admit competing writes.
Both approaches that wait avoid those violations. Both also make the affected pull request wait
in 2,772 scenarios, of which 1,890 show it still open. These counts are evidence about ordering,
with each scenario allowed to count in more than one column.

## Try the current close

- [old.ts](./old.ts) uses the real [GitHub close writer](../../../../kalfa/codehost/src/github/ChangeRequestWrites.ts)
  against a mock host. It reads the pull request, sends a PATCH if open, and posts a note even if
  already closed. A delayed first PATCH can take effect after a second close and a person's
  reopen. A lost note reply followed by a fresh ask posts two notes. Closing an already closed
  pull request also posts a note.
- [indistinguishable.test.ts](./indistinguishable.test.ts) uses the real grant route, with simulated
  GitHub responses and a failed Ledger append. Successful closes of PR 7 and PR 8 return 503 when
  their result cannot be recorded. Once the independently drawn ask IDs and times are removed,
  the saved entries also match a bare access grant with no pull request write. Those entries
  cannot identify the pull request. Refusing the grant append prevents dispatch through this
  route, and a fresh HTTP retry gets a new ask ID.

## Try the saved records

[gate.mjs](./gate.mjs) uses the real Ledger admission, build stamp and grant record schema with
in-memory SQLite. Its sample check compares the writer's build with an allowed build after activation.
An old or wider grant that includes the affected open/close permissions is refused. Grants for
other repositories, comments and pushes still work in the trial. An exact retry of an earlier
append returns its first placement. The old result can still be recorded. The trial checks saved
entries and assumes the check and stamps come from trusted code.

Start with no old grant that can touch a pull request here. The switch can proceed. Then start
with three old grants and no targets. All three could affect PR 8. Late records identify two
uncertain closes of PRs 7 and 9 and confirm another close of PR 7. PR 8 is free. The confirmed
close cannot settle the other attempt on PR 7. Replacing its repository or removing the build
stamp keeps PR 8 waiting. This test uses complete history, one known earlier build and fixed
repository names. It does not resolve an unknown historical address or every older record format.

[handover.mjs](./handover.mjs) uses the real Ledger and a temporary SQLite file, which it closes
and reopens. Writer selection, unfinished admissions and permission changes compete on the same
saved revision. It checks installation winning a race, the old write winning, a repeated append,
failed installation and matching repair, late evidence and a lost admission reply. The model
keeps the old attempt visible, admits independent PR 8 after repair, and refuses evidence for
the wrong attempt, target or asker. It counts host sends separately from saved entries.
With both handlers on the same build, a pending queue request wins over a fresh close of the
same pull request. Neither handler can do the other’s job. A permission check made before
revocation remains stale after access is restored.

The first reverse-order test stopped too early. A reply accepting the queue request can arrive
well before the merge. Restart after that reply. The close must still wait. Ask to remove the
entry and lose the reply. Keep waiting until that delivery is conclusively over. On PR 7 the
fixture confirms removal, no merge and no remaining delivery. A fresh authorized close can
proceed when the PR is open. On PR 8 the merge wins. Keep the actual merge commit and refuse
the close even after a restart. The host outcomes and eligibility checks are fixtures.

The on-disk model accepts a simulated, exact host result as conclusive evidence. A deployed
project has to establish where that evidence comes from. An observed open or closed state
and a timeout provide insufficient proof of the old attempt's outcome.

## What these experiments cannot prove

The models assume every affected writer uses the same protected admission check and that
permission decisions, caller identities, installation reports and evidence are verified. Real
eligibility, approvals and installation are untouched. The existing Ledger proves a saved
decision can survive reopening a local database. None of these trials proves that GitHub gives
us conclusive evidence for a particular missing reply, that a Cloudflare release has retired
every old writer, or that a saved permission check protects a request already sent to GitHub.

See [the GitHub and Cloudflare source research](../../../../.kalfa/research/bot-handover-sources.md)
for the documented limits. This is planning and experimental code. No implementation pull request
or deployment is part of it. The provider and paid-turn cost of these simulations is $0.
