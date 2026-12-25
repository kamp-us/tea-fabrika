/**
 * DELETION 2, taken to its end: Undo with no watcher hook. It is a slice too. The author wraps each handler that makes
 * an edit, and the slice keeps the whole value of each state it is over, before the step and after it.
 *
 * What it cannot have without the kernel: the step's patches (so it stores whole values, twice for each edit), a step
 * no handler of the author's runs (a command's answer), whether the step asked for outside work, and the members of a
 * family.
 */
import { Effect, Schema } from "effect";

import { State } from "../../../../candidates/joined/kalfa/index.ts";

const Held = Schema.Record(Schema.String, Schema.Unknown);
const Act = Schema.Struct({ of: Schema.String, id: Schema.String, before: Held, after: Held });
const Log = Schema.Struct({
  done: Schema.Array(Act),
  undone: Schema.Array(Act),
  count: Schema.Int,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const make = (name: string, over: ReadonlyArray<State.State<any>>) =>
  State.library(
    name,
    `UndoSlice.make("${name}")`,
    Effect.gen(function* () {
      const log = yield* State.make(`${name}/log`, {
        schema: Log,
        defaultValue: () => ({ done: [], undone: [], count: 0 }),
        reversible: false,
      });
      const values = Effect.map(
        Effect.forEach(over, (state) =>
          Effect.map(State.get(state), (value) => [state.name, value] as const),
        ),
        (all): Record<string, unknown> => Object.fromEntries(all),
      );
      /** The wrap. A handler that is not wrapped makes no edit that can be taken back. */
      const around =
        <P, A, E, R>(of: string, handler: (payload: P) => Effect.Effect<A, E, R>) =>
        (payload: P) =>
          Effect.gen(function* () {
            const before = yield* values;
            const answer = yield* handler(payload);
            const after = yield* values;
            if (!same(before, after))
              yield* State.update(log, (all) => ({
                done: [...all.done, { of, id: `${name}:${all.count}`, before, after }],
                undone: [],
                count: all.count + 1,
              }));
            return answer;
          });
      const choice = (side: "done" | "undone") =>
        Effect.map(State.get(log), (all) => {
          const act = all[side].at(-1);
          return act === undefined
            ? { _tag: "Empty" as const }
            : { _tag: "Ready" as const, of: act.of, edit: act.id };
        });
      const move =
        <Said extends string>(from: "done" | "undone", said: Said) =>
        ({ edit }: { readonly edit: string }) =>
          Effect.gen(function* () {
            const all = yield* State.get(log);
            const act = all[from].at(-1);
            if (act === undefined) return "blocked" as const;
            const [here, there] =
              from === "done" ? [act.after, act.before] : [act.before, act.after];
            if (act.id !== edit || !same(yield* values, here)) return "changed" as const;
            for (const state of over) yield* State.set(state, there[state.name]);
            yield* State.set(
              log,
              from === "done"
                ? { ...all, done: all.done.slice(0, -1), undone: [...all.undone, act] }
                : { ...all, undone: all.undone.slice(0, -1), done: [...all.done, act] },
            );
            return said;
          });
      return {
        around,
        inputs: { undo: move("done", "undone"), redo: move("undone", "redone") },
        outputs: { nextUndo: choice("done"), nextRedo: choice("undone") },
      };
    }),
  );
