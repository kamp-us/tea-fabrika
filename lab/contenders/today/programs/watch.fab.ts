import { Program } from "@kalfa/program";

const { Schema } = Program;
const Change = Schema.Struct({ path: Schema.NonEmptyString, status: Schema.NonEmptyString });
/** Which files differ from the last commit in one folder. It changes nothing there. */
export const scan = {
  role: "worktree",
  operation: "changes",
  path: [],
  version: "1",
  input: Schema.Struct({ folder: Schema.NonEmptyString }),
  answer: Schema.Array(Change),
  events: {},
} as const;
export class Worktree extends Program.Service<Worktree, Program.Provider<typeof scan>>()(
  "@kalfa/first/Worktree",
) {}
const events = {
  scanned: Program.say(Schema.Struct({ changes: Schema.Array(Change) }), ({ changes }) => ({
    _tag: "notice",
    text: changes.length === 0 ? "nothing changed" : changes.map((c) => c.path).join(" · "),
  })),
};
/** Looks for local Git changes, only when a person asks. */
export const declaration = Program.make("watch", {
  args: { folder: Schema.NonEmptyString },
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    scan: Schema.Struct({}).annotate({ actions: ["changes"], description: "Look once." }),
  },
  needs: [{ service: Worktree, contract: scan }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    scan: (_, { args }) =>
      Program.gen(function* () {
        const changes = yield* (yield* Worktree).call({ folder: args.folder });
        yield* Program.emit(declaration, "scanned", { changes });
      }),
  },
});
