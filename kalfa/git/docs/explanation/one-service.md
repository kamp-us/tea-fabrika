# About one service and its two adapters

Code that reads and writes git usually shells out to `git` wherever it needs it. Each call site parses text, guesses at
what a missing line means, and runs against whatever config and hooks the machine has. Testing it means making real
repositories on disk. This package puts all of git behind one service, `Repository`, and gives that service two
adapters that answer every call alike.

## A contract, not a wrapper

`Repository` is a list of calls with their answers and their failures written as types. It is not a thin layer over
git's commands: `readRefs` does not mean `git for-each-ref`, it means "the ref and every ref below it, sorted by UTF-8
bytes, or `[]`". The `/process` adapter answers it by running git. The `/memory` adapter answers it from a plain value.

What makes the two the same is the laws. `@kalfa/git/test` holds one suite of laws that draws many histories and checks
every call on both adapters against a model of what the answer should be. An adapter that passes the laws answers as
the other does. That is why a program can be tested on the memory adapter and run on git with confidence, and why a
third adapter, say one over a host's API, has a bar to meet.

The memory adapter computes commit and tree ids exactly as git does, so a commit made in memory has the id git would
give it. The two differ in a few named places, mostly where git does more than the memory adapter does: git merges
lines inside a file, follows renames and reads attributes. The memory adapter is stricter there, never looser, so a test
that passes in memory does not lean on a merge git would refuse. The full list is in
[the adapters reference](../reference/adapters.md#where-the-two-differ).

## No working copy, no HEAD

Every call runs on a bare repository. There is no checkout, no index and no HEAD to keep in step. A commit is made from a
tree, and a tree from an edit: a map from paths to new bytes. That fits a service that lands changes for many branches
at once. Nothing has to be checked out first, and two writes never fight over one folder of files.

## Nothing moves on its own

Writing a commit and moving a ref are two separate calls. `writeCommit`, `mergeCommit`, `commitEdit`, `rebase` and
`squash` each make commits and move nothing. The caller then moves a ref with `moveRef`, which is a compare and swap:
it moves the ref only if it is still at the commit the caller saw. If someone else moved it in between, the call fails
`RefMoved` and changes nothing. The caller reads again and decides. A commit made for a move that was refused stays in
the repository with no ref on it, and git's own cleanup removes it in time.

`@kalfa/codehost` moves a branch on a host by the same rule, so a program that lands changes thinks one way about its own
repository and the host.

## Never a guess

A call that cannot know its answer fails rather than guess. A shallow repository hides some parents, so a call that
reads history fails `HistoryTooShort` instead of answering a walk that might be short. A list past a limit fails
`TooMany` instead of answering the first thousand. A path that passes through a link fails `NotAFile` instead of
answering "no file", since a checkout would find a file there. And a fetch's `[]` is only ever "git proved there are
none": every other ending is a failure.

Every limit is a setting the program gives, with no default. A program that reads a huge repository picks its own
bounds, and a program that runs untrusted input gets small ones, and neither inherits someone else's guess.

## What it never shows

A message, a name, an email, a path, a line or a file's content is never a span attribute: spans hold ids and counts. A
credential never reaches a command line, the environment, a file, a span, a log or a failure. A configured remote URL,
which may hold a password, never rides in an error. One thing does: a failed span's exception carries the reason chain,
and when git cannot start, that names the command it was given, the repository path included.

## Standing alone

The package imports no other kalfa package and no Node module. Its one required peer is `effect`. The git adapter reaches
the machine only through Effect's `ChildProcessSpawner` and `FileSystem`, which the program provides at its top. So
anything can import it, and what runs where is the program's choice.
