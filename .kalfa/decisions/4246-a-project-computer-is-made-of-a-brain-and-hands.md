# A project computer is made of a brain and hands

The always-on computer of a project is called the project computer in sentences and `kalfa project` in commands,
because a Mac mini is only one owner's hardware. It is made of two parts: the brain keeps the record and decides, so
its work can be redone from the journal with the same result, and the hands touch files, a shell or a model, so theirs
cannot. Hands cannot read or write the brain's files; a hosted project is a brain with no hands of its own, and hands
connect to it from somewhere else. In the first version the words brain and hands are for the docs, not for commands.

This changes one line of [Everything is a computer](https://github.com/kamp-us/tea-fabrika/issues/3651#issuecomment-7804342239).
It says "Brain and hands are kinds of work" (first written as "The brain is no longer a place"): they are now also the
names of a computer's two parts. Its test for brain work and hands work stays, a code host included, and so does its
rule that they are not two kinds of computer.

## Considered Options

- `kalfa mini`, as built: rejected, because it names one owner's hardware.
- `kalfa brain`: rejected, because the brain is only one of the computer's two parts.

## Consequences

Both lines are a chief's reading of the decision, which the owner has not ruled on. The test sorts work, and the two
parts say where things live and who may reach them.

- The local code host's files are on the brain's side. Hands reach them only by asking the host, never by writing the
  files.
- The build host is a process of its own on the brain's side, since it keeps a record and starts jobs. Its job
  containers are hands.
