# About one contract for every host

Code that talks to a code host usually calls that host's API wherever it needs it. Each call site learns the host's
words, guesses what a missing field means, and treats an error page as "nothing there". Testing it means a real
account, or a fake of the host's whole API. Moving to another host means finding every call site.

This package puts a host behind a small contract in its own words, and gives the contract more than one adapter.

## A host in its own words

The words are the host's ideas, not one host's names: a change request, not a pull request; a host account, not a
login; a repository path compared as exact text. [`GLOSSARY.md`](../../GLOSSARY.md) holds them. GitHub's routes,
Schemas and errors never leave the `/github` entry point, so code written against the contract cannot lean on them
by accident.

The words are strict where hosts differ. An `IssueNumber` is not a `ChangeNumber`, since some hosts number issues and
change requests in one list and some in two. A `HostAccount` is equal to another by its numeric id, never its name,
since a login can be renamed. A deleted author is the ghost, a case of its own, so nothing can be granted, mentioned or
sent to it. A gone fork is an empty `Option`, a fact of the answer and not a failure.

## A read is a value

A read is a value, `Read<A>`, and `get` answers its `A`. Only `Read`'s own constructors make one, so a caller cannot
hand `get` a made-up answer type. Another kind of read is one more constructor, not one more method on every adapter's
interface.

The core, not the adapter, checks each answer. An answer about another id, a list item of another repository, or one
the filter does not pass, is `HostUnreadable`. A list is held to one limit, and the core puts it in one order: change
requests by number, an issue or comment page by update time, checks by name. So every adapter fails the same way,
and the same answer is equal on every host.

## One writer for each kind of write

Writes are values too, `Write<K>`, and each kind has its own writer service: `CommitWriter`, `CommentWriter`,
`OpenWriter`, `CloseWriter` and `PostCheckWriter`. A writer takes a write of its own kind and no other. This puts what a
program may do in its type:

- A program that only reads cannot write, and one that only comments cannot commit.
- A host that does not offer a kind gives no writer for it, so a program that writes that kind over it does not
  compile.
- The package exports no way to make a writer. Every write goes through a writer the program was given, so an app that
  wraps each writer sees every write, and a record of it says what the host was asked.

## Never a guess

No read failure means "empty". A host with nothing to give answers with nothing; a failure is a failure. A list past
the limit fails `TooMany` instead of answering the first 500. A refusal always says why, in one plain word from a closed
list, safe to record.

Writes are honest about what they do not know. Every write failure but one means nothing changed.
`WriteMayHaveApplied` means the host may have carried the write out: read back before you retry. A host commit moves
a branch only from where the caller saw it, so a retry of the same commit fails `RefMoved` instead of adding a second
commit. A comment has no such lease, so the package never retries one for you.

## One suite of laws

What makes two adapters the same is not their code but the laws. The package's own tests hold suites that draw many
hosts and check every read and write of an adapter against what the answer should be, and they run them on the memory
host and on the GitHub host. That is why a program tested on the memory host can run on GitHub with confidence, and why a
third host has a bar to meet.

## What it keeps out

The package records nothing and stores nothing: a read or a write is asked and answered. No title, description,
account name, path, message, comment text or secret is ever a span attribute. Every error that wraps a client failure
holds it as a hidden cause, which JSON writes as `"<redacted>"`, so a host's text and a caller's input do not leave the
process by accident.

## Standing apart

The package imports `@kalfa/git` for commit ids, branch names, paths and the edit check, `@kalfa/config` for its
settings and `@kalfa/diagnostics` for the hidden cause. Only `/github` imports `@kalfa/github`, an optional peer. It
imports no Node module and no telemetry library, and casts no type.
