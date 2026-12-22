import { Program } from "@kalfa/program";

const { Schema } = Program;

/** How old the last successful review check may be, for a job whose start does not say. */
export const reviewMaxAge = {
  operation: "reviewMaxAge",
  version: "1",
  input: Schema.Struct({}),
  answer: Schema.Duration,
  events: {},
} as const;

/** The project's own settings, as `@config` in a script. A job's runner reads the accepted answers itself, so this program runs nothing for it. */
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
