# Who sent this message?

**The sender belongs in the saved message, next to the id, and the host puts it there. Kalfa must own that one
field. Upstream Effect carries it to the code (a `Context.Reference`, given per step), and upstream's
`RpcMiddleware` checks it. The product already works this way: `kalfa/identity/README.md`, "Who sent a program
input", reads the sender from the step's saved stamp and ignores claims in the body.**

Tried on candidate 2 with no kernel line changed: 60 lines of wiring (`kalfa.ts`) wrap each input's saved payload
as `{ from, body }`. The Room page lost `who` in four payloads, the hand-written `unsay`, the `NothingSaid` failure
and the payload cast. Undo now stands under the member check, and a held Undo button works only for its maker.
6 new tests pass (5 in `test/room.test.ts`, 1 in `test/kill.test.ts`), with the 26 older ones of candidate 2 and its
author (32 of 32). A copy killed in the middle of a step runs the step again after a reopen and sees the same sender. `tsc -p findings/v1` is clean.

## The designs

| Where the sender rides                                 | Can the caller's code forge it?                                                                                        | Saved?                                                                                                                                                                                                  | Does a fold or Undo see it?                                                                                           | What the contract says                                                                             | Lines of ours                                                                        |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| (a) In every payload (today, the control)              | Yes. `w-author-c2/test/room.test.ts`, "WHAT THE API CANNOT SAY", still passes: a non-member says as ada                | Yes, as a typed claim                                                                                                                                                                                   | Only if every author copies it into state by hand                                                                     | `who` in each of four payloads                                                                     | 0, and each page pays                                                                |
| (b) Rpc header, and an `RpcMiddleware` with `provides` | No, if the host sets the header                                                                                        | **No.** The kernel saves `{ input, payload }`. A header is not in it, and the wiring gives a check `headers: {}` (`findings/author/kalfa.ts`). A message that waits across a reopen has lost its sender | No                                                                                                                    | A `Caller` service in the handler's needs                                                          | Not built. Read, not run                                                             |
| (c) A field of the saved message, given to the step    | No. The door takes a body and an id only (`host.ts`). A `who`, `by` or `from` typed into the body is not read (test 1) | **Yes.** `"from":"ada"` is in the record, a reopen answers the same id the same way, and the same id from another sender is "another content", not ada's answer (test 3)                                | Yes, once the author writes it to a state. `makers` is in Undo's scope, so an undo takes the maker back with the edit | Nothing per input. The check is declared with upstream `.middleware(Member)`, on Undo's inputs too | 60 wiring, 0 kernel here. In the kernel proper: `send(input, payload, { id, from })` |

(b) and (c) can be joined: a transport reads a header, the host turns it into `from`. The header is how the name
travels to the host. It cannot be where the name is kept.

## Who vouches for it

The host. It opens the process and owns the transport, so it is the only code that can know who is on the other
end. `host.ts` shows the seam in 8 lines: `door(from)` gives a caller `ask(tag, body, id)`, and stamps every
message. The program declares that it needs a sender by putting a check on an input. Code that holds the raw
process handle can stamp anything: the process trusts its host, and that is the whole trust line.

A message with no sender (a start step, an answer of outside work, a timer, a message nobody stamped) reads
`Sender` as `undefined`. The Room reads that as "nobody", who is never a member, so it is refused with a typed
`NotMember` (test 2). A raw message with no envelope does not fit the input's schema and is not run as a say.
Not run: a timer's or an outside answer's step. They do not pass through an input here, so they get the default.
The product is stricter and richer: a missing stamp fails with `NoSender`, and the stamp is a list, since a
connection adds its author after the event's senders. The lab's single name is the smallest case of that list.

## Undo of your own

It took one saved state and three lines, with no change to the Undo library. `makers` holds who made each edit,
newest last. `undo` answers `blocked` unless the caller made the newest edit (test 4). Putting `makers` in Undo's
scope was forced: a step that writes a state outside the scope is `Blocked: shared`. It is also right: undo and
redo then move the maker with the edit, with no code.

"Take back my last edit and skip others'" does break newest-only. Smallest counterexample: ada says "one", bo says
"two". The state is one list, and bo's edit was made on top of ada's. Undo by whole state cannot remove ada's and
keep bo's: the library refuses it as `changed` (the author's test) and here ada gets `blocked` (test 5). So "your
own" means "the newest edit, if it is yours". Skipping needs Undo by key, which the author's report already asks
for. I did not copy and change `Scoped.ts`: there was no need for the first half and no time for the second.

## The new Room page, in full

