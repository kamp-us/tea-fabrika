# How-to guides

Each guide gets one job done, for someone who has run a program before. If you have not, start with the
[tutorial](../tutorials/first-program.md). For every rule, see the [reference](../reference/index.md).

## A program and its page

- [How to write a program with inputs and outputs](./write-a-program.md): messages, states, args, an init, a service,
  and several things shown at once.
- [How to run a program on the ledger journal](./run-on-the-ledger-journal.md): swap the journal, bound the conflicts,
  and restart when the Ledger fails.
- [How to define a view for a program](./define-a-view.md): `render`, the keys, the words for a refusal, and the outputs
  codec.
- [How to run a page's loop](./run-a-page-loop.md): press, send to the inbox, fold each output entry, and draw.
- [How to check inbox appends](./check-inbox-appends.md): refuse an inbox entry the process could not read.

## Inside a step

- [How to handle a step's errors](./handle-step-errors.md): refuse one message, or end the process.
- [How to hand in a message with its delivery id and metadata](./hand-in-a-delivery.md): from the code that reads an
  inbox.
- [How to do outside work once with a tool](./use-a-tool.md): declare a tool, pass its key on, and fake it.
- [How to set a timer](./set-a-timer.md): act later, and handle the timeout.

## Several processes

- [How to supervise a program](./supervise-a-program.md): restart after a defect, and keep the records.
- [How to start processes and send them messages](./start-and-message-processes.md): start, find, send to and end a
  process by name.
- [How to link and monitor processes](./link-and-monitor.md): hear that another process ended.
- [How to run processes on the ledger](./run-processes-on-the-ledger.md): find any place's processes from every place.

## Testing

- [How to test a program](./test-a-program.md): run it on a stream, fake its services, and move time.

## Not on main yet

These tickets add a guide when they land:

- [#2142](https://github.com/kamp-us/tea-fabrika/issues/2142), takeover: how to take over a process that another place
  ran, under "Several processes".
- [#2143](https://github.com/kamp-us/tea-fabrika/issues/2143), the inbox on the ledger: how to feed a process from its
  inbox, under "A program and its page".
- [#2146](https://github.com/kamp-us/tea-fabrika/issues/2146), the Cloudflare runner: how to run programs in a Durable
  Object, under a new "On Cloudflare" heading.
