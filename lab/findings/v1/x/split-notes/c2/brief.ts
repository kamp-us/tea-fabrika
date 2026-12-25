/**
 * Brief: its own program with its own saved record. It imports none of the notebook's code. The host (`open.ts`)
 * hands it the notebook's public `notes` answer with each input, in the `notes` field.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../../candidate2/kalfa.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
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
      payload: { notes: Heard },
      success: Schema.Struct({ heard: Schema.Int }),
    }),
    Rpc.make("changed", {
      // `seen` is how many of the notebook's announcements the host had read. Missing in a message from before `edit`.
      payload: { path: Schema.String, notes: Heard, seen: Schema.optionalKey(Schema.Int) },
      success: Answer,
      error: NotConnected,
    }),
  ),
  reads: RpcGroup.make(
    Rpc.make("about", { payload: { path: Schema.String }, success: Schema.NullOr(Answer) }),
  ),
  // `heard` is the count of the notebook's announcements Brief had heard then. Before `edit` that was the count
  // of notes, the same number. The host uses it to put announcements in order.
  events: {
    matched: Schema.Struct({
      path: Schema.String,
      notes: Schema.Array(Schema.Int),
      heard: Schema.Int,
    }),
  },
});

export const BriefLive = Brief.toLayer(
  Effect.gen(function* () {
    const known = yield* State.make("known", {
      schema: Known,
      defaultValue: () => ({ connected: false, notes: [], answers: {} }),
    });
    return {
      outputs: {},
      reads: {
        about: ({ path }) => Effect.map(State.get(known), (now) => now.answers[path] ?? null),
      },
      inputs: {
        connect: Effect.fnUntraced(function* ({ notes }) {
          const now = yield* State.get(known);
          yield* State.set(known, { ...now, connected: true, notes });
          return { heard: notes.length };
        }),
        changed: Effect.fnUntraced(function* ({ path, notes, seen }) {
          const now = yield* State.get(known);
          if (!now.connected) return yield* new NotConnected();
          const answer = {
            path,
            notes: notes.filter((note) => note.text.includes(path)).map((note) => note.id),
          };
          yield* State.set(known, { ...now, notes, answers: { ...now.answers, [path]: answer } });
          yield* Brief.emit("matched", { ...answer, heard: seen ?? notes.length });
          return answer;
        }),
      },
    };
  }),
);
