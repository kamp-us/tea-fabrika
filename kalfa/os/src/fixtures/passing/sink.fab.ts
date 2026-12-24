import { Program } from "@kalfa/program";

const { Schema } = Program;
export const declaration = Program.make("sink", {
  args: {},
  inputs: { take: Schema.Struct({ n: Schema.Int }).annotate({ actions: [] }) },
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
export const implementation = Program.implement(declaration, {
  inputs: { take: () => Program.gen(function* () {}) },
});
