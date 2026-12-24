/**
 * Undo and redo for any program. Written against the public surface only: it reads the write sets of earlier steps
 * from `Step.history` and takes them back with `Step.revert`. The kernel has no hook for it.
 *
 * The builder's library with one change: it leaves alone every write whose state says it only moves forward.
 *
 * Opt in by spreading the inputs into a program: `...Undo.inputs({ keep: [Sequence.state(noteIds)] })`.
 */
import { Schema } from "effect";
import { Program, State, Step } from "../kalfa/index.ts";

export class Undone extends Schema.TaggedClass<Undone>()("undone", { step: Schema.Int, input: Schema.String }) {}
export class Redone extends Schema.TaggedClass<Redone>()("redone", { step: Schema.Int, input: Schema.String }) {}
export class NothingToUndo extends Schema.TaggedClass<NothingToUndo>()("nothing-to-undo", {}) {}
export class NothingToRedo extends Schema.TaggedClass<NothingToRedo>()("nothing-to-redo", {}) {}

/** The steps taken back and not put back, the steps that can be put back (last first out), and the last step Undo saw. */
const stacks = State.make("Undo/stacks", {
  schema: Schema.Struct({ undone: Schema.Array(Schema.Int), redo: Schema.Array(Schema.Int), seen: Schema.Int }),
  initial: { undone: [], redo: [], seen: 0 },
});

const Nothing = Schema.Struct({});

export const inputs = (options: { readonly keep?: ReadonlyArray<State.Any> } = {}) => {
  const kept = new Set([stacks.name, ...(options.keep ?? []).map((state) => state.name)]);
  const left = (write: Step.Write) => write.forwardOnly === true || kept.has(write.state);
  const ordinary = (step: Step.Commit) =>
    // [F14] A step that only moved a counter or a limit is not something a person did.
    step.failed === undefined && step.writes.some((write) => !left(write)) && !step.writes.some((write) => write.state === stacks.name);
  return {
    undo: Program.input(
      { payload: Nothing, says: [Undone, NothingToUndo], description: "Take back what the last step changed." },
      function* () {
        const history = yield* Step.history;
        const mine = yield* State.get(stacks);
        const target = history.findLast((step) => ordinary(step) && !mine.undone.includes(step.seq));
        if (target === undefined) return new NothingToUndo();
        for (const write of target.writes) if (!left(write)) yield* Step.revert(write);
        // A step taken since the last undo or redo makes the old redo list stale.
        const stale = history.some((step) => step.seq > mine.seen + 1 && ordinary(step));
        yield* State.set(stacks, {
          undone: [...mine.undone, target.seq],
          redo: [...(stale ? [] : mine.redo), target.seq],
          seen: history.length === 0 ? 0 : history[history.length - 1]!.seq,
        });
        return new Undone({ step: target.seq, input: target.input });
      },
    ),
    redo: Program.input(
      { payload: Nothing, says: [Redone, NothingToRedo], description: "Put back what the last undo took back." },
      function* () {
        const history = yield* Step.history;
        const mine = yield* State.get(stacks);
        const stale = history.some((step) => step.seq > mine.seen + 1 && ordinary(step));
        const seq = stale ? undefined : mine.redo.at(-1);
        const target = history.find((step) => step.seq === seq);
        if (target === undefined) return new NothingToRedo();
        for (const write of target.writes) if (!left(write)) yield* Step.reapply(write);
        yield* State.set(stacks, {
          undone: mine.undone.filter((each) => each !== target.seq),
          redo: mine.redo.slice(0, -1),
          seen: history[history.length - 1]!.seq,
        });
        return new Redone({ step: target.seq, input: target.input });
      },
    ),
  };
};
