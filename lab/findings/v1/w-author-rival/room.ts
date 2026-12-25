/** Room on the rival: a chat room with members, search, and Undo of your own last message. */
import { Schema } from "effect";

import * as Machine from "../rival/Machine.ts";
import { search } from "../rival/Others.ts";
import * as Undo from "../rival/Undo.ts";

export const Message = Schema.Struct({ id: Schema.Int, by: Schema.String, text: Schema.String });
type Message = typeof Message.Type;
export class NotMember extends Schema.TaggedError<NotMember>()("NotMember", {
  who: Schema.String,
}) {}
export class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}
export class NotYours extends Schema.TaggedError<NotYours>()("NotYours", {
  who: Schema.String,
}) {}

const R = Machine.model({
  members: Schema.Array(Schema.String),
  messages: Schema.Array(Message),
  next: Schema.Int,
});
// Typed by hand: the model's type is not given out by `Machine.model`.
type Chat = {
  readonly members: ReadonlyArray<string>;
  readonly messages: ReadonlyArray<Message>;
  readonly next: number;
};
/**
 * "Only a member may": there is no middleware, so this is a plain function around a handler. The handler cannot see who
 * sent a message, so every guarded input carries `who` in its payload, and the room believes it.
 */
const member =
  <P extends { readonly who: string }, A, E>(
    run: (model: Chat, payload: P) => Machine.Next<Chat, A> | Machine.Failed<E>,
  ) =>
  (model: Chat, payload: P): Machine.Next<Chat, A> | Machine.Failed<E | NotMember> =>
    model.members.includes(payload.who)
      ? run(model, payload)
      : Machine.fail(new NotMember({ who: payload.who }));

/**
 * "Your own": Undo's input takes `{ edit }` and no sender. A `Use` is plain data, so the page wraps the library's two
 * inputs: each now takes `who`, and refuses unless the edit is a `say` whose message is by `who`. It has to read the
 * library's slice (`done`, `undone`, `of`) and its patches' result, none of which is a contract.
 */
const ownOnly = (use: Machine.Use, names: ReadonlyArray<string>): Machine.Use => ({
  ...use,
  inputs: Object.fromEntries(
    Object.entries(use.inputs ?? {}).map(([name, input]) => [
      name,
      !names.includes(name)
        ? input
        : {
            ...input,
            payload: { ...input.payload, who: Schema.String },
            error: NotYours,
            run: (model: Machine.Model, payload: { readonly who: string }) => {
              const chat = model as unknown as Chat;
              const slice = model[use.key] as {
                readonly done: ReadonlyArray<{ readonly of: string }>;
                readonly undone: ReadonlyArray<{ readonly of: string }>;
              };
              const next = input.run(model, payload);
              if (next instanceof Machine.Failed || next.model === undefined) return next;
              // The message that this step takes away or puts back: the one in which before and after differ.
              const after = (next.model as Partial<Chat>).messages ?? chat.messages;
              const [long, short] =
                after.length > chat.messages.length
                  ? [after, chat.messages]
                  : [chat.messages, after];
              const moved = long.filter((message) => !short.some(({ id }) => id === message.id));
              const act = name === "undo" ? slice.done.at(-1) : slice.undone.at(-1);
              return act?.of === "say" && moved.every((message) => message.by === payload.who)
                ? next
                : Machine.fail(new NotYours({ who: payload.who }));
            },
          },
    ]),
  ),
});

export const room = Machine.make("room", {
  model: R.fields,
  init: () => ({ members: [], messages: [], next: 1 }),
  inputs: {
    join: R.input({
      payload: { who: Schema.String },
      success: Schema.Int,
      run: (model, { who }) =>
        model.members.includes(who)
          ? { answer: model.members.length }
          : {
              model: { members: [...model.members, who] },
              answer: model.members.length + 1,
              events: [["joined", { who }]],
            },
    }),
    leave: R.input({
      payload: { who: Schema.String },
      success: Schema.Int,
      error: NotMember,
      run: member<{ readonly who: string }, number, never>((model, { who }) => ({
        model: { members: model.members.filter((each) => each !== who) },
        answer: model.members.length - 1,
        events: [["left", { who }]],
      })),
    }),
    say: R.input({
      payload: { who: Schema.String, text: Schema.String },
      success: Message,
      error: Schema.Union([NotMember, Empty]),
      run: member<{ readonly who: string; readonly text: string }, Message, Empty>(
        (model, { text, who }) => {
          if (text.trim() === "") return Machine.fail(new Empty());
          const message = { id: model.next, by: who, text };
          return {
            model: { messages: [...model.messages, message], next: model.next + 1 },
            answer: message,
            events: [["said", { id: message.id, by: who }]],
          };
        },
      ),
    }),
  },
  outputs: {
    last: R.output(Schema.Array(Message), (model, n: number) =>
      n <= 0 ? [] : model.messages.slice(-n),
    ),
    members: R.output(Schema.Array(Schema.String), (model) => model.members),
  },
  events: {
    joined: Schema.Struct({ who: Schema.String }),
    left: Schema.Struct({ who: Schema.String }),
    said: Schema.Struct({ id: Schema.Int, by: Schema.String }),
  },
  uses: [
    ownOnly(Undo.use("edits", { over: ["messages"] }), ["undo", "redo"]),
    search<Message>("search", {
      of: "messages",
      id: (message) => message.id,
      text: (message) => message.text,
    }),
  ],
});
