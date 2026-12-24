import { Program } from "@kalfa/program";

const { Schema } = Program;
/** It says something once it hears its start message. */
export const declaration = Program.make("source", {
  args: {},
  inputs: { "@wake": Schema.Struct({}).annotate({ actions: [] }) },
  events: { made: Schema.Struct({ n: Schema.Int }) },
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
export const implementation = Program.implement(declaration, {
  inputs: { "@wake": () => Program.emit(declaration, "made", { n: 1 }) },
});
