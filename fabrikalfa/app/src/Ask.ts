/**
 * The grant route, `POST /grants`: an asker uses a bearer token to ask for an access grant, a CI_CONFIG write, an issue comment,
 * a change request write, or a host commit.
 *
 * **Details**
 *
 * The Worker keeps no token: each asker's Worker secret, named by the settings, holds its token's SHA-256 as 64 lowercase hex digits, read
 * from the env at each request. The token's hash is compared with each in constant time. A request with no token, an unknown one, or one
 * whose asker's secret is unset, empty or not 64 hex digits answers 401; a body that is no ask answers 400. Neither keeps a record or asks
 * anything: there is no one, or nothing, to record. Any other method answers 405 with `allow: POST`. The answer is `{ records }`: 200 for a
 * grant or a completed write, 403 for a refusal, 409 if the commit's branch tip does not match or the bot write gate refused a write's start
 * (then `{ records, refused }`, `refused` one of `BotWrite.Refusal`), 502 when the host or the login failed or a write did not apply,
 * and 503 when the key is missing or the ledger, the relationships or Secrets could not be used. The grant itself is never shown.
 *
 * A bot write names its request by an id its asker made, `request` in the body, and is sent at most once for it (`Requests.ts`). The same request
 * again runs again while no run has taken its send permit, since nothing was sent; a kept 403 stays. After that it sends nothing, and gets the
 * kept answer, or the attempt's own result, or 409 with `request_unanswered`, the `ask` of the run that may have sent and the records that run
 * kept so far. A changed request answers 409 with `request_changed`. With no id the write answers 400 `{ reason: "no_request_id" }`. The digest that tells the two
 * apart is keyed by the Worker secret `BOT_WRITE_DIGEST_KEY`, read here for each bot write: with it missing or malformed every bot write
 * answers 503 `{ reason: "no_digest_key" }`, keeps nothing and sends nothing, and there is no comparison without it.
 */
// oxlint-disable-next-line no-restricted-imports -- edge: the grant route reads the askers' token hashes and the digest key from the Worker's env (X1)
import { WorkerVersion } from "@kalfa/secrets/cloudflare";
import { Effect, Option, Predicate, Redacted, Result, Schema } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as Hex from "effect/encoding/Hex";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import * as BotWrite from "./BotWrite.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import * as Comment from "./Comment.ts";
import * as ConfigVariable from "./ConfigVariable.ts";
import * as Grant from "./Grant.ts";
import * as HostCommit from "./HostCommit.ts";
import { AskId, Record, ResolveVariable } from "./Record.ts";
import * as RepositoryVariable from "./RepositoryVariable.ts";
import * as Requests from "./Requests.ts";
import * as Settings from "./Settings.ts";

/** A stored hash: the SHA-256 of a token, as 64 lowercase hex digits. Anything else lets nothing in. */
const STORED = /^[0-9a-f]{64}$/u;

/** The token a request shows: `Bearer`, one space, and the token with no space in it. */
const BEARER = /^Bearer (\S+)$/u;

/** The Worker secret that holds the key of the request digests: 32 random bytes as base64 text. */
const DIGEST_KEY = "BOT_WRITE_DIGEST_KEY";

const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeWanted = Schema.decodeUnknownOption(Grant.Wanted);
const decodeResolve = Schema.decodeUnknownOption(ResolveVariable, { onExcessProperty: "error" });
const decodeComment = Schema.decodeUnknownOption(Comment.Wanted, { onExcessProperty: "error" });
const decodeCommit = Schema.decodeUnknownOption(HostCommit.Wanted, { onExcessProperty: "error" });
const decodeSet = Schema.decodeUnknownOption(ConfigVariable.Set, { onExcessProperty: "error" });

const encodeAnswer = Schema.encodeSync(
  Schema.toCodecJson(
    Schema.Struct({
      records: Schema.Array(Record),
      refused: Schema.optionalKey(Schema.Union([BotWrite.Refusal, Requests.Refusal])),
      ask: Schema.optionalKey(AskId),
    }),
  ),
);

const status = (code: number) => HttpServerResponse.empty({ status: code });

/** The asker whose stored hash the shown token's SHA-256 matches, or none. Every asker's hash is compared, in constant time each. */
const signIn = Effect.fnUntraced(function* (shown: string) {
  const settings = yield* Settings.group;
  const { env } = yield* WorkerVersion;
  const digest = yield* Digest.Digest;
  const hashed = yield* digest.digest(Digest.sha256, new TextEncoder().encode(shown));
  const matching = settings.askers.filter((asker) => {
    const stored: unknown = Reflect.get(env, asker["token-sha256"]);

    if (typeof stored !== "string" || !STORED.test(stored)) {
      return false;
    }

    const bytes = Hex.decode(stored);

    return Result.isSuccess(bytes) && Mac.timingSafeEqual(hashed, bytes.success);
  });

  return Option.fromNullishOr(matching[0]?.name);
});

