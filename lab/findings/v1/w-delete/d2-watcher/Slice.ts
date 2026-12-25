/**
 * DELETION 2: the fold of `../../candidate2/Fold.ts` with no watcher hook. It is a slice: it keeps a state, and it gives
 * the author `around`, a wrap for a handler. It sees a step only when the author wraps that step's handler.
 *
 * What it cannot know without the kernel: a state it was not given (`changed` holds only the states it is over), a step
 * the author did not wrap, the step's kind, and whether the step asked for outside work.
 */
import { Effect, Schema } from "effect";

import { State } from "../../../../candidates/joined/kalfa/index.ts";
import type { Seen } from "../../candidate2/Fold.ts";

const mark = (value: unknown) => {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};

export const make = <S extends Schema.Codec<any, any>>(
  name: string,
  options: {
    readonly schema: S;
    readonly init: () => S["Type"];
    readonly over: ReadonlyArray<State.State<any>>;
    readonly fold: (value: S["Type"], step: Seen) => S["Type"];
  },
) =>
  State.library(
    name,
    `Slice.make("${name}")`,
    Effect.gen(function* () {
      const Kept = Schema.Struct({
        value: options.schema,
        marks: Schema.Record(Schema.String, Schema.String),
        behind: Schema.Boolean,
      });
      const kept = (yield* State.make(`${name}/fold`, {
        schema: Kept,
        defaultValue: () => ({ value: options.init(), marks: {}, behind: false }) as never,
        reversible: false,
      })) as unknown as State.State<{
        readonly value: S["Type"];
        readonly marks: Readonly<Record<string, string>>;
        readonly behind: boolean;
      }>;
      const values = Effect.map(
        Effect.forEach(options.over, (state) =>
          Effect.map(State.get(state), (value) => [state.name, value] as const),
        ),
        (all): Record<string, unknown> => Object.fromEntries(all),
      );
      /** The wrap. The author puts it around each handler the slice should see, and names the step. */
      const around =
        <P, A, E, R>(step: string, handler: (payload: P) => Effect.Effect<A, E, R>) =>
        (payload: P) =>
          Effect.gen(function* () {
            const before = yield* values;
            const answer = yield* handler(payload);
            const after = yield* values;
            const now = yield* State.get(kept);
            const away = Object.entries(now.marks).some(
              ([state, was]) => state in before && mark(before[state]) !== was,
            );
            let [value, behind] = [now.value, false];
            try {
              value = options.fold(now.value, {
                name: step,
                kind: "input",
                changed: Object.keys(after).filter(
                  (state) => mark(after[state]) !== mark(before[state]),
                ),
                asked: false,
                before,
                after,
                away,
              });
            } catch {
              behind = true;
            }
            const next = {
              value,
              marks: Object.fromEntries(
                Object.entries(after).map(([state, held]) => [state, mark(held)]),
              ),
              behind,
            };
            if (JSON.stringify(next) !== JSON.stringify(now)) yield* State.set(kept, next);
            return answer;
          });
      return {
        value: Effect.map(State.get(kept), (all) => all.value),
        behind: Effect.map(State.get(kept), (all) => all.behind),
        around,
      };
    }),
  );
