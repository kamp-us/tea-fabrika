// Test helpers for a typecheck law that lives in a Promise-based file (typecheck.integration.test.ts), so that file
// need not import Effect. The file name is the one
// code-graph reads as test support (`test-helper.ts`). Ticket 766, today's tooling (0113), following
// fabrika/'s rules (0033).
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer } from "effect";

import { type Command, Commands, type Ended } from "./Commands.ts";
import * as CommandsProcess from "./CommandsProcess.ts";

/** Runs `commands` one after another on CommandsProcess.layer over Node's own spawner, real processes. */
export const commandsOnNode = (commands: ReadonlyArray<Command>) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const run = (yield* Commands).run;
      const ended: Array<Ended> = [];

      for (const command of commands) {
        ended.push(yield* run(command));
      }

      return ended;
    }).pipe(Effect.provide(Layer.provide(CommandsProcess.layer, NodeServices.layer))),
  );
