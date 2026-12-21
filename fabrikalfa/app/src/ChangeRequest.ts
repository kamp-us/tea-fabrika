import {
  ChangeRequest,
  ChangeRequests,
  type CodeHost,
  Comment,
  type Errors,
  RepositoryPath,
} from "@kalfa/codehost";
import type { RemoteLedger } from "@kalfa/ledger";
import { Effect, type Layer, Match, Schema } from "effect";

import * as BotWrite from "./BotWrite.ts";
import {
  ChangeRequestCloseAttempt,
  ChangeRequestNoteAttempt,
  ChangeRequestOpenAttempt,
  type Record,
} from "./Record.ts";
import { RequestId } from "./RequestId.ts";
import * as Target from "./Target.ts";

export const Wanted = Schema.TaggedUnion({
  OpenChangeRequest: {
    request: RequestId,
    repository: RepositoryPath.RepositoryPath,
    source: ChangeRequest.SourceBranch.fields.name,
    target: ChangeRequest.SourceBranch.fields.name,
    title: Schema.String.check(Schema.isPattern(/[^\p{White_Space}]/u)),
    description: Schema.optionalKey(Schema.String),
  },
  CloseChangeRequest: {
    request: RequestId,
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
type NoteResult = ChangeRequestNoteAttempt["result"];

const uncertain = { _tag: "Failed", why: { reason: "write_may_have_applied" } } as const;
const writeReasons = {
  HostUnavailable: () => ({ reason: "host_unavailable" }) as const,
  HostRefused: ({ reason }: Errors.HostRefused) =>
    ({ reason: "host_refused", refused: reason }) as const,
  WriteMayHaveApplied: () => uncertain.why,
};

/**
 * The answer of a change request write: its code and every record the ask kept, in order. 409 says why the gate refused a start.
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

/** The host a change request write is sent through, provided only inside `BotWrite.run` once its start is kept. */
export type Host =
  | CodeHost.CodeHost
  | CodeHost.OpenWriter
  | CodeHost.CloseWriter
  | CodeHost.CloseNoteWriter;

/** The answer of one run, when it ends the ask: a refusal, a start or result not kept, or a write that did not apply. */
const ended = <A extends { readonly _tag: string }>(ran: BotWrite.Ran<A>): Response | undefined =>
  BotWrite.Ran.$match(ran, {
    Refused: ({ reason, records }): Response => ({ code: 409, records, refused: reason }),
    Unsaved: ({ records }): Response => ({ code: 503, records }),
    Unrecorded: ({ records }): Response => ({ code: 503, records }),
    Done: ({ result, records }): Response | undefined =>
      result._tag === "Failed" ? { code: 502, records } : undefined,
  });

/**
 * Opens or finds a change request, or closes one and then posts its note, each through `BotWrite.run`: its start kept on its target's
 * stream, then the call over `host`, then its result. A close and its note are two writes with two results, and the note starts only after
 * the close applied.
 *
 * @category writes
 */
export const write = <R>(
  wanted: Wanted,
  asking: BotWrite.Asking,
  records: ReadonlyArray<Record>,
  host: Layer.Layer<Host, never, R>,
): Effect.Effect<Response, never, R | RemoteLedger> => {
  const fields = { asker: asking.asker, ask: asking.ask };
  return Wanted.match(wanted, {
    OpenChangeRequest: ({ repository, source, target, title, description }) =>
      BotWrite.run({
        asking,
        operation: "open",
        target: Target.Target.cases.Branches.make({
          repository: asking.repository,
          source,
          target,
        }),
        host,
        call: ChangeRequests.openOrFind(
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
        lost: uncertain,
        settle: (at, result) =>
          new ChangeRequestOpenAttempt({
            ...fields,
            at,
            for: { repository, source, target },
            result,
          }),
        records,
      }).pipe(Effect.map((ran): Response => ended(ran) ?? { code: 200, records: ran.records })),
    CloseChangeRequest: ({ on, note }) =>
      Effect.gen(function* (): Effect.fn.Return<Response, never, R | RemoteLedger> {
        const target = Target.Target.cases.Numbered.make({
          repository: asking.repository,
          number: on.number,
        });
        const closed = yield* BotWrite.run({
          asking,
          operation: "close",
          target,
          host,
          call: ChangeRequests.close(on).pipe(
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
          lost: uncertain,
          settle: (at, result) => new ChangeRequestCloseAttempt({ ...fields, at, for: on, result }),
          records,
        });
        const stop = ended(closed);
        if (stop !== undefined) return stop;

        // Only after the close applied: the note is its own write, and never closes the pull again.
        const noted = yield* BotWrite.run({
          asking,
          operation: "closeNote",
          target,
          host,
          call: ChangeRequests.noteClose(on, note).pipe(
            Effect.match({
              onSuccess: (): NoteResult => ({ _tag: "Posted" }),
              onFailure: (error): NoteResult => ({
                _tag: "Failed",
                why: Match.valueTags(error, {
                  ...writeReasons,
                  HostUnreadable: () => ({ reason: "host_unreadable" }) as const,
                  NoSuchChangeRequest: () => ({ reason: "no_such_change_request" }) as const,
                }),
              }),
            }),
          ),
          lost: uncertain,
          settle: (at, result) => new ChangeRequestNoteAttempt({ ...fields, at, for: on, result }),
          records: closed.records,
        });
        const answer: Response = ended(noted) ?? { code: 200, records: noted.records };
        return answer;
      }),
  });
};
