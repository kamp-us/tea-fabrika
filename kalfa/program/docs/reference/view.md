# The view entry point

How a page draws one process's outputs and sends its inputs back, and the Ledger admission that checks every inbox
append.

```ts
import * as ProgramView from "@kalfa/program/view";
```

The entry point names no drawing library, and imports the Ledger only as types, so a page can import it.

| Group          | Names                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| A view         | `define`, `keyed`, `props`, and the types `View`, `ViewOptions`, `Props`, `Refusal`, `InputOf`, `OutputOf`, `Pressable`, `Keyed` |
| A page         | `page`, `press`, `sent`, `heard`, and the types `Page`, `Press`                                                                  |
| Output entries | `Shown`, `Refused`, `OutputEntry`, `decodeEntry`, and the type `Heard`                                                           |
| The stream     | `outputStream`                                                                                                                   |
| The admission  | `admissions`, `InboxAdmission`, `LiveNameAdmission`, `WriterAdmission`                                                           |

## `define`

```ts
ProgramView.define(program, { render, keys?, refused? }): View<P, Node>
```

| Option    | Type                                            | What it is                                                                           |
| --------- | ----------------------------------------------- | ------------------------------------------------------------------------------------ |
| `render`  | `(props: Props<P>) => Node`                     | Draws the page. `Node` is whatever the page's library draws.                         |
| `keys`    | `{ [tag in Keyed<P>]?: ReadonlyArray<string> }` | The keys of each input that carries no data.                                         |
| `refused` | `(press, error: string) => string`              | The words for a refusal of one of this page's presses. Left out: `Refused: <error>`. |

- It takes a program or a supervised one. A program that shows nothing does not compile; sent past the types, it throws
  `program <program> shows nothing, so it has no view`.
- A key bound to two inputs makes `define` throw `the key "<key>" is bound to both <tag> and <tag>`.
- The view holds `program`, the author's parts, and `data`: the program's own outputs codec, to and from JSON.

## Types of a view

| Type                   | What it is                                                                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `InputOf<P>`           | The messages a program reads.                                                                                                                  |
| `OutputOf<P>`          | What a program shows.                                                                                                                          |
| `Pressable<P>`         | `InputOf<P>` without `Process.Timeout` and `Process.Down`, taken out by type. An input of the program's own that shares a tag with them stays. |
| `Keyed<P>`             | The tags of the pressable inputs that carry no data, a class's input with no fields among them: the only ones a key may name.                  |
| `ViewOptions<P, Node>` | `{ render, keys?, refused? }`.                                                                                                                 |
| `View<P, Node>`        | `ViewOptions` with `program` and `data: Schema.Codec<OutputOf<P>, Json>`.                                                                      |
| `Refusal<In>`          | `{ press, error, words }`: a press the program refused, its error's tag, and the words the view gives it.                                      |
| `Props<P>`             | What `render` is handed. See below.                                                                                                            |

### `Props`

| Field     | Type                                | What it is                                                                                     |
| --------- | ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `data`    | `OutputOf<P>`                       | The newest output the page heard. Never missing: a page draws nothing until its first `shown`. |
| `press`   | `(input: Pressable<P>) => void`     | The page's own send, handed to `props`.                                                        |
| `hint`    | `(tag: Keyed<P>) => string \| null` | The first key bound to an input, for a footer hint, or null.                                   |
| `waiting` | `ReadonlyArray<Pressable<P>>`       | This page's presses no entry has answered yet, in the order sent.                              |
| `refusal` | `Option<Refusal<Pressable<P>>>`     | The latest refusal of one of this page's presses.                                              |

## `keyed` and `props`

| Call                       | Type                   | What it gives                                                                                                                                                                                    |
| -------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `keyed(view, key)`         | `Option<Pressable<P>>` | The input one keystroke presses, built as `{ _tag }` and decoded with the inputs codec, so a class's input is that class's value. None for a key no row holds, which the frame keeps for itself. |
| `props(view, page, press)` | `Option<Props<P>>`     | What `render` is handed, or none until the page has heard its first `shown`.                                                                                                                     |

## A page

| Call                 | Type                          | What it does                                                                                                                            |
| -------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `page()`             | `Page<In, Out>`               | A page that has heard nothing and sent nothing.                                                                                         |
| `press(view, input)` | `Effect<Press<Pressable<P>>>` | A new press: a random UUID for its id, from Effect's `WebCrypto` reference, so it needs nothing, and its body in the inputs' JSON form. |
| `sent(page, press)`  | `Page<In, Out>`               | The page sent `press`: it waits, and the refusal clears.                                                                                |
| `heard(page, entry)` | `Page<In, Out>`               | The page heard one output entry.                                                                                                        |

- `Press<In>` is `{ id, input, body }`. `id` is a `DeliveryId`: the inbox entry id and the step's delivery id. `body` is
  the input's JSON form, the inbox entry's body.
