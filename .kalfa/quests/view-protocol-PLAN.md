Plancheck-Version: 3

# Plan: @kalfa/program, the view protocol at `@kalfa/program/view` (ticket 3225)

This is the kalfa packages (`kalfa/`), new work: `@kalfa/program`. It is not today's frozen version and not `next/`. The
ticket is https://github.com/kamp-us/tea-fabrika/issues/3225. Its parent is the settled answer
https://github.com/kamp-us/tea-fabrika/issues/3190#issuecomment-7404670032, cut on the map
https://github.com/kamp-us/tea-fabrika/issues/3179. The `View` sketch it keeps is in
https://github.com/kamp-us/tea-fabrika/issues/3177 (second comment, item 5). The prototype is
`kalfa/program/view-protocol.prototype.html` on `umut/prototype-view-protocol` (throwaway). Blocker 2130 landed as
https://github.com/kamp-us/tea-fabrika/pull/3243. Base: `origin/main` at `f55e9d1dc`. One pull request.

```ts
import { Program, State } from "@kalfa/program";
import * as ProgramView from "@kalfa/program/view";
// The whole idea, as a sketch. Read against effect 4.2.0 (the catalog's) and the package at f55e9d1dc; nothing was run.
import { Schema } from "effect";

const Refresh = Schema.TaggedStruct("refresh", {});
const Open = Schema.TaggedStruct("open", { issue: Schema.Int });
const Columns = Schema.Struct({
  columns: Schema.Array(Schema.Struct({ name: Schema.String, issues: Schema.Array(Schema.Int) })),
});

export const board = Program.make("board").pipe(
  Program.inputs(Schema.Union([Refresh, Open]), function* () {
    /* ... */
  }),
  Program.outputs(Columns, function* () {
    return { columns: [] };
  }),
);

// In the page: no React here; Node is whatever the app draws with.
export const boardView = ProgramView.define(board, {
  keys: { refresh: ["r"] }, // `open` carries a field, so `keys: { open: ["o"] }` does not compile
  refused: (press, error) =>
    error === "HostUnavailable" ? "GitHub didn't answer." : `Refused: ${error}`,
  render: ({ data, press, hint, waiting, refusal }) => draw(data, press, hint, waiting, refusal),
});
boardView.data; // the program's own outputs codec, filled in by define: the author does not write it again

// In the Ledger's object: the inputs check, as one admission over every program the app runs.
const admitted = ProgramView.admissions([board]); // { list: [ProgramView.InboxAdmission], layer }
// LedgerObject(defaults, { admissions: admitted, waker })   or   MemoryLedger.layer(defaults, admitted.list).pipe(Layer.provide(admitted.layer))
```

## Doubts, at the top

The owner is away. Each is a lane call the lead can take or flip in the build brief; these are the ones under 80%.

1. **`define` fills `data` from the program; the author does not write it (70%).** 3177's sketch and libfabrika's
   `WindowRegistration` have the author pass `data: Schema.Decoder<...>`. Here the program already has its outputs
   schema, and the code that writes `shown` entries (3226) must encode with it. A second schema the author writes can
   agree on the type and still disagree on the JSON form (a `DateTimeUtc` field written as epoch millis by one and as
   ISO text by the other), and only the type is checked. So `Program.outputs` keeps its schema (two lines, see
   "Underneath"), `define` takes `{ render, keys?, refused? }`, and the `View` it gives back has `data` set to
   `Schema.toCodecJson(outputs)`. The ticket's list "data, render, press, hint, keys, refused" still holds for the
   `View` type. The other way: keep `data` as an author field typed `Schema.Codec<Out, Json>`, and accept the drift.
