/**
 * Wiring, not authored code: for each event it hears, it reads something of another process and hands both on.
 *
 * It is a process of its own, so what it read is saved with what it heard before anything is handed on. A hand-over that
 * is tried again hands on the same reading, under the same id.
 */
import { Context, Effect, Schema } from "effect";

import { Command, Program } from "../../../candidates/joined/kalfa/index.ts";
import { Note } from "../../../candidates/joined/programs/Notes.ts";
import { Change } from "../../../candidates/joined/programs/Watch.ts";
import { Unavailable } from "../programs/Brief.ts";

const Heard = { changes: Schema.Array(Change) };
const Both = { ...Heard, notes: Schema.optionalKey(Schema.Array(Note)) };

export class Ends extends Context.Service<
  Ends,
  {
    readonly read: Effect.Effect<ReadonlyArray<Note>, Unavailable>;
    readonly deliver: (both: Schema.Struct<typeof Both>["Type"], id: string) => Effect.Effect<void>;
  }
>()("@kalfa/lab/replace/Ends") {}

export const Join = Program.make("join", { inputs: { heard: Heard } });
export const JoinLayer = Join.toLayer(
  Effect.gen(function* () {
    const deliver = yield* Command.make("deliver", {
      payload: Both,
      success: Schema.Void,
      run: (both, { id }) => Ends.use((ends) => ends.deliver(both, id)),
      onSuccess: () => Effect.void,
    });
    const read = yield* Command.make("read", {
      payload: Heard,
      success: Schema.Array(Note),
      error: Unavailable,
      run: () => Ends.use((ends) => ends.read),
      onSuccess: (notes, { changes }) => Command.request(deliver, { changes, notes }),
      // What could not be read is handed on as such. The receiver says so.
      onFailure: (_, { changes }) => Command.request(deliver, { changes }),
    });
    return Join.of({ heard: ({ changes }) => Command.request(read, { changes }) });
  }),
);
