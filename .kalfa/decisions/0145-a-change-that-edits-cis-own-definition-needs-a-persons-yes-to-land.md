# A change that edits CI's own definition needs a person's yes to land

CI's definition is the workflow files and CI's settings. We decided that a change that edits them needs a person's yes
to land. We chose this because GitHub runs a push's workflow from the pushed commit. A builder agent misled by a planted
line in a ticket could skip a failing test, a reviewer agent could approve, and the merge queue would run the same
edited file. The repo's research already found that a pull request can drop its own gate
([review and merge gates](../research/review-and-merge-gates.md)).

## Considered Options

- Review as the only guard: not taken. In the ticket's run the reviewer is an agent, so the same planted line could
  mislead it too.

## Consequences

- `passed` keeps its meaning: the jobs, as the commit defines them, passed.
- The guard sits where landing is decided, not in ci. A change that edits CI's definition has its own reach
  (Delivery's word for what a change touches, read from the paths it changes), and that reach's approver setting (the
  setting that says whose yes counts) takes no agent's yes.
- The first run uses GitHub's code owners rule on the workflow folder, so GitHub itself asks for a person's review.
- Delivery and ChangeRequests build the rest: [What is Delivery's interface as a program, with GitHub's
  merge queue as its first backend?](https://github.com/kamp-us/tea-fabrika/issues/3514) and [What is ChangeRequests'
  protocol: patch sets, reviews and CODEOWNERS?](https://github.com/kamp-us/tea-fabrika/issues/3512).
- The cost: a person reviews every CI change, even a harmless one.
- Nothing here is built or run.

The full answer, with all seven rulings, is in [What is CI as a program over
@kalfa/ci, and what does green mean for a run?](https://github.com/kamp-us/tea-fabrika/issues/3513#issuecomment-7725182435).
