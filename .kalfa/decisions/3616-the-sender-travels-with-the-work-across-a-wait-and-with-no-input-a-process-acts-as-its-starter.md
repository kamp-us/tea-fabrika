# The sender travels with the work: across a wait it stays the asker's, and with no input a process acts as its starter

3590 decided that whatever a process does for an input, it does as that input's sender, and it left unverified whether
the sender survives a hand-off. We decided two rules. Work that comes back from outside keeps the sender of whoever
asked for it, and with no input behind an act, a process acts as whoever started it. We chose this because the outside
only delivers a fact, and a wait that changed the sender would wash it away.

## Considered Options

- The answer comes back as the system: not taken. Every wait would wash the sender away, and an agent could start a flow
  and get past its own person's limits.
- With no input behind an act there is no sender, so nothing fires: not taken, because then a process can do nothing on
  its own.

## Consequences

- A wait changes nothing. The sender changes only when a person sends something as themselves, such as a reviewer who
  approves (3590).
- The starter is the person whose line caused the start. "No input behind an act" covers a process's init, a timer set
  at the start, a schedule, and an outside fact nobody asked for.
- A process handed to the root with `summon` is still its summoner's.
- 3590 already had one case of the second rule: a flow that listens to another flow sends as its own starter.
- One run, traced by hand:

  ```text
  ada    $ land --ticket 7 as t7      t7 and its steps: started by ada
  ci       gets check                 as ada
           the code host runs the checks for four minutes
  ci       emits passed               as ada
  reviewer gets check                 as ada
  noor     approves
  merger   gets ready                 as noor
  ```

- The cost of the first rule: the kernel has to keep the sender with the waiting work. If the asker is removed from the
  project during the wait, the flow stops at the next step until someone sends it on as themselves.
- The cost of the second rule: a process is power left running. It is checked each time, so removing the person cuts it
  off. The kernel has to save who started each process.
- Checked on the makers' own pages: Linux's credentials(7) page says a child process created by `fork` inherits copies
  of its parent's user and group IDs, and its crontab(5) page says the commands in a crontab are executed under the user
  who owns that crontab. Left out, because no page read says it in these words: that a Unix process keeps its user while
  it waits on slow input or output.
- Nothing here is built or run. Today `kalfa/program` carries no sender on a message. The carrying is sized as the
  piece "a sender on every message"
  (https://github.com/kamp-us/tea-fabrika/issues/3600#issuecomment-7694156267), and saving a process's starter is not
  in that size.

The full answer, with one run that uses every ruling and what the first run builds, is in [How does every message carry
its sender's identity?](https://github.com/kamp-us/tea-fabrika/issues/3509#issuecomment-7717307969).
