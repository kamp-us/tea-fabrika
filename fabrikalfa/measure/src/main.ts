/** `pnpm measure`: the command, and the one place that joins the Layers. */
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";

/** Runs the command. 0 when it answered, 1 when it could not. */
export const program = (_args: ReadonlyArray<string>) => Effect.die(new Error("not built"));

if (import.meta.main) {
  NodeRuntime.runMain(
    program(process.argv.slice(2)).pipe(
      Effect.provide([NodeServices.layer, FetchHttpClient.layer]),
    ),
  );
}
