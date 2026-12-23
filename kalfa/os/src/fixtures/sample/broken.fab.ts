import { Program } from "@kalfa/program";

/** A program whose own code throws before it is ready. */
export const declaration = Program.make("broken", {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
export const implementation = Program.implement(declaration, {
  inputs: {},
  init: () => {
    throw new TypeError("boom");
  },
});
