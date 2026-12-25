/** A chat room on candidate 2, by an author who did not build it. */
import { Context, Effect, Schema } from "effect";
import { Rpc, RpcGroup, RpcMiddleware } from "effect/rpc";

import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import * as Fold from "../candidate2/Fold.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import * as UndoContract from "../candidate2/UndoContract.ts";

// ---- the contract ----
const Message = Schema.Struct({ id: Schema.Int, by: Schema.String, text: Schema.String });
export class NotMember extends Schema.TaggedError<NotMember>()("NotMember", {
  who: Schema.String,
}) {}
export class NothingSaid extends Schema.TaggedError<NothingSaid>()("NothingSaid", {
  who: Schema.String,
}) {}
/** Only a member may use an input under this. The sender is whoever the payload's `who` says. */
export class Member extends RpcMiddleware.Service<Member>()("Member", { error: NotMember }) {}
const who = { who: Schema.String };
export const Room = Program.make("room", {
  inputs: RpcGroup.make(
    Rpc.make("say", { payload: { ...who, text: Schema.String }, success: Message }),
    // "Undo of your own last message". It is an input of the room and not the Undo library's: see the report.
    Rpc.make("unsay", { payload: who, success: Message, error: NothingSaid }),
  )
    .middleware(Member)
    .merge(
      RpcGroup.make(
        Rpc.make("join", { payload: who, success: Schema.Array(Schema.String) }),
        Rpc.make("leave", { payload: who, success: Schema.Array(Schema.String) }),
      ),
      UndoContract.inputs,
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
    const ids = yield* Sequence.make("message-ids");
    const edits = (yield* Undo.make("edits")).over([messages], { restores: [] });
    const search = yield* Fold.make("search", {
      schema: Index,
      init: () => ({}),
      over: [messages],
      fold: (_, step) => index(step.after.messages as ReadonlyArray<Message>),
    });
    const member = Member.of(
      (effect, { payload }) =>
        Effect.gen(function* () {
          // The payload is `unknown` here, so the sender is read by a cast.
          const { who } = payload as { readonly who: string };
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
        join: Effect.fnUntraced(function* ({ who }) {
          yield* State.update(members, (all) => (all.includes(who) ? all : [...all, who]));
          return yield* State.get(members);
        }),
        leave: Effect.fnUntraced(function* ({ who }) {
          yield* State.update(members, (all) => all.filter((each) => each !== who));
          return yield* State.get(members);
        }),
        say: Effect.fnUntraced(function* ({ text, who }) {
          const message = { id: yield* ids.next, by: who, text };
          yield* State.update(messages, (all) => [...all, message]);
          yield* Room.emit("said", { id: message.id, by: who });
          return message;
        }),
        unsay: Effect.fnUntraced(function* ({ who }) {
          const mine = (yield* State.get(messages)).findLast((each) => each.by === who);
          if (mine === undefined) return yield* new NothingSaid({ who });
          yield* State.update(messages, (all) => all.filter((each) => each.id !== mine.id));
          return mine;
        }),
        ...edits.inputs,
      },
    };
  }),
);
