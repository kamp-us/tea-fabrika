# @kalfa/codehost

## 0.2.0

### Minor Changes

- 2a0bcb3: `Queue.begun(change, commit)` of the local host says whether a merge of that very commit has begun that landed or can still land. An entry that only waits has not begun.

  `Queue.merge` looks at the change request once more after it saved its merge and before it moves the target branch. A push that is there by then stops the merge, and the entry waits again, or is out if that was asked meanwhile.

- e36e64b: A check can carry a text. `CheckPost` takes an optional `summary`, a `Check.CheckSummary` of 1 to 60,000 bytes of UTF-8, and a
  read never cuts a check's `summary`, whoever wrote it. A post without one leaves none. A `Check` that was read is no longer
  a `CheckPost` by its type, since its summary may be longer: post its `name` and `state`.

  On GitHub no name in the text notifies anybody: an invisible character breaks each mention, and a read takes one out at each,
  also from another program's text. A text over GitHub's own limit is refused before anything is sent.
  `Subject.read` gives a commit's checks without their summaries, so a long one never makes a watch's answer too large.

- a499451: A close note is its own write: `Write.closeNote(id, note)`, the `CodeHost.CloseNoteWriter` service and `ChangeRequests.noteClose(id, note)` post a note on a change request and do nothing else, so a caller that closes, then notes, keeps the two outcomes apart. Over GitHub it is one issue comment post under the `close` action, with no read of the pull; a 404 is `NoSuchChangeRequest`. The memory host posts it on a held change request in any state. Its span, `codehost.closeNote`, keeps the repository and number, never the note.

  An access grant keeps the host's own number for its repository: `AccessGrant.Given` gets an optional `repositoryId` (`AccessGrant.RepositoryId`), and `AccessGrant.Answer` an optional `repositoryId` an adapter fills. Over GitHub it is the id the token answer lists for the one repository it opened, so a record of the grant still names the repository after a rename.

- 0d1c641: `ChangeRequests.close(id, note?)` is now `ChangeRequests.close(id)`, and `Write.close(id, note?)` is now `Write.close(id)`: a close posts nothing. Post a note with `ChangeRequests.noteClose(id, note)` (`Write.closeNote`), its own write. The combined call could close a pull again if someone reopened it between the two steps, and its one result hid which step failed. Over GitHub a close is a read of the pull, then an update only for a Draft or Open pull; the memory host's close writer no longer reads the clock.
- 3b0268c: An adapter's `AccessGrant.Answer` now lists each repository as `{ path, id }`, the path with the host's own number, and has no `repositoryId` beside the list. A grant's `given` is now an `AccessGrant.Fresh`: a `Given` whose `repositoryId` is required. `Given` keeps the id optional, so a record made before the id was kept still reads. A refusal's `answered.repositories` keeps each listed path with its id. The memory host numbers repositories from 1 in install order.
- e19c751: A polled watch can be woken. `Read.Wakes`, filled like `Read.Reads`, says what wakes each kind of read, and
  `CodeHost.Watching.Polled(every, wakes)` reads at once on a wake, then waits again; with no `wakes` it polls as before.
  `@kalfa/codehost/github`'s `layer` and `granted` take `{ deliveries }`, webhook deliveries the app already checked with
  `Webhook.verify` and the new `CodeHostGitHub.events`: a delivery wakes the watches it touches, and the poll stays
  underneath.
- a535f9b: Add the entry point `@kalfa/codehost/github/webhook`, for an app that receives GitHub's webhooks. It exports `events` and
  `Delivery`, as `/github` does, and the new `describe` and `Described`: what one checked delivery describes. That is the
  subject to read again, the account GitHub names as the sender, and the JSON fields `Subject.read`'s answer holds once it
  shows the change. Those fields come only with an action that changed one of them. It gives no layer and no access grant.
