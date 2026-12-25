/**
 * One program that names a new thing in four ways, so the ways can be compared on the same record:
 * a counter in a reversible state, a counter that Undo does not turn back (`Sequence`), an id made from the id of
 * the message that created the thing, and a random id drawn inside the step.
 *
 * The kernel gives a handler its payload and nothing else, so the message id comes in the payload as `key`.
 * `send` below is the host's part: it puts the message id there.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../../edits/lib/Scoped.ts";
import { Program, State } from "../../candidate2/kalfa.ts";
import * as UndoContract from "../../candidate2/UndoContract.ts";
import type { Opened } from "../../test/kit.ts";

export const ways = ["counter", "sequence", "message", "random"] as const;
export type Way = (typeof ways)[number];
const Thing = Schema.Struct({ id: Schema.String, text: Schema.String });
const List = Schema.Array(Thing);
const add = {
  text: Schema.String,
  key: Schema.String,
  part: Schema.optionalKey(Schema.Int),
  fail: Schema.optionalKey(Schema.Boolean),
};
/** The step made a thing and then refused. The refusal carries the id it had handed out. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", { id: Schema.String }) {}

export const Things = Program.make("things", {
  inputs: RpcGroup.make(
    Rpc.make("counter", { payload: add, success: Thing, error: Refused }),
    Rpc.make("sequence", { payload: add, success: Thing, error: Refused }),
    Rpc.make("message", { payload: add, success: Thing, error: Refused }),
    Rpc.make("random", { payload: add, success: Thing, error: Refused }),
  ).merge(UndoContract.inputs),
  outputs: { all: List, ...UndoContract.outputs },
});

export const ThingsLive = Things.toLayer(
  Effect.gen(function* () {
    const things = yield* State.make("things", { schema: List, defaultValue: () => [] });
    const next = yield* State.make("next", { schema: Schema.Int, defaultValue: () => 1 });
    const sequence = yield* Sequence.make("thing-ids");
    const edits = (yield* Undo.make("edits")).over([things, next], { restores: [] });
    type Add = {
      readonly text: string;
      readonly key: string;
      readonly part?: number;
      readonly fail?: boolean;
    };
    const keep = <R>(id: Effect.Effect<string, never, R>, { fail, text }: Add) =>
      Effect.gen(function* () {
        const thing = { id: yield* id, text };
        yield* State.update(things, (all) => [...all, thing]);
        if (fail === true) return yield* new Refused({ id: thing.id });
        return thing;
      });
    return {
      outputs: { all: State.get(things), ...edits.outputs },
      reads: {},
      inputs: {
        counter: (add: Add) =>
          keep(
            Effect.map(
              State.modify(next, (n) => [n, n + 1]),
              (n) => `c${n}`,
            ),
            add,
          ),
        sequence: (add: Add) =>
          keep(
            Effect.map(sequence.next, (n) => `s${n}`),
            add,
          ),
        // One message may make more than one thing, so the id is the message id and a part number.
        message: (add: Add) => keep(Effect.succeed(`m:${add.key}/${add.part ?? 0}`), add),
        random: (add: Add) =>
          keep(
            Effect.sync(() => `r:${crypto.randomUUID()}`),
            add,
          ),
        ...edits.inputs,
      },
    };
  }),
);

/** The host's part: the message id goes into the payload, where the step can read it. */
export const send = (to: Opened, way: Way, text: string, id: string): Promise<{ id: string }> =>
  to.ask(way, { text, key: id }, id);
