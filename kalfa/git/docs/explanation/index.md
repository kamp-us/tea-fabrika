# Explanation

These pages say why the package works the way it does. Read them away from the keyboard: they hold no steps.

## About one service and its two adapters

[About one service and its two adapters](one-service.md) covers the package's central idea. All of git sits behind one
service, `Repository`, whose calls are a contract with typed answers and failures. Two adapters answer it, one by running
git and one from a plain value, and one suite of laws holds them to the same answers. The page also covers why there is
no working copy, why writing a commit and moving a ref are two calls, why a call fails rather than guess, and what never
reaches a span.

## About the git adapter

[About the git adapter](git-adapter.md) says how `/process` makes git answer the same on any machine: which config each
command could read and what pins it, why an edit is made with `mktree` and no index, how a merge is pinned, when a rebase
is made by `git replay`, and how a fetch keeps a credential out of every log and adds a pack whole or not at all.

## About rebase and squash

[About rebase and squash](rebase-and-squash.md) explains what a branch's own commits are, why a merge commit is refused,
why no commit is ever dropped, why a squash lands the files a rebase would, and every way the call differs from
`git rebase`.
