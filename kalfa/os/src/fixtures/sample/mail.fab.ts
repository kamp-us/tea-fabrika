import { Program } from "@kalfa/program";

const { Schema } = Program;
/** What this program asks, which the small project beside this pack has no host for. */
export const post = {
  role: "mail",
  operation: "post",
  path: [],
  version: "1",
  input: Schema.String,
  answer: Schema.Void,
  events: {},
} as const;
export class Mail extends Program.Service<Mail, Program.Provider<typeof post>>()(
  "test/sample/Mail",
) {}
export const declaration = Program.make("mail", {
  args: {},
  inputs: {},
  events: {},
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Mail, contract: post }],
});
export const implementation = Program.implement(declaration, {
  inputs: {},
  init: () =>
    Program.gen(function* () {
      yield* (yield* Mail).call("began");
    }),
});
