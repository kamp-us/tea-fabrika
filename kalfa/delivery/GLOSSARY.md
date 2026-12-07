# Delivery

Getting a change onto main safely, in an order we choose. Where Delivery's answer is "it depends", the answer is a
setting in the project's kalfa config, not a word.

## Language

**Change request**:
One piece of work on its way to main. It lives through many patch sets.
_Avoid_: pull request, PR, merge request, proposal, diff; `change` (fabrika/'s today's name)

**Patch set**:
A commit, numbered in one change request's history: a new one comes each time the author pushes, and the latest
one is the one that lands. Gerrit's word, since GitHub has none.
_Avoid_: changeset (the release tool's word, and Mercurial's for a commit), revision, version, head; `head` (fabrika/'s
today's name)

**Approval**:
A yes given on one patch set. Whose yes counts, a person's or an agent's, is the approver setting. Which later
patch sets it still covers is the carry rule.
_Avoid_: LGTM, sign-off, vote

**Approver setting**:
The setting that says whose yes counts as an approval: which people, and whether an agent's yes counts at all. It also
says how many approvals are needed, whether a self-approval counts, and whether a review that asks for changes blocks.
_Avoid_: reviewer list, code owners

**Self-approval**:
An approval given by the change request's own author. Whether it counts is part of the approver setting.
_Avoid_: own approval, self-review

**Carry rule**:
The setting that says which later patch sets an approval still covers: always, by kept or stale, or never.
_Avoid_: sticky approval, dismiss stale reviews

**Kept**:
A carry answer: the approval still covers the new patch set. Either it is the same patch set, the approved changes
apply to the base unchanged, or only the project's formatter moved them.
_Avoid_: still valid, carried over

**Stale**:
A carry answer: the approval no longer covers the new patch set, so it is asked for again. Any new patch set that is
not kept is stale; there is no answer in between.
_Avoid_: dismissed, outdated, invalid, glance, partial

**Override**:
A written reason for landing a patch set with no approval. It is recorded on the patch set's head, never counts as an
approval, and makes the landing loud and attributable.
_Avoid_: bypass, waiver, skip, force, exception

**Change candidate**:
The commit main would become if the change requests in it land: the newest main plus one or more patch sets. How many
it holds is a setting. Delivery builds candidates and never changes what a patch set holds. Candidates are made
in one of two styles, also a setting: a batch, where one candidate holds several change requests and a failed one is
split and built again; or stacked, where each change request gets its own candidate built on the ones ahead.
_Avoid_: train, speculative merge, merge commit

**Candidate**:
The process that builds one change candidate and lands it, one process per candidate. It reports back to the queue
how its change request left: landed, failed, replaced or withdrawn.
_Avoid_: merger, lander, worker; `merger` (fabrika/'s today's name)

**Landing style**:
How a change request's patch sets become commits on main, a setting: a merge commit joins them to main as they are;
a rebase puts each on main as a new commit; a squash puts them on main as one new commit.
_Avoid_: merge method, merge strategy

**Land**:
Main moves to a change candidate that passed, so it now holds those patch sets.
_Avoid_: merge, ship, submit

**Landing**:
One time main moved to a change candidate, kept as a record: which candidate, and which change requests it held. With
the rebase and squash styles Delivery first moves each change request's branch to the commit that lands, so the host
shows it merged; that move is Delivery's own and is not a new patch set.
_Avoid_: merge, deploy, release

**Queue**:
The change requests waiting to land, in landing order. The rules that set the order are a setting.
_Avoid_: merge queue, train, line, priority; `line` (fabrika/'s today's name for the waiting change requests)

**Reach**:
What a change request touches, read from the paths it changes, such as docs only or code. Each reach and its paths
are a setting. A path no reach names makes the change code, and a change that touches several reaches takes the
heaviest. The reach picks the change's job list.
_Avoid_: kind, scope, weight, category; `kind` and `queue.kinds` (fabrika/'s today's names)

**Job list**:
The CI jobs whose verdict counts for a change candidate, one list per reach, a setting. Delivery asks CI to run these
jobs. A reach with no job list never lands: a change request with that reach is refused at Ready.
_Avoid_: checks, check plan, required checks; `queue.checks` and `Plan` (fabrika/'s today's names)

**Fix**:
A change request marked to go to the front of the queue. The mark comes from outside Delivery; Delivery only obeys it. A fix still needs its approval; the mark
changes the order and nothing else.
_Avoid_: hotfix, revert, urgent

**Verdict**:
Whether a change candidate passed or failed, read from its build's verdict. Until it has one, it has no verdict. A build that was canceled, or gave no verdict in
time, gives none; what Delivery does then is a setting.
_Avoid_: status, result, build, check, green, red; `green`, `red`, `pending` and `lost` (fabrika/'s today's names for
passed, failed, no verdict yet, and no verdict)

**Hold**:
A time when the queue lands only fixes. It comes from outside Delivery, as the fix mark does.
_Avoid_: freeze, pause, lock

**Halt**:
A time when the queue lands nothing, not even a fix, because Delivery found something a person must look at: main
got a commit whose contents differ from the candidate that passed, or a candidate could not be started. A halt keeps
its reason. It starts inside Delivery, unlike a hold, and only a resume ends it.
_Avoid_: stop, pause, freeze, hold; `stopped` (fabrika/'s today's name)

**Resume**:
A person ending a halt. The queue goes on from the change request it stopped at.
_Avoid_: restart, unpause, unhalt

### A change request's steps

**Ready**:
The author, or a program acting for the author, says the change request is done. It is the only way in: Delivery
takes a change request from Ready, and what happened before Ready is not Delivery's. A change request that is ready but
has no approval that counts waits outside the queue until one covers it.
_Avoid_: open, submitted; `enqueue` (fabrika/'s today's name)

**Ready id**:
The id a caller makes when it marks a change request ready. The same id is the same try; a new id after an ending is a
new try.
_Avoid_: request id (CI's word), token; the reply's `ref` (fabrika/'s today's name)

**Queued**:
Delivery has taken the change request into the queue.
_Avoid_: enqueued, admitted, scheduled

**Landed**:
Main holds the change request's patch set.
_Avoid_: merged, shipped, done; `merged` (fabrika/'s today's name)

**Failed**:
Taken out of the queue because its change candidate failed, or could not be built.
_Avoid_: rejected, kicked, ejected, dropped; `red`, `conflict` and `behind` (fabrika/'s today's names)

**Replaced**:
Taken out of the queue, or out of the wait for an approval, because a new patch set came. Delivery says whether its
approval is kept or stale when it had one, and does
not put it back by itself: it comes back through Ready.
_Avoid_: superseded, outdated, stale, dropped; `moved` (fabrika/'s today's name)

**Withdrawn**:
Taken out because its author took it back, closed the change request, or aimed it at another branch.
_Avoid_: closed, canceled, abandoned, dropped; `drop`, `abandon`, `closed` and `abandoned` (fabrika/'s today's names)

## fabrika/'s merge queue

`fabrika/programs/pipeline` is Delivery's code under another name; its folder's word is Delivery. Its queue and its
candidates are built, with the queue, ready, queued, landed, failed, replaced, withdrawn, verdict, reach, job list,
halt and resume. Approval, approver setting, self-approval, carry rule, kept, stale, override, fix, hold, landing
style and landing with git are designed, not built: fabrika/'s queue takes a change request with no approval, and its
candidate asks the host to merge.

- A change the host shows merged, closed, missing or back in draft before it lands is withdrawn.
- `behind` is a failed change request: main kept moving, so its candidate could not be built in time.
- `unset` is Ready refused: the change's reach has no job list.
- `queue.most`, `merger.wait`, `merger.poll`, `merger.backoff` and `merger.rounds` are settings of the queue and the
  candidate, and need no word.