- `Page<In, Out>` is `{ data, waiting, refusal }`: the newest `shown` value or none, the presses no entry answered, and
  the latest refusal of one of them.
- `press` on a program with no inputs dies: `the program reads no input, so a page presses nothing`.

### The fold

- A `shown` sets `data` and answers every waiting press it lists. When it answers one, the refusal clears.
- A `refused` that names a waiting press of this page answers it and becomes the refusal. Any other changes nothing.
- Sending again clears the refusal.
- Hearing one entry twice gives what hearing it once gave.
- A page reads no inbox. Only the page that sent a press shows it waiting, and it forgets its waiting presses when it
  closes.

## Output entries

The entries of a pane's output stream. The entry's Ledger `type` is its `_tag`, and the body holds the `_tag` too.

| Schema        | Body                                                                                                                                 |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `Shown`       | `shown { answers: DeliveryId[], value: Json }`: one output, the delivery ids it answers, and the value's JSON form.                  |
| `Refused`     | `refused { answers: DeliveryId, error: string }`: a step that failed with a typed error, the one id it answers, and the error's tag. |
| `OutputEntry` | `Shown \| Refused`                                                                                                                   |

`decodeEntry(view)(body)` gives `Result<Heard<OutputOf<P>>, SchemaError>`. It is pure. A body that fits neither entry,
or a value the outputs schema refuses, is a failure. `Heard<Out>` is a `Refused`, or a `shown` whose `value` is decoded
to the program's own type.

`outputStream(name)` is the stream that holds them, `outputs/<process name>`. The
[Cloudflare runner](./cloudflare.md#a-wake) writes them, one per step, timers' steps included, with one exception below:

- A step that ended well is a `shown` under the id `end:<delivery id>`, its value encoded with the same codec as the
  view's `data`.
- A step that failed typed is a `refused` under the same id, `end:<delivery id>`. Its `error` is the first typed failure's `_tag`
  when that is a string, else an `Error`'s `name`, else the value's `typeof`. The failure still goes to Effect's
  `ErrorReporter` once.
- A program with no outputs gets no entries, not even `refused`.
- A step whose end never reached the stream, because the Ledger failed or the wake was cut, is caught up by the next
  wake: one `shown` of the process's outputs as they stand, listing every press it answers, under `end:<the last press it
  answers>`. A `refused` the Ledger never kept is answered by that `shown`. A `refused` the Ledger kept, whose answer was
  lost, stays: a step has one id, so the `shown` under it is refused as `IdReused`, and the step keeps its one entry, the
  `refused`. A timer's step whose end was lost is not caught up: no page waits on a timer, and the next
  step's `shown` holds what it did.
- No entry is written after a start's init: a page draws nothing until the first step ends.
- Processes on `ProcessLedger.layer` write no output entries.

## The inbox admission

| Name                   | Type                                                                       | What it is                                                                       |
| ---------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `admissions(programs)` | `{ list: readonly [typeof InboxAdmission], layer: Layer<InboxAdmission> }` | The admission over every program the app runs, as a Ledger's admissions take it. |
| `InboxAdmission`       | `Context.Service` keyed `@kalfa/program/view/InboxAdmission`               | A `LedgerAdmission` that checks every append to `inbox/<process name>`.          |

- Every other stream passes.
- **Entry ids starting with `timer:` are refused.** An inbox entry keeps its id on delivery. The process reserves
  `timer:<ref>` for its own timers.
- **The name's program** is the newest `started` fact on `processes/<process name>`. A name with none is refused, and so
  is a program the list does not hold. Liveness is not checked: a name that ended keeps its newest program.
- **The body** must decode with that program's inputs codec, the JSON form the journal saves messages in. A program
  with no inputs refuses every body.
- **A `timeout` body is refused:** timers fire from the process's own saved timers, never through an inbox. A `down` body
  passes if the program accepts it.
- **A refusal** is the Ledger's `AdmissionRefused` keyed `@kalfa/program/view/InboxAdmission`, and the inbox does not
  move. Its reason names no body.
- **Two different programs of one name** in the list die when the layer is built:
  `two different programs are named <name>`. One program listed twice, or beside its supervised self, is one.

## Checking writers

`admissions(programs, { writer })` supplies three admissions in order.

1. `WriterAdmission` asks the app about every stream outside `inbox/`.
2. `LiveNameAdmission` is the same tag as `InboxLedger.LiveNameAdmission`. It requires a live name or an owed restart.
3. `InboxAdmission` checks the inputs as above, then asks the app about the inbox entry. A writer refusal here names
   `InboxAdmission`.

`writer(entry, down)` takes the Ledger's checked `LedgerAdmission.Incoming` and a boolean. Only an inbox message that
decodes as `Process.Down` sets the boolean. The app answers synchronously with `Result.void` or `Result.fail(reason)`.
The one-argument form leaves writers open.

Both inbox checks remember committed facts per Ledger and name. They read only new facts after the first walk.
Earlier writes in a transaction count for the decision. Only committed history carries over to later transactions.
