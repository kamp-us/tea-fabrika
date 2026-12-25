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
