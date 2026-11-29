// BranchesTest.layer: the Branches service in memory, on one model of a checkout's branches. A tip
// the model does not name fails, as git does on an unknown object.
import { Effect, Layer } from "effect";
import { Branches, BranchesError } from "./Branches.ts";

export type Model = {
  /** Commits origin/main holds that each tip does not; a tip it does not name fails `behind`. */
  readonly behind?: Readonly<Record<string, number>>;
};

export const layer = (model: Model): Layer.Layer<Branches> =>
  Layer.succeed(
    Branches,
    Branches.of({
      refresh: Effect.void,
      behind: (tip) => {
        const n = model.behind?.[tip];

        return n === undefined
          ? Effect.fail(BranchesError.make({ command: "rev-list", reason: `unknown ${tip}` }))
          : Effect.succeed(n);
      },
    }),
  );
