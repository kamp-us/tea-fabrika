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
 */
// oxlint-disable-next-line no-restricted-imports -- edge: the grant route reads the askers' token hashes from the Worker's env (X1)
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
import * as Settings from "./Settings.ts";

/** A stored hash: the SHA-256 of a token, as 64 lowercase hex digits. Anything else lets nothing in. */
const STORED = /^[0-9a-f]{64}$/u;

/** The token a request shows: `Bearer`, one space, and the token with no space in it. */
const BEARER = /^Bearer (\S+)$/u;

const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const decodeWanted = Schema.decodeUnknownOption(Grant.Wanted);
const decodeResolve = Schema.decodeUnknownOption(ResolveVariable, { onExcessProperty: "error" });
const decodeComment = Schema.decodeUnknownOption(Comment.Wanted, { onExcessProperty: "error" });
const decodeCommit = Schema.decodeUnknownOption(HostCommit.Wanted, { onExcessProperty: "error" });
const decodeSet = Schema.decodeUnknownOption(ConfigVariable.Set, { onExcessProperty: "error" });

const encodeAnswer = Schema.encodeSync(
  Schema.toCodecJson(Schema.Struct({ records: Schema.Array(Record) })),
);
const encodeRefused = Schema.encodeSync(
  Schema.toCodecJson(Schema.Struct({ records: Schema.Array(Record), refused: BotWrite.Refusal })),
);
const encodeBlocked = Schema.encodeSync(
  Schema.toCodecJson(Schema.Struct({ records: Schema.Array(Record), ask: AskId })),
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

const variableAnswer = (reply: RepositoryVariable.Response) =>
  HttpServerResponse.jsonUnsafe("ask" in reply ? encodeBlocked(reply) : encodeAnswer(reply), {
    status: reply.code,
  });

const grantAnswer = (code: number, records: ReadonlyArray<Record>) =>
  HttpServerResponse.jsonUnsafe(encodeAnswer({ records }), { status: code });

/** The answer of a bot write: its records, and why when the gate refused its start. */
const writeAnswer = (
  reply:
    | { readonly code: number; readonly records: ReadonlyArray<Record> }
    | {
        readonly code: 409;
        readonly records: ReadonlyArray<Record>;
        readonly refused: BotWrite.Refusal;
      },
) =>
  "refused" in reply
    ? HttpServerResponse.jsonUnsafe(encodeRefused(reply), { status: reply.code })
    : grantAnswer(reply.code, reply.records);

/** The answer of an outcome: its status, and its records as JSON. */
const answer = (outcome: Grant.Outcome) =>
  Grant.Outcome.$match(outcome, {
    Granted: ({ records }) => grantAnswer(200, records),
    Refused: ({ records }) => grantAnswer(403, records),
    Failed: ({ why, records }) => grantAnswer(why.reason === "key_missing" ? 503 : 502, records),
    Variable: ({ reply }) => variableAnswer(reply),
    Comment: ({ reply }) => writeAnswer(reply),
    ChangeRequest: ({ reply }) => writeAnswer(reply),
    Commit: ({ reply }) => writeAnswer(reply),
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
    return yield* RepositoryVariable.resolve(asker.value, wanted.value).pipe(
      Effect.map(variableAnswer),
    );
  }
  if (Predicate.isTagged(input, "SetRepositoryVariable")) {
    const wanted = decodeSet(input);
    if (Option.isNone(wanted)) {
      return status(400);
    }
    if (!ConfigVariable.valid(Redacted.value(wanted.value.value))) {
      return HttpServerResponse.jsonUnsafe({ reason: "too_large" }, { status: 422 });
    }
    return yield* Grant.setRepositoryVariable(asker.value, wanted.value).pipe(
      Effect.map(answer),
      Effect.catch(() => Effect.succeed(status(503))),
    );
  }

  if (Predicate.isTagged(input, "CommentOnIssue")) {
    const wanted = decodeComment(input);
    if (Option.isNone(wanted)) return status(400);
    return yield* Grant.commentOnIssue(asker.value, wanted.value).pipe(
      Effect.map(answer),
      Effect.catch(() => Effect.succeed(status(503))),
    );
  }

  if (
    Predicate.isTagged(input, "OpenChangeRequest") ||
    Predicate.isTagged(input, "CloseChangeRequest")
  ) {
    const wanted = ChangeRequest.decode(input);
    if (Option.isNone(wanted)) return status(400);
    return yield* Grant.writeChangeRequest(asker.value, wanted.value).pipe(
      Effect.map(answer),
      Effect.catch(() => Effect.succeed(status(503))),
    );
  }

  if (Predicate.isTagged(input, "CommitOnBranch")) {
    const wanted = decodeCommit(input);
    if (Option.isNone(wanted)) return status(400);
    return yield* Grant.commitOnBranch(asker.value, wanted.value).pipe(
      Effect.map(answer),
      Effect.catch(() => Effect.succeed(status(503))),
    );
  }

  const wanted = decodeWanted(input);
  if (Option.isNone(wanted)) {
    return status(400);
  }

  return yield* Grant.grant(asker.value, wanted.value).pipe(
    Effect.map(answer),
    Effect.catch(() => Effect.succeed(status(503))),
  );
});
