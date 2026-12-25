/**
 * A COPY of `../candidate2/Fold.ts` with three mends, to show that the breaks of this attack have a small cure. It is
 * not a design. The mends: (1) `before` and `after` are both in SAVED form, so a patch is never put on a typed value,
 * (2) a mark does not depend on the order of an object's keys, (3) a fold that throws keeps its old marks, so `fresh`
 * is false while it is behind and the next good step is told `away`.
 * The cost of (1): the fold reads saved values, not typed ones, and this copy reaches into the kernel for `toSaved`.
 *
 * A watcher as a pure fold, as a library over the kernel's `Step.after`. No kernel change.
 *
 * - The fold is a plain function. It is given its own value, and the states it is over as they were before the step and
 *   as they are after. It gives its next value. It cannot refuse a step, and it cannot write anything else.
 * - A fold that throws is set aside: the step is kept, the fold's value stays as it was, and `behind` says so.
 * - It keeps a mark of each state it is over. A step that finds another mark knows that steps ran without this
 *   library, and the fold is told `away`.
 */
import { Effect, Schema } from "effect";

import { toSaved } from "../../../candidates/joined/kalfa/Construction.ts";
import { State, Step } from "../../../candidates/joined/kalfa/index.ts";
import * as Patch from "../../../candidates/joined/kalfa/Patch.ts";

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.keys(value)
            .toSorted()
            .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
        )
      : value;
const mark = (value: unknown) => {
  const text = JSON.stringify(sorted(value)) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};
export interface Seen {
  readonly name: string;
  readonly kind: string;
  /** The names of every state the step changed, the kernel's own names. */
  readonly changed: ReadonlyArray<string>;
  readonly asked: boolean;
  /** The states this fold is over, by name, before the step and after it. */
  readonly before: Readonly<Record<string, unknown>>;
  readonly after: Readonly<Record<string, unknown>>;
  /** Steps ran while this library was out of the program. */
  readonly away: boolean;
}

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
    `Fold.make("${name}")`,
    Effect.gen(function* () {
      const Kept = Schema.Struct({
        value: options.schema,
        marks: Schema.Record(Schema.String, Schema.String),
        behind: Schema.Boolean,
      });
      // The cast: a struct over a schema that is a type parameter has no fields the compiler can read.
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
          Effect.map(
            State.get(state),
            (value) => [state.name, toSaved(state.definition.schema, value)] as const,
          ),
        ),
        (all): Record<string, unknown> => Object.fromEntries(all),
      );
      yield* Step.after(`${name}/fold`, (step) =>
        Effect.gen(function* () {
          const after = yield* values;
          const before = { ...after };
          for (const change of step.changes)
            if (change.state in before)
              before[change.state] = Patch.apply(change.undo, before[change.state] as Schema.Json);
          const now = yield* State.get(kept);
          const away = Object.entries(now.marks).some(
            ([state, was]) => state in before && mark(before[state]) !== was,
          );
          let [value, behind] = [now.value, false];
          try {
            value = options.fold(now.value, {
              name: step.name,
              kind: step.kind,
              changed: step.changes
                .map(({ state }) => state)
                .filter((state) => !state.endsWith("/fold")),
              asked: step.requests.length > 0,
              before,
              after,
              away,
            });
          } catch {
            behind = true;
          }
          const next = {
            value,
            marks: behind
              ? now.marks
              : Object.fromEntries(
                  Object.entries(after).map(([state, held]) => [state, mark(held)]),
                ),
            behind,
          };
          if (JSON.stringify(next) !== JSON.stringify(now)) yield* State.set(kept, next);
        }),
      );
      return {
        value: Effect.map(State.get(kept), (all) => all.value),
        behind: Effect.map(State.get(kept), (all) => all.behind),
        /** Whether the value is up to date with the states it is over. A read may ask before it trusts the value. */
        fresh: Effect.flatMap(State.get(kept), (all) =>
          Effect.map(values, (held) =>
            Object.entries(all.marks).every(([state, was]) => mark(held[state]) === was),
          ),
        ),
      };
    }),
  );
