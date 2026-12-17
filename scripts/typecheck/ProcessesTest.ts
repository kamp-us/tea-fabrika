// ProcessesTest.layer: the Processes service in memory, on one table of processes a law sets. It
// runs no pgrep and no ps. Today's tooling (0113), following fabrika/'s rules (0033).
import { Effect, Layer } from "effect";

import { type Listing, Processes } from "./Processes.ts";

export type Table = {
  /** Each pid's command line; a pid with none reads as `""`, as ps answers where it cannot read it. */
  readonly args: Map<number, string>;
  /** pgrep's answers, one per call, in turn; once one is left it repeats. */
  named: ReadonlyArray<Listing>;
  /** Each name pgrep was asked for, in order. */
  readonly asked: Array<string>;
};

/** A fresh table: nothing runs, and pgrep lists `named` in turn. */
export const table = (named: ReadonlyArray<Listing>): Table => ({
  args: new Map(),
  named,
  asked: [],
});

/** The service over the shared table `t`. */
export const layer = (t: Table): Layer.Layer<Processes> =>
  Layer.succeed(
    Processes,
    Processes.of({
      named: (name) =>
        Effect.suspend(() => {
          t.asked.push(name);
          const [first, ...rest] = t.named;

          if (first === undefined) {
            return Effect.die(new Error("ProcessesTest: the law gave pgrep no answer"));
          }

          if (rest.length > 0) {
            t.named = rest;
          }

          return Effect.succeed(first);
        }),
      args: (pid) => Effect.sync(() => t.args.get(pid) ?? ""),
    }),
  );
