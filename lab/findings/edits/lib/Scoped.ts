/**
 * The challenger: one log of whole steps, and any number of undo commands over it.
 *
 * It watches every step and keeps what the step changed, in every state that can go back, whoever wrote it. So no writer
 * can be left out. An undo command is made `over` some states: it takes back the last step that touched one of them, and it
 * takes back all of that step. A step that something later has written over is not taken back: the command says so.
 * A read changes nothing, so it is not in the log. An answer that comes late is in the log and no command starts from it.
 *
 * Nothing in the kernel knows of it. It uses `Step.after`, `Step.apply`, `Step.invert` and `Step.apart`, and for the marks
 * below one thing that the kernel's index does not give: putting a saved change on a value (`Patch.apply`).
 */
import { Effect, Schema } from "effect";

import { State, Step } from "../../../candidates/joined/kalfa/index.ts";
import * as Patch from "../../../candidates/joined/kalfa/Patch.ts";
import { say } from "./Words.ts";

/** `late`: the step was an answer of the outside world. It is kept, so that what it wrote over is not taken back, and no command starts from it. */
const Act = Schema.Struct({
  of: Schema.String,
  late: Schema.optionalKey(Schema.Literal(true)),
  changes: Schema.Array(Step.Change),
});
type Act = typeof Act.Type;
/**
 * `marks`: a short mark of the value of each state a command is over, as the last step this library saw left it. A value that
 * differs was changed by a step this library did not see, by code that ran without it. The places in the log are then worth
 * nothing, and the log is let go.
 */
const Log = Schema.Struct({
  done: Schema.Array(Act),
  undone: Schema.Array(Act),
  marks: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});
type Marks = Readonly<Record<string, string>>;

