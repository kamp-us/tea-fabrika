# About the log

The Ledger is where facts are kept, in order, and never changed. Everything else in the package follows from a few
choices about that one log.

## One log, many streams

Every entry sits in one log, the Ledger's single order, and in one named stream inside it, such as `ci/requests` or one
program's journal. A stream is how a reader asks for what it cares about. The log is how the Ledger says what came
first across streams.

So an entry has two places. Its **revision** is its place in its own stream: 1, 2, 3, with no gaps. Its **position** is
its place in the whole log, and positions only go up. A writer that wants to say "I read this stream up to here" names a
revision. A tool that follows the whole log names positions. The head of a stream with no entry is
`{ revision: 0, position: 0 }`, so "the stream is empty" is a revision a writer can name like any other.

Nothing is changed once kept. A correction is a new entry. This is why a read can be paged, a wait can answer with any
revision past `after`, and a reader can remember the last revision it saw and pick up from there later: what it read
is still there, the same.

## The writer makes the id

There is no append without an id, and the id is the writer's. That is what makes the network safe. A writer that sent
an entry and lost the answer cannot know whether it was kept. With an id of its own, it sends the same entry again:
the Ledger finds the id, sees the same type and body, and answers the first `Placed`. Nothing is kept twice.

The check for a resend comes before the check of the expected revision. So a writer that lost its answer is never
refused by its own entry, even though the head has moved past the revision it named. The same id with a different body
is `IdReused`: the writer has a bug, and the Ledger says so rather than guess.

One act often writes several entries. `child(name, parent)` builds their ids from the act's own id, so a resend of the
whole act gives the same ids again with no table kept anywhere.

## A refusal is not a failure

The Ledger answers with two kinds of error, and they mean opposite things.

A **refusal** says the Ledger will not keep this entry: the writer sent something wrong, or the stream moved. Sending
it again unchanged gives the same answer. A writer fixes its entry, reads again, or gives up.

A **failure** says the Ledger could not answer at all: storage threw, a row did not read back, the object could not be
reached. Nothing is known about the entry. Sending it again, with the same id, is safe and often right.

Keeping the two apart lets a package above wrap each union once, as its own refusal and its own "unavailable", and
handle the two the way they need.

## No error holds a body

An entry's body and metadata can hold anything a package writes, including things that must not be logged. So no
error carries them: a `BadEntry` names the part that was wrong, never its content. A failure's cause is hidden too,
since a driver's own error can quote a row. It is held in memory as a `Redacted`, and written as `<redacted>` when it
crosses a wire. Code that needs it reads it on purpose.

The same rule holds for spans and logs. Stream names, ids and types are names and go into spans. Bodies and metadata
never do.

## Further reading

- The words: [the glossary](https://github.com/kamp-us/tea-fabrika/blob/main/kalfa/ledger/GLOSSARY.md).
- The exact order of checks: [One append, step by step](../reference/append-order.md).
- Every error: [Errors](../reference/errors.md).
