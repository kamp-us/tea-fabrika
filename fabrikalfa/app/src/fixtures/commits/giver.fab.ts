// Gives one commit and a list of them, with the shared checks of the Fabrika pack.
import { CommitId, CommitIds } from "@kalfa/fabrika/checks";
import { Program } from "@kalfa/program";

const { Schema } = Program;
/** A typed line gives a list as JSON text. */
const text = Schema.fromJsonString(CommitIds);
const read = Schema.decodeUnknownOption(text);
const events = {
  gave: Schema.Struct({ commit: CommitId, commits: CommitIds }),
};
export const declaration = Program.make("giver", {
  args: {
    commit: CommitId,
    commits: Schema.String.check(Schema.makeFilter((typed) => "value" in read(typed))),
  },
  inputs: { "@wake": Schema.Record(Schema.String, Schema.Never).annotate({ actions: [] }) },
  events,
  outputs: {},
  startup: { actions: [] },
  needs: [],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    "@wake": (_, { args: { commit, commits } }) =>
      Program.emit(declaration, "gave", { commit, commits: Schema.decodeUnknownSync(text)(commits) }),
  },
});
