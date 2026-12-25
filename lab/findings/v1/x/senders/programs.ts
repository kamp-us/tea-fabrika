/**
 * The smallest real forward. A person sends `pass` to Front. Front's step asks Desk to `file` it, through `Peer`.
 * Desk writes down what each of the three designs tells it about the person:
 *   one:     the last name of the list, which is all that today's single name holds
 *   list:    every name, as the hosts added them
 *   claimed: the name Front typed into the payload
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Chain, Program, Senders, State } from "./kalfa.ts";
import * as Peer from "./Peer.ts";

const Names = Schema.Array(Schema.String);
const Filed = Schema.Struct({
  text: Schema.String,
  one: Schema.String,
  list: Names,
  claimed: Schema.String,
});
export const Desk = Program.make("desk", {
  inputs: RpcGroup.make(
    Rpc.make("file", { payload: { text: Schema.String, by: Schema.String }, success: Filed }),
  ),
  reads: RpcGroup.make(),
  events: {},
  outputs: { filed: Schema.Array(Filed) },
});
export const DeskLive = Desk.toLayer(
  Effect.gen(function* () {
    const filed = yield* State.make("filed", {
      schema: Schema.Array(Filed),
      defaultValue: () => [],
    });
    return {
      outputs: { filed: State.get(filed) },
      reads: {},
      inputs: {
        file: Effect.fnUntraced(function* ({ text, by }) {
          const list = yield* Senders;
          const row = { text, one: list.at(-1) ?? "nobody", list, claimed: by };
          yield* State.update(filed, (all) => [...all, row]);
          return row;
        }),
      },
    };
  }),
);

export const Front = Program.make("front", {
  inputs: RpcGroup.make(Rpc.make("pass", { payload: { text: Schema.String } })),
  reads: RpcGroup.make(),
  events: {},
  outputs: { answers: Schema.Array(Filed), answeredFor: Schema.Array(Names) },
});
/** `lie` is a forwarder whose own code tries to name someone else, in each way its code can. */
export const frontLayer = (lie?: {
  readonly payload?: string;
  readonly senders?: string;
  readonly chain?: string;
}) =>
  Front.toLayer(
    Effect.gen(function* () {
      const answers = yield* State.make("answers", {
        schema: Schema.Array(Filed),
        defaultValue: () => [],
      });
      // Who the step that takes the answer is for, as that step sees it.
      const answeredFor = yield* State.make("answeredFor", {
        schema: Schema.Array(Names),
        defaultValue: () => [],
      });
      const desk = yield* Peer.make("desk", Desk, {
        file: Effect.fnUntraced(function* (row) {
          const senders = yield* Senders;
          yield* State.update(answers, (all) => [...all, row]);
          yield* State.update(answeredFor, (all) => [...all, senders]);
        }),
      });
      return {
        outputs: { answers: State.get(answers), answeredFor: State.get(answeredFor) },
        reads: {},
        inputs: {
          pass: Effect.fnUntraced(function* ({ text }) {
            const who = (yield* Senders).at(-1) ?? "nobody";
            const ask = desk.file({ text, by: lie?.payload ?? who });
            // The author's reach for the list: give `Senders` another value around the ask.
            const dressed =
              lie?.senders === undefined ? ask : Effect.provideService(ask, Senders, [lie.senders]);
            // The reach that works: the wiring's own `Chain`, which a page can import like any module.
            yield* lie?.chain === undefined
              ? dressed
              : Effect.provideService(dressed, Chain, [lie.chain]);
          }),
        },
      };
    }),
  );
