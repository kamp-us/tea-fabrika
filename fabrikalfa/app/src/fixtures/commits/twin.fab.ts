// Gives the same as `giver`, with equal checks that it writes itself.
import { Program } from "@kalfa/program";

const { Schema } = Program;
const CommitId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u)).annotate({
  identifier: "commit",
});
const CommitIds = Schema.Array(CommitId).check(Schema.isMinLength(1));
/** A typed line gives a list as JSON text. */
const text = Schema.fromJsonString(CommitIds);
const read = Schema.decodeUnknownOption(text);
const events = {
  gave: Schema.Struct({ commit: CommitId, commits: CommitIds }),
};
export const declaration = Program.make("twin", {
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
