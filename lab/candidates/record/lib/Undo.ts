/**
 * Undo and redo for any program. It reads what earlier steps did from `Step.history` and takes it back with
 * `Step.revert`. The kernel does not know it.
 *
 * One undo takes back one input: its step, and the steps that took the answers of the outside work it asked for.
 * States that only move forward are left alone. If something else has changed a state since, nothing is taken back, and
 * `cannot-undo` says which input, which state and why. The next undo then goes on to the input before that one. Events
 * that were said stay said.
 */
import { Context, Effect, Schema } from "effect";
import { Program } from "../program/index.ts";
import { State, Step } from "../state/index.ts";

export class Undone extends Schema.TaggedClass<Undone>()("undone", { input: Schema.String }) {}
export class Redone extends Schema.TaggedClass<Redone>()("redone", { input: Schema.String }) {}
export class NothingToUndo extends Schema.TaggedClass<NothingToUndo>()("nothing-to-undo", {}) {}
export class NothingToRedo extends Schema.TaggedClass<NothingToRedo>()("nothing-to-redo", {}) {}
export class CannotUndo extends Schema.TaggedClass<CannotUndo>()("cannot-undo", {
  input: Schema.String,
  state: Schema.String,
  reason: Schema.String,
}) {}

/** What a program adds to its declaration: `Program.make(...)` then `.pipe(Program.include(Undo.Protocol))` in words. */
export const Protocol = Program.make("undo", {
  inputs: { undo: {}, redo: {} },
  events: [Undone, Redone, NothingToUndo, NothingToRedo, CannotUndo],
});

const Stacks = Schema.Struct({
  /** Inputs taken back and not put back, by the place of their step. */
  undone: Schema.Array(Schema.Int),
  /** Which of them can be put back, the next one last. */
  redo: Schema.Array(Schema.Int),
  /** The last step there was when Undo last ran. A change after it ends the redo list. */
  seen: Schema.Int,
});

/** Its name is the caller's. `except` lists states it leaves alone, beside the ones that only move forward. */
export const make = <const Name extends string>(name: Name, options: { readonly except?: ReadonlyArray<State.Declaration> } = {}) => {
  const stacks = State.make(`Undo/${name}`, {
    schema: Stacks,
    defaultValue: () => ({ undone: [], redo: [], seen: 0 }),
  }).annotate(State.ForwardOnly, true);
  const except = new Set(options.except?.map((state) => state.name));
  const mine = (write: Step.PastWrite) => !Context.get(write.annotations, State.ForwardOnly) && !except.has(write.state);

  const read = Effect.gen(function* () {
    const history = yield* Step.history;
    const { redo, seen, undone } = yield* State.get(stacks);
    /** The inputs that changed something, by the place of their step. An undo is not one of them. */
    const inputs = new Map<number, { readonly name: string; readonly writes: Array<Step.PastWrite> }>();
    let stale = false;
    for (const step of history) {
      const writes = step.writes.filter(mine);
      // An input whose first steps are out of the history cannot be taken back whole. So it is not taken back.
      if (step.root === undefined || step.root < history[0]!.seq || writes.length === 0 || step.writes.some((write) => write.state === stacks.name)) continue;
      const input = inputs.get(step.root);
      if (input === undefined) inputs.set(step.root, { name: step.name ?? "", writes });
      else input.writes.push(...writes);
      stale ||= step.seq > seen;
    }
    const oldest = history[0]?.seq ?? 0;
    return { inputs, undone: undone.filter((seq) => seq >= oldest), redo: stale ? [] : redo };
  });

  /** Moves all of an input's writes, or none of them and says why. */
  const taken = (way: "back" | "again", input: string, writes: ReadonlyArray<Step.PastWrite>) =>
    Step.attempt(way === "back" ? Effect.forEach(writes.toReversed(), Step.revert) : Effect.forEach(writes, Step.reapply)).pipe(
      Effect.as(undefined),
      Effect.catchTag("CannotMove", ({ reason, state }) => Effect.succeed(new CannotUndo({ input, state, reason }))),
    );

  const undo = Effect.gen(function* () {
    const { inputs, redo, undone } = yield* read;
    const last = [...inputs].findLast(([seq]) => !undone.includes(seq));
    if (last === undefined) return new NothingToUndo();
    const [seq, { name, writes }] = last;
    const { seq: seen } = yield* Step.info;
    const refused = yield* taken("back", name, writes);
    if (refused !== undefined) {
      yield* State.set(stacks, { undone: [...undone, seq], redo, seen });
      return refused;
    }
    yield* State.set(stacks, { undone: [...undone, seq], redo: [...redo, seq], seen });
    return new Undone({ input: name });
  });

  const redo = Effect.gen(function* () {
    const { inputs, redo, undone } = yield* read;
    const seq = redo.at(-1);
    const input = inputs.get(seq ?? 0);
    if (seq === undefined || input === undefined) return new NothingToRedo();
    const refused = yield* taken("again", input.name, input.writes);
    if (refused !== undefined) return refused;
    yield* State.set(stacks, { undone: undone.filter((each) => each !== seq), redo: redo.slice(0, -1), seen: (yield* Step.info).seq });
    return new Redone({ input: input.name });
  });

  return { states: [stacks] as const, handlers: { undo: () => undo, redo: () => redo } };
};
