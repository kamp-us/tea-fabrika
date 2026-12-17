// oxlint-disable-next-line no-restricted-imports -- edge: the signed comment ask uses the typed Code hosting writer (X1)
import { CodeHost, Comment, Issue, Write } from "@kalfa/codehost";
import type { RemoteLedger } from "@kalfa/ledger";
import { DateTime, Effect, Match, Schema } from "effect";

import { CommentWritten, keep, type Record } from "./Record.ts";

export const Wanted = Schema.TaggedStruct("CommentOnIssue", {
  on: Issue.IssueId,
  text: Comment.Text,
});

type Result = CommentWritten["result"];

const uncertain: Result = { _tag: "Failed", why: { reason: "write_may_have_applied" } };

export interface Response {
  readonly code: 200 | 502 | 503;
  readonly records: ReadonlyArray<Record>;
}

export const post = (
  wanted: typeof Wanted.Type,
  fields: Pick<CommentWritten, "asker" | "ask">,
  records: ReadonlyArray<Record>,
): Effect.Effect<Response, never, CodeHost.CommentWriter | RemoteLedger> => {
  const finish = Effect.fnUntraced(function* (result: Result) {
    const written = new CommentWritten({
      ...fields,
      at: yield* DateTime.now,
      for: wanted.on,
      result,
    });
    const append = keep(written, 0);
    return yield* append.pipe(
      Effect.catchTags({
        Unreachable: () => append,
        BadRow: () => append,
        StorageFailed: () => append,
      }),
      Effect.as(written),
    );
  });

  const write = CodeHost.CommentWriter.use((writer) =>
    writer.write(Write.Write.comment(new Comment.OnIssue({ id: wanted.on }), wanted.text)),
  );

  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const result = yield* restore(write).pipe(
        Effect.onInterrupt(() => Effect.ignore(finish(uncertain))),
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
              HostUnreadable: (): Result => ({
                _tag: "Failed",
                why: { reason: "host_unreadable" },
              }),
              WriteMayHaveApplied: () => uncertain,
            }),
        }),
      );

      return yield* finish(result).pipe(
        Effect.match({
          onSuccess: (written): Response => ({
            code: Match.valueTags(result, { Posted: (): 200 => 200, Failed: (): 502 => 502 }),
            records: [...records, written],
          }),
          onFailure: (): Response => ({ code: 503, records }),
        }),
      );
    }),
  );
};
