/**
 * A bot write's request: its stream holds its id and digest, the one permit to send it, and its answer, so the same request sent again runs
 * only while nothing was sent, and a changed one is refused.
 *
 * **Details**
 *
 * Each request has its own stream, `fabrikalfa/requests/<asker>/<request id>`, with at most three entries. `Requested` is kept before anything
 * else happens for the ask, and its entry id is fixed, so the Ledger lets in one per request: a second send meets the first one's entry
 * (`IdReused`) and its digest is compared with the kept one in constant time.
 *
 * `Permitted` is the send permit: the one ask that may send this request's writes, and the target it writes. A run takes it after its grant and
 * before its first write start, at the revision it read. The revision picks the one winner: the first entry after it is the only one the Ledger
 * lets in there. The fixed id gives the gate one place to look, and tells a loser that a permit is kept. While none is kept nothing was sent,
 * and nothing can be before the permit is won, so the same request runs again with every check done now. Once one is kept that run may have
 * sent, and no other run ever does.
 *
 * `Answered` is the final answer: a 403 from a run a check refused, kept only while no permit is, or the holder's reply. A 503 is never one,
 * since it does not say what became of the request. Each is kept at the revision its run read, so a refused request never sends and a request
 * that sent never shows another run's refusal. A `Requested` with no `sends` was kept by a build that took no permit: its first run is its
 * only one, whatever became of it.
 *
 * The contents are never kept. The digest is an HMAC-SHA-256 under the Worker's own key, so a short note cannot be guessed back from it, and it
 * covers the asker and the whole ask, its tag and request id too, in the ask's own JSON form: a field added to an ask later is covered with no
 * change here. The form writes its fields in the schema's order, whatever order the asker sent, and `JSON.stringify` escapes a lone surrogate,
 * so two different asks never give the same bytes.
 */
