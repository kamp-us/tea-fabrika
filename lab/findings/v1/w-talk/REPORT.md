# How one program uses another, on candidate 2

## The answer

**What an author writes.** One call that names the other program's contract and says what to do with each answer,
then one typed line per ask:

```ts
const notebook =
  yield *
  Peer.make("notebook", Notes, {
    save: (note) => State.update(saved, (all) => [...all, note.id]),
    find: (ids, { word }) => State.update(found, (all) => ({ ...all, [word]: ids })),
  });
// inside a step
yield * notebook.save({ text });
```

`Peer.ts` is 68 lines and builds this from the contract's two `RpcGroup`s. The payload and the answer are typed from
the contract. A wrong field does not compile. Brief (64 lines) and Watch (49 lines) use the notebook this way and call
no code of Notes. 15 tests pass, 3 runs in a row. `tsc` is clean.

**What the API cannot say.** Eight things, each shown by a test or by the code:

1. **"I use a notebook."** `Program.make` has no word for another program. The need is a host service (`Wire`), so
   nothing checks that the host wired Brief to something that meets the contract, or wired it at all.
2. **The id of the inner message.** It must be the asker's own request id. Today the host's wire picks it, and a wire
   that picks a new one saves twice after a kill.
3. **Which events a late listener wants.** `since: "now" | "first"` is on the kernel's `Connection`, set by the host.
   Brief's contract cannot say "I need all of them".
4. **Who said an event.** `saved` carries `{ id }`. Two notebooks give Brief `1` and `1`.
5. **That a loop is wrong.** Nothing stops Notes, Brief, Notes. An author's guard works only while the answer to a
   save comes before its event. An answer 100 ms late brings the loop back.
6. **That an event was dropped.** A handler that dies on an event is refused on the record, the next event goes on,
   and the dropped one never comes again. Brief's state is short by one and no output says so.
7. **A take back across programs.** The contract names no input that takes `save` back. `archive` happens to do it for
   Notes. The notebook's own `undo` would be wrong: it takes back the last step, whoever asked for it.
8. **The contract alone.** `pages.ts` holds contract and code in one file, so importing the contract loads the code.

**What Kalfa must own.**

- The message id of an ask: the request id of the asker's command, never the wire's choice.
- The wire itself: a process should be reached by id. Today a `Connection` holds a process object. After the receiver
  reopens, nothing arrives and it warns `Unavailable` once a second until the host connects again under the same name.
- The source of an event, added on delivery (the connection knows it), so two notebooks can be told apart.
- "How far I have read": it is already the connection's (`connections/<receiver>/<name>` in the ledger), not Brief's.
  That is right, and it should stay out of the author's state.
- A place in the contract for "this input takes that one back", so a library can offer a take back across programs.

## Brief's page in full

```ts
/**
 * Brief on candidate 2. It uses "a notebook" through the contract alone: `Notes` here is the declaration, and no line
 * of this page calls the notebook's code. The host gives the wire.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../candidate2/kalfa.ts";
import { Notes } from "../candidate2/pages.ts";
import * as Peer from "./Peer.ts";

const Ids = Schema.Array(Schema.Number);
export const Brief = Program.make("brief", {
  inputs: RpcGroup.make(
    Rpc.make("note", { payload: { text: Schema.String } }),
    Rpc.make("look", { payload: { word: Schema.String } }),
    Rpc.make("retract", { payload: { id: Schema.Int } }),
    // The notebook's `saved` event, as it is.
    Rpc.make("heard", { payload: { id: Schema.Int } }),
  ),
  outputs: {
    saved: Ids,
    heard: Ids,
    found: Schema.Record(Schema.String, Ids),
  },
});

export const briefLayer = (
  how: { readonly answers?: "always" | "others"; readonly chokes?: number } = {},
) =>
  Brief.toLayer(
    Effect.gen(function* () {
      const saved = yield* State.make("saved", { schema: Ids, defaultValue: () => [] });
      const heard = yield* State.make("heard", { schema: Ids, defaultValue: () => [] });
      const found = yield* State.make("found", {
        schema: Schema.Record(Schema.String, Ids),
        defaultValue: () => ({}),
      });
      // The whole of "use another program": one call, and what to do with each answer.
      const notebook = yield* Peer.make("notebook", Notes, {
        save: (note) => State.update(saved, (all) => [...all, note.id]),
        archive: (note) => State.update(saved, (all) => all.filter((id) => id !== note.id)),
        find: (ids, { word }) => State.update(found, (all) => ({ ...all, [word]: ids })),
      });
      return {
        outputs: { saved: State.get(saved), heard: State.get(heard), found: State.get(found) },
        reads: {},
        inputs: {
          note: ({ text }) => notebook.save({ text }),
          look: ({ word }) => notebook.find({ word }),
          retract: ({ id }) => notebook.archive({ id }),
          heard: Effect.fnUntraced(function* ({ id }) {
            if (id === how.chokes)
              return yield* Effect.die(new Error("brief: a bug in the handler"));
            yield* State.update(heard, (all) => [...all, id]);
            if (how.answers === undefined) return;
            // The author's guard against a loop: do not answer a note that is Brief's own.
            if (how.answers === "others" && (yield* State.get(saved)).includes(id)) return;
            yield* notebook.save({ text: `seen ${id}` });
          }),
        },
      };
    }),
  );
```

