// The other road to Undo: compensating events. It needs nothing from the kernel (no retract), and it needs the
// author of every event to say how to take it back. Kept to measure against lib/undo.ts. It knows nothing of Notes.
import { Effect, Schema } from "effect";
import type { Entry, EventDef } from "../kernel.ts";
import { emit, event, foldCommits, read, Reader, step } from "../kernel.ts";

export interface Inverse {
  readonly of: EventDef<any>;
  readonly back: (payload: any) => ReadonlyArray<Entry>;
}
export const inverse = <A>(
  of: EventDef<A>,
  back: (payload: A) => ReadonlyArray<Entry>,
): Inverse => ({ of, back });

const Undid = event("undo2/undid", Schema.Struct({ seq: Schema.Number }));
const Redid = event("undo2/redid", Schema.Struct({ seq: Schema.Number }));

export const make = (inverses: ReadonlyArray<Inverse>) => {
  const stack = foldCommits(
    "undo2/stack",
    { done: [] as ReadonlyArray<number>, undone: [] as ReadonlyArray<number> },
    (s, c) => {
      for (const e of c.events) {
        if (Undid.is(e))
          return {
            done: s.done.slice(0, -1),
            undone: [...s.undone, Undid.decode(e).seq],
          };
        if (Redid.is(e))
          return {
            done: [...s.done, Redid.decode(e).seq],
            undone: s.undone.slice(0, -1),
          };
      }
      // Only a step with at least one event somebody can take back is an undo target.
      return c.events.some((e) => inverses.some((i) => i.of.is(e)))
        ? { done: [...s.done, c.seq], undone: [] }
        : s;
    },
  );
  const target = (pick: "done" | "undone") =>
    Effect.gen(function* () {
      const seq = (yield* read(stack))[pick].at(-1);
      return seq === undefined
        ? undefined
        : (yield* Reader.use((r) => r.commits))[seq];
    });
  return {
    stack,
    steps: {
      undo: step(Schema.Struct({}), () =>
        Effect.gen(function* () {
          const commit = yield* target("done");
          if (commit === undefined) return;
          for (const e of commit.events.toReversed())
            for (const i of inverses)
              if (i.of.is(e))
                for (const back of i.back(i.of.decode(e))) yield* emit(back);
          yield* emit(Undid({ seq: commit.seq }));
        }),
      ),
      redo: step(Schema.Struct({}), () =>
        Effect.gen(function* () {
          const commit = yield* target("undone");
          if (commit === undefined) return;
          // Saying the invertible events again. The others (the sequence's) are not said again.
          for (const e of commit.events)
            if (inverses.some((i) => i.of.is(e))) yield* emit(e);
          yield* emit(Redid({ seq: commit.seq }));
        }),
      ),
    },
  };
};
