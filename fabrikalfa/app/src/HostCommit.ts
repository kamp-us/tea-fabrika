import { CodeHost, Errors, HostCommit, Write } from "@kalfa/codehost";
import { Effect, Match, Schema } from "effect";

import { RequestId } from "./RequestId.ts";

const Repository = HostCommit.HostCommit.fields.repository
  .check(
    Schema.makeFilter((repository) => repository === "kamp-us/tea-fabrika", {
      title: "the fabrikalfa repository",
    }),
  )
  .pipe(Schema.brand("fabrikalfa/HostCommitRepository"));
const Branch = HostCommit.OnBranch.fields.branch
  .check(
    Schema.makeFilter((branch) => branch.startsWith("fabrikalfa/try/"), {
      title: "a fabrikalfa throwaway branch",
    }),
  )
  .pipe(Schema.brand("fabrikalfa/ThrowawayBranch"));
const CommitId = HostCommit.OnBranch.fields.parent;

export const Wanted = Schema.toCodecJson(
  Schema.TaggedStruct("CommitOnBranch", {
    request: RequestId,
    repository: Repository,
    on: Schema.TaggedStruct("OnBranch", { branch: Branch, parent: CommitId }),
    changes: HostCommit.Changes,
    message: HostCommit.Message,
  }),
);

export const Target = Schema.Struct({ repository: Repository, branch: Branch, old: CommitId });

const Failure = Schema.Union([
  Schema.Struct({
    reason: Schema.Literals([
      "no_such_commit",
      "not_a_file",
      "path_in_the_way",
      "no_change",
      "ref_moved",
      "ref_in_the_way",
      "host_unavailable",
      "host_unreadable",
      "write_may_have_applied",
    ]),
  }),
  Schema.Struct({
    reason: Schema.Literal("host_refused"),
    refused: Errors.HostRefused.fields.reason,
  }),
]);

export const Result = Schema.TaggedUnion({
  Committed: { next: CommitId },
  Failed: { why: Failure },
});

type Result = typeof Result.Type;

const failed = (reason: Exclude<(typeof Failure.Type)["reason"], "host_refused">): Result => ({
  _tag: "Failed",
  why: { reason },
});

export const uncertain = failed("write_may_have_applied");

export const write = ({ repository, on, changes, message }: typeof Wanted.Type) =>
  CodeHost.CommitWriter.use((writer) =>
    writer.write(
      Write.Write.commit(
        new HostCommit.HostCommit({
          repository,
          on: new HostCommit.OnBranch(on),
          changes,
          message,
        }),
      ),
    ),
  ).pipe(
    Effect.match({
      onSuccess: (next): Result => ({ _tag: "Committed", next }),
      onFailure: (error): Result =>
        Match.valueTags(error, {
          NoSuchCommit: () => failed("no_such_commit"),
          NotAFile: () => failed("not_a_file"),
          PathInTheWay: () => failed("path_in_the_way"),
          NoChange: () => failed("no_change"),
          RefMoved: () => failed("ref_moved"),
          RefInTheWay: () => failed("ref_in_the_way"),
          HostUnavailable: () => failed("host_unavailable"),
          HostUnreadable: () => failed("host_unreadable"),
          HostRefused: ({ reason }): Result => ({
            _tag: "Failed",
            why: { reason: "host_refused", refused: reason },
          }),
          WriteMayHaveApplied: () => uncertain,
        }),
    }),
  );
