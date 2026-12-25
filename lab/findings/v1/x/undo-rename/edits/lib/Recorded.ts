/**
 * History on selected edits: a handler is recorded only when its author wraps it, and only in the places its author names.
 *
 * `edits.record("copy", copy)` keeps what `copy` did to the places the history was made with. `edits.with(draft)` names one
 * more place for one handler. A place is a state, or a part of one (`part`), so a counter in the same record can be left out.
 *
 * Two switches turn the weak form into the strong one:
 * - `compare`: an undo is refused when a place no longer holds what the edit left there.
 * - `guard` (see below): a step is refused when it changed a state that can go back and no recorded edit of that step named it.
 */
import { Effect, Schema } from "effect";

import { State, Step } from "../../../../../../candidates/joined/kalfa/index.ts";
import { say } from "./Words.ts";

type Json = Schema.Json;
/** One place an edit may change: a state, or a part of its value. Values must be plain JSON here. */
export interface Place {
  readonly label: string;
  readonly state: State.State<any>;
  readonly get: (whole: any) => Json;
  readonly put: (whole: any, part: any) => any;
}
export const whole = (state: State.State<any>): Place => ({
  label: state.name,
  state,
  get: (value) => value,
  put: (_, part) => part,
});
export const part = <A>(
  state: State.State<A>,
  label: string,
  get: (whole: A) => Json,
  put: (whole: A, part: any) => A,
): Place => ({ label: `${state.name}#${label}`, state, get, put });

const Entry = Schema.Struct({
  of: Schema.String,
  places: Schema.Array(
    Schema.Struct({ label: Schema.String, before: Schema.Json, after: Schema.Json }),
  ),
});
const Log = Schema.Struct({
  done: Schema.Array(Entry),
  undone: Schema.Array(Entry),
  /** The states that the last recorded edit, undo or redo was allowed to change. The guard reads it. */
  touching: Schema.Array(Schema.String),
});
const same = (a: Json, b: Json) => JSON.stringify(a) === JSON.stringify(b);

export type Needs = Step.CurrentStep | State.CurrentProcess;

export interface History {
  readonly log: State.State<typeof Log.Type>;
  /** The names of the states this history has a place in. */
  readonly states: () => ReadonlyArray<string>;
  readonly with: (...more: ReadonlyArray<State.Any>) => Pick<History, "with" | "record">;
  readonly record: <I, A, E, R>(
    of: string,
    handler: (input: I) => Effect.Effect<A, E, R>,
  ) => (input: I) => Effect.Effect<A, E, R | Step.CurrentStep | State.CurrentProcess>;
  readonly undo: () => Effect.Effect<void, never, Step.CurrentStep | State.CurrentProcess>;
  readonly redo: () => Effect.Effect<void, never, Step.CurrentStep | State.CurrentProcess>;
}

export const make = (
  name: string,
  places: ReadonlyArray<Place>,
  { compare = false }: { readonly compare?: boolean } = {},
) =>
  State.library(
    name,
    `Recorded.make("${name}")`,
    Effect.gen(function* () {
      const log = yield* State.make(`${name}/log`, {
        schema: Log,
        defaultValue: () => ({ done: [], undone: [], touching: [] }),
        reversible: false,
      });
      const known = new Map(places.map((place) => [place.label, place]));
      const read = (place: Place) => Effect.map(State.get(place.state), place.get);

      const build = (selected: ReadonlyArray<Place>): Pick<History, "with" | "record"> => ({
        with: (...more) => {
          const added = more.map(whole);
          for (const place of added) known.set(place.label, place);
          return build([...selected, ...added]);
        },
        record: (of, handler) => (input) =>
          Effect.gen(function* () {
            const before = yield* Effect.forEach(selected, read);
            const result = yield* handler(input);
            const after = yield* Effect.forEach(selected, read);
            const changed = selected.flatMap(({ label }, i) =>
              same(before[i]!, after[i]!) ? [] : [{ label, before: before[i]!, after: after[i]! }],
            );
            const { done } = yield* State.get(log);
            yield* State.set(log, {
              done: changed.length === 0 ? done : [...done, { of, places: changed }],
              undone: changed.length === 0 ? (yield* State.get(log)).undone : [],
              touching: selected.map(({ state }) => state.name),
            });
            return result;
          }),
      });

      const move = (
        from: "done" | "undone",
        to: "done" | "undone",
        back: "before" | "after",
        now: "before" | "after",
        said: "undone" | "redone",
        cannot: "cannotUndo" | "cannotRedo",
        nothing: "nothingToUndo" | "nothingToRedo",
      ) =>
        Effect.fnUntraced(function* () {
          const all = yield* State.get(log);
          const entry = all[from].at(-1);
          if (entry === undefined) return yield* say(nothing);
          const targets = entry.places.map((place) => ({ ...place, at: known.get(place.label) }));
          const lost = targets.find(({ at }) => at === undefined);
          if (lost !== undefined)
            return yield* say(cannot, { of: entry.of, state: lost.label, reason: "unknown" });
          if (compare) {
            for (const target of targets) {
              if (!same(yield* read(target.at!), target[now]))
                return yield* say(cannot, { of: entry.of, state: target.label, reason: "moved" });
            }
          }
          for (const target of targets)
            yield* State.update(target.at!.state, (value) => target.at!.put(value, target[back]));
          yield* State.set(log, {
            ...all,
            [from]: all[from].slice(0, -1),
            [to]: [...all[to], entry],
            touching: targets.map(({ at }) => at!.state.name),
          });
          yield* say(said, { of: entry.of });
        });

      return {
        log,
        states: () => [...new Set([...known.values()].map(({ state }) => state.name))],
        ...build(places),
        undo: move("done", "undone", "before", "after", "undone", "cannotUndo", "nothingToUndo"),
        redo: move("undone", "done", "after", "before", "redone", "cannotRedo", "nothingToRedo"),
      } satisfies History;
    }),
  );

/**
 * Refuses a step that changed a state of some history, when no recorded edit of that step named it. It needs to see the whole
 * step, and nothing else of the kernel. Reads, and steps that change nothing, pass. With `every`, it refuses for every state
 * that can go back, whether a history knows it or not.
 */
export const guard = (
  name: string,
  histories: ReadonlyArray<History>,
  { every = false }: { readonly every?: boolean } = {},
) =>
  Step.after(
    name,
    Effect.fnUntraced(function* (step) {
      const logs = new Set(histories.map(({ log }) => log.name));
      const watched = new Set(histories.flatMap(({ states }) => states()));
      const named = new Set<string>();
      for (const { log } of histories) {
        if (step.changes.some(({ state }) => state === log.name))
          for (const state of (yield* State.get(log)).touching) named.add(state);
      }
      const loose = step.changes.find(
        ({ reversible, state }) =>
          reversible && !logs.has(state) && !named.has(state) && (every || watched.has(state)),
      );
      if (loose !== undefined)
        return yield* new Step.StepRefused({
          reason: `"${loose.state}" changed in "${step.name}", and no recorded edit names it`,
        });
    }),
  );
