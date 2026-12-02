import { RemoteLedger, Revision } from "@kalfa/ledger";
import { DateTime, Effect, Match, Schema, Stream } from "effect";
import { RecordJson, STREAM, type Record, variableStream } from "./Record.ts";

const commentLink =
  /^https:\/\/github\.com\/([a-zA-Z0-9-]+\/[a-zA-Z0-9._-]+)\/issues\/([1-9][0-9]*)#issuecomment-[1-9][0-9]*$/u;
const IntendedLink = Schema.String.check(Schema.isPattern(commentLink));
const FeedRow = Schema.Struct({
  action: Schema.Literals(["permission check", "access grant", "issue comment", "repository variable write"]),
  outcome: Schema.Literals([
    "allowed",
    "refused",
    "granted",
    "failed",
    "posted",
    "unknown",
    "started",
    "written",
    "unchanged",
    "resolved",
  ]),
  link: Schema.optional(IntendedLink),
});
const Feed = Schema.Struct({ rows: Schema.Array(FeedRow) });
const decode = Schema.decodeUnknownEffect(RecordJson);
const encode = Schema.encodeEffect(Feed);

class UnintendedLink extends Schema.TaggedError<UnintendedLink, { readonly brand: unique symbol }>()(
  "UnintendedLink",
  {},
) {}

const rowOf = (record: Record): Effect.Effect<typeof FeedRow.Type, UnintendedLink> =>
  Match.valueTags(record, {
    Decided: ({ result }) => Effect.succeed({ action: "permission check", outcome: result } as const),
    Granted: () => Effect.succeed({ action: "access grant", outcome: "granted" } as const),
    GrantFailed: () => Effect.succeed({ action: "access grant", outcome: "failed" } as const),
    CommentWritten: ({ for: issue, result }) => {
      if (result._tag === "Failed") {
        const outcome = result.why.reason === "write_may_have_applied" ? "unknown" : "failed";
        return Effect.succeed({ action: "issue comment", outcome } as const);
      }
      const match = commentLink.exec(result.link);
      if (match?.[1] !== issue.repository || match[2] !== String(issue.number)) {
        return Effect.fail(new UnintendedLink());
      }
      return Effect.succeed({ action: "issue comment", outcome: "posted", link: result.link } as const);
    },
    VariableWriteStarted: () => Effect.succeed({ action: "repository variable write", outcome: "started" } as const),
    VariableWriteFinished: ({ result }) =>
      Effect.succeed({ action: "repository variable write", outcome: result } as const),
    VariableWriteResolved: () => Effect.succeed({ action: "repository variable write", outcome: "resolved" } as const),
  });

/** A Feed read either projects every record from the two streams or returns no Feed at all. */
export const read = RemoteLedger.use((ledger) =>
  Stream.fromIterable([STREAM, variableStream]).pipe(
    Stream.flatMap((stream) => ledger.read(stream, Revision.make(0))),
    Stream.mapEffect((entry) => Effect.map(decode(entry.body), (record) => ({ record, position: entry.position }))),
    Stream.runCollect,
    Effect.map((entries) =>
      entries.toSorted((a, b) => DateTime.Order(b.record.at, a.record.at) || b.position - a.position),
    ),
    Effect.flatMap((entries) => Effect.forEach(entries, ({ record }) => rowOf(record))),
    Effect.flatMap((rows) => encode({ rows })),
  ),
);
