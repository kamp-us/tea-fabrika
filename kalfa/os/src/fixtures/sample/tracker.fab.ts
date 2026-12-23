import { Process, Program } from "@kalfa/program";

import { Work, work } from "./worker.fab.ts";

/** A service that starts well and does its work a moment later, where a law can make it die. */
export const declaration = Program.make("tracker", {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Work, contract: work }],
});
export const implementation = Program.implement(declaration, {
  inputs: {},
  init: () =>
    Program.gen(function* () {
      yield* Process.startTimer(10);
    }),
  timeout: () =>
    Program.gen(function* () {
      yield* (yield* Work).call("worked");
    }),
});
