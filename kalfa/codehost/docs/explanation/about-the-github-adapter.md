# About the GitHub adapter

GitHub is the first real host behind the contract. Its API does not always say what the contract needs, and this page
is about the places where the adapter does more work than one request, and the one place it cannot close.

## One number list for two kinds

GitHub numbers issues and pull requests in one list, and every pull request is also an issue. Its one comment route
posts on either. The contract says which kind a comment is for, so the adapter first reads the target on the route of
the kind it names. An issue answer that turns out to be a pull request is refused as `kind`; nothing is posted. The
cost is one more request, two when the pulls route answers 404 and the issues route must be read to tell `kind` from
`missing`.

GitHub's comment lists hold pull request comments beside issue comments. The comment read tells them apart by each
row's page address and drops the pull request's, so it gives only what its name says.

The issue reads do the same in reverse: an answer with a `pull_request` key, of another number, or of another
repository is none. GitHub follows an issue moved away and answers it, and the adapter does not pass that on as if it
were the issue asked.

## Exact paths on a host that ignores case

GitHub finds `Acme/Board` when asked for `acme/board`. The contract compares paths as exact text, so the adapter builds
each id from the path it was asked, never from GitHub's spelling. An access token's answer that names the asked path in
another letter case is refused as `letter_case`, since a grant for one spelling must not quietly open another.

## Keyset paging for issues

Paging by page number goes wrong when items move during the read: an issue edited between pages jumps to the end, and
the item after it slides back into a page already read, out of sight. The adapter asks page 1 again from the newest
update time it has seen, keeping by number the rows of that second it gets twice. It follows page numbers only while
one second fills a whole GitHub page. The repository's comment list is read by the same loop. `Issue.Since` and
`Comment.Since` carry the same idea to the caller: a time, and the numbers or ids of that second already given.
A host lists the items of one second in no promised order. The next page repeats none and skips none only if it knows
which items of that second it already gave. A count to skip could skip an item the host never gave.

## A commit with no clone

A host commit reads only the folders along the changed paths, runs git's own edit check on them, and posts new blobs,
folders and a commit through GitHub's Git Data routes. Every failure before the branch moves changes nothing anyone can
reach: objects no ref points at are invisible, and a retry makes the same ones again. Only the ref step can be
`WriteMayHaveApplied`.

## The race that stays

GitHub's REST API has no compare-and-swap on a ref, so the lease is a read and then a write. The branch read is the
last request before the `PATCH`, and the `PATCH` sends `force: false`. In the one round trip between them, a person who
moves the branch back to an ancestor of the parent loses that move, since the `PATCH` is then a fast-forward. A move
anywhere else is refused: GitHub answers 422 "not a fast forward", the branch is read again, and the write fails
`RefMoved`.

GitHub's GraphQL `updateRefs` takes the commit a ref must be at, and would close this window. Moving the ref step to it
is [planned](https://github.com/kamp-us/tea-fabrika/issues/2824).

## Grants as installation tokens

On GitHub an access grant is an installation token narrowed to one repository and the permissions the asked actions
need. GitHub cannot give some actions apart: one permission, `pull_requests: write`, opens both `open` and `close`. So
the adapter says what it gives before it asks, and the app's check must allow all of it. A token nobody will hold,
because the core refused it or a later step failed, is ended at once with a `DELETE`, sent with that token.

`contents: write` does not reach `.github/workflows/`. GitHub asks for a `workflows` permission there, which no action
names, so a commit that touches a workflow file is refused and nothing moves. That keeps a grant for pushing code from
also changing what CI runs.
