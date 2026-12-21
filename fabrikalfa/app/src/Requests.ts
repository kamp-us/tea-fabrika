/**
 * A bot write's request: one entry holds its id for good, so the same request sent again gets the first answer and a changed one is refused.
 *
 * **Details**
 *
 * Each request has its own stream, `fabrikalfa/requests/<asker>/<request id>`, with at most two entries. `Requested` is kept before anything
 * else happens for the ask, and its entry id is fixed, so the Ledger lets in one per request: a second send meets the first one's entry
 * (`IdReused`) and its digest is compared with the kept one in constant time. `Answered` holds what the first run answered. A first run that
 * stopped before it kept one leaves its request with no answer, for good: a request id is spent by its first run, whatever became of it.
 *
 * The contents are never kept. The digest is an HMAC-SHA-256 under the Worker's own key, so a short note cannot be guessed back from it, and it
 * covers the asker and the whole ask, its tag and request id too, in the ask's own JSON form: a field added to an ask later is covered with no
 * change here. The form writes its fields in the schema's order, whatever order the asker sent, and `JSON.stringify` escapes a lone surrogate,
 * so two different asks never give the same bytes.
 */
import { type Entry, EntryId, RemoteLedger, Revision } from "@kalfa/ledger";
import { Data, DateTime, Effect, Option, Result, Schema, Stream } from "effect";
import type * as CryptoError from "effect/crypto/CryptoError";
import * as Mac from "effect/crypto/Mac";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";

import * as BotWrite from "./BotWrite.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Comment from "./Comment.ts";
import * as HostCommit from "./HostCommit.ts";
import { append, AskId, type KeepError, onceMore, Record } from "./Record.ts";
import { type Identified, RequestDigest, RequestId } from "./RequestId.ts";
import { AskerName } from "./Settings.ts";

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
 * The first entry of a request: who asked, under which ask its first run goes, its id and digest, and which ask it was.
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
  },
) {}

/**
 * What a first run answered: its status, its records, and why when the gate refused its start.
 *
 * @category models
 */
export const Reply = Schema.Struct({
  code: Schema.Literals([200, 403, 409, 502, 503]),
  records: Schema.Array(Record),
  refused: Schema.optionalKey(BotWrite.Refusal),
});

export type Reply = typeof Reply.Type;

/** The second and last entry of a request: what its first run answered. */
class Answered extends Schema.TaggedClass<Answered, { readonly brand: unique symbol }>()(
  "Answered",
  { ...fields, reply: Reply },
) {}

/**
 * Why a request sends nothing: it changed under a used id, or its first run kept no answer, or none yet.
 *
 * @category models
 */
export const Refusal = Schema.Literals(["request_changed", "request_unanswered"]);

/**
 * The answer of a bot write: its first run's, or a refusal of the request itself, an unanswered one with the ask its first run went under.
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
      readonly records: readonly [];
      readonly refused: "request_unanswered";
      readonly ask: AskId;
    };

/**
 * What a request met when it was opened.
 *
 * @category models
 */
export type Opened = Data.TaggedEnum<{
  /** Its `Requested` is kept, and is this ask's own: run it. */
  First: {};
  /** An earlier send of the same request, by the ask its run went under, and its answer when one is kept. */
  Same: { readonly ask: AskId; readonly reply: Option.Option<Reply> };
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

const ANSWERED = EntryId.make("answered");

const RequestedJson = Schema.toCodecJson(Requested);
const encodeRequested = Schema.encodeSync(RequestedJson);
const decodeRequested = Schema.decodeUnknownOption(RequestedJson);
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

const sameDigest = (a: RequestDigest, b: RequestDigest) => {
  const encoder = new TextEncoder();
  return Mac.timingSafeEqual(encoder.encode(a), encoder.encode(b));
};

/** What an earlier send left under the id `request` is sent with: read only once the Ledger said the id is used. */
const earlier = Effect.fnUntraced(function* (stream: string, request: Identified) {
  const entries = yield* RemoteLedger.use((ledger) =>
    ledger.read(stream, Revision.make(0)).pipe(Stream.runCollect),
  ).pipe(Effect.catchTag("EmptyTypes", (error) => Effect.die(error)));
  const entryOf = (id: EntryId) => Option.fromNullishOr(entries.find((entry) => entry.id === id));
  const requested = Option.flatMap(entryOf(REQUESTED), requestedOf);

  // The Ledger just named this entry as the one that holds the id: one that is gone or does not read is a fault, and nothing is sent.
  if (Option.isNone(requested)) {
    return yield* Effect.die(new Error("a used request id has no Requested that reads"));
  }

  return sameDigest(requested.value.digest, request.digest)
    ? Opened.Same({
        ask: requested.value.ask,
        reply: Option.map(
          Option.flatMap(entryOf(ANSWERED), (entry) => decodeAnswered(entry.body)),
          (answered) => answered.reply,
        ),
      })
    : Opened.Changed();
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
  });

  return yield* onceMore(
    append(stream, REQUESTED, { type: requested._tag, body: encodeRequested(requested) }),
  ).pipe(
    Effect.as(Opened.First()),
    Effect.catchTag("IdReused", () => earlier(stream, request)),
  );
});

/**
 * Keeps what the request's first run answered. An answer that cannot be kept is let go: the first caller still gets it, and a retry is told
 * that none is kept.
 *
 * @category requests
 */
export const answer = Effect.fnUntraced(function* (
  asker: AskerName,
  ask: AskId,
  request: RequestId,
  reply: Reply,
): Effect.fn.Return<void, never, RemoteLedger> {
  const answered = new Answered({ asker, ask, at: yield* DateTime.now, reply });

  yield* onceMore(
    append(streamOf(asker, request), ANSWERED, {
      type: answered._tag,
      body: encodeAnswered(answered),
    }),
  ).pipe(Effect.ignore);
});
