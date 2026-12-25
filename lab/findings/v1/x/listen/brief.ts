/**
 * Brief: its own program with its own saved record. It imports the notebook's contract for the type of one event,
 * and none of its code. It hears the notebook through `Listen`: the `hear` input, the place state, the `ears` output.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Program, State } from "../../candidate2/kalfa.ts";
import * as Listen from "./Listen.ts";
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
    Rpc.make("connect", { payload: {}, success: Schema.Struct({ heard: Schema.Int }) }),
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
  // `heard` is the count of notes Brief knew then. The host uses it to put announcements in order.
  events: {
    matched: Schema.Struct({
      path: Schema.String,
      notes: Schema.Array(Schema.Int),
      heard: Schema.Int,
    }),
  },
  outputs: { ears: Listen.Place },
});

/** The declared feed: the notebook's `wrote` goes to Brief's `hear`. */
export const ears: Listen.Ears<typeof Notebook.program, typeof Brief.program> = {
  name: "notebook",
  event: "wrote",
  input: "hear",
  place: "ears",
};

/** `chokes` is for a test: the id of a note whose hearing dies. */
export const briefLive = (how: { readonly chokes?: number } = {}) =>
  Brief.toLayer(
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
              event.id === how.chokes
                ? Effect.die(new Error("brief: a bug in hear"))
                : State.update(known, (now) => ({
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
            yield* Brief.emit("matched", { ...answer, heard: now.notes.length });
            return answer;
          }),
        },
      };
    }),
  );
export const BriefLive = briefLive();