2. **The admission finds a name's program from the newest `started` fact on `processes/<name>` (75%).** The press
   goes to `inbox/<process name>` (2143's stream), and nothing on the inbox says which program reads it. The registry
   on the ledger (https://github.com/kamp-us/tea-fabrika/pull/3300) already writes `started { program }`, and an
   admission may read through `tx`. A name whose facts stream has no `started` is refused ("no program runs under
   <name>"), since nothing could decode its message. Liveness is not checked: a name that ended keeps its newest
   program, and `Process.send` (and later 2143) owns "is it live". The other way is a function the app hands in, from
   a process name to its program, which the dashboard would have to fold from its layout stream inside a synchronous
   admission.
3. **The "no runtime Ledger, no React" check is a test, like L15 beside it, not an oxlint rule (65%).** The design
   reference says a check on the shape of code is a lint rule. But `@kalfa/program` has no oxlint config of its own
   (decision 2563 says each package owns its config), and the root `.oxlintrc.json`'s `no-restricted-imports` override
   for these files would have to copy the root's whole ban list, since an override replaces the rule's options. L15
   (`kalfa/program/src/Package.test.ts`) already guards the ledger entry the same way. I did not check whether oxlint's
   `no-restricted-imports` takes `allowTypeImports`. If the lead prefers lint, it is one override in `.oxlintrc.json`
   and no V13.
4. **The admission lets a `down` body in, and refuses a `timeout` body (60% on `down`, 85% on `timeout`).** A program
   that uses timers lists `Process.Timeout` among its inputs, so a forged `{ _tag: "timeout", ref, at }` press passes
   the inputs schema, and the step would think its own timer fired. Timers never come through an inbox (they fire
   from the process's own saved timers, `internal/process.ts`, `fire`), so refusing them costs nothing. A `down`
   message may come through the inbox once monitors work across places (2143/2146), so refusing it here could break
   them; a forged `down` is a Finding, for whoever adds "who wrote this" to the inbox (Identity's stamp). The types
   already keep both out of `press` and `keys`.
5. **The inbox entry's body is the message's JSON form, `Schema.toCodecJson(inputs)`, and the admission reads the body
   alone, not the entry's `type` (70%).** 2143 has not picked the inbox entry's shape. This is the form the journal
   already saves messages in (`internal/parts.ts`, `messagesOf`). If 2143 wraps the message in an envelope, the
   admission's one decode line moves with it, and V7 goes red until it does.
6. **`render` gets `data: Out`, not `Option<Out>` (75%).** The frame draws "nothing yet" until the first `shown`
   entry, as the prototype does, so a view author never handles a missing value. `props` answers `Option.none()` until
   then. This keeps 3177's `data: ViewData<P>`.
7. **`refused` is handed the error's tag as `string`, not as a union of the program's error tags (75%).** The tag
   crossed a socket and nothing at the page holds the error schemas to check it. A typed union would be a type that
   no check stands behind.
8. **One key bound to two inputs makes `define` die, naming the key (75%).** The frame could not tell which input a
   keystroke means. Like the Ledger's "a list that holds one tag twice dies when the layer is built".

## Calls at 80% or more

- **One admission for all programs, `admissions(programs)`, not one per program (80%).** Every entry on `inbox/` must
  pass some check, and one tag with one key reads simpler in `AdmissionRefused` than one tag per program. A list
  holding two different programs of one name dies when the layer is built, naming the name.
- **The page mints the press's id, a WebCrypto UUID, before it sends (80%).** The id is the inbox entry id, which
  becomes the step's delivery id (2130 C1), and the page must know it to tell when a `shown` answers it. Minting it
  first also makes a resend after a dropped socket one entry (the Ledger keeps an id once). Same source and shape as
  2130's `mint` (C2), which moves to `internal/delivery.ts` so both use it.
- **Waiting presses and the latest refusal come from the page's own sent presses plus the output entries it hears,
  not from reading the inbox (80%).** The decision says only the page that sent a press shows it, and a page opening
  reads only the newest `shown` and never replays. The inbox holds every page's presses and names no page; reading it
  would need a page id in every entry. A page forgets its waiting presses when it closes, as the prototype's walkthrough
  says ("forgotten by the page, not by the ledger").
- **The refusal clears when this page sends again, or when a `shown` answers one of this page's presses (80%).** The
  prototype's `deliver` and `press`, walked through its eight cases.
- **`press` and `keys` exclude `Process.Timeout` and `Process.Down` at the type level (90%).** No page should send
  either; a program lists them only to hear its own timers and monitors.
- **`define` refuses a program that shows nothing (`Out` is `never`) at compile time (85%).** There is nothing to draw.
- **The output entries' schemas are this ticket's (`Shown`, `Refused`, `OutputEntry`); 3226 writes with them (85%).**
  3226 says "the entries decode with the view protocol's schemas", and its own line "an `ErrorReporter` appends a
  `refused` entry" is already overruled (3225's comment, PR 3243). Field names: `shown { answers, value }` and
  `refused { answers, error }`, with `answers` the word the package's internal `Labelled` already uses.
- **A new layer rule `kalfa-program-view` (90%).** The core rule `kalfa-program` imports nothing, and the admission's
  laws need `@kalfa/ledger/memory` and `ProcessLedger`. Its product files are held to type-only Ledger imports by V13.

## How others do it

- **Elm** (https://guide.elm-lang.org/architecture/, recalled, not fetched this session): `view : Model -> Html Msg`.
  The view can only produce the program's own `Msg`, which is what typing `press` to the program's inputs does. Elm's
  `view` gets the model whole; here it gets the program's outputs, since the state is on another machine.
- **Erlang/OTP**: a message to a registered name goes to that process's mailbox, whatever the sender; the receiver
  pattern-matches. Here the mailbox is the inbox stream, and the check moves to the door, the Ledger's admission,
  because a bad message would end the process as a defect (`internal/process.ts`, `handle`: `messages.save(...)
  .pipe(Effect.orDie)`), which OTP's selective receive would just leave in the mailbox.
- **Phoenix LiveView** (hexdocs, "Syncing changes and optimistic UIs", recalled): each client event carries a ref, the
  element keeps a `phx-click-loading` class until the server's reply acknowledges that ref. That is "waiting until a
  `shown` lists my press's id". LiveView's per-socket assigns are server-side; ours stay in the page's URL, as decided.
- **libfabrika's `next/packages/libfabrika/src/runtime/Window.ts`** (read): `WindowRegistration { data, View, keys,
  tile?, refused? }`, `WindowProps { data, press, hint?, refusal? }`, `defineWindow(program, registration)` returning
  the registration with `NoInfer<P>`. This plan keeps the `NoInfer` trick and the `hint` / `refused` shapes, drops the
  tile machine (decided), and types `keys` by input tag instead of `"<program>.<input>"` strings.
- **Effect RPC** (`effect/unstable/rpc`, recalled): an `RpcGroup` of schemas is shared by client and server, and
  handlers live only on the server. The view here takes the program value, steps and all; see Findings.
- **The Ledger's own admissions** (read: `kalfa/ledger/docs/reference/LedgerAdmission.md`, decision 1881, and
  Identity's `kalfa/identity/src/MembershipLedger.ts`, `Admission` and `admission`): a plain
  `Context.Service<Self, LedgerAdmission>()(key)` tag, a `Layer.sync`, a synchronous `admit` that reads through `tx` and
  answers a `Result`. Identity imports `Revision.make` from the Ledger at runtime; this entry may not, see "Underneath".

## The shape

### The view (sketch)

```ts
// kalfa/program/src/ViewDefine.ts
import { type Option, Schema } from "effect";

import type { Process } from "./Process.ts";
import type { Program, Supervised } from "./Program.ts";

type AnyShown =
  | Program<any, any, any, any, any, any, any>
  | Supervised<any, any, any, any, any, any, any>;

/** The messages a program reads. */
export type InputOf<P> =
  P extends Program<any, any, infer In, any, any, any, any>
    ? In
    : P extends Supervised<any, any, infer In, any, any, any, any>
      ? In
      : never;

/** What a program shows. */
export type OutputOf<P> =
  P extends Program<any, any, any, infer Out, any, any, any>
    ? Out
    : P extends Supervised<any, any, any, infer Out, any, any, any>
      ? Out
      : never;

/** What a page may press: the program's inputs but its own timers' and monitors' messages. */
export type Pressable<P> = Exclude<
  InputOf<P>,
  typeof Process.Timeout.Type | typeof Process.Down.Type
>;

/** The tags of the pressable inputs that carry no data: the only ones a key may name. */
export type Keyed<P> =
  Pressable<P> extends infer M
    ? M extends { readonly _tag: infer T extends string }
      ? [Exclude<keyof M, "_tag">] extends [never]
        ? T
        : never
      : never
    : never;

/** A press of this page that the program refused, and the words the view gives it. */
export interface Refusal<In> {
  readonly press: In;
  readonly error: string;
  readonly words: string;
}

/** What `render` is handed. */
export interface Props<P> {
  readonly data: OutputOf<P>;
  readonly press: (input: Pressable<P>) => void;
  /** The first key bound to an input, for a footer hint, or null. */
  readonly hint: (tag: Keyed<P>) => string | null;
  /** This page's presses that no `shown` or `refused` entry has answered yet, in the order sent. */
  readonly waiting: ReadonlyArray<Pressable<P>>;
  /** The latest refusal of one of this page's presses, until it sends again or a `shown` answers one of its presses. */
  readonly refusal: Option.Option<Refusal<Pressable<P>>>;
}

/** What an author writes. */
export interface ViewOptions<P, Node> {
  readonly render: (props: Props<P>) => Node;
  readonly keys?: { readonly [T in Keyed<P>]?: ReadonlyArray<string> };
  readonly refused?: (press: Pressable<P>, error: string) => string;
}

/** A defined view: the author's parts, and the program's outputs codec as `data`. */
export interface View<P, Node> extends ViewOptions<P, Node> {
  readonly program: P;
  readonly data: Schema.Codec<OutputOf<P>, Schema.Json>;
}

/** A view of `program`. A program that shows nothing does not compile; a key bound to two inputs dies, naming the key. */
export declare const define: <P extends AnyShown, Node>(
  program: [OutputOf<P>] extends [never] ? never : P,
  options: ViewOptions<NoInfer<P>, Node>,
) => View<P, Node>;

/** The input one keystroke presses, or none: a frame key or an unbound key. Built `{ _tag }`, decoded with the inputs codec. */
export declare const keyed: <P, Node>(
  view: View<P, Node>,
  key: string,
) => Option.Option<Pressable<P>>;

/** The props for one page, or none until the page has heard its first `shown`. */
export declare const props: <P, Node>(
  view: View<P, Node>,
  page: Page<Pressable<P>, OutputOf<P>>,
  press: (input: Pressable<P>) => void,
) => Option.Option<Props<P>>;
```

`Program<...>` and `Supervised<...>` already carry `In` and `Out` as type parameters, so the extractors need nothing
new from `Program.ts`. `define` reads the parts with `runnableOf(program).parts` (`internal/parts.ts`), so a supervised
program works too.

### The output entries (sketch)

```ts
// kalfa/program/src/ViewEntry.ts
import { Result, Schema } from "effect";

import { DeliveryId } from "./Step.ts";

/** A step's output, on the pane's output stream: the delivery ids it answers and the output's JSON form. Ledger `type`: "shown". */
export const Shown = Schema.TaggedStruct("shown", {
  answers: Schema.Array(DeliveryId),
  value: Schema.Json,
});

/** A step that failed with a typed error: the delivery id it answers and the error's tag. Ledger `type`: "refused". */
export const Refused = Schema.TaggedStruct("refused", {
  answers: DeliveryId,
  error: Schema.String,
});

export const OutputEntry = Schema.Union([Shown, Refused]);

/** An output entry as a page reads it: `value` decoded with the program's outputs codec. */
export type Heard<Out> =
  | { readonly _tag: "shown"; readonly answers: ReadonlyArray<DeliveryId>; readonly value: Out }
  | typeof Refused.Type;

/** Decodes an output entry's body for this view. Pure: a body that fits neither, or a value the outputs schema refuses, is a failure. */
export declare const decodeEntry: <P, Node>(
  view: View<P, Node>,
) => (body: unknown) => Result.Result<Heard<OutputOf<P>>, Schema.SchemaError>;
```

The entry's Ledger `type` is its `_tag`, and the body holds the `_tag` too, as `ProcessLedger` writes its facts
(`kalfa/program/src/ProcessLedger.ts`, `append`). 3226 writes them; this ticket only reads. `value` is encoded by
3226 with `Schema.toCodecJson(parts.outputs)`, the same codec `define` puts in `data`; an internal helper
`internal/view.ts`, `showCodec(parts)`, is the one place both read it from.

### The page (sketch)

```ts
// kalfa/program/src/ViewPage.ts
import { type Effect, Option, Schema } from "effect";

import type { DeliveryId } from "./Step.ts";

/** One press this page sent: the id it minted, which is the inbox entry id, and the input. */
export interface Press<In> {
  readonly id: DeliveryId;
  readonly input: In;
  /** The input's JSON form, the inbox entry's body. */
  readonly body: Schema.Json;
}

/** What one page knows of one pane. */
export interface Page<In, Out> {
  readonly data: Option.Option<Out>;
  readonly waiting: ReadonlyArray<Press<In>>;
  readonly refusal: Option.Option<{ readonly press: Press<In>; readonly error: string }>;
}

export declare const page: <In, Out>() => Page<In, Out>;

/** A new press: a WebCrypto UUID for its id, and its body in the inputs' JSON form. Needs nothing: WebCrypto is a reference. */
export declare const press: <P, Node>(
  view: View<P, Node>,
  input: Pressable<P>,
) => Effect.Effect<Press<Pressable<P>>>;

/** This page sent `press`: it waits, and the refusal clears. */
export declare const sent: <In, Out>(page: Page<In, Out>, press: Press<In>) => Page<In, Out>;

/** This page heard one output entry. */
export declare const heard: <In, Out>(page: Page<In, Out>, entry: Heard<Out>) => Page<In, Out>;
```

The rules of `heard`, the pure fold the laws hold:

| Entry                                          | `data`    | `waiting`                           | `refusal`                                                         |
| ---------------------------------------------- | --------- | ----------------------------------- | ----------------------------------------------------------------- |
| `shown`                                        | its value | minus every press whose id it lists | cleared if it lists one of this page's waiting presses, else kept |
| `refused`, naming a waiting press of this page | kept      | minus that press                    | that press and the error                                          |
| `refused`, naming any other id                 | kept      | kept                                | kept                                                              |

`sent` appends to `waiting` and clears `refusal`. Hearing one entry twice gives what hearing it once gave.

### The admission (sketch)

```ts
// kalfa/program/src/ViewAdmission.ts
import type { LedgerAdmission, Revision } from "@kalfa/ledger";
import { Brand, Context, Layer, Option, Result, Schema } from "effect";

import * as facts from "./internal/facts.ts";
import { runnableOf } from "./internal/parts.ts";
import { INBOX, PROCESSES } from "./internal/streams.ts";
import { Timeout } from "./internal/timers.ts";

/** Checks every entry on `inbox/<process name>` against the inputs of the program that name runs. Other streams pass. */
export class InboxAdmission extends Context.Service<
  InboxAdmission,
  LedgerAdmission.LedgerAdmission
>()("@kalfa/program/view/InboxAdmission") {}

/** A Revision with no runtime import of the Ledger: `Brand.nominal` builds the branded value from the type alone. */
const start = Brand.nominal<Revision>()(0);

/** The admission over `programs`, as `{ list, layer }`: what `LedgerObject`'s `admissions` takes. Two programs of one name die. */
export declare const admissions: (programs: ReadonlyArray<Program.Any>) => {
  readonly list: readonly [typeof InboxAdmission];
  readonly layer: Layer.Layer<InboxAdmission>;
};
```

`admit(entry, tx)`, in order, each a `Result`:

1. `entry.stream` does not start with `inbox/`: `Result.void`.
2. `name` is the rest of the stream name, whole. Read `processes/<name>` from `start` with `{ types: ["started"] }`;
   decode each with `Schema.toCodecJson(facts.Fact)`. No entry: fail `no program runs under <name>`. A body that does
   not decode: fail `the facts of <name> do not read`.
3. The newest `started`'s `program` is not among `programs`: fail `<program> is not among the view's programs`.
4. Decode `entry.body` with `Schema.toCodecJson(parts.input)` (a program with no inputs: refuse every body). Failure:
   fail `the message does not fit <program>'s inputs`. The reason names no body and no metadata.
5. The decoded value is a `Process.Timeout` (`Schema.is(Timeout)`): fail `a timeout comes only from the process's own
   timers`.
6. `Result.void`.

Nothing in it imports `@kalfa/ledger` at runtime: `LedgerAdmission` and `Revision` are type imports, the tag is
Effect's `Context.Service`, and the zero revision is `Brand.nominal<Revision>()(0)` (effect 4.2.0,
`Brand.d.ts`: `nominal<A extends Brand<any>>(): Constructor<A>`; the Ledger's `Revision` is
`Schema.Int.check(...).pipe(Schema.brand("@kalfa/ledger/Revision"))`, `kalfa/ledger/src/Entry.ts:17`). The builder
checks that this compiles; if it does not, the fallback is the brand line copied from `Entry.ts`, with V5 guarding it.

### Underneath

- `kalfa/program/src/internal/parts.ts`: `Parts` gains `readonly outputs: Schema.Top | undefined`, "the schema of what
  the program shows, kept so a page decodes it and the code that writes `shown` entries encodes it".
- `kalfa/program/src/Program.ts`, `outputs`: `(schema, output) => (self) => build({ ...partsOf(self), outputs: schema,
  output: ... })` (today `_schema` is dropped). `make` sets `outputs: undefined`.
- `kalfa/program/src/internal/streams.ts` (new): `PROCESSES = "processes/"` and `INBOX = "inbox/"`.
  `ProcessLedger.ts` imports `PROCESSES` instead of its own `PREFIX`; 2143 takes `INBOX` from here.
- `kalfa/program/src/internal/delivery.ts`: `mint` moves here from `internal/process.ts`, which imports it. Same lines.
- `kalfa/program/src/internal/view.ts` (new): `showCodec(parts)` and `inputCodec(parts)`, each
  `Schema.toCodecJson` of the kept schema, for the view and for 3226.
- `kalfa/program/package.json`: `"./view": "./src/view.ts"`.
- `layer-rules.json`: a rule `kalfa-program-view`, layer 2, paths `kalfa/program/src/view.ts` and
  `kalfa/program/src/View*.ts`, imports `kalfa-program`, `kalfa-program-ledger`, `kalfa-ledger`.
- File names: no `View.ts`, since `view.ts` (the entry) sits beside it and macOS's file system does not tell the two
  apart.
- P2 (`Package.test.ts`) bans the words "runner", "tea", "Machine", "Cmd", "Msg" and "dispatch" in every public source
  file, so the new files' comments say "the code that writes `shown` entries", never "runner".

## One value, traced

The board above, pane `board-1`, two pages A and B, both open on a `shown` that drew `{ columns: [...] }`.

1. A's person presses `r`. The frame asks `keyed(boardView, "r")`: the key row names `refresh`, so it builds
   `{ _tag: "refresh" }`, decodes it with the inputs codec, and gets `Some(Refresh)`. `"x"` (a frame key) would give
   `None` and the frame handles it.
2. `press(boardView, refresh)` mints `7f3a...` from WebCrypto and encodes the body `{ "_tag": "refresh" }`.
   `sent(pageA, p)`: `waiting = [p]`, `refusal = none`. `props(...)` now hands render `waiting: [refresh]`.
3. The frame sends an append of `inbox/board-1`, id `7f3a...`, body `{ "_tag": "refresh" }`. In the Ledger's object,
   `InboxAdmission.admit` sees the `inbox/` prefix, reads `processes/board-1`, finds `started { program: "board" }`,
   decodes the body with board's inputs codec: fits, not a timeout. The entry is placed.
4. A forged body `{ "_tag": "deleteAll" }` stops at step 4: `AdmissionRefused { admission:
   "@kalfa/program/view/InboxAdmission", reason: "the message does not fit board's inputs" }`, and the inbox's head
   does not move.
5. 2143's reader hands the entry in with `Program.deliver(message, { id: "7f3a..." })`; the step runs. 3226 writes
   `shown { answers: ["7f3a..."], value: {...} }` to the pane's output stream.
6. Both pages hear it. `decodeEntry(boardView)(body)` decodes `value` with the outputs codec. `heard(pageA, e)`:
   `data` = the new columns, `waiting = []`, `refusal` stays none. `heard(pageB, e)`: new `data`, and nothing else,
   since B never waited on `7f3a...`.
7. Had the step failed with `HostUnavailable`, 3226 writes `refused { answers: "7f3a...", error: "HostUnavailable" }`.
   `heard(pageA, e)`: `data` kept, `waiting = []`, `refusal = { press: p, error: "HostUnavailable" }`, and `props`
   gives `words: "GitHub didn't answer."` from the view's `refused`. `heard(pageB, e)` changes nothing.

## Generators

- **(a) inputs of a program:** a union of tagged structs, some with no fields, some with an `Int`, a `String` and a
  `DateTimeUtc` field, some with an optional field only; with and without `Process.Timeout` and `Process.Down` listed.
- **(b) inbox bodies, for a program of (a):** a fitting message in its JSON form; a tag the program lacks; a fitting
  tag with a field missing; with a field of the wrong type; with a `DateTimeUtc` field as a non-date string; `null`,
  a number, an array; a `timeout` body with a valid ref and point, for a program that lists `Process.Timeout`; a
  `down` body, for one that lists `Process.Down`.
- **(c) facts histories for a name:** none; one `started` of a listed program; `started` A, `exited`, `started` B
  (the name reused by another listed program); a `started` of a program not in the list; one `started` then an
  `exited` with no later start (ended, newest program still A); a stream with a body no fact reads, alone and between two good
  `started` facts.
- **(d) streams:** `inbox/<name>` for a name of (c), with `/` and `:` in the name; `inbox/` with an empty name;
  `journal/<name>`, `processes/<name>`, `inboxes/<name>`, `xinbox/<name>`, `inbox` (no slash).
- **(e) output entry bodies:** a `shown` whose value is a fitting output in its JSON form (with a `DateTimeUtc` field,
  so the JSON form differs from the value); a `shown` whose value fails the outputs schema; a `shown` with an `answers`
  item that is no delivery id; a `refused`; an unknown `_tag`; `null`.
- **(f) a page's life:** a sequence of `sent` (this page's presses) and `heard` (`shown` listing any subset of this
  page's waiting ids, other pages' ids and a `timer:<ref>` id; `refused` naming one of this page's waiting ids, an id
  this page already settled, or another page's id), with some entries heard twice, in any order the generator draws.
- **(g) key rows:** a view's keys over (a)'s no-field tags, each tag with zero to three keys; keystrokes that are
  bound, unbound, and the frame's own; a row where one key is bound to two tags.

## Laws

Each property draws at least 100 cases (`it.effect.prop`, as `Facts.test.ts` does). A type law is a `@ts-expect-error`
line in a `*.types.test.ts` file; its plant makes `tsc` report "unused directive".

| Id  | Kind                     | Statement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                |
| --- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1  | type                     | In `render`, `press` takes only the program's own inputs: a value of another program's input, or a plain object, does not compile; each of the program's pressable inputs does.                                                                                                                                                                                                                                                                                                                                                                                                           | type `Props.press` as `(input: InputOf<P> \| { _tag: string }) => void`.                                                                                                                                                                                                                                                                        |
| V2  | type                     | `keys` names only inputs with no fields: a tag with a field (`open`), with only an optional field, or no tag of the program does not compile; `refresh` does. `hint` takes the same tags.                                                                                                                                                                                                                                                                                                                                                                                                 | type `keys` as `Partial<Record<InputOf<P>["_tag"], ...>>`.                                                                                                                                                                                                                                                                                      |
| V3  | type                     | `press`, `keys`, `waiting` and `refused` never take `Process.Timeout` or `Process.Down`, for a program that lists both; a program's own input tagged `"down"` with other fields stays pressable.                                                                                                                                                                                                                                                                                                                                                                                          | drop the `Exclude` in `Pressable`; exclude by `_tag` instead of by type (red on the own-`"down"` line).                                                                                                                                                                                                                                         |
| V4  | type                     | `define` of a program with no `outputs` does not compile; `render`'s `data` is the program's output type; `refused` gets `(Pressable, string)`; `define` takes a supervised program.                                                                                                                                                                                                                                                                                                                                                                                                      | let `define` take `P` unchecked; type `data` as `unknown`.                                                                                                                                                                                                                                                                                      |
| V5  | type                     | `admissions([board])` fits `MemoryLedger.layer(defaults, a.list).pipe(Layer.provide(a.layer))` and is an `Admissions<List>` (`import type` from `@kalfa/ledger/cloudflare`, `LedgerObject.ts:241`, the type `LedgerObject`'s `admissions` option takes; if that type import does not resolve from this package, the memory line alone stands); `start` is the Ledger's `Revision` type.                                                                                                                                                                                                   | type `layer` as `Layer.Layer<never>`; type `start` as `number`.                                                                                                                                                                                                                                                                                 |
| V6  | test, property (e)       | For every output of the program, `decodeEntry(view)` of `{ _tag: "shown", answers, value: encode(outputs)(v) }` gives `v`; each other body of (e) gives a failure, and a `refused` gives itself. `view.data` is that same codec.                                                                                                                                                                                                                                                                                                                                                          | decode `value` with `Schema.Json` (the `DateTimeUtc` stays text); accept an `answers` item without the `DeliveryId` check; fill `data` with `Schema.Unknown`.                                                                                                                                                                                   |
| V7  | test, property (b)(c)(d) | On `MemoryLedger` with `admissions(programs)`, an append to a stream of (d), after a facts history of (c), with a body of (b), is placed exactly when the stream is not under `inbox/`, or every entry on the name's facts stream reads as a fact (fail closed: one that does not read refuses, even beside a good `started`) and the newest `started` names a listed program, the body decodes with its inputs codec, and it is no `timeout`. Every refusal is `AdmissionRefused` with the key `@kalfa/program/view/InboxAdmission`, and the stream's head after equals the head before. | answer `Result.void` always; decode with `Schema.Unknown`; pick the first listed program instead of the named one; take the oldest `started` (red on the reused name); check every stream (red on `journal/`); test the prefix without the slash (red on `inboxes/`); drop step 5 (red on the `timeout` body); let a name with no `started` in. |
| V8  | test, scenario           | With `ProcessLedger.layer({ place })` and `admissions([board])` over one `MemoryLedger`, a started child `board-1`: a fitting press to `inbox/board-1` is placed, a forged one is refused, and a press to `inbox/nobody` is refused.                                                                                                                                                                                                                                                                                                                                                      | read facts from `process/<name>` (the prefix the registry does not write); keep a second copy of the prefix in the view and change it. Scenario: one real registry run; generated inputs are V7's.                                                                                                                                              |
| V9  | test, scenario           | `admissions` of two different programs named alike dies when the layer is built, naming the name; the same program listed twice is fine.                                                                                                                                                                                                                                                                                                                                                                                                                                                  | let the last one win. Scenario: the build either dies or not.                                                                                                                                                                                                                                                                                   |
| V10 | test, property (f)       | After any life of (f): `waiting` is this page's sent presses, in send order, minus every one a heard `shown` listed or a heard `refused` named.                                                                                                                                                                                                                                                                                                                                                                                                                                           | a `shown` empties `waiting`; a `refused` removes nothing.                                                                                                                                                                                                                                                                                       |
| V11 | test, property (f)       | `refusal` is the newest heard `refused` that named a press then waiting on this page, unless this page sent again or a heard `shown` listed one of its waiting presses after it; a `refused` of another page's id never sets it.                                                                                                                                                                                                                                                                                                                                                          | set `refusal` on any `refused`; never clear it on `sent`; clear it on every `shown`.                                                                                                                                                                                                                                                            |
| V12 | test, property (f)       | `data` is the value of the newest heard `shown`, and none before the first; no `refused` changes it. Hearing any entry twice in a row gives the same page as hearing it once.                                                                                                                                                                                                                                                                                                                                                                                                             | a `refused` clears `data`; set `refusal` even when the named press is not waiting (red on the twice-heard `refused` after a new `sent`).                                                                                                                                                                                                        |
| V13 | test, scenario           | The view's product files (the `kalfa-program-view` rule's paths but tests) import only `effect`, `@kalfa/ledger` with `import type` only, and files of this package outside the ledger rule; none names `react`. The manifest maps `./view` to `./src/view.ts`, and the entry exports exactly `define`, `keyed`, `props`, `page`, `press`, `sent`, `heard`, `decodeEntry`, `Shown`, `Refused`, `OutputEntry`, `InboxAdmission` and `admissions`.                                                                                                                                          | import `Revision` from `@kalfa/ledger` as a value; import `ProcessLedger.ts`; import `react` in `ViewDefine.ts`; drop `admissions` from the entry. Scenario: the files at head, read as text, like L15.                                                                                                                                         |
| V14 | test, property (g)       | `keyed(view, k)` gives `Some` of the input `{ _tag: t }` exactly when the view's row for `t` holds `k`, decoded by the inputs codec; any other key gives none. `hint(t)` is the row's first key, or null. A row set where one key is bound to two tags makes `define` die, naming the key.                                                                                                                                                                                                                                                                                                | answer the first tag in declaration order for a doubled key instead of dying; give `{ _tag }` without decoding (red for a `TaggedClass` input, where the class instance differs).                                                                                                                                                               |
| V15 | test, property           | `press(view, input)` with `WebCrypto.layer` of known bytes gives the UUID made from those bytes as its id, and its body is the input's JSON form (a `DateTimeUtc` field as text).                                                                                                                                                                                                                                                                                                                                                                                                         | a module-wide counter shaped as a UUID; `crypto.randomUUID()` outside the reference; the body as the raw input.                                                                                                                                                                                                                                 |
| V16 | test, property (f)       | `props(view, page, press)` is none until `data` is some; then its `waiting` is the inputs of `page.waiting`, and its `refusal`'s `words` is the view's `refused(press, error)`, or `Refused: <error>` when the view gives none.                                                                                                                                                                                                                                                                                                                                                           | hand render the raw `Press` objects; use the default words even when the view gives `refused`.                                                                                                                                                                                                                                                  |
| P1  | test, scenario           | (changed) The manifest's exports also hold `./view`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | drop the `./view` export.                                                                                                                                                                                                                                                                                                                       |

No law here needs a host, Electron, a signal or workerd: the admission runs on `MemoryLedger`, which runs the same
`step 11` code as the Ledger object (`kalfa/ledger/docs/reference/LedgerAdmission.md`, "The list"), and
`kalfa/ledger/src/cloudflare/Class.test.ts` F1 already holds the object to the memory ledger with the same list. So no
`*.integration.test.ts` and no `gh workflow run scheduled.yaml` is needed for this ticket.

## Files

| File                                                                       | Change                                                                        | Product lines expected   |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------ |
| `kalfa/program/src/view.ts`                                                | new: the entry, flat re-exports with a module doc                             | 40                       |
| `kalfa/program/src/ViewDefine.ts`                                          | new: type extractors, `View`, `Props`, `define`, `keyed`, `props`             | 150                      |
| `kalfa/program/src/ViewEntry.ts`                                           | new: `Shown`, `Refused`, `OutputEntry`, `Heard`, `decodeEntry`                | 50                       |
| `kalfa/program/src/ViewPage.ts`                                            | new: `Press`, `Page`, `page`, `press`, `sent`, `heard`                        | 90                       |
| `kalfa/program/src/ViewAdmission.ts`                                       | new: `InboxAdmission`, `admissions`                                           | 80                       |
| `kalfa/program/src/internal/view.ts`                                       | new: `showCodec`, `inputCodec`                                                | 15                       |
| `kalfa/program/src/internal/streams.ts`                                    | new: `PROCESSES`, `INBOX`                                                     | 10                       |
| `kalfa/program/src/internal/parts.ts`                                      | `Parts.outputs`                                                               | 3                        |
| `kalfa/program/src/Program.ts`                                             | `outputs` keeps its schema; `make` sets none                                  | 3                        |
| `kalfa/program/src/ProcessLedger.ts`                                       | import `PROCESSES`                                                            | 2                        |
| `kalfa/program/src/internal/delivery.ts`, `internal/process.ts`            | `mint` moves                                                                  | 10                       |
| `kalfa/program/package.json`                                               | `./view` export                                                               | 1                        |
| `layer-rules.json`                                                         | `kalfa-program-view` rule                                                     | 10                       |
| `kalfa/program/src/View.types.test.ts`                                     | new: V1 to V5                                                                 | 0 (about 150 test lines) |
| `kalfa/program/src/ViewEntry.test.ts`                                      | new: V6                                                                       | 0 (60)                   |
| `kalfa/program/src/ViewAdmission.test.ts`, `ViewAdmission.test-support.ts` | new: V7 to V9, generators (b)(c)(d)                                           | 0 (220)                  |
| `kalfa/program/src/ViewPage.test.ts`, `ViewPage.test-support.ts`           | new: V10 to V12, V15, V16, generator (f)                                      | 0 (220)                  |
| `kalfa/program/src/ViewDefine.test.ts`                                     | new: V14                                                                      | 0 (70)                   |
| `kalfa/program/src/ViewPackage.test.ts`                                    | new: V13 (the view's file is in the view rule, so its text reads are its own) | 0 (80)                   |
| `kalfa/program/src/Package.test.ts`                                        | P1's export list gains `./view`                                               | 0 (1)                    |
| `kalfa/program/README.md`                                                  | a "Views" section: define, keys, press, the page's fold, the admission        | 70 prose                 |
| `kalfa/program/GLOSSARY.md`                                                | the words below                                                               | 35 prose                 |
| `.changeset/kalfa-program-view.md`                                         | minor: the view entry                                                         | 4 prose                  |

About 465 product lines, 880 test lines.

## Size

1. **The program keeps its outputs schema, and `define`.** `Parts.outputs`, `Program.outputs`, `internal/view.ts`,
   `ViewDefine.ts`, `ViewEntry.ts`, the entry with what exists so far, the manifest export, P1. Laws V1 to V4, V6,
   V14. About 2 agent hours.
2. **The page.** `mint` moves, `ViewPage.ts`, `props`. Laws V10 to V12, V15, V16. About 2 agent hours.
3. **The admission.** `internal/streams.ts`, `ProcessLedger.ts`'s import, `ViewAdmission.ts`, the layer rule. Laws V5,
   V7 to V9. About 2 agent hours.
4. **The guard and the words.** V13, README, glossary, changeset. About 1 agent hour.

Each slice lands whole and leaves `turbo run test typecheck --filter=@kalfa/program` green.

## New words, for `kalfa/program/GLOSSARY.md`

- **View**: what a page draws from one process's outputs, and the inputs it may send back, defined once per program
  with `define`. It holds no state of its own: one person's selection or scroll is the page's, never the program's.
  _Avoid_: Window, widget, component, tile.
- **Page**: one person's open copy of a pane's view. It draws the newest `shown` entry and keeps its own presses.
  _Avoid_: Client, session, tab, viewer.
- **Press**: one of the program's inputs, sent from a page and appended to the process's inbox under an id the page
  made. _Avoid_: Action, command, event, click, dispatch.
- **Waiting press**: a press of this page that no `shown` or `refused` entry has answered yet. _Avoid_: Pending,
  in flight, optimistic.
- **Shown entry**: one output of a process on its output stream, listing the delivery ids it answers. _Avoid_: Render,
  frame, update, snapshot.
- **Refused entry**: a step that failed with a typed error, on the same output stream, naming the press and the error's
  tag. _Avoid_: Error entry, rejection, failure.
- **Refusal**: a refused entry for one of this page's presses, as the page shows it. _Avoid_: Error message, notice.
- **Inbox admission**: the Ledger admission that checks each inbox append against the inputs of the program its
  process runs. _Avoid_: Gateway, validator, door, guard.
- **Key row**: the keys a view binds to one of its inputs that carry no data. _Avoid_: Shortcut, binding, hotkey.

The glossary's **Output** keeps "_Avoid_: View, render": an output is what a process shows; a view is what a page draws
from it.

## What later tickets need from this one

- **3226 (shown and refused entries):** write `type: "shown"` / `"refused"` with bodies that `ViewEntry.Shown` /
  `Refused` encode; encode `value` with `internal/view.ts`'s `showCodec(parts)`; `answers` on `shown` is a list (one id
  per step today, from `Labelled`'s `answers`), on `refused` one id; `error` is the typed error's `_tag` (its rule for
  an error with no `_tag` is 3226's). Its body's line "an `ErrorReporter` appends a `refused` entry" is stale: refusals
  come from `Labelled`'s `refused`, per PR 3243. `labelled` takes no-args programs only (`internal/process.ts`), which
  3226 or 2146 widens. The output stream's name (`outputs/<process name>` in the prototype) is 3226's; put it in
  `internal/streams.ts` beside `INBOX`.
- **3216 (docs):** the names in V13's list are the reference surface; the how-to "define a view for it" walks the
  board above: `define`, `keys`, `refused`, the frame's loop (`keyed`, `press`, `sent`, append, `decodeEntry`,
  `heard`, `props`), and `admissions` in `LedgerObject`. The explanation page carries the decision's "each person's view
  is their own".
- **2143 (inbox on the ledger):** take `INBOX` from `internal/streams.ts`; the admission expects the entry body to be
  the message's JSON form under the inputs codec (doubt 5). `Process.send`'s appends pass through the same admission,
  so a send of a message that does not fit its target is refused by the Ledger as well as by the types.
- **2142 (takeover):** nothing; this plan touches no journal save.

## Records

The lane's calls and doubts above go in the PR body, so a no undoes one. The glossary words land in
`kalfa/program/GLOSSARY.md`. No decision file: the protocol was decided in 3190's answer.

## Findings

1. **A forged `down` passes the inbox admission.** A program that monitors lists `Process.Down`, so a page can append
   `{ _tag: "down", ref, process, reason: { _tag: "noproc" } }` to its inbox, and the step takes it as a real monitor
   firing. Proof: `internal/schemas.ts:131` puts `Down` in the inputs a watcher lists; nothing on an inbox entry says
   who wrote it until Identity's stamp reaches it. Whoever adds "who wrote this" to the inbox (2143 with 2084) can
   refuse a `down` that no registry wrote.
2. **A view pulls its program's step code into the page.** `define(program, ...)` takes the program value, so the
   page's bundle imports the module that builds it, with its steps' imports (the board's `@kalfa/codehost` reads, in
   3177's sketch). Effect RPC splits a shared `RpcGroup` of schemas from server-only handlers. A later ticket could let
   `define` take a program's schemas alone.
3. **A page that stays open across a dropped socket can wait forever.** Opening reads only the newest `shown` (3190,
   item 1). A page that reconnects and reads only the newest `shown` misses any `shown` or `refused` between its last
   one and that, so a press answered in the gap stays waiting. The push (3184) should resume from the last revision
   the page heard, and read the newest only on a first open.
4. **3226's body is behind PR 3243.** It still says an `ErrorReporter` appends `refused`; 3225's comment and
   `internal/process.ts`'s `Refused` say otherwise.

## What this plan cannot tell us

Nothing was compiled or run. `Brand.nominal<Revision>()` is read from `effect`'s 4.2.0 declarations, not tried. The
LiveView and Elm references are recalled, not fetched. How 2143 shapes an inbox entry is a guess (doubt 5), and how fast
a press feels still waits on the Waker (2089).

## Unresolved questions

- `data` from the program, not the author? (70%, yes)
- Name's program from newest `started` fact? (75%, yes)
- Import guard: test like L15, not oxlint? (65%, test)
- Admission: let `down` in, refuse `timeout`? (60%, yes)
- Inbox body = message JSON, `type` ignored? (70%, yes)
- `render` data never missing? (75%, yes)
- `refused` error as plain string? (75%, yes)
- Key bound twice: `define` dies? (75%, yes)
