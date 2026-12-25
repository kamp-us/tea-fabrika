/** Watch on candidate 2: a scan is outside work, and its answer tells the notebook, through the contract alone. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../candidates/joined/kalfa/index.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import { Notes } from "../candidate2/pages.ts";
import * as Peer from "./Peer.ts";

/** The outside world, for a test: a gate to hold a scan, and how often it ran. */
export const world: { hold: Promise<void> | undefined; runs: number } = {
  hold: undefined,
  runs: 0,
};

export const Watch = Program.make("watch", {
  inputs: RpcGroup.make(Rpc.make("scan", { payload: { folder: Schema.String } })),
  outputs: { told: Schema.Array(Schema.Number) },
});
export const watchLayer = Watch.toLayer(
  Effect.gen(function* () {
    const told = yield* State.make("told", {
      schema: Schema.Array(Schema.Number),
      defaultValue: () => [],
    });
    const notebook = yield* Peer.make("notebook", Notes, {
      save: (note) => State.update(told, (all) => [...all, note.id]),
    });
    const scan = yield* Command.make("scan", {
      payload: { folder: Schema.String },
      success: Schema.Array(Schema.String),
      run: ({ folder }) =>
        Effect.gen(function* () {
          world.runs++;
          if (world.hold !== undefined) yield* Effect.promise(() => world.hold!);
          return [`${folder}/a.ts`];
        }),
      onSuccess: (paths) =>
        Effect.forEach(paths, (path) => notebook.save({ text: `changed: ${path}` }), {
          discard: true,
        }),
    });
    return {
      outputs: { told: State.get(told) },
      reads: {},
      inputs: { scan: ({ folder }) => Command.request(scan, { folder }) },
    };
  }),
);