```ts
/** The chat room of `../w-author-c2/Room.ts`, with the sender in the step. No payload names who speaks. */
import { Context, Effect, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";

import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import * as Fold from "../candidate2/Fold.ts";
import * as UndoContract from "../candidate2/UndoContract.ts";
import { Program, Sender, State } from "./kalfa.ts";

// ---- the contract ----
const Message = Schema.Struct({ id: Schema.Int, by: Schema.String, text: Schema.String });
export class NotMember extends Schema.TaggedError<NotMember>()("NotMember", {
  who: Schema.String,
}) {}
/** Only a member may use an input under this. The sender is whoever the host says. */
export class Member extends RpcMiddleware.Service<Member>()("Member", { error: NotMember }) {}
export const Room = Program.make("room", {
  inputs: RpcGroup.make(Rpc.make("say", { payload: { text: Schema.String }, success: Message }))
    // Undo stands under the member check, and its contract is unchanged.
    .merge(UndoContract.inputs)
    .middleware(Member)
    .merge(
      RpcGroup.make(
        Rpc.make("join", { payload: {}, success: Schema.Array(Schema.String) }),
        Rpc.make("leave", { payload: {}, success: Schema.Array(Schema.String) }),
      ),
    ),
  reads: RpcGroup.make(
    Rpc.make("last", { payload: { n: Schema.Int }, success: Schema.Array(Message) }),
    Rpc.make("search", { payload: { word: Schema.String }, success: Schema.Array(Schema.Int) }),
  ),
  events: { said: Schema.Struct({ id: Schema.Int, by: Schema.String }) },
  outputs: { members: Schema.Array(Schema.String), ...UndoContract.outputs },
});

// ---- the code ----
const Index = Schema.Record(Schema.String, Schema.Array(Schema.Int));
type Message = typeof Message.Type;
const index = (all: ReadonlyArray<Message>) => {
  const words: Record<string, Array<number>> = {};
  for (const message of all)
    for (const word of new Set(message.text.toLowerCase().split(/\W+/)))
      if (word !== "") (words[word] ??= []).push(message.id);
  return words;
};
/** The sender of this step. A step that no host vouched for is sent by "nobody", who is never a member. */
const me = Effect.gen(function* () {
  return (yield* Sender) ?? "nobody";
});
export const RoomLive = Room.toLayer(
  Effect.gen(function* () {
    const members = yield* State.make("members", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    const messages = yield* State.make("messages", {
      schema: Schema.Array(Message),
      defaultValue: () => [],
    });
    // Who made each edit, newest last. It is in Undo's scope, so an undo takes the maker back with the edit.
    const makers = yield* State.make("makers", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("message-ids");
    const edits = (yield* Undo.make("edits")).over([messages, makers], { restores: [] });
    const search = yield* Fold.make("search", {
      schema: Index,
      init: () => ({}),
      over: [messages],
      fold: (_, step) => index(step.after.messages as ReadonlyArray<Message>),
    });
    const member = Member.of(
      (effect) =>
        Effect.gen(function* () {
          const who = yield* me;
          if (!(yield* State.get(members)).includes(who)) return yield* new NotMember({ who });
          return yield* effect;
        }) as never,
    );
    return {
      middleware: Context.make(Member, member),
      outputs: { members: State.get(members), ...edits.outputs },
      reads: {
        last: ({ n }) => Effect.map(State.get(messages), (all) => (n <= 0 ? [] : all.slice(-n))),
        search: ({ word }) =>
          Effect.gen(function* () {
            const words = (yield* search.fresh)
              ? yield* search.value
              : index(yield* State.get(messages));
            return words[word.toLowerCase()] ?? [];
          }),
      },
      inputs: {
        join: Effect.fnUntraced(function* () {
          const who = yield* me;
          yield* State.update(members, (all) => (all.includes(who) ? all : [...all, who]));
          return yield* State.get(members);
        }),
        leave: Effect.fnUntraced(function* () {
          const who = yield* me;
          yield* State.update(members, (all) => all.filter((each) => each !== who));
          return yield* State.get(members);
        }),
        say: Effect.fnUntraced(function* ({ text }) {
          const who = yield* me;
          const message = { id: yield* ids.next, by: who, text };
          yield* State.update(messages, (all) => [...all, message]);
          yield* State.update(makers, (all) => [...all, who]);
          yield* Room.emit("said", { id: message.id, by: who });
          return message;
        }),
        ...edits.inputs,
        // Your own: the newest edit goes back only for its maker. Anyone else is answered `blocked`.
        undo: Effect.fnUntraced(function* (payload) {
          if ((yield* State.get(makers)).at(-1) !== (yield* me)) return "blocked" as const;
          return yield* edits.inputs.undo(payload);
        }),
      },
    };
  }),
);
```

What went away, against `w-author-c2/Room.ts`: `who` in four payloads, the `who` constant, the `unsay` input and
its 6 lines of code, the `NothingSaid` failure, and the cast `payload as { readonly who: string }`. Two casts stay
and are not about the sender (`as never` on the check, the fold's `step.after.messages`). Added: `makers` (4
lines), the `undo` guard (4 lines), `me` (3 lines). The page is 123 lines after `oxfmt`, the old one 119.

## What it costs the model

It is not a new concept. A message already has an id that the caller cannot change after the fact and that the
record keeps. The sender is a second such field. Kernel lines changed in this lab: 0, because the wiring folds
`from` into the saved payload. An honest kernel change is small: `{ id, from }` in `send` and `post`, `from` in the
accepted record, and `from` on the step given to handlers, checks, watchers and folds. Not written or counted here.

The product's rooms and members fit: Identity already gives `yield* Identity.sender` from the step's saved stamp,
checked by the door before the step runs.

## What this cannot tell us

- Design (b) was not built. Its row is from reading the kernel's saved record and the wiring.
- A fold cannot read the sender directly. It sees it only through a state the author writes. A fold or a watcher
  given `from` as part of the step needs the kernel change.
- One name, not the product's list of senders. "bo's agent acts for bo" was not tried.
- Another program's message was not tried: who is the sender then, the program or the person who started it?
- The types hide the envelope by a cast in `kalfa.ts`. A `Sender` as a `Context.Reference` needs nothing in a
  handler's type, so a read of it in an output or a read compiles and gives `undefined`. A required service would
  catch that, at the cost of a wider handler type.
- The author of this page built the wiring, so the speed says nothing about a stranger.
