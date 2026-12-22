import { Program } from "@kalfa/program";
import { Work, work } from "./worker.fab.ts";
const { Schema } = Program;
export const declaration = Program.make("job", {
  args: { age: Schema.Duration }, inputs: { go: Schema.Struct({}).annotate({ actions: [] }) }, events: {}, outputs: {},
  startup: { actions: [] }, needs: [{ service: Work, contract: work }],
});
export const implementation = Program.implement(declaration, {
  inputs: { go: () => Program.void },
  init: ({ age }: any) => Program.gen(function* () { yield* (yield* Work).call("age " + JSON.stringify(age)); }),
} as never);
