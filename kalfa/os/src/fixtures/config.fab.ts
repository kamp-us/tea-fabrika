import { Program } from "@kalfa/program";

/** What this small project answers for its own settings. */
export const reviewMaxAge = {
  operation: "reviewMaxAge",
  version: "1",
  input: Program.Schema.Struct({}),
  answer: Program.Schema.Duration,
  events: {},
} as const;

export const declaration = Program.make("config", {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  provides: [reviewMaxAge],
  needs: [],
});
export const implementation = Program.implement(declaration, { inputs: {} });
