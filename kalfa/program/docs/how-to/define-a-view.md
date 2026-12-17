# How to define a view for a program

Use this to say how a page draws one process's outputs, which keys press which inputs, and what a refusal says. A view
is defined once per program, beside it, and imports nothing that draws: `render` returns whatever your page's library
draws.

## Define the view

```ts
import { Program, State } from "@kalfa/program";
import * as ProgramView from "@kalfa/program/view";
import { Effect, Option, Result, Schema } from "effect";

const Refresh = Schema.TaggedStruct("refresh", {});
const Open = Schema.TaggedStruct("open", { id: Schema.String });

const Seen = State.make("seen", { schema: Schema.Finite, defaultValue: () => 0 });

export const board = Program.make("board").pipe(
  Program.inputs(Schema.Union([Refresh, Open]), function* () {
    yield* Seen.update((n) => n + 1);
  }),
  Program.outputs(Schema.Struct({ seen: Schema.Finite }), function* () {
    return { seen: yield* Seen };
  }),
);

export const boardView = ProgramView.define(board, {
  keys: { refresh: ["r", "F5"] }, // `open` carries a field, so `keys: { open: ["o"] }` does not compile
  refused: (_press, error) =>
    error === "HostUnavailable" ? "The host did not answer." : `Refused: ${error}`,
  render: ({ data, hint, waiting, refusal }) =>
    [
      `seen ${data.seen}`,
      `press ${hint("refresh")} to refresh`,
      waiting.length > 0 ? "refreshing..." : "",
      Option.match(refusal, { onNone: () => "", onSome: (r) => r.words }),
    ]
      .filter((line) => line !== "")
      .join("\n"),
});
```

- `define` takes the program, or a supervised one. A program with no `outputs` does not compile.
- `keys` names only inputs that carry no data. A key bound to two inputs makes `define` throw, naming the key.
- `refused` gets the press and the error's tag. Left out, a refusal says `Refused: <error>`.
- `render` gets `data`, the newest output, never a missing value.

## Use the outputs codec, not a new one

`boardView.data` is the program's own outputs schema, to and from JSON. Decode and encode outputs with it, so the page
and the code that writes outputs agree:

```ts
const body = Schema.encodeSync(boardView.data)({ seen: 3 }); // { seen: 3 }
```

## Turn a keystroke into an input

`keyed` gives the input a key presses, or none for a key no row holds, which your page keeps for its own keys:

```ts
const fromKey = ProgramView.keyed(boardView, "r"); // Option.some({ _tag: "refresh" })
const notOurs = ProgramView.keyed(boardView, "q"); // Option.none()
```

## Draw what the page knows

`props` gives what `render` is handed, or none until the page heard its first output. The page's own `press` function
goes in, so `render` can send:

```ts
type BoardPage = ProgramView.Page<
  ProgramView.Pressable<typeof board>,
  ProgramView.OutputOf<typeof board>
>;

const program = Effect.gen(function* () {
  const pressed = yield* ProgramView.press(boardView, Refresh.make({}));
  let page: BoardPage = ProgramView.sent(ProgramView.page(), pressed);

  // The entry the runner appends after the step, here written by hand.
  const entry = { _tag: "shown", answers: [pressed.id], value: body };
  page = ProgramView.heard(page, Result.getOrThrow(ProgramView.decodeEntry(boardView)(entry)));

  const props = ProgramView.props(boardView, page, () => {});
  console.log(Option.getOrElse(Option.map(props, boardView.render), () => "nothing heard yet"));
});

Effect.runPromise(program);
```

```text
seen 3
press r to refresh
```

A page's state names the program's pressable inputs and its outputs, so give it the type, as `BoardPage` does here.
The whole loop a page runs is in [How to run a page's loop](./run-a-page-loop.md).

## See also

- [The view entry point](../reference/view.md): every type and rule.
- [About views](../explanation/about-views.md): why a view holds no state of its own.