import { type Entry, EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { Data, DateTime, Effect, Match, Option, Result, Schema, Stream } from "effect";
import type * as CryptoError from "effect/crypto/CryptoError";
import * as Mac from "effect/crypto/Mac";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";

import * as BotWrite from "./BotWrite.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Comment from "./Comment.ts";
import * as CommitWrite from "./CommitWrite.ts";
import * as HostCommit from "./HostCommit.ts";
import {
  append,
  appendAt,
  AskId,
  type KeepError,
  onceMore,
  Record,
  type WriteResult,
} from "./Record.ts";
import { type Identified, RequestDigest, RequestId } from "./RequestId.ts";
import { AskerName } from "./Settings.ts";
import * as Target from "./Target.ts";

const Wanted = Schema.Union([Comment.Wanted, ChangeRequest.Wanted, HostCommit.Wanted]);

/**
 * An ask for a bot write, as its asker sent it.
 *
 * @category models
 */
export type Wanted = typeof Wanted.Type;

/**
 * An ask for a bot write with the digest of its contents: what the grant route hands on once it has the key.
 *
 * @category models
 */
export type Digested = Wanted & { readonly digest: RequestDigest };

/**
 * The one target a request writes, on the repository its grant opened.
 *
 * @category models
 */
export const locate = (wanted: Wanted, repository: Target.Repository): Target.Target =>
  Match.valueTags(wanted, {
    CommentOnIssue: ({ on }) =>
      Target.Target.cases.Numbered.make({ repository, number: on.number }),
    CloseChangeRequest: ({ on }) =>
      Target.Target.cases.Numbered.make({ repository, number: on.number }),
    OpenChangeRequest: ({ source, target }) =>
      Target.Target.cases.Branches.make({ repository, source, target }),
    CommitOnBranch: ({ on }) => Target.Target.cases.Branch.make({ repository, branch: on.branch }),
  });

/** The digest key's length: 32 random bytes. */
const KEY_BYTES = 32;

/**
 * The digest key from its binding's value, or none when that is no text, no base64 or not 32 bytes. A line end in the text is skipped.
 *
 * @category digests
 */
export const readKey = (value: unknown): Effect.Effect<Option.Option<Mac.Key>> => {
  const bytes =
    typeof value === "string" ? Result.getSuccess(Base64.decode(value)) : Option.none<Uint8Array>();
  return Option.match(
    Option.filter(bytes, ({ length }) => length === KEY_BYTES),
    {
      onNone: () => Effect.succeedNone,
      onSome: (read) => Effect.option(Mac.key(Mac.hmacSha256, read)),
    },
  );
};

const encodeWanted = Schema.encodeSync(Schema.toCodecJson(Wanted));

/** What the digest is of, and its form: another form takes another name, so a digest of one never equals one of the other. */
const FORM = "fabrikalfa bot write 1";

/**
 * The digest of `asker`'s ask.
 *
 * @category digests
 */
export const digest = (
  key: Mac.Key,
  asker: AskerName,
  wanted: Wanted,
): Effect.Effect<RequestDigest, CryptoError.CryptoError, Mac.Mac> =>
  Mac.Mac.use((mac) =>
    mac.sign(key, new TextEncoder().encode(JSON.stringify([FORM, asker, encodeWanted(wanted)]))),
  ).pipe(Effect.map((tag) => RequestDigest.make(Hex.encode(tag))));

const fields = { asker: AskerName, ask: AskId, at: Schema.DateTimeUtc };

/**
 * The first entry of a request: who asked, under which ask its first run goes, its id and digest, and which ask it was. `sends` says that each
 * of its runs takes a send permit first; a row without it was kept before permits, so no permit there proves nothing.
 *
 * @category models
 */
export class Requested extends Schema.TaggedClass<Requested, { readonly brand: unique symbol }>()(
  "Requested",
  {
    ...fields,
    request: RequestId,
    digest: RequestDigest,
    for: Schema.Literals([
      "OpenChangeRequest",
      "CloseChangeRequest",
      "CommentOnIssue",
      "CommitOnBranch",
    ]),
    sends: Schema.optionalKey(Schema.Literal("by_permit")),
  },
) {}

/** The send permit: the one ask that may send its request's writes, and the target it writes. */
class Permitted extends Schema.TaggedClass<Permitted, { readonly brand: unique symbol }>()(
  "Permitted",
  { ...fields, request: RequestId, target: Target.Target },
) {}

/**
 * What a run answered: its status, its records, and why when the gate refused its start.
 *
 * @category models
 */
export const Reply = Schema.Struct({
  code: Schema.Literals([200, 403, 409, 502, 503]),
  records: Schema.Array(Record),
  refused: Schema.optionalKey(BotWrite.Refusal),
});

export type Reply = typeof Reply.Type;

/** The last entry of a request: the refusal that ended it before a permit, or what the permit's holder answered. */
class Answered extends Schema.TaggedClass<Answered, { readonly brand: unique symbol }>()(
  "Answered",
  { ...fields, reply: Reply },
) {}

/**
 * Why a request sends nothing: it changed under a used id, or its one run that may send has no answer kept, or none yet.
 *
 * @category models
 */
export const Refusal = Schema.Literals(["request_changed", "request_unanswered"]);

/**
 * The answer of a bot write: a run's, or a refusal of the request itself, an unanswered one with the ask of the run that may have sent and the
 * starts and results it kept so far.
 *
 * @category models
 */
export type Response =
  | Reply
  | {
      readonly code: 409;
      readonly records: readonly [];
      readonly refused: "request_changed";
    }
  | {
      readonly code: 409;
      readonly records: ReadonlyArray<Record>;
      readonly refused: "request_unanswered";
      readonly ask: AskId;
    };

/**
 * The answer of a request another run may have sent and whose outcome is not known, with that run's ask and what it kept so far.
 *
 * @category models
 */
export const unanswered = (ask: AskId, records: ReadonlyArray<Record> = []): Response => ({
  code: 409,
  records,
  refused: "request_unanswered",
  ask,
});

/**
 * What an earlier send left of the same request.
 *
 * @category models
 */
export type State = Data.TaggedEnum<{
  /** Kept before permits: its first run, `ask`, is its only one, and may have sent. */
  Single: { readonly ask: AskId; readonly reply: Option.Option<Reply> };
  /** No permit and no refusal: nothing was sent, and the next run may take the permit at `read`. */
  Unsent: { readonly read: Revision };
  /** Refused by a check, for good. */
  Refused: { readonly reply: Reply };
  /** A run holds the permit for `target`, and may have sent: its answer when one is kept. */
  Spent: {
    readonly holder: AskId;
    readonly target: Target.Target;
    readonly reply: Option.Option<Reply>;
  };
}>;

export const State = Data.taggedEnum<State>();

/**
 * What a request met when it was opened.
 *
 * @category models
 */
export type Opened = Data.TaggedEnum<{
  /** Its `Requested` is kept at `read`, and is this ask's own: run it. */
  First: { readonly read: Revision };
  /** An earlier send of the same request. */
  Same: { readonly state: State };
  /** An earlier request under the same id, with other contents or under another key. */
  Changed: {};
}>;

export const Opened = Data.taggedEnum<Opened>();

/**
 * The stream of one asker's request. Neither part can hold a `/`, so no two requests share one.
 *
 * @category models
 */
export const streamOf = (asker: AskerName, request: RequestId): string =>
  `fabrikalfa/requests/${asker}/${request}`;

/**
 * The entry id of every `Requested`: one per stream.
 *
 * @category models
 */
export const REQUESTED = EntryId.make("requested");

/**
 * The entry id of every `Permitted`: the one place the gate and a later run look for a request's permit.
 *
 * @category models
 */
export const PERMITTED = EntryId.make("permitted");

const ANSWERED = EntryId.make("answered");

const RequestedJson = Schema.toCodecJson(Requested);
const encodeRequested = Schema.encodeSync(RequestedJson);
const decodeRequested = Schema.decodeUnknownOption(RequestedJson);
const PermittedJson = Schema.toCodecJson(Permitted);
const encodePermitted = Schema.encodeSync(PermittedJson);
const decodePermitted = Schema.decodeUnknownOption(PermittedJson);
const AnsweredJson = Schema.toCodecJson(Answered);
const encodeAnswered = Schema.encodeSync(AnsweredJson);
const decodeAnswered = Schema.decodeUnknownOption(AnsweredJson);

/**
 * A `Requested` read back from an entry, or none when it does not read.
 *
 * @category models
 */
export const requestedOf = (entry: Pick<Entry, "body">): Option.Option<Requested> =>
  decodeRequested(entry.body);

/**
 * A send permit read back from an entry, or none when it does not read.
 *
 * @category models
 */
export const permittedOf = (entry: Pick<Entry, "body">): Option.Option<Permitted> =>
  decodePermitted(entry.body);

const sameDigest = (a: RequestDigest, b: RequestDigest) => {
  const encoder = new TextEncoder();
  return Mac.timingSafeEqual(encoder.encode(a), encoder.encode(b));
};

/** Every entry of a stream, in order. */
const readAll = (stream: string) =>
  RemoteLedger.use((ledger) => ledger.read(stream, Revision.make(0)).pipe(Stream.runCollect)).pipe(
    Effect.catchTag("EmptyTypes", (error) => Effect.die(error)),
  );

/** A request's entries, by their fixed ids. */
const readRequest = Effect.fnUntraced(function* (stream: string) {
  const entries = yield* readAll(stream);
  const entryOf = (id: EntryId) => Option.fromNullishOr(entries.find((entry) => entry.id === id));

  return {
    requested: Option.flatMap(entryOf(REQUESTED), (entry) =>
      Option.map(requestedOf(entry), (value) => ({ value, revision: entry.revision })),
    ),
    permitted: Option.flatMap(entryOf(PERMITTED), permittedOf),
    answered: Option.flatMap(entryOf(ANSWERED), (entry) => decodeAnswered(entry.body)),
  };
});

/** What an earlier send left under the id `request` is sent with: read only once the Ledger said the id is used. */
const earlier = Effect.fnUntraced(function* (stream: string, request: Identified) {
  const { requested, permitted, answered } = yield* readRequest(stream);

  // The Ledger just named this entry as the one that holds the id: one that is gone or does not read is a fault, and nothing is sent.
  if (Option.isNone(requested)) {
    return yield* Effect.die(new Error("a used request id has no Requested that reads"));
  }
  const { value, revision } = requested.value;

  if (!sameDigest(value.digest, request.digest)) {
    return Opened.Changed();
  }
  if (Option.isSome(permitted)) {
    const { ask: holder, target } = permitted.value;
    // No order of runs puts another ask's answer beside a permit: a refusal is kept only at the revision its run read, before any permit. This
    // guards against a stream that breaks that rule: what another ask was told is never shown as the holder's outcome.
    const own = Option.filter(answered, ({ ask }) => ask === holder);
    return Opened.Same({
      state: State.Spent({ holder, target, reply: Option.map(own, ({ reply }) => reply) }),
    });
  }
  const reply = Option.map(answered, (kept) => kept.reply);
  if (Option.isSome(reply) && reply.value.code === 403) {
    return Opened.Same({ state: State.Refused({ reply: reply.value }) });
  }
  return Opened.Same({
    state:
      value.sends === undefined
        ? State.Single({ ask: value.ask, reply })
        : State.Unsent({ read: revision }),
  });
});

/**
 * Keeps `ask`'s `Requested`, trying a failed append once more with the same id and body, and says whether it is the request's first.
 *
 * @category requests
 */
export const open = Effect.fnUntraced(function* (
  asker: AskerName,
  ask: AskId,
  request: Identified,
  what: Requested["for"],
): Effect.fn.Return<Opened, KeepError, RemoteLedger> {
  const stream = streamOf(asker, request.id);
  const requested = new Requested({
    asker,
    ask,
    at: yield* DateTime.now,
    request: request.id,
    digest: request.digest,
    for: what,
    sends: "by_permit",
  });

  return yield* onceMore(
    append(stream, REQUESTED, { type: requested._tag, body: encodeRequested(requested) }),
  ).pipe(
    Effect.map(({ revision }) => Opened.First({ read: revision })),
    Effect.catchTag("IdReused", () => earlier(stream, request)),
  );
});

/** The brand of a send permit. Not exported, and declared only, so no value outside `Permit` has the type. */
declare const PermitBrand: unique symbol;

/**
 * The proof that this ask holds its request's send permit, with the target it writes and the revision the permit is at. Only `take` makes one.
 */
class Permit {
  declare readonly [PermitBrand]: true;
  readonly ask: AskId;
  readonly target: Target.Target;
  readonly revision: Revision;

  private constructor(ask: AskId, target: Target.Target, revision: Revision) {
    this.ask = ask;
    this.target = target;
    this.revision = revision;
  }

  static readonly take = Effect.fnUntraced(function* (
    asker: AskerName,
    ask: AskId,
    request: RequestId,
    target: Target.Target,
    read: Revision,
  ): Effect.fn.Return<Taken, KeepError, RemoteLedger> {
    const stream = streamOf(asker, request);
    const permitted = new Permitted({ asker, ask, at: yield* DateTime.now, request, target });

    return yield* onceMore(
      appendAt(stream, PERMITTED, { type: permitted._tag, body: encodePermitted(permitted) }, read),
    ).pipe(
      Effect.map(({ revision }) => Taken.Mine({ permit: new Permit(ask, target, revision) })),
      Effect.catchTags({
        BadEntry: (error) => Effect.die(error),
        IdReused: () => settledFirst(stream),
        RevisionConflict: () => settledFirst(stream),
      }),
    );
  });
}

export type {
  /**
   * A send permit, as a type only: a value of it comes from `take` alone.
   *
   * @category models
   */
  Permit,
};

/**
 * What a run gets when it asks for its request's send permit.
 *
 * @category models
 */
export type Taken = Data.TaggedEnum<{
  /** This run may send, and no other run of the request ever does. */
  Mine: { readonly permit: Permit };
  /** Another run holds the permit: send nothing. */
  Theirs: { readonly holder: AskId };
  /** Another run was refused since this one read the request, and that is its answer: send nothing. */
  Refused: { readonly reply: Reply };
}>;

export const Taken = Data.taggedEnum<Taken>();

/** What another run left at the place this run wanted its permit. The Ledger just said something is there: nothing is a fault. */
const settledFirst = Effect.fnUntraced(function* (stream: string) {
  const { permitted, answered } = yield* readRequest(stream);

  if (Option.isSome(permitted)) return Taken.Theirs({ holder: permitted.value.ask });
  if (Option.isSome(answered)) return Taken.Refused({ reply: answered.value.reply });
  return yield* Effect.die(new Error("a refused send permit has neither a holder nor a refusal"));
});

/**
 * Takes the send permit of a request for `ask`, at the revision its run read, trying a failed append once more with the same id and body. Only
 * this ask can send that body, so an answer to the second try is its own permit. A permit whose append is not answered twice fails: it may be
 * kept, so its run sends nothing and no other ever does.
 *
 * @category requests
 */
export const take = Permit.take;

/** The writes each ask sends, in the order its run sends them. */
const WRITES: { readonly [F in Requested["for"]]: ReadonlyArray<Target.Operation> } = {
  OpenChangeRequest: ["open"],
  CloseChangeRequest: ["close", "closeNote"],
  CommentOnIssue: ["comment"],
  CommitOnBranch: ["commit"],
};

/** The status a kept result gives its ask: the writers' own tables. */
const codeOf = (result: WriteResult): 200 | 409 | 502 =>
  Match.valueTags(result, {
    CommentWritten: (written) => Comment.codeOf(written.result),
    CommitWritten: (written) => CommitWrite.codeOf(written.result),
    ChangeRequestOpenAttempt: (attempt) => ChangeRequest.codeOf(attempt.result),
    ChangeRequestCloseAttempt: (attempt) => ChangeRequest.codeOf(attempt.result),
    ChangeRequestNoteAttempt: (attempt) => ChangeRequest.codeOf(attempt.result),
  });

/**
 * The answer of a spent request with none kept, read from the attempts its permit's holder made on the permit's target: the status its writes'
 * results give, with each start and result, whoever kept them and whenever. While a write of it has no result, or an applied close has no note
 * start, the outcome is not known, and the answer is `request_unanswered` with what is kept so far.
 *
 * @category requests
 */
export const settled = Effect.fnUntraced(function* (
  { holder, target }: { readonly holder: AskId; readonly target: Target.Target },
  what: Requested["for"],
): Effect.fn.Return<Response, KeepError, RemoteLedger> {
  const attempts = BotWrite.attempts(yield* readAll(Target.streamOf(target)));

  // The gate keeps nothing on a target's stream that does not read: one that does not is a fault, and no outcome is made up.
  if (Result.isFailure(attempts)) {
    return yield* Effect.die(new Error("a target's stream holds an entry that does not read"));
  }

  const own = attempts.success.filter(({ start }) => start.ask === holder);
  const records = own.flatMap((attempt) =>
    attempt._tag === "Pending" ? [attempt.start] : [attempt.start, attempt.result],
  );

  for (const operation of WRITES[what]) {
    const attempt = own.find(({ start }) => start.operation === operation);
    if (attempt === undefined || attempt._tag === "Pending") return unanswered(holder, records);
    const code = codeOf(attempt.result);
    if (code !== 200) return { code, records };
  }
  return { code: 200, records };
});

/**
 * Keeps a run's final answer at the revision it read: a refusal's before any permit, or the holder's after its own. An answer that cannot be
 * kept, or that another run was ahead of, is let go: its caller still gets it, and a retry is answered from what is kept.
 *
 * @category requests
 */
export const answer = Effect.fnUntraced(function* (
  asker: AskerName,
  ask: AskId,
  request: RequestId,
  reply: Reply,
  read: Revision,
): Effect.fn.Return<void, never, RemoteLedger> {
  const answered = new Answered({ asker, ask, at: yield* DateTime.now, reply });

  yield* onceMore(
    appendAt(
      streamOf(asker, request),
      ANSWERED,
      { type: answered._tag, body: encodeAnswered(answered) },
      read,
    ),
  ).pipe(Effect.ignore);
});
