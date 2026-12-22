import { CodeHost, Comment, Issue, Write } from "@kalfa/codehost";
import type { RemoteLedger } from "@kalfa/ledger";
import { Effect, type Layer, Match, Schema } from "effect";

import * as BotWrite from "./BotWrite.ts";
import { CommentWritten, type Record } from "./Record.ts";
import { RequestId } from "./RequestId.ts";
import * as Target from "./Target.ts";

export const Wanted = Schema.TaggedStruct("CommentOnIssue", {
  request: RequestId,
  on: Issue.IssueId,
  text: Comment.Text,
});

type Result = CommentWritten["result"];

const uncertain: Result = { _tag: "Failed", why: { reason: "write_may_have_applied" } };

/**
 * The answer of an issue comment: its code and every record the ask kept, in order. 409 says why the gate refused the start.
 *
 * @category models
 */
export type Response =
  | { readonly code: 200 | 502 | 503; readonly records: ReadonlyArray<Record> }
  | {
      readonly code: 409;
      readonly records: ReadonlyArray<Record>;
      readonly refused: BotWrite.Refusal;
    };

/**
 * Posts one issue comment through `BotWrite.run`: its start kept on the issue's target stream, then the post over `host`, then its result.
 *
 * @category writes
 */
export const post = <R>(
  wanted: typeof Wanted.Type,
  asking: BotWrite.Asking,
  records: ReadonlyArray<Record>,
  host: Layer.Layer<CodeHost.CommentWriter, never, R>,
): Effect.Effect<Response, never, R | RemoteLedger> =>
  BotWrite.run({
    asking,
    operation: "comment",
    target: Target.Target.cases.Numbered.make({
      repository: asking.repository,
      number: wanted.on.number,
    }),
    host,
    call: CodeHost.CommentWriter.use((writer) =>
      writer.write(Write.Write.comment(new Comment.OnIssue({ id: wanted.on }), wanted.text)),
    ).pipe(
      Effect.match({
        onSuccess: ({ link }): Result => ({ _tag: "Posted", link }),
        onFailure: (error): Result =>
          Match.valueTags(error, {
            HostUnavailable: (): Result => ({
              _tag: "Failed",
              why: { reason: "host_unavailable" },
            }),
            HostRefused: ({ reason }): Result => ({
              _tag: "Failed",
              why: { reason: "host_refused", refused: reason },
            }),
            HostUnreadable: (): Result => ({ _tag: "Failed", why: { reason: "host_unreadable" } }),
            WriteMayHaveApplied: () => uncertain,
          }),
      }),
    ),
    lost: uncertain,
    settle: (at, result) =>
      new CommentWritten({ asker: asking.asker, ask: asking.ask, at, for: wanted.on, result }),
    records,
  }).pipe(
    Effect.map((ran): Response =>
      BotWrite.Ran.$match(ran, {
        Refused: ({ reason, records: kept }): Response => ({
          code: 409,
          records: kept,
          refused: reason,
        }),
        Unsaved: ({ records: kept }): Response => ({ code: 503, records: kept }),
        Unrecorded: ({ records: kept }): Response => ({ code: 503, records: kept }),
        Done: ({ result, records: kept }): Response => ({
          code: result._tag === "Posted" ? 200 : 502,
          records: kept,
        }),
      }),
    ),
  );
