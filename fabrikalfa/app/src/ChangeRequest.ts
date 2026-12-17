// oxlint-disable-next-line no-restricted-imports -- edge: signed change request asks use Code hosting's schemas and writers (X1)
import {
  ChangeRequest,
  ChangeRequests,
  type CodeHost,
  Comment,
  type Errors,
  RepositoryPath,
} from "@kalfa/codehost";
import type { RemoteLedger } from "@kalfa/ledger";
import { DateTime, Effect, Match, Schema } from "effect";

import {
  ChangeRequestCloseAttempt,
  ChangeRequestOpenAttempt,
  keep,
  type Record,
} from "./Record.ts";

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

type OpenResult = ChangeRequestOpenAttempt["result"];
type CloseResult = ChangeRequestCloseAttempt["result"];
type Attempt = ChangeRequestOpenAttempt | ChangeRequestCloseAttempt;

const uncertain = { _tag: "Failed", why: { reason: "write_may_have_applied" } } as const;
const writeReasons = {
  HostUnavailable: () => ({ reason: "host_unavailable" }) as const,
  HostRefused: ({ reason }: Errors.HostRefused) =>
    ({ reason: "host_refused", refused: reason }) as const,
  WriteMayHaveApplied: () => uncertain.why,
};

export interface Response {
  readonly code: 200 | 502 | 503;
  readonly records: ReadonlyArray<Record>;
}

const recordAttempt = <A extends Attempt["result"], R>(
  write: Effect.Effect<A, never, R>,
  make: (at: DateTime.Utc, result: A | typeof uncertain) => Attempt,
  records: ReadonlyArray<Record>,
): Effect.Effect<Response, never, R | RemoteLedger> => {
  const finish = Effect.fnUntraced(function* (result: A | typeof uncertain) {
    const attempt = make(yield* DateTime.now, result);
    const append = keep(attempt, 0);
    return yield* append.pipe(
      Effect.catchTags({
        Unreachable: () => append,
        BadRow: () => append,
        StorageFailed: () => append,
      }),
      Effect.as(attempt),
    );
  });

  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const result = yield* restore(write).pipe(
        Effect.onInterrupt(() => Effect.ignore(finish(uncertain))),
      );
      return yield* finish(result).pipe(
        Effect.match({
          onSuccess: (attempt): Response => ({
            code: result._tag === "Failed" ? 502 : 200,
            records: [...records, attempt],
          }),
          onFailure: (): Response => ({ code: 503, records }),
        }),
      );
    }),
  );
};

export const write = (
  wanted: Wanted,
  fields: Pick<Attempt, "asker" | "ask">,
  records: ReadonlyArray<Record>,
): Effect.Effect<
  Response,
  never,
  CodeHost.CodeHost | CodeHost.OpenWriter | CodeHost.CloseWriter | RemoteLedger
> =>
  Wanted.match(wanted, {
    OpenChangeRequest: ({ repository, source, target, title, description }) =>
      recordAttempt(
        ChangeRequests.openOrFind(
          repository,
          new ChangeRequests.OpenAsk({
            source: { repository, name: source },
            target,
            title,
            description: description ?? "",
            draft: true,
          }),
        ).pipe(
          Effect.match({
            onSuccess: ({ id, _tag }): OpenResult => ({ _tag: "FoundOrOpened", id, state: _tag }),
            onFailure: (error): OpenResult => ({
              _tag: "Failed",
              why: Match.valueTags(error, {
                ...writeReasons,
                HostUnreadable: () => ({ reason: "host_unreadable" }) as const,
                TooMany: () => ({ reason: "too_many" }) as const,
                NoSuchBranch: () => ({ reason: "no_such_branch" }) as const,
              }),
            }),
          }),
        ),
        (at, result) =>
          new ChangeRequestOpenAttempt({
            ...fields,
            at,
            for: { repository, source, target },
            result,
          }),
        records,
      ),
    CloseChangeRequest: ({ on, note }) =>
      recordAttempt(
        ChangeRequests.close(on, note).pipe(
          Effect.match({
            onSuccess: (): CloseResult => ({ _tag: "Closed" }),
            onFailure: (error): CloseResult => ({
              _tag: "Failed",
              why: Match.valueTags(error, {
                ...writeReasons,
                NoSuchChangeRequest: () => ({ reason: "no_such_change_request" }) as const,
                ChangeRequestEnded: () => ({ reason: "change_request_ended" }) as const,
              }),
            }),
          }),
        ),
        (at, result) => new ChangeRequestCloseAttempt({ ...fields, at, for: on, result }),
        records,
      ),
  });
