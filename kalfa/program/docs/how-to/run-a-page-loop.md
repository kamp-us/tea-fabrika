# How to run a page's loop

Use this to wire a page to one process: turn a key into a press, send it to the process's inbox, fold each output entry
the page hears, and draw. It starts from a view, as in [How to define a view](./define-a-view.md).

On the Cloudflare runner, a process's output entries are on `ProgramView.outputStream(name)`, one per step (a
`refused` whose answer was lost may be followed by a `shown` for the same step, which the fold below takes). The
example below has no runner, so it writes the entries by hand, as a test would.

## Keep one page per process

```ts
import { Effect, Option, Result, Schema } from "effect";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Program, State } from "@kalfa/program";
import * as ProgramView from "@kalfa/program/view";

const Refresh = Schema.TaggedStruct("refresh", {});
const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

const board = Program.make("board").pipe(
  Program.inputs(Refresh, function* () {
    yield* Seen.update((n) => n + 1);
  }),
  Program.outputs(Schema.Struct({ seen: Schema.Finite }), function* () {
    return { seen: yield* Seen };
  }),
);

const boardView = ProgramView.define(board, {
  keys: { refresh: ["r"] },
  render: ({ data, waiting, refusal }) =>
    `seen ${data.seen}, waiting ${waiting.length}, ${Option.match(refusal, { onNone: () => "ok", onSome: (r) => r.words })}`,
});

type BoardPage = ProgramView.Page<ProgramView.Pressable<typeof board>, ProgramView.OutputOf<typeof board>>;
```

A page is a value. Keep it in your page's own state, and replace it after each send and each entry heard.

## Send a press

Mint the press first, mark it sent, then append its body to `inbox/<process name>` under its id:

```ts
const send = (page: BoardPage, input: ProgramView.Pressable<typeof board>) =>
  Effect.gen(function* () {
    const pressed = yield* ProgramView.press(boardView, input);
    const ledger = yield* RemoteLedger;

    yield* ledger.append("inbox/board", EntryId.make(pressed.id), { type: input._tag, body: pressed.body });

    return { page: ProgramView.sent(page, pressed), id: pressed.id };
  });
```

- The page mints the id before it sends. It is the inbox entry's id and the step's delivery id, so the page knows which
  entry answers it.
- A resend after a dropped socket uses the same id, so the inbox keeps one entry.
- Sending again clears the page's refusal.

## Fold each entry heard

Read the process's output stream, `ProgramView.outputStream("board")`, from the last revision the page heard. Decode
each entry with the view, then fold it in:

```ts
const hear = (page: BoardPage, body: unknown): BoardPage =>
  Result.match(ProgramView.decodeEntry(boardView)(body), {
    onFailure: () => page, // a body this view cannot read: log it, and keep the page
    onSuccess: (entry) => ProgramView.heard(page, entry),
  });
```

- A `shown` entry sets the data, and answers every waiting press it lists.
- A `refused` entry that names one of this page's presses answers it and becomes the refusal. Any other changes nothing.
- Hearing one entry twice gives what hearing it once gave, so a page that reconnects can hear entries again.

## Draw

```ts
const draw = (page: BoardPage) =>
  Option.getOrElse(
    Option.map(ProgramView.props(boardView, page, () => {}), boardView.render),
    () => "nothing heard yet",
  );

const loop = Effect.gen(function* () {
  let page: BoardPage = ProgramView.page();
  console.log(draw(page));

  page = hear(page, { _tag: "shown", answers: [], value: { seen: 0 } });
  console.log(draw(page));

  const key = ProgramView.keyed(boardView, "r");
  if (Option.isNone(key)) return;

  const first = yield* send(page, key.value);
  page = first.page;
  console.log(draw(page));

  page = hear(page, { _tag: "refused", answers: first.id, error: "HostUnavailable" });
  console.log(draw(page));

  const second = yield* send(page, key.value);
  page = hear(second.page, { _tag: "shown", answers: [second.id], value: { seen: 1 } });
  console.log(draw(page));
}).pipe(Effect.provide(MemoryLedger.layer()));

Effect.runPromise(loop);
```

```text
nothing heard yet
seen 0, waiting 0, ok
seen 0, waiting 1, ok
seen 0, waiting 0, Refused: HostUnavailable
seen 1, waiting 0, ok
```

- A page draws nothing until it hears its first `shown`.
- Only the page that sent a press shows it waiting. A page reads no inbox, and forgets its waiting presses when it
  closes.

## Check what goes into the inbox

On a real app, the Ledger checks every inbox append against the program the name runs. See
[How to check inbox appends](./check-inbox-appends.md).

## See also

- [A page](../reference/view.md#a-page) and [Output entries](../reference/view.md#output-entries).
