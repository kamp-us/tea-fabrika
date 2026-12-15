# The merger step adds a change to GitHub's merge queue only once the yes counts, and codehost gets two writes for it

The run's `merger` step, the `deliver` program over Delivery, holds the wait for a yes that counts. It adds the change
to GitHub's merge queue only once that yes is in. We chose this because turning on auto-merge at ready leaves the change
armed on GitHub, so a later yes lands a change whose flow a person stopped, and a person's stop is final (0141).
Delivery's word list already says the same: a ready change with no approval that counts waits outside the queue.

As its consequence, codehost gets two writes: add to GitHub's merge queue, and take out of it. They are one stated
exception to 0060 ("Code hosting has no merge call"). They serve only the GitHub stand-in, and land's pull request
deletes them with it (0102).

## Considered Options

- Turn on auto-merge at ready: not taken, for the reason above. A stopped flow would still land on a later yes.
- Build our own landing with git now: not taken. 0102 puts land last.

## Consequences

- A stop while waiting leaves nothing on GitHub. A stop while queued takes the change out.
- A kill during the minutes a change spends in GitHub's queue can still land it in the first run.
- GitHub checks its own rules again when the step adds a change, and refuses if they are not met.
- Sessions keep landing their own pull requests with auto-merge (0095). Only the run's step works this way.
- GitHub's docs do not say that the queue lands the exact commit its checks ran on, which is 0060's point. We rely on
  the queue as today (0095) until land.
- Nothing here is built or run.

The full answer is in [What is Delivery's interface as a program, with GitHub's merge queue as its first
backend?](https://github.com/kamp-us/tea-fabrika/issues/3514#issuecomment-7726180681).
