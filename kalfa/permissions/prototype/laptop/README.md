# Which checks can Ada's laptop finish alone?

Scout proposes four automatic fixes instead of two and a line for Ada's profile.

```fab
from ~/bin use land
```

The project computer goes away. Can Ada accept? These are throwaway experiments for [the laptop permissions question](https://github.com/kamp-us/tea-fabrika/issues/3784). Each tries a different part of the question. The ticket holds the decisions.

## Try it

Download [try.html](./try.html) and open it locally. Both pages work on their own without an install. They use sample files in memory. No file on your laptop is read or changed.

1. On Ada's laptop, preview exactly what Scout will see. **Share once** sends only that copy in the example. The profile stays here. Try **Cancel** instead and the copy stays here too.
2. See the change from two fixes to four. Check which import moves. Choose **Edit** and enter three, or leave the count blank and press Enter. Repair the draft before saving. Escape drops only the unsubmitted correction. Try two to leave just the profile change.
3. Choose **See Noor’s laptop** at any point. The same room and running job stay visible there. The question, profile, draft and save result do not. **Save** on Ada's laptop starts no job.

This page tries one editable value. The [full correction study](https://github.com/kamp-us/tea-fabrika/tree/aa7bb32d15722b860d2c8262a506b83976c42147/kalfa/fabsh/prototype/edit) covers moving between lines. The price assumes the agent's existing turn covers the request. The choice and correction add no paid turn.

## Try a failure

Open [index.html](./index.html) locally for 13 cases. Start with **Two laptops, one mini**. Choose **Next** to advance. **Free play** lets you change the order. The observer can see the mini while the laptop is disconnected.

- Compare **Prepared local edit** with **Withdrawal wins**. Only the second needs the team template. Restoring access does not revive an interrupted offer. Compare **Approval wins, reply lost** to reverse the order of events.
- Compare **Project dismissal** with **Dismissal during a live check**. A verified personal suggestion already on the laptop can survive. A new call to that Scout cannot.
- Try **Noor’s request** and **Other command on the same import**. A wrong responder leaves Ada’s choice open. Changing a second command stops both writes.
- Compare **Private draft after read loss** with **Local draft survives disconnect**. In **Lost laptop reply**, look up the result after the file changes and access narrows.

These pages simulate Identity, Permissions, validation and job admission. A restart in the second page keeps state in memory. The last experiment below actually closes and reopens two databases. The history and ordering experiments start with sample grants already in place to isolate timing. The disclosure experiment and the pages try the narrower personal choice.

## Run the experiments

From this commit's root, use Node 26.13.0 and the repository's pnpm version. Only the history experiment needs the workspace dependencies.

```sh
pnpm install --frozen-lockfile
node kalfa/permissions/prototype/laptop/disclosure.mjs
node kalfa/permissions/prototype/laptop/access.mjs
node kalfa/permissions/prototype/laptop/ordering.mjs
```

### Which text needs to leave the laptop?

[disclosure.mjs](./disclosure.mjs) uses the [guide's land script](../../../../.kalfa/guidelines/programs/fabsh.md#the-land-script). It assumes permission to send only that script revision for this request. Scout suggests a change and an import. Ada might have no import, a different source for `land`, the desired import already or a line importing two commands.

Sending the profile reveals all four situations. Reporting even a conflict gives away whether the source differs. When the laptop assembles the private review, all four conversations with Scout are identical. Only Ada sees the source switch.

```diff
- from /public/release use land, try_once
+ from ~/bin use land
+ from /public/release use try_once
```

Changing the room on the first line would also move `try_once`. Replacing the whole line with Scout's suggestion would drop it. The [earlier reader](https://github.com/kamp-us/tea-fabrika/blob/4de738fbc6ab08e22b4f69b7d6ae718da5ccc3ac/kalfa/fabsh/prototype/parser/imports.mjs) treats these as two imports sharing a line. This trial starts with the names already known.

A repeat after known delivery and a lost reply returns only the original result. A fresh request with the same words, a new revision, another agent with the same name or a request from Noor gets no script bytes. Approval on its own leaves the write check unsatisfied. This fixture assumes verified ids, an exact request and one recorded delivery. It cannot resolve uncertainty about whether another computer received anything.

### Was access ever lost?

[access.mjs](./access.mjs) runs [Permission.check](../../src/Permission.ts) against each sample state stored in [Kalfa's SQLite Ledger](../../../ledger/src/SqliteLedger.ts). It compares three ways to evaluate the same offer. Here, **keep** means the strategy found no reason to retire the offer through the last revision it checked. It says nothing about later changes.

| Since review                              | Check current access | End on any change | Replay relevant checks |
| ----------------------------------------- | -------------------- | ----------------- | ---------------------- |
| Duplicate or unrelated edit               | Keep                 | Retire            | Keep                   |
| Lost one route, still allowed by another  | Keep                 | Retire            | Keep                   |
| Lost the last route, regained it          | Keep                 | Retire            | Retire                 |
| Only the latest allowed snapshot survived | Keep                 | Retire            | Wait                   |
| A known denial, other changes missing     | Retire               | Retire            | Retire                 |

The fixture composes direct checks for roles, membership and inheritance. It assumes an authoritative, ordered history and a fixed model. A real source would have to account for changes to the rules themselves. Replaying every change is a comparison point. The test does not prescribe storing every snapshot or sending a project log to the laptop.

### What if the answer arrives late?

[ordering.mjs](./ordering.mjs) opens two scratch SQLite databases. In the first attempt, the project reports success, permission ends, then the laptop writes both files. A fresh check alone missed the intervening change.

The second attempt tests a different promise. After Ada accepts, the project records a decision for exactly that request in the same order as withdrawals. The laptop waits for its result. It separately checks local changes before saving the pair and the outcome together.

1. Let authorization win, lose its reply, withdraw permission and restore it. Reopen both databases. The exact accepted operation can finish once, even after withdrawal. This is the cost of this option.
2. Let withdrawal win. Restoring permission neither revives the old offer nor reverses a recorded refusal.
3. Interrupt the local transaction after one write. Reopening finds both old files. Lose the reply after commit instead. A repeat finds the original saved revisions. A different request using the same id fails.
4. Replace the file, change its owning room or remove and restore one local permission. An earlier project decision cannot force a local write.

The two databases share no transaction. The project sees an opaque operation reference and the people and agent involved. The laptop deletes its proposal row at a final outcome. The sample comparison key survives database reopen in this process only.

## Limits

The [primary sources](../../../../.kalfa/research/laptop-permissions-prior-art.md) explain why freshness and uninterrupted access differ. The studies use invented permissions, trusted messages, sample inputs and local databases. They do not test a real agent, hiding timing differences, production authentication, sudden power loss, deletion from disk, real project jobs or the three-computer rehearsal. No test proves current project permission at the instant a disconnected laptop commits.