- e18c12d: `redeliverer(options)` from `@kalfa/codehost/github/webhook` asks GitHub to send its failed webhook deliveries again. A pass asks once for each delivery of the six `events` that failed and was never tried again, over the App's own delivery list, and a later pass reads only what is new. Passes take turns, and each request goes out at least `pause` after the last one ended, across passes too.
- 6758782: A host can be asked to merge a change request by itself: `Write.queue({ request, change, expected, terms })` through the new `CodeHost.QueueWriter` answers a `ChangeRequest.QueueEntry`. The host judges the commit by its own ref rule and by the terms sent with the ask, and fails `NotReady` with what is missing, or `AlreadyQueued` with the entry already there. `RefRule.Missing` gains `merge`: the commit conflicts with the target branch, so it is not queued. The same `request` answers its first entry; a refused ask is not saved under its `request`, so it is judged anew when sent again. `RefRule.changedPaths` reads the paths a change touches and the paths its merge changes, which can differ since Git follows a rename, and `RefRule.Pattern` is the schema of a path pattern.

  The local host gives the queue writer. Its `RefRules` service holds one rule for each target branch, and `Queue.merge` stands in for the host's own merge: it judges the commit again, and after a crash finishes or judges anew, never merging twice, also when the merge commit it had saved is lost. `Queue.merged(id)` answers the entry a change request was merged from, since only that says which commit was merged. `Reviews.dismiss(id, reviewer)` takes back all of an account's answers on a change request. A file from before the queue gains its two new tables as it opens.

- d7f9e32: `@kalfa/codehost/local`: a code host kept on one computer, with branches and patch sets in Git and change requests, reviews and checks in one SQLite file the app hands it. The memory host and the GitHub adapter now fill `RefMoved`'s `at`.
- 06a9b90: `Reviews.add` of `@kalfa/codehost/local` takes a third value, `request`: a name the caller gives one ask. The host adds one review for one request, so a retry after a lost reply succeeds and leaves one review, also when that review was taken back or its change request merged, closed or got a new commit since. Another ask under a saved request is `HostRefused` with `denied`, and an account whose newest answer already says the same gets no second one. A change request that ends as the host looks takes no new review. `Reviews.saved(request)` answers what a request asked for, or none.

  To move a call over, pass a value that names the ask and stays the same when it is sent again, such as the id of the job that sends it. A file from before this change gains its new `review_requests` table as it opens, and an earlier version still opens a file that has it.

- cec422f: `RefRuleSettings` lets a project write its ref rules in its own file: `codehost.rules` holds a table for each target branch, with the accounts whose review a change to CI needs and the other reviews a change needs. `RefRuleSettings.toRule` makes the branch's `RefRule` from it, the checks that must pass and the CI paths.
- c2a0316: `RefRule` is a host's rule for one target branch, as data: the checks that must pass, and the reviews a change needs by the paths it touches. `RefRule.missing(facts)` answers what a commit still lacks, and only the empty list is a yes. A change to a path on the caller's CI list needs a rule that asks for a listed person's review of it.

  A `HostAccount` gets an optional `kind`, `"person"` or `"bot"`: what the host says the account is. It is absent when the host did not say, and an account stored without one reads as before. No adapter fills it yet.

- c85f46e: Add `Subject`, what a listener's watch reads saved as plain data (a change request, its reviews, or one commit's
  checks), and `Subject.read`, which reads one once through `CodeHost` and gives its answer as JSON.
- 4981b96: `CodeHost` can watch a read: `watch(read)` gives the answer now, then each answer that differs from the last one given,
  until the caller stops or a read fails with the error `get` gives. The memory host gives each change. GitHub reads again
  after each `github.poll-interval`, and the local host after each `codehost.local.poll-interval`, a new setting on
  `@kalfa/codehost/local` that defaults to one second. `CodeHost.make` takes a third argument, `Watching`, which says how a
  host watches, and the local host's `settings` option now holds `pollInterval`.
- 1c49066: A queue entry can be taken out: `Write.withdraw({ request, change, commit, entry })` through the new `CodeHost.WithdrawWriter` names the ask that made it, and answers a `ChangeRequest.Withdrawal`: `Out` with the account that took it out, `Merged` with the merge that got there first, or `Pending` while a merge that may still land is on its way. An ask that never arrived is kept as taken out, so it makes no entry later. That ask then fails with the new `EntryWithdrawn`, which `QueueError` gains. Another request can queue the same change request again.

  The local host gives the writer. `Queue.withdrawn(id)` answers the entries of a change request that were taken out, with who did it and under which request. `Queue.merge` settles what is pending: merged when the target branch holds the merge, out once the branch has moved on without it. An older version of this package cannot read an entry that was taken out, and merges nothing in that repository until it is replaced.

