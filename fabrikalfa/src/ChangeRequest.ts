// oxlint-disable-next-line no-restricted-imports -- edge: signed change request asks use Code hosting's schemas (X1)
import { ChangeRequest, Comment, RepositoryPath } from "@kalfa/codehost";
import { Schema } from "effect";

const Wanted = Schema.TaggedUnion({
  OpenChangeRequest: {
    repository: RepositoryPath.RepositoryPath,
    source: ChangeRequest.SourceBranch.fields.name,
    target: ChangeRequest.SourceBranch.fields.name,
    title: Schema.String.check(Schema.isPattern(/[^\p{White_Space}]/u)),
    description: Schema.optionalKey(Schema.String),
  },
  CloseChangeRequest: {
    on: ChangeRequest.ChangeRequestId,
    note: Comment.Text,
  },
});

export type Wanted = typeof Wanted.Type;

export const decode = Schema.decodeUnknownOption(Wanted, { onExcessProperty: "error" });

/** Both relations are required for either write because GitHub opens both with one permission. */
export const actions = ["open", "close"] as const;