const mark = (value: unknown) => {
  const text = JSON.stringify(value) ?? "";
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}.${hash >>> 0}`;
};
const apart = (a: Act, b: Act) =>
  a.changes.every((one) => b.changes.every((two) => Step.apart(one, two)));

export const make = (name = "edits", { marks = true }: { readonly marks?: boolean } = {}) =>
  State.library(
    name,
    `Scoped.make("${name}")`,
    Effect.gen(function* () {
      const log = yield* State.make(`${name}/log`, {
        schema: Log,
        defaultValue: () => ({ done: [], undone: [] }),
        reversible: false,
      });
      /** Every state that some undo command is over. A step that touched none of them is not kept. */
      const scoped = new Map<string, State.State<any>>();
      /**
       * The value of each of them, now. A limit: a library cannot ask for the saved form of a state, so this is right only where
       * the saved form is the value itself, as for the plain data here.
       */
      const values = Effect.suspend(() =>
        Effect.map(
          Effect.forEach([...scoped], ([name, state]) =>
            Effect.map(State.get(state), (value) => [name, value as Schema.Json] as const),
          ),
          (all): Record<string, Schema.Json | undefined> => Object.fromEntries(all),
        ),
      );
      const marked = (now: Record<string, Schema.Json | undefined>): Marks =>
        marks
          ? Object.fromEntries(Object.entries(now).map(([name, value]) => [name, mark(value)]))
          : {};
      /** The state that a step this library did not see has changed, if there is one. */
      const away = (kept: Marks | undefined, held: Record<string, Schema.Json | undefined>) =>
        Object.keys(held).find(
          (name) => kept?.[name] !== undefined && kept[name] !== mark(held[name]),
        );

      yield* Step.after(
        name,
        Effect.fnUntraced(function* (step) {
          const changes = step.changes.flatMap(({ reversible, ...change }) =>
            reversible ? [change] : [],
          );
          if (!changes.some(({ state }) => scoped.has(state))) return;
          const now = yield* values;
          // A step that wrote the log is an undo or a redo of ours. It has looked for itself.
          if (step.changes.some(({ state }) => state === log.name))
            return yield* State.update(log, (all) => ({ ...all, marks: marked(now) }));
          const { done, marks: kept, undone } = yield* State.get(log);
          // What each state held before this step: its value now, with the step's change taken back.
          const before = { ...now };
          for (const change of changes)
            if (change.state in before)
              before[change.state] = Patch.apply(change.undo, before[change.state]);
          const fresh = away(kept, before) !== undefined;
          const act = {
            of: step.name,
            changes,
            ...(step.kind === "input" ? {} : { late: true as const }),
          };
          // What was undone can still come back if this step touched other places.
          yield* State.set(log, {
            done: fresh ? [act] : [...done, act],
            undone: fresh ? [] : undone.filter((old) => apart(old, act)),
            marks: marked(now),
          });
        }),
      );

      /**
       * Undo and redo for the steps that touched one of these states. A step that also touched a state of another command is
       * taken back whole by whichever command comes to it first. With `shared: "refuse"` this command leaves such a step to the other.
       */
      const over = (
        states: ReadonlyArray<State.State<any>>,
        { shared = "take" }: { readonly shared?: "take" | "refuse" } = {},
      ) => {
        const names = new Set(states.map((state) => state.name));
        for (const state of states) scoped.set(state.name, state);
        const touches = (act: Act) =>
          act.late !== true && act.changes.some(({ state }) => names.has(state));
        const foreign = (act: Act) =>
          shared === "refuse"
            ? act.changes.find(({ state }) => !names.has(state) && scoped.has(state))
            : undefined;
        /** Lets the log go when code without this library has changed a state in between. */
        const looked = (cannot: "cannotUndo" | "cannotRedo") =>
          Effect.gen(function* () {
            const all = yield* State.get(log);
            const state = away(all.marks, yield* values);
            if (state === undefined || all.done.length + all.undone.length === 0) return all;
            yield* State.set(log, { done: [], undone: [] });
            yield* say(cannot, {
              of: (all.done.at(-1) ?? all.undone.at(-1))!.of,
              state,
              reason: "away",
            });
            return undefined;
          });

        const undo = Effect.fnUntraced(function* () {
          const all = yield* looked("cannotUndo");
          if (all === undefined) return;
          const { done, undone } = all;
          const at = done.findLastIndex(touches);
          if (at < 0) return yield* say("nothingToUndo");
          const act = done[at]!;
          const other = foreign(act);
          if (other !== undefined)
            return yield* say("cannotUndo", { of: act.of, state: other.state, reason: "shared" });
          const written = done
            .slice(at + 1)
            .flatMap((later) => later.changes)
            .find((later) => act.changes.some((change) => !Step.apart(change, later)));
          if (written !== undefined)
            return yield* say("cannotUndo", { of: act.of, state: written.state, reason: "moved" });
          yield* Step.apply(act.changes.toReversed().map(Step.invert)).pipe(
            Effect.andThen(
              State.set(log, { ...all, done: done.toSpliced(at, 1), undone: [...undone, act] }),
            ),
            Effect.andThen(say("undone", { of: act.of })),
            Effect.catch(({ reason, state }) => say("cannotUndo", { of: act.of, state, reason })),
          );
        });
        const redo = Effect.fnUntraced(function* () {
          const all = yield* looked("cannotRedo");
          if (all === undefined) return;
          const { done, undone } = all;
          const at = undone.findLastIndex(touches);
          if (at < 0) return yield* say("nothingToRedo");
          const act = undone[at]!;
          const other = foreign(act);
          if (other !== undefined)
            return yield* say("cannotRedo", { of: act.of, state: other.state, reason: "shared" });
          yield* Step.apply(act.changes).pipe(
            Effect.andThen(
              State.set(log, { ...all, done: [...done, act], undone: undone.toSpliced(at, 1) }),
            ),
            Effect.andThen(say("redone", { of: act.of })),
            Effect.catch(({ reason, state }) =>
              Effect.andThen(
                State.set(log, { ...all, done, undone: undone.toSpliced(at, 1) }),
                say("cannotRedo", { of: act.of, state, reason }),
              ),
            ),
          );
        });
        return { undo, redo };
      };
      return { over, log };
    }),
  );
