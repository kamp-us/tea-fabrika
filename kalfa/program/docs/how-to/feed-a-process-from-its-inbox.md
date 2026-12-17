# How to feed a process from its inbox

Use this when a process on the Ledger should read the messages sent to its name: by `Process.send` from any place, or
by a page's press. On `ProcessLedger.layer`, each process reads its inbox, `inbox/<process name>`, as its input.

## Give the Ledger Program's admission and stamp

```ts
import { defaults, LedgerMiddleware } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Process } from "@kalfa/program";
import { InboxLedger, JournalLedger, ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Layer } from "effect";

// The Ledger runs Program's live-name admission on every append, beside the app's other admissions.
const ledger = MemoryLedger.layer(defaults, [InboxLedger.LiveNameAdmission]).pipe(
  Layer.provide(InboxLedger.admission),
);

// Program's stamp fills its own slot on each entry a step writes, beside the app's other stamps.
const stamped = LedgerMiddleware.wrap(InboxLedger.Stamp).pipe(
  Layer.provide(InboxLedger.stamp),
  Layer.provide(ledger),
);

const place = Layer.mergeAll(
  ProcessLedger.layer({
    place: Process.Place.make("tab-1"),
    recheck: "10 seconds",
    answer: "10 seconds",
  }),
  JournalLedger.layer(),
).pipe(Layer.provide(stamped));
```

- List `InboxLedger.LiveNameAdmission` beside any other admission, such as the view's `InboxAdmission` from
  [How to check inbox appends](./check-inbox-appends.md). The two check different things: the view's checks the body,
  this one checks that the name can still read it.
- An app that leaves the admission out gets the right answers except when a process ends during a send, and a page's
  presses go unchecked.
- `recheck` and `answer` are duration text, ten seconds each unless you say. Text that does not decode dies when the
  layer is built.

## Send to a process

```ts
// In a step of `boss`: reads processes/tracker:1, finds it live, appends once to inbox/tracker:1.
yield * Process.send(Process.Name.make("tracker:1"), { _tag: "ping", n: 1 });
```

- `send` reads the name's facts. A name with no live process and no restart owed fails `NoProcess`, with nothing
  appended. A name that is down waits for its restart policy's answer, up to `answer`. Any other gets one append.
- In a step, the entry id is `send:<base64url of the sender's process name>:<key>`, so a step that runs again adds
  nothing. Outside a step, it is the caller's id exactly, which must be a Ledger entry id.
- The message must be JSON. A value with no JSON form dies at the send.

## Press from a page

A press is a plain append to the inbox under the page's own id, type `message`, with the message's JSON form as its
body. See [How to run a page's loop](./run-a-page-loop.md). The run reads the body with the program's own inputs before
its journal saves it: a body that does not fit ends that life, and a supervised one reads on from the next entry.

## What the process reads

- The place's own Exit and Down messages come first, then the inbox's entries, in order.
- Each entry reaches the step through `Program.Step`: its id as the delivery id, its metadata whole.
- A new start under a reused name reads only what was sent after it started. A restart reads on from where the last
  life stopped.
- When an entry's `trace` slot holds a trace id and a span id, the step's span links to that span. A missing,
  malformed or empty slot is no link.
- Each entry a step writes carries Program's slot, `program: { reply: { process, delivery }, at }`: the reply link and
  the writer's clock. Entries written outside a step carry none.

## Know what fails

- The reader waits on the Ledger for the inbox to grow, and reads again every `recheck` anyway, so a lost wake is caught.
- A send that meets a failed Ledger dies with `ProgramUnavailable`, so a step that sends restarts and sends again under
  the same id.
- A reader's `Unreachable` or `StorageFailed` is reported to Effect's `ErrorReporter` and tried again after `recheck`. A
  `BadRow` ends the process.

## See also

- [The ledger entry point](../reference/ledger.md#inboxledger), every export.
- [Streams](../reference/streams.md), the inbox stream's row.
