import { Program } from "@kalfa/program";

const { Schema } = Program;
/** What this pack's program asks of the project that runs it. */
export const work = {
  role: "work",
  operation: "do",
  path: [],
  version: "1",
  input: Schema.String,
  answer: Schema.Void,
  events: {},
} as const;
export class Work extends Program.Service<Work, Program.Provider<typeof work>>()(
  "test/sample/Work",
) {}
export const declaration = Program.make("worker", {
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
      yield* (yield* Work).call("began");
    }),
});
