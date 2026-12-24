/**
 * A second Undo with a different rule: take back one step by number, not always the last. It is the most direct
 * reading of what `Step.history` and `Step.revert` offer: "takes one write of an earlier step back".
 */
import { Schema } from "effect";
import { Program, Step } from "../../../contenders/ideal/kalfa/index.ts";

export class TakenBack extends Schema.TaggedClass<TakenBack>()("taken-back", { step: Schema.Int }) {}
export class NoSuchStep extends Schema.TaggedClass<NoSuchStep>()("no-such-step", { step: Schema.Int }) {}

export const inputs = {
  takeBack: Program.input({ payload: Schema.Struct({ step: Schema.Int }), says: [TakenBack, NoSuchStep] }, function* ({ step }) {
    const target = (yield* Step.history).find((each) => each.seq === step);
    if (target === undefined) return new NoSuchStep({ step });
    for (const write of target.writes) if (!write.state.startsWith("Sequence/")) yield* Step.revert(write);
    return new TakenBack({ step });
  }),
};