The host's side is the wire, about 8 lines (`talk.test.ts`, `wire`): given a peer's name, a tag, a payload and an id,
send the input under that id, or run the read. It can be upstream's `RpcClient` from `../w-rpc/client.ts` with the id
in the `kalfa-message-id` header. One test does that.

## The experiments

All tests are in `talk.test.ts`. Run from `lab/`: `npx vitest run findings/v1/w-talk/`.

| #   | Question                       | What happened                                                                                                                                                      | Smallest counterexample                                                                                            |
| --- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| 1   | Ask an input from a step       | It is a `Command`. With the request id as the message id, a kill of Brief between ask and answer saves one note. The same with upstream's `RpcClient` as the wire. | A wire that names the message anew on each run: one `note`, one kill, two notes. Brief knows of one.               |
| 1   | Ask a read from a step         | The answer comes back as a step of Brief and is kept in Brief's record. After a reopen Brief still shows the old answer. The read left no message in the notebook. | None found. But see "cannot tell" on what the answer is an answer as of.                                           |
| 1   | Lines to ask                   | One line per ask, plus one line per answer handler.                                                                                                                | The answer is handled far from the ask. Only the payload carries over from one to the other.                       |
| 2   | Late listener, after ten notes | None by default, all ten with `since: "first"`. The host says which.                                                                                               | The API of candidate 2 has no word for it.                                                                         |
| 2   | Once across kills              | Each event once across a kill of Brief, of Notes, and of both.                                                                                                     | After a reopen of Brief nothing comes until the host connects again: the connection holds the dead process object. |
| 2   | A handler that dies            | Refused on Brief's record. The stream goes on. Brief heard 1 and 3.                                                                                                | Event 2 is lost to Brief's state for good, and silently.                                                           |
| 2   | Where the place is kept        | In `connections/brief/feed`, owned by the connection.                                                                                                              | None.                                                                                                              |
| 3   | A second implementation        | Notes was replaced by `w-replace/notes2.ts` (state migrated) under a running Brief. The next ask and the next event worked, ids went on.                           | The host had to make the connection again from the new process object.                                             |
| 3   | Two notebooks, same local ids  | Brief heard `[1, 1]`.                                                                                                                                              | Two saves, one in each notebook. Nothing in the event says where it came from.                                     |
| 4   | A loop                         | Nothing stops it: one outside save and the notebook grows by itself.                                                                                               | Brief answers each `saved` with a `save`.                                                                          |
| 4   | The author's guard             | "Do not answer my own notes" held with a fast wire.                                                                                                                | An answer 100 ms late: the event comes first, the guard misses, the loop is back.                                  |
| 5   | Take back                      | A second ask, `archive`, under the caller's message id. Sent twice, it ran once. The note left both sides.                                                         | Works only because Notes has `archive`. The contract does not say that it takes `save` back.                       |
| 6   | Watch, a late scan             | Watch was killed while the scan was out, and the notebook was replaced. The scan ran twice. The note was saved once, in the new notebook.                          | None found: the ask is made in the answer's step, and the wire finds the notebook when it runs.                    |

## The smallest fixes, as sketches

- **The id rule.** `Peer` already passes the command's request id. Make it the only way: the wire should not see a
  choice. In `Peer.ts` that is the `run` line.
- **The source.** The connection puts `from.id` beside the payload when it accepts an event into the receiver's inbox.
  The receiver's input then gets `{ from, event }`. This is a kernel change and was not built here.
- **The take back.** In the contract: `Rpc.make("save", ...)` gets an annotation that names its opposite (`archive`)
  and how to make its payload from the answer (`note => ({ id: note.id })`). `Peer` can then keep, for each ask it
  made, the opposite ask, and an Undo library can run it in place of `Blocked, asked`. Tested here by hand only.

## What this cannot tell us

- **Undo on Brief itself was not run.** `Blocked, asked` is taken from `../test/candidate2.test.ts` (on Jobs). No test
  here puts the Undo library on Brief and then offers the take back in its place.
- **Order of two listeners was not run.** Each listener is a process with its own inbox, so there is no order between
  them to fix. That is reasoning, not a test.
- **Typed failures do not pass.** `Peer` turns a failure of the other program (`Missing`) into a defect, so the
  command is tried again and then stuck. An `onFailure` per ask is needed and was not built.
- **A read is not tied to a place.** The answer is "as of when the wire ran". Brief's record keeps it, but nothing
  says which step of the notebook it saw, so an answer and a later event cannot be put in order.
- **The loop guard race was shown with a made delay**, not seen in the wild. With a fast wire it held 4 times of 4.
- **Two notebooks were tested for events only.** Asks to two notebooks are two `Peer.make` calls with two names. That
  was not run.
- **The swap kept the process id and the ledger.** A notebook under another id, or on another machine, was not tried.
- **One machine, one ledger file, short tests.** No load, no real network, no clock skew.
- Brief here is not the product's Brief. It is the smallest page that asks, listens and takes back.
