/**
 * A watcher as a pure fold, as a library over the kernel's `Step.after`. No kernel change.
 *
 * THE SECOND FOLD. `./Fold.ts` is kept as it was, so that the attack on it (`../w-attack/`) still reproduces. This
 * copy takes the attack's mends, in the form the attacker called nicer and did not build: TYPED VALUES ON BOTH SIDES.
 * (1) The step's undo patch is put on the SAVED form of a state and the result is decoded, so a patch never meets a
 * typed value. (2) A mark is made from the saved form with its keys in order. (3) A fold that throws keeps its old
 * marks, so `fresh` is false while it is behind and the next good step is told `away`. (4) The whole watcher is
 * guarded, so no fault in this library's own code can stop the page. (5) A fold that is ADDED to a record with data
 * is not fresh and is told `away` at its first step (`../w-replace/`: the first fold said it was fresh, and a read
 * answered from an empty index).
 *
 * - The fold is a plain function. It is given its own value, and the states it is over as they were before the step and
 *   as they are after. It gives its next value. It cannot refuse a step, and it cannot write anything else.
 * - A fold that throws is set aside: the step is kept, the fold's value stays as it was, and `behind` says so.
 * - It keeps a mark of each state it is over. A step that finds another mark knows that steps ran without this
 *   library, and the fold is told `away`.
 */
import { Effect, Schema } from "effect";

import { codec, toSaved } from "../../../candidates/joined/kalfa/Construction.ts";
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

/** The mark of a value in its SAVED form. */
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
      const values = Effect.forEach(options.over, (state) =>
        Effect.map(State.get(state), (typed) => ({
          name: state.name,
          schema: state.definition.schema as Schema.Codec<any, any>,
          typed: typed as unknown,
          saved: toSaved(state.definition.schema, typed) as Schema.Json,
          // The mark of a state nobody has written yet.
          empty: mark(toSaved(state.definition.schema, state.definition.defaultValue())),
        })),
      );
      const savedValue = (value: S["Type"]) =>
        JSON.stringify(sorted(toSaved(options.schema, value)));
      yield* Step.after(`${name}/fold`, (step) =>
        Effect.gen(function* () {
          const held = yield* values;
          const after: Record<string, unknown> = {};
          const before: Record<string, unknown> = {};
          const marks: Record<string, string> = {};
          const marksBefore: Record<string, string> = {};
          for (const { name: state, saved, schema, typed } of held) {
            after[state] = typed;
            marks[state] = mark(saved);
            const change = step.changes.find((one) => one.state === state);
            if (change === undefined) {
              before[state] = typed;
              marksBefore[state] = marks[state]!;
            } else {
              const was = Patch.apply(change.undo, saved);
              before[state] = Schema.decodeUnknownSync(codec(schema) as never)(was);
              marksBefore[state] = mark(was);
            }
          }
          const now = yield* State.get(kept);
          // A state with no mark yet stands for "nobody wrote it". If it holds something, steps ran before this fold came.
          const away = held.some(
            ({ name: state, empty }) => marksBefore[state] !== (now.marks[state] ?? empty),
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
            // A value that cannot be saved is a fault of the fold too: find it here, not in the kernel's step.
            savedValue(value);
          } catch {
            [value, behind] = [now.value, true];
          }
          const next = { value, marks: behind ? now.marks : marks, behind };
          const same =
            next.behind === now.behind &&
            JSON.stringify(sorted(next.marks)) === JSON.stringify(sorted(now.marks)) &&
            savedValue(next.value) === savedValue(now.value);
          if (!same) yield* State.set(kept, next);
        }).pipe(
          // A fault in this library's own code sets the fold aside and never stops the page.
          Effect.catchDefect(() =>
            Effect.ignore(
              Effect.catchDefect(
                State.update(kept, (all) => ({ ...all, behind: true })),
                () => Effect.void,
              ),
            ),
          ),
        ),
      );
      return {
        value: Effect.map(State.get(kept), (all) => all.value),
        behind: Effect.map(State.get(kept), (all) => all.behind),
        /** Whether the value is up to date with the states it is over. A read may ask before it trusts the value. */
        fresh: Effect.flatMap(State.get(kept), (all) =>
          Effect.map(
            values,
            (held) =>
              !all.behind &&
              held.every(
                ({ name: state, saved, empty }) => (all.marks[state] ?? empty) === mark(saved),
              ),
          ),
        ),
      };
    }),
  );
