# Which checks can Ada's laptop finish alone?

Scout proposes four automatic fixes instead of two and a line for Ada's profile.

```fab
from ~/bin use land
```

The project computer goes away. Can Ada accept? These are throwaway experiments for [the laptop permissions question](https://github.com/kamp-us/tea-fabrika/issues/3784). Each tries a different part of the question. The ticket holds the decisions.

## Try it

Open [index.html](./index.html) locally. It needs no install. Start with **Prepared local edit**, then **Remove and restore**. Run the same actions yourself under **Free play**. The project panel lets you see events that the disconnected laptop cannot.

- In the first case all required permissions and validation inputs for the delivered pair are local. In the second, a restricted team template still needs a project check. The template is an example of a dependency.
- Compare **Project dismissal** with **Dismissal during a live check**. This trial assumes a verified delivery survives Scout's dismissal if the laptop can finish every check itself. New calls still need an active Scout. This assumption is under discussion.
- Try **Noor's request** and **Private draft**. A wrong responder leaves Ada's choice open. A needed check that cannot finish hides protected words. A known withdrawal ends the offer.
- In **Lost reply**, find the original result after the file changes and access narrows. Start a new job with Scout. Watch the project run count.

The page assumes explicit personal permissions for Ada and Scout on both files, none for Noor. It uses sample facts for Identity, Permissions, validation and job admission. Its restart is in memory. Its project check and local save occur in one click. The last experiment below separates those events.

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