/** An answer: its status, its records as JSON, and why nothing was sent when a start or a request was refused. */
const answer = (reply: Requests.Response | RepositoryVariable.Response) =>
  HttpServerResponse.jsonUnsafe(encodeAnswer(reply), { status: reply.code });

/** The answer of an outcome. A variable write that is blocked names the ask that blocks it. */
const answerOutcome = (outcome: Grant.Outcome) =>
  answer(outcome._tag === "Variable" ? outcome.reply : Grant.replyOf(outcome));

/** An answer with nothing but why: the ask went no further than the door. */
const stopped = (code: number, reason: "no_request_id" | "no_digest_key" | "too_large") =>
  HttpServerResponse.jsonUnsafe({ reason }, { status: code });

/** A bot write's body, read by its own tag's schema: none when it does not read, and undefined when the tag names no bot write. */
const readBotWrite = (input: unknown): Option.Option<Requests.Wanted> | undefined => {
  if (Predicate.isTagged(input, "CommentOnIssue")) return decodeComment(input);
  if (Predicate.isTagged(input, "CommitOnBranch")) return decodeCommit(input);
  return Predicate.isTagged(input, "OpenChangeRequest") ||
    Predicate.isTagged(input, "CloseChangeRequest")
    ? ChangeRequest.decode(input)
    : undefined;
};

/** Runs a bot write once for its request. With no usable key there is no comparison, so nothing is kept and nothing is sent. */
const writeOnce = Effect.fnUntraced(function* (asker: Settings.AskerName, wanted: Requests.Wanted) {
  const { env } = yield* WorkerVersion;
  const key = yield* Requests.readKey(Reflect.get(env, DIGEST_KEY));

  if (Option.isNone(key)) {
    return stopped(503, "no_digest_key");
  }

  const digest = yield* Effect.orDie(Requests.digest(key.value, asker, wanted));

  return yield* Grant.write(asker, { ...wanted, digest }).pipe(
    Effect.catch(() => Effect.succeed<Requests.Response>({ code: 503, records: [] })),
    Effect.map(answer),
  );
});

/**
 * The grant route's handler. It answers every request: a stop of the ask is 503.
 *
 * @category server
 */
export const serve = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;

  if (request.method !== "POST") {
    return HttpServerResponse.empty({ status: 405, headers: { allow: "POST" } });
  }

  const shown = BEARER.exec(request.headers.authorization ?? "")?.[1];
  const asker = shown === undefined ? Option.none() : yield* signIn(shown);

  if (Option.isNone(asker)) {
    return status(401);
  }

  const body = yield* request.text.pipe(Effect.option);
  const parsed = Option.flatMap(body, parse);
  if (Option.isNone(parsed)) {
    return status(400);
  }

  const input = parsed.value;
  if (Predicate.isTagged(input, "ResolveRepositoryVariable")) {
    const wanted = decodeResolve(input);
    if (Option.isNone(wanted)) return status(400);
    return yield* RepositoryVariable.resolve(asker.value, wanted.value).pipe(Effect.map(answer));
  }
  if (Predicate.isTagged(input, "SetRepositoryVariable")) {
    const wanted = decodeSet(input);
    if (Option.isNone(wanted)) {
      return status(400);
    }
    if (!ConfigVariable.valid(Redacted.value(wanted.value.value))) {
      return stopped(422, "too_large");
    }
    return yield* Grant.setRepositoryVariable(asker.value, wanted.value).pipe(
      Effect.map(answerOutcome),
      Effect.catch(() => Effect.succeed(status(503))),
    );
  }

  const botWrite = readBotWrite(input);
  if (botWrite !== undefined) {
    if (!Predicate.hasProperty(input, "request")) return stopped(400, "no_request_id");
    if (Option.isNone(botWrite)) return status(400);
    return yield* writeOnce(asker.value, botWrite.value);
  }

  const wanted = decodeWanted(input);
  if (Option.isNone(wanted)) {
    return status(400);
  }

  return yield* Grant.grant(asker.value, wanted.value).pipe(
    Effect.map(answerOutcome),
    Effect.catch(() => Effect.succeed(status(503))),
  );
});
