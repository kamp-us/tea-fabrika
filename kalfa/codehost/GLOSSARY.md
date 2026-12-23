# Code hosting

What a host adds on top of git: change requests, reviews, checks, rules and access grants. Built from Source
control's words, and none of one host's own.

## Language

**Host**:
A remote that adds change requests, reviews, checks, rules and access grants on top of git.
_Avoid_: GitHub, forge, server, platform

**Local host**:
A host kept on one computer: bare Git repositories for its branches and patch sets, and one SQLite file for its change
requests, reviews, checks, ref rules and queue entries. Any process that opens the same files sees the same host.
_Avoid_: fake GitHub, stand-in (the memory host's word), mock, server, local GitHub

**Host account**:
A name the host knows, a person's or the bot's, by the host's own numeric id. Its name is only shown; two are the same
when their ids are. It holds its account kind when the host said one. Identity says which human or agent is behind it.
On a local host, the project's own file lists the accounts: the project's own, and one for each member who may review.
_Avoid_: user, account, login, app, installation

**Account kind**:
Whether the host says an account is a person or a bot. Absent means the host did not say, and nothing guesses it: where a
person's review is needed, an account with no kind does not count.
_Avoid_: type, role

**Gone**:
The repository a change request's source branch was in, once the host no longer has it. The host still answers the
change request, and the repository is an empty `Option`. Gone is no failure, and not a refusal.
_Avoid_: deleted, unknown, missing (a refusal's reason), null, removed

**Author**:
Who opened a change request: a host account, or the ghost.
_Avoid_: creator, opener, owner, user

**Ghost**:
The author of a change request whose account the host no longer has. It holds no name, id or login, so nothing can be
granted, mentioned or sent to it. Every ghost is the same ghost. On GitHub, a deleted author and GitHub's own `ghost`
account both read as it.
_Avoid_: deleted user, gone author, no author, unknown, anonymous, null

**Repository path**:
The name a host knows a repository by, such as `kamp-us/tea-fabrika`.
_Avoid_: slug, full name, owner/repo

**Repository id**:
The host's own number for a repository. It stays the same when the repository is renamed or moved, where the
repository path changes. Every access grant keeps it. A record of one made before it was kept has none.
_Avoid_: node id, repository number, slug

### Change requests

**Change request**:
A request on the host to bring the commits of one branch into another. Delivery uses the same word for the same thing.
_Avoid_: pull request, PR, merge request, proposal

**Change request id**:
The repository path and the number the host gave a change request. Other packages name a change request by it.
_Avoid_: PR number, ref, key, change id

**Read**:
A question to the host, as a value, whose answer has its own type: a change request, a list of them, a review list, a check set, or the
issues change requests close.
_Avoid_: query, request, fetch

**Watch**:
A read kept open: the answer now, then each answer that differs from the last one given, until the caller stops or a
read fails. The memory host gives each change; another host reads again after each interval, so a change that comes
and goes between two reads is never given. A polled host that can be woken reads at once on a wake, so a change
usually comes before the interval ends.
_Avoid_: subscribe, subscription, listen, observe, poll (polling is how a host watches, not the word for it)

**Wake**:
A sign from the host that a read's answer may have changed. It makes a polled watch read at once and start its wait
again; it never carries the answer, and many wakes before a read are one read.
_Avoid_: event, notification, trigger, nudge, invalidation, refresh

**Webhook delivery**:
GitHub's message that something changed on a repository, as the app received and checked it. On GitHub it is the wake.
The GitHub adapter exports its type as `CodeHostGitHub.Delivery`, GitHub's own word.
_Avoid_: delivery alone (Delivery is the context that lands changes), hook, event payload, push

**Listener**:
The long-running program that keeps one repository's watches. For each watch it reads the host, saves the last
answer, or its hash and outline when it is large, and the last successful check, and gives the first answer and then
each change. A program asks it to watch; it never writes to the host.
_Avoid_: poller, webhook receiver, codehost process, subscriber service

**Asker** (watch):
Who may cancel a watch: the job that asked for it, a script and all its steps being one job, or, when no job sent the
request, the person or agent who did. A **joint read** groups by less than this: two jobs of one person share it.
_Avoid_: owner, requester, subscriber

**Known answer**:
A watch's last answer, too large to save whole, kept as its hash and an outline: the same answer with its long texts
taken out. The hash says whether the next answer differs. The outline says what the last one already showed, and is left
out when it is too large itself.
_Avoid_: cached answer, digest, summary

**Subject**:
What a listener's watch reads, saved as data: a change request, its reviews, or one commit's checks.
_Avoid_: target, topic, query, resource

**Joint read**:
One request for the reads of several watches of one asker, with one reply that says how each ended. A watch the reply
has no room or no answer for is read again on its own.
_Avoid_: batch, bulk read, shared read (a shared watch is one with no interval of its own)

**Last successful check**:
When the newest read of a watch that answered was asked, whether the answer changed or not. A read that failed or is
still in flight does not move it. An answer too large to give clears it, since the last answer no longer stands.
_Avoid_: last seen, last update, heartbeat, last poll

**Catch-up**:
The listener's shared pass that reads every watch not already being read and asks for redeliveries.
_Avoid_: resync, sweep, poll cycle, refresh-all

**Deadline**:
When a watch that asked for an earlier check is read on its own: its last successful check plus its interval. It is
saved, so it holds across a restart. A failed read leaves it as it is while it is still ahead. Once
it has passed, the next try waits as long as the watch is already late, at most one interval. After an answer too large
to give, it is one interval after that read ended.
_Avoid_: timeout, expiry, TTL

**Redelivery**:
GitHub sending a failed webhook delivery again, under the same delivery id, because we asked.
_Avoid_: retry, replay, resend

**Fresh** (watch):
A watch is fresh for an age when its last successful check is no older than that age. Work that needs the answer
waits until it is.
_Avoid_: live, current, up to date

**Credited account**:
The host account a listener names with a change, taken from the webhook delivery that described it, once a read shows
that change. A change with no such delivery has none, and its account is unknown.
_Avoid_: sender (whose authority a message carries), author (who opened a change request), actor, by

**Source branch**:
The branch whose commits a change request wants to bring in. It may sit in another repository than the target
branch does. Its repository may be gone; the host still names the branch.
_Avoid_: head, head branch, feature branch

**Target branch**:
The branch a change request wants to bring its commits into, such as main.
_Avoid_: base, base branch, destination

**Newest commit**:
The last commit on a change request's source branch. Reviews and checks are judged against it.
_Avoid_: head, head sha, tip

**Patch set**:
One newest commit of a change request, numbered in the order the host recorded it: 1 when it opened, and one more each
time the host saw its source branch at another commit. Delivery's patch set is the same thing.
_Avoid_: revision, version, head, push, iteration

**Current patch set**:
The change request's last patch set. Its commit is the newest commit.
_Avoid_: latest revision, head, tip

**Title**:
The one line that names a change request.
_Avoid_: subject, name

**Description**:
The longer text of a change request, under its title.
_Avoid_: body, summary

**Snapshot**:
A change request with its reviews and the checks on its newest commit, read together so they always match.
_Avoid_: view, state, status

**Draft**:
A change request its author does not yet call done.
_Avoid_: work in progress, WIP

**Open**:
A change request that is not a draft and is neither merged nor closed. An issue is open or closed too, with no draft and
no merge.
_Avoid_: active, pending, ready

**Merged**:
A change request the host shows as brought in: its source branch's own commits reached the target branch. The host
marks it by itself when that happens; no one asks the host to merge. Asking for the queue is not asking for the merge:
the host still merges by itself, when its rule allows it. Whether a change landed is Delivery's landing, not this word.
_Avoid_: landed, done, shipped, accepted

**Queue entry**:
A change request the host will merge by itself, at one commit, while its rule allows it. It holds the id of the ask that
made it. A push to the source branch does not move it: that entry no longer merges. An entry that was taken out never
merges either, and its ask makes no second one.
_Avoid_: ticket, slot, train

**Closed**:
A change request that ended without the host marking it merged. One that landed as new commits, as a rebase makes
them, ends closed. An issue is open or closed too, with no draft and no merge.
_Avoid_: canceled, abandoned, rejected, declined

**Close**:
Ending a change request without merging it. A close posts nothing; a close note is its own write, and a Closed
request can still get one.
_Avoid_: cancel, abandon, decline

**Open or find**:
Get a live change request for an exact source repository and branch, or open one when none exists.
_Avoid_: upsert, reopen, create or update

### Reviews

**Review**:
One person's or agent's answer on a change request at one commit: approve or ask for changes. Talk with no answer is
Conversation's. An answer the host took back is no review.
_Avoid_: comment review, LGTM, sign-off

**Review list**:
The change request's answered, not-dismissed reviews in host order.
_Avoid_: review comments, votes, review events

**Reviewer**:
The host account that gave a review, the same account by numeric id.
_Avoid_: by, login as identity

**Approve**:
A review that says yes. Delivery reads its approval from one; which later commits it still covers is Delivery's carry
rule.
_Avoid_: LGTM, accept, sign off

**Ask for changes**:
A review that says no until something changes.
_Avoid_: request changes, reject, block

**Line anchor**:
One file and a range of lines in it, at one commit. It fills a Conversation thread's anchor. The commit already says
which side of a diff the lines are on.
_Avoid_: position, side, left, right, diff hunk

**Outdated**:
A line anchor whose lines changed in a later commit of the change request. The host says which ones are.
_Avoid_: stale, resolved, obsolete

### Checks

**Check**:
A named mark the host keeps on one commit, saying whether something passed there. CI's builds show on the host as
checks, and our own programs may post one.
_Avoid_: check run, status, status check, commit status, build, job

**Check name**:
The exact text a host gives a check for a caller to ask for it.
_Avoid_: job id, status context

**Check summary**:
The text a check carries beside its state, such as a reviewer's notes. A check may have none, and one that another
program wrote may be longer than one we may post.
_Avoid_: output, body, description, annotation

**Check set**:
The newest check of each exact name on one repository commit.
_Avoid_: check history, required checks

**Tally**:
The partition of the caller's check names by their state or absence.
_Avoid_: gate, requiredness, overall status

**Missing** (check):
No check with that name in the set, distinct from None.
_Avoid_: skipped, neutral, none

**Pending**:
A check with no answer yet, one that waits on a person included.
_Avoid_: queued, in progress, running, yellow

**Passed**:
A check that answered yes.
_Avoid_: success, green, ok

**Failed**:
A check that answered no.
_Avoid_: failure, red, error, timed out

**None**:
A check that ended with no answer, such as one canceled, skipped, marked neutral or given up on by the host. It
counts as neither passed nor failed.
_Avoid_: neutral, skipped, canceled, stale

**Post a check**:
Putting a check, or a new state of one, on a commit.
_Avoid_: report, set status, publish

**Check post**:
The name, the state and, when there is one, the summary supplied to put a check on a commit.
_Avoid_: status payload, check run request

### Writes

**Host commit**:
A commit the host makes on a branch from an edit, with the branch moved to it only if the branch is where the caller
saw it, or made when the caller says it is new. A Worker makes its commits this way, since it cannot run git.
_Avoid_: push, upload, save, commit through the API, remote commit

**Write**:
An ask that changes something on the host, as a value. It can make a host commit, delete a branch, post a comment, open a change
request, close one, post a close note, post a check, queue a change request, or take its entry out of the queue. It may fail as any write does, and
only "may have applied" means something may have changed.
_Avoid_: mutation, command, action (an access grant's word), request

**Commit writer**:
The service that makes host commits on one host. A host that makes none gives no commit writer, so a program that commits over it does
not compile. An app records host commits by wrapping it.
_Avoid_: committer, writer (one for every kind), commits service

**Delete branch writer**:
The service that removes one branch after checking its expected commit.
_Avoid_: generic writer, close writer, cleanup job

**Comment writer**:
The service that posts comments on one host, as the commit writer makes host commits.
_Avoid_: commenter, poster, writer (one for every kind), comments service

**Open writer**:
The service that opens change requests on one host.
_Avoid_: opener, generic writer

**Close writer**:
The service that closes change requests on one host and posts nothing.
_Avoid_: closer, generic writer

**Close note writer**:
The service that posts a note on a change request on one host, and does nothing else: it never closes the request and
never reads it. An app that closes, then notes, keeps the two as separate writes, so a lost note never stands for a lost
close.
_Avoid_: note writer, closer, comment writer (posts on any target, after reading it)

**Post check writer**:
The service that posts checks on one host.
_Avoid_: generic writer, status publisher

**Queue writer**:
The service that puts change requests in one host's merge queue. It never merges one.
_Avoid_: merger, lander, generic writer

**Withdraw writer**:
The service that takes an entry out of one host's queue. It says that the entry is out, that it merged first, or that
nobody knows yet, and on which account it went out.
_Avoid_: dequeue, cancel, remove

**Terms**:
The rule and the list of CI paths a caller judged by, sent with its ask for the queue. The host judges by them too, so a
rule loosened since cannot let the commit in.
_Avoid_: conditions, options, policy

**May have applied**:
A write the host did not answer clearly: it may or may not have carried it out. Read back before trying again.
_Avoid_: unknown, timeout, maybe failed, partial

**Refused**:
The host's no. It always says why, by one reason: the login was not taken (`login`); the access grant does not open
it (`grant`) or its time is up (`expired`); it is not there as far as this login can see (`missing`); the target is
there as the other kind (`kind`); the host answered about another number (`moved`); the repository is held under
another letter case (`letter_case`); or the host refused it for a reason of its own, kept hidden (`denied`).
_Avoid_: forbidden, rejected, blocked, error code, reason code

Source control's words (edit, branch, ref, commit, parent) are used as they are. `RefMoved` keeps its Source control
meaning; there is no new word for the lease.

### Comments

**Comment**:
Text a host account posts on a change request or an issue, which the host shows under it with its author, its own id and
link, and when it was posted and last edited. Posting the same text again posts a second comment.
_Avoid_: reply (Conversation's), message (Conversation's), note, post, remark

**Posted comment**:
What a comment write gets back: the new comment's id and link, and nothing else. A read gives the whole comment.
_Avoid_: receipt, comment ref, comment handle, comment result

**Issue comment**:
A comment on an issue. A comment on a change request is not one, though GitHub lists both under "issue comments".
_Avoid_: PR comment, conversation comment, review comment (Reviews')

**Comment page**:
One page of a comment read: at most the list limit of comments, oldest update first, with where to read from next, or
nothing when the read reached the end.
_Avoid_: batch, chunk, thread, comment list (a list is whole)

### Issues

**Issue**:
A numbered item on a repository where people track work, that is not a change request. Some hosts number issues and
change requests in one list; these words never assume so.
_Avoid_: ticket (Tracker's), task, bug, GitHub issue

**Issue page**:
One page of an issue read: at most the list limit of issues, oldest update first, with where to read from next, or
nothing when the read reached the end.
_Avoid_: batch, chunk, result set, issue list (a list is whole)

**Since**:
Where an issue read or a comment read starts: a time, and the items updated exactly then that an earlier page already
gave. A first read starts from a time alone.
_Avoid_: cursor, offset, page number, token, checkpoint, bookmark

**Closed as**:
Why an issue was closed: completed, not planned, or a duplicate. An issue closed before the host kept a reason reads as
completed.
_Avoid_: state reason, resolution, close reason

**Milestone**:
A named goal on a repository that issues are grouped under, the same one as another when its number is; its title is
only shown.
_Avoid_: sprint, release, version, target

**Closing issue**:
An issue a change request closes when the host merges it: its description names the issue with a closing word, or a person
linked the two on the host. It may sit in another repository. Only the host's own list counts; this package never reads a
description for it.
_Avoid_: linked issue, fixed issue, resolved issue, closing reference, development link

### Rules and settings

**Ref rule**:
A limit the host puts on the refs it matches: who may push, whether a force push is allowed, which checks must pass,
how many approvals a change request needs. A ref rule names who may do what, so there is no separate bypass.
`RefRule` says two of these today: the checks, and the reviews a change needs by the paths it touches.
_Avoid_: rule, ruleset, branch protection, protection, bypass

**Qualified account**:
A host account whose review a change to CI needs. A project names its own for each target branch, by the host's id.
_Avoid_: admin, owner, approver, maintainer

**Unrecognized limit**:
A limit in a host's rule that these words cannot say. It is shown with its ref rule and never changed.
_Avoid_: unknown rule, extra, other

**Host setting**:
A value the host keeps for one repository, separate from Configuration and ref rules. `HostSettings` is the closed view of
six settings: three merge offers (merge commit, squash and rebase), the default branch, source branch deletion after merge,
and host auto-merge. The read gives all six valid values or fails. It never guesses a missing value.
_Avoid_: repo settings, config, option

**Host settings patch**:
The supplied values to compare with one repository's host settings. Omitted fields ask for nothing. Comparing the patch writes nothing.
_Avoid_: config overlay, update request, write

**Default branch**:
The branch name the host designates as default for that repository.
_Avoid_: main (unless that is its name), target branch, head ref

**Host auto-merge**:
The repository setting that allows the host itself to merge a change request.
_Avoid_: Delivery landing, merge queue, armed change request

**Repository variable**:
A named string that repository workflows can read.
_Avoid_: secret, environment variable, host setting

### Access

**Access grant**:
A short-lived credential the host gives one host account, limited to one repository and some actions. GitHub
calls its kind an installation token; that word is said only where GitHub's own thing is meant.
_Avoid_: token, access token, credential, key, grant (Identity's word)

**Action**:
One thing an access grant lets its holder do: read, push, open a change request, close one, post a check, comment, put a ref
rule, put host settings, or put a repository variable. A grant says what the host opens. GitHub's repository Variables
write permission includes reading and changing repository variables.
_Avoid_: permission, scope

**Gives**:
What a host opens for an ask: the asked actions and every one it cannot give apart from them, known before it is asked. The
permission check and the record cover all of it.
_Avoid_: closure, implied actions, scope, extra

**Expires**:
What an access grant does when its time is up. After that it opens nothing.
_Avoid_: times out, revoked, invalid

**Revoke**:
To end an access grant's secret at the host before it expires, so the host takes it no more. The core revokes every answer it refuses,
or that an interrupt keeps from the caller, at once; a grant it gives is not revoked here.
_Avoid_: cancel, delete, invalidate, expire, kill

**Wider**:
An access grant that opens an action outside what the host gives for the ask. It is refused unless `codehost.grant.wider`
allows it, and it never opens another repository.
_Avoid_: broader, extra, over-scoped, escalated

**Narrower**:
An access grant that does not open every action that was asked. It is always refused.
_Avoid_: partial, reduced, degraded
