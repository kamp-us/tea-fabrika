/**
 * A watcher as a pure fold, as a library over the kernel's `Step.after`. No kernel change.
 *
 * THE THIRD FOLD: `../candidate2/Fold2.ts` with two mends. (a) The states a fold is over are given as a record
 * (`over: { notes }`), and `before` and `after` are TYPED by its keys: no string name, no `unknown`. (b) A fold that
 * holds no mark of a state whose value is not its first value was added to a record that already has data: the step
 * says `late`, and `fresh` is false until the fold has run once.
 *
 * What follows is the second fold's own note.
 * THE SECOND FOLD. `./Fold.ts` is kept as it was, so that the attack on it (`../w-attack/`) still reproduces. This
 * copy takes the attack's mends, in the form the attacker called nicer and did not build: TYPED VALUES ON BOTH SIDES.
 * (1) The step's undo patch is put on the SAVED form of a state and the result is decoded, so a patch never meets a
 * typed value. (2) A mark is made from the saved form with its keys in order. (3) A fold that throws keeps its old
 * marks, so `fresh` is false while it is behind and the next good step is told `away`. (4) The whole watcher is
 * guarded, so no fault in this library's own code can stop the page.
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
export type Values<Over> = {
  readonly [K in keyof Over]: Over[K] extends State.State<infer A> ? A : never;
};
export interface Seen<Over = Record<string, State.State<any>>> {
  readonly name: string;
  readonly kind: string;
  /** The names of every state the step changed, the kernel's own names. */
  readonly changed: ReadonlyArray<string>;
  readonly asked: boolean;
  /** The states this fold is over, by name, before the step and after it. */
  readonly before: Values<Over>;
  readonly after: Values<Over>;
  /** This fold never ran, and a state it is over already holds data. Its value is not built from that data. */
  readonly late: boolean;
  /** Steps ran while this library was out of the program. */
  readonly away: boolean;
}

/** What a page holds of a fold. */
export interface Handle<A> {
  readonly value: Effect.Effect<A, never, State.CurrentProcess>;
  readonly behind: Effect.Effect<boolean, never, State.CurrentProcess>;
  readonly fresh: Effect.Effect<boolean, never, State.CurrentProcess>;
}
export const make = <
  S extends Schema.Codec<any, any>,
  const Over extends { readonly [key: string]: State.State<any> },
>(
  name: string,
  options: {
    readonly schema: S;
    readonly init: () => S["Type"];
    readonly over: Over;
    readonly fold: (value: S["Type"], step: Seen<Over>) => S["Type"];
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
      const values = Effect.forEach(Object.entries(options.over), ([key, state]) =>
        Effect.map(State.get(state), (typed) => ({
          key,
          first: mark(toSaved(state.definition.schema, state.definition.defaultValue())),
          name: state.name,
          schema: state.definition.schema as Schema.Codec<any, any>,
          typed: typed as unknown,
          saved: toSaved(state.definition.schema, typed) as Schema.Json,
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
          for (const { key, name: state, saved, schema, typed } of held) {
            after[key] = typed;
            marks[state] = mark(saved);
            const change = step.changes.find((one) => one.state === state);
            if (change === undefined) {
              before[key] = typed;
              marksBefore[state] = marks[state]!;
            } else {
              const was = Patch.apply(change.undo, saved);
              before[key] = Schema.decodeUnknownSync(codec(schema) as never)(was);
              marksBefore[state] = mark(was);
            }
          }
          const now = yield* State.get(kept);
          const away = Object.entries(now.marks).some(
            ([state, was]) => state in marksBefore && marksBefore[state] !== was,
          );
          const late = held.some(
            ({ first, name: state }) => !(state in now.marks) && marksBefore[state] !== first,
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
              before: before as Values<Over>,
              after: after as Values<Over>,
              away,
              late,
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
                ({ first, name: state, saved }) => (all.marks[state] ?? first) === mark(saved),
              ),
          ),
        ),
      };
    }),
  );
