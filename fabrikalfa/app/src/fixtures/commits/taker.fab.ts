// Takes one commit and a list of them, with the shared checks of the Fabrika pack, and says both.
import { CommitId, CommitIds } from "@kalfa/fabrika/checks";
import { Program } from "@kalfa/program";

const { Schema } = Program;
const fields = { commit: CommitId, commits: CommitIds };
export const declaration = Program.make("taker", {
  args: {},
  inputs: { take: Schema.Struct(fields).annotate({ actions: [] }) },
  events: {
    took: Program.say(Schema.Struct(fields).annotate({ final: true }), ({ commit, commits }) => ({
      _tag: "notice",
      text: ["took", commit, "and", ...commits].join(" "),
    })),
  },
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
export const implementation = Program.implement(declaration, {
  inputs: { take: (given) => Program.emit(declaration, "took", given) },
});
