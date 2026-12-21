/**
 * The webhook receiver: one HTTP handler that takes GitHub's webhook deliveries, checks each one's signature, and hands it to its
 * repository's listener.
 *
 * **Details**
 *
 * It replies 202 only once the listener saved the delivery, so a delivery GitHub counts as accepted is never lost. A reply has no body, and
 * the log names only why a delivery was not accepted: never its body, its id or the secret. A delivery nobody here wants is 204, not a
 * refusal, since GitHub lists a refused one as failed and it would be asked for again.
 */
import type { RepositoryPath } from "@kalfa/codehost";
// oxlint-disable-next-line no-restricted-imports -- this module reads only the webhook events and their type: it builds no layer and asks for no grant (X1)
import * as CodeHostGitHub from "@kalfa/codehost/github";
import { verify } from "@kalfa/github/Webhook";
import { Program } from "@kalfa/program";
import { type ByteSize, type Duration, Effect, Option, type Redacted, Schema } from "effect";
import type { Mac } from "effect/crypto";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

/**
 * A checked delivery, with the exact bytes that were signed.
 *
 * @category models
 */
export interface Heard {
  /** `github:` and GitHub's delivery id: the same again on a redelivery, and never the id of a request from elsewhere. */
  readonly id: Program.DeliveryId;
  /** The path the listener was given with, whatever letter case GitHub spelled it in. */
  readonly repository: RepositoryPath.RepositoryPath;
  readonly delivery: CodeHostGitHub.Delivery;
  readonly body: Uint8Array;
}

/**
 * The delivery may not be saved: GitHub is told it failed, and a redelivery settles it by its id.
 *
 * @category errors
 */
export class NotSaved extends Schema.TaggedError<NotSaved>()("NotSaved", {}) {}

/**
 * One repository's listener, as the receiver knows it. `hear` succeeds only once the delivery is saved.
 *
 * @category models
 */
export interface Listener {
  readonly hear: (heard: Heard) => Effect.Effect<void, NotSaved>;
}

/** Why a delivery was not accepted, and the status that says so. */
const statusOf = {
  NotPost: 405,
  TooLarge: 413,
  Unreadable: 400,
  NoSignature: 401,
  BadSignature: 401,
  BadPayload: 400,
  BadId: 400,
  UnknownEvent: 204,
  NoListener: 204,
  NotSaved: 503,
  TimeoutError: 503,
} as const;

type Why = keyof typeof statusOf;

const refuse = (why: Why): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
  const status = statusOf[why];
  const headers = why === "NotPost" ? { allow: "POST" } : {};

  return Effect.as(
    status === 204
      ? Effect.logDebug("Webhook delivery not wanted", why)
      : Effect.logWarning("Webhook delivery refused", why),
    HttpServerResponse.empty({ status, headers }),
  );
};

const deliveryId = Schema.decodeUnknownOption(Program.DeliveryId);

/** GitHub reads two letter cases of a path as one repository, so two listeners of one repository are a mistake of the caller's. */
const byRepository = (listeners: ReadonlyMap<RepositoryPath.RepositoryPath, Listener>) => {
  const found = new Map(
    [...listeners].map(
      ([repository, listener]) => [repository.toLowerCase(), { repository, listener }] as const,
    ),
  );
  if (found.size !== listeners.size) {
    throw new Error("Two listeners are for one repository: their paths differ only by letter case");
  }

  return found;
};

/**
 * The receiver of the webhook deliveries for these listeners, one per repository. It throws when two of them are for one repository.
 *
 * **Details**
 *
 * `wait` bounds the whole request, and must be below the 10 seconds GitHub waits for a reply. `bytes` is the largest body it reads.
 *
 * @category handlers
 */
export const receive = (options: {
  readonly secret: Effect.Effect<Redacted.Redacted<string>, NotSaved>;
  readonly listeners: ReadonlyMap<RepositoryPath.RepositoryPath, Listener>;
  readonly wait: Duration.Duration;
  readonly bytes: ByteSize.ByteSize;
}): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | Mac.Mac
> => {
  const listeners = byRepository(options.listeners);

  return Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    if (request.method !== "POST") return yield* refuse("NotPost");

    const body = new Uint8Array(
      yield* request.arrayBuffer.pipe(
        Effect.provideService(HttpServerRequest.MaxBodySize, options.bytes),
      ),
    );
    const delivery = yield* verify(
      yield* options.secret,
      { headers: request.headers, body },
      CodeHostGitHub.events,
    );
    const id = deliveryId(`github:${delivery.id}`);
    if (Option.isNone(id)) return yield* refuse("BadId");

    // An organization's ruleset names no repository.
    const found = listeners.get(delivery.payload.repository?.full_name.toLowerCase() ?? "");
    if (found === undefined) return yield* refuse("NoListener");

    yield* found.listener.hear({ id: id.value, repository: found.repository, delivery, body });

    return HttpServerResponse.empty({ status: 202 });
  }).pipe(
    Effect.timeout(options.wait),
    Effect.catchTags({
      HttpServerError: ({ reason }) =>
        refuse(
          reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge"
            ? "TooLarge"
            : "Unreadable",
        ),
      WebhookRefused: ({ reason }) => refuse(reason._tag),
      NotSaved: ({ _tag }) => refuse(_tag),
      TimeoutError: ({ _tag }) => refuse(_tag),
    }),
  );
};
