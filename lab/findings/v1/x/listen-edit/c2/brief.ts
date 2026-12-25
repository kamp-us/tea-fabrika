/**
 * Brief: its own program with its own saved record. It imports the notebook's contract for the type of one event,
 * and none of its code. It hears each note through `Listen`, and remembers the place it has heard up to.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../candidate2/kalfa.ts";
import * as Listen from "../../listen/Listen.ts";
import { Note, type Notebook } from "./notebook.ts";

const Heard = Schema.Array(Note);
const Answer = Schema.Struct({ path: Schema.String, notes: Schema.Array(Schema.Int) });
const Known = Schema.Struct({
  connected: Schema.Boolean,
  notes: Heard,
  answers: Schema.Record(Schema.String, Answer),
});
export class NotConnected extends Schema.TaggedError<NotConnected>()("NotConnected", {}) {}

export const Brief = Program.make("brief", {
  inputs: RpcGroup.make(
    Rpc.make("connect", {
      // An old message has `notes`. A payload of `{}` keeps a key it does not know, and then an old message sent
      // again is "another content". Any declared key makes the schema drop `notes`, so this one is never sent.
      payload: { none: Schema.optionalKey(Schema.Never) },
      success: Schema.Struct({ heard: Schema.Int }),
    }),
    Rpc.make("changed", {
      payload: { path: Schema.String },
      success: Answer,
      error: NotConnected,
    }),
    Rpc.make("hear", { payload: Listen.heard(Note) }),
  ),
  reads: RpcGroup.make(
    Rpc.make("about", { payload: { path: Schema.String }, success: Schema.NullOr(Answer) }),
  ),
  // `heard` is the place in the notebook's record that Brief had heard up to. The host uses it to put
  // announcements in order. In a record from before `Listen` it is the count of notes Brief knew.
  events: {
    matched: Schema.Struct({
      path: Schema.String,
      notes: Schema.Array(Schema.Int),
      heard: Schema.Union([Schema.Int, Listen.Place]),
    }),
  },
  outputs: { ears: Listen.Place },
});

/** The declared feed: the notebook's `wrote` goes to Brief's `hear`. */
export const ears = Listen.hears<typeof Notebook, typeof Brief>()({
  name: "notebook",
  event: "wrote",
  input: "hear",
  place: "ears",
});

export const BriefLive = Brief.toLayer(
  Effect.gen(function* () {
    const known = yield* State.make("known", {
      schema: Known,
      defaultValue: () => ({ connected: false, notes: [], answers: {} }),
    });
    const at = yield* Listen.place("notebook");
    return {
      outputs: { ears: State.get(at) },
      reads: {
        about: ({ path }) => Effect.map(State.get(known), (now) => now.answers[path] ?? null),
      },
      inputs: {
        hear: ({ event, ...from }) =>
          Listen.take(
            at,
            from,
            State.update(known, (now) => ({
              ...now,
              notes: [...now.notes.filter((note) => note.id !== event.id), event].sort(
                (a, b) => a.id - b.id,
              ),
            })),
          ),
        connect: Effect.fnUntraced(function* () {
          const now = yield* State.get(known);
          yield* State.set(known, { ...now, connected: true });
          return { heard: now.notes.length };
        }),
        changed: Effect.fnUntraced(function* ({ path }) {
          const now = yield* State.get(known);
          if (!now.connected) return yield* new NotConnected();
          const answer = {
            path,
            notes: now.notes.filter((note) => note.text.includes(path)).map((note) => note.id),
          };
          yield* State.set(known, { ...now, answers: { ...now.answers, [path]: answer } });
          yield* Brief.emit("matched", { ...answer, heard: yield* State.get(at) });
          return answer;
        }),
      },
    };
  }),
);