- a1298be: Add the opt-in `DeleteBranchWriter` and `Write.Write.deleteBranch` for an expected branch head.
  GitHub's `branchDeletion(grant)` uses the new `GitHub.Request.singleAttempt` option to skip retries and redirects.
  GitHub can still delete a branch that moved between the ref check and DELETE.

### Patch Changes

- 268071f: The access grant guide shows how a reviewed branch pattern limits a program's writes in kalfa OS. The provider's grant still covers repository actions.
- 63a5e72: A commit write now copies each byte array of its changes when it is made, and hands each adapter call a fresh copy of its ask. A caller who changes its own bytes or map after the write is made, or an adapter that changes the ask it was handed, no longer changes what a later call asks. This closes the gap the frozen-ask note left open.
- 8d77c37: `@kalfa/codehost/local`: an open that is cut off, or whose source branch is deleted under it, no longer makes every change request of its repository unreadable. The host records patch set 1 before it saves the change request, so what is left is no change request or a whole one.
- 1644bc0: A commit write and a comment write now hand their adapter a frozen ask, as the other writes already did. Frozen are the commit and the branch it names, and the comment, its target and the target's id. A commit's `changes` map and its file bytes are not frozen yet: an adapter can still set an entry on the map, and a caller can still change its own bytes after the write is made. A follow-up ticket covers that.
- 22bb625: Comments and docs cite decisions by their new numbers: each decision is now named by the pull request that added it. No behavior changes.
- 59bb556: Comments only: disable comments that named lint rules which no longer run are gone, and the docs no longer say this repo's lint refuses the memory host outside tests. No behavior changes.
- Updated dependencies [9f11f59]
- Updated dependencies [7362cc9]
- Updated dependencies [22bb625]
- Updated dependencies [7362cc9]
- Updated dependencies [88b203a]
- Updated dependencies [f50cf02]
- Updated dependencies [0923e25]
- Updated dependencies [a7d2f64]
- Updated dependencies [d7f9e32]
- Updated dependencies [7b57dcb]
- Updated dependencies [43469a3]
- Updated dependencies [6c2c9a8]
- Updated dependencies [fe11b56]
- Updated dependencies [14910c5]
- Updated dependencies [83a443f]
- Updated dependencies [c6a13e4]
- Updated dependencies [28edcb8]
- Updated dependencies [b859f0d]
- Updated dependencies [e19c751]
- Updated dependencies [0a69fea]
- Updated dependencies [157bdd6]
- Updated dependencies [a6f6c39]
- Updated dependencies [5681e0e]
- Updated dependencies [a89be9f]
- Updated dependencies [a1298be]
  - @kalfa/config@0.2.2
  - @kalfa/diagnostics@0.1.2
  - @kalfa/git@0.2.0
  - @kalfa/github@0.2.0

## 0.1.2

### Patch Changes

- Updated dependencies [1e14792]
- Updated dependencies [92053d4]
  - @kalfa/config@0.2.0
  - @kalfa/github@0.1.2

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/diagnostics@0.1.1
  - @kalfa/git@0.1.1
  - @kalfa/config@0.1.1
  - @kalfa/github@0.1.1

## 0.1.0

### Minor Changes

- 3a7649b: First release: read and write a code host with Effect, in the host's own words. Read change requests, reviews,
  checks, issues, issue comments, closing issues and host settings; make a commit with no clone, comment, open and
  close change requests, post checks, and ask for an access grant. A host held in memory for tests (`/memory`), and a
  host over `@kalfa/github` (`/github`).

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [3e9c5ec]
- Updated dependencies [265af84]
- Updated dependencies [3084875]
- Updated dependencies [0a21a82]
- Updated dependencies [7e42b7d]
- Updated dependencies [28d5aee]
- Updated dependencies [b2cd63f]
  - @kalfa/config@0.1.0
  - @kalfa/diagnostics@0.1.0
  - @kalfa/git@0.1.0
  - @kalfa/github@0.1.0
