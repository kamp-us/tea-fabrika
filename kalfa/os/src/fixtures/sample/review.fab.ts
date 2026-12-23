import { Program } from "@kalfa/program";

/** A step that takes an age. The scripts of this pack are built around it. */
export const declaration = Program.make("review", {
  args: { age: Program.Schema.Duration },
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
export const implementation = Program.implement(declaration, { inputs: {} });
