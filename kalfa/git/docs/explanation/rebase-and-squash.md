# About rebase and squash

`rebase` and `squash` exist to land a branch: put its own commits on top of the line it joins, as new commits or as one.
They are not `git rebase`. They are written once over the raw calls `walk`, `mergeTrees` and `writeCommit`, so both adapters
answer them alike (a rebase on git 2.44 or newer may take `git replay`'s commits, only when they are the same), and they follow a few rules of their own.

## Own commits

A branch's **own commits** are the commits its tip reaches that neither `upstream` nor `onto` reaches. Leaving out what
`onto` reaches means a commit the new base already holds is not made again. Each own commit is moved by one three-way
merge: its own parent is the merge base, the new tip is ours, and the commit is theirs. That is what a rebase does by
hand, one commit at a time, with no working copy.

## Why a merge commit is refused

A merge commit has two parents, so it has no one line to move. Rather than flatten it, which would change what the
commit means, `rebase` fails `CannotRebase` naming every merge commit among the own commits. A commit with no parent is
refused the same way, since it means the branch shares no history with the base. A merge commit that `upstream` reaches
is no own commit, so a branch that merged main in and then had more commits on top still rebases from there.

## Why it never drops a commit

`git rebase` drops a commit that becomes empty and one whose patch the upstream already holds. This call keeps both, as
a commit with the tree of the commit before it, so each own commit comes out as one new commit and the count always
matches. For the same reason it always writes new commits, even when the branch already sits on its base: that is what
landing by rebase needs.

## Why the squash commit's files are a rebase's

A squash could merge the branch's tip over `onto` once. That can give other files than rebasing the branch one commit
at a time, and it can conflict in other places. The rule here is that a squash lands the same files a rebase would, so
`squash` runs the rebase's merges and takes the last commit's tree. The cost is that a branch holding a merge commit
cannot be squashed, since the rebase refuses it. `git merge --squash` and GitHub's squash both take such a branch.

The squash commit's author and message are the caller's, byte for byte. The call adds no `Co-authored-by` line: the
caller reads the own commits with `walk` and writes the message it wants.

## Where it differs from `git rebase`

Run by hand on git 2.40.1 over a real repository's history, in 105 ranges (the second parent line of each of 75 merge
commits, 20 windows of five squash commits moved down past two others, and 10 old pull requests moved onto a much later
main), the call and `git rebase` gave the same commit ids wherever both rebased, with the committer and its date pinned.
31 ranges held a merge commit and failed `CannotRebase`, and the 13 conflicts named the same paths. Every difference was
one of these:

1. `git rebase` keeps the commits when the branch already sits on its base; the call always makes new ones.
2. `git rebase` drops a commit that becomes empty, and one whose patch the upstream holds; the call keeps both. Its flags
   `--empty=keep --reapply-cherry-picks` keep them too, and a law on real git holds the call to the same commits as
   those flags give.
3. `git rebase` reads `.gitattributes` from the working copy, so a `merge=union` line there merges files the call
   conflicts on. The call has no working copy and reads no tree's attributes.
4. `git rebase` strips the lines at the start of a message that are empty or hold only spaces and tabs. The call keeps
   a message byte for byte, as every call here does. A law on real git holds the call to exactly this difference.
