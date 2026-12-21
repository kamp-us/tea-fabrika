// What the webhook receiver's laws share: made-up webhook bodies as GitHub sends them, signed with a made-up secret, a listener that writes
// down what it hears, and one request sent to a receiver, with everything it logged. No law reaches GitHub, and no secret here is a real one.
import type * as CodeHostGitHub from "@kalfa/codehost/github";
import {
  Arbitrary,
  Array as Arr,
  ByteSize,
  Duration,
  Effect,
  Layer,
  Logger,
  Redacted,
  References,
  Schema,
} from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

import type * as Webhook from "./Webhook.ts";

/** A fixed seed makes a red run repeat. */
export const SEED = 3520;

export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(Arbitrary.map((index) => Arr.getUnsafe(choices, index)));

const text = (alphabet: string, min: number, max: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick([...alphabet]), { minLength: min, maxLength: max }).pipe(
    Arbitrary.map((chars) => chars.join("")),
  );

const LETTERS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** One part of a repository path, as GitHub allows it: a letter first, so a case twin always differs from it. */
const part = Arbitrary.all({
  first: pick([...LETTERS]),
  rest: text(`${LETTERS}0123456789-_`, 0, 8),
}).pipe(Arbitrary.map(({ first, rest }) => `${first}${rest}`));

const hexText = text("0123456789abcdef", 40, 40);

/** A repository, a pull request number, a commit, a delivery id and a marker that stands nowhere but in the body. */
export const scene = Arbitrary.all({
  owner: part,
  name: part,
  number: between(1, 100_000),
  sha: hexText,
  n: between(1, 0x7fffffff),
}).pipe(
  Arbitrary.map(({ owner, name, number, sha, n }) => ({
    repository: `${owner}/${name}`,
    number,
    sha,
    id: `delivery-${n.toString(36)}-id`,
    marker: `marker-${n.toString(36)}-body`,
  })),
);

export type Scene = typeof scene extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The same path with each letter's case turned: the same repository to GitHub. */
export const caseTwin = (path: string): string =>
  [...path]
    .map((each) => (each === each.toLowerCase() ? each.toUpperCase() : each.toLowerCase()))
    .join("");

// ---- the deliveries

/** The made-up secret every good delivery is signed with. */
export const SECRET = "t3520-synthetic-webhook-secret";
export const macLayer = Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto));

const hex = Schema.encodeSync(Schema.Uint8ArrayFromHex);

export const bytesOf = (body: unknown): Uint8Array =>
  new TextEncoder().encode(typeof body === "string" ? body : JSON.stringify(body));

/** The signature header GitHub sends for these bytes under this secret. */
export const sign = Effect.fnUntraced(function* (bytes: Uint8Array, secret = SECRET) {
  const mac = yield* Mac.Mac;
  const key = yield* Mac.key(Mac.hmacSha256, new TextEncoder().encode(secret));

  return `sha256=${hex(yield* mac.sign(key, bytes))}`;
});

/** One webhook body and what the receiver must hear of it. */
export interface Sent {
  readonly event: CodeHostGitHub.Delivery["_tag"];
  readonly body: Readonly<Record<string, unknown>>;
  readonly payload: CodeHostGitHub.Delivery["payload"];
}

/** One body of each of the six events, for a repository as GitHub spells it, with keys and a marker past what a delivery is matched by. */
export const sentOf = (
  { number, sha, marker }: Scene,
  repository: string,
): readonly [Sent, ...Array<Sent>] => {
  const full_name = repository;
  const past = {
    repository: { id: 1, full_name, private: false },
    sender: { id: 7, login: marker, type: "User" },
  };
  const pull = { number, title: marker, state: "open", head: { sha } };

  return [
    {
      event: "pull_request",
      body: { ...past, action: "edited", number, pull_request: pull },
      payload: { repository: { full_name }, pull_request: { number } },
    },
    {
      event: "pull_request_review",
      body: { ...past, action: "submitted", review: { state: "approved" }, pull_request: pull },
      payload: { repository: { full_name }, pull_request: { number } },
    },
    {
      event: "check_run",
      body: { ...past, action: "completed", check_run: { head_sha: sha, name: marker } },
      payload: { repository: { full_name }, check_run: { head_sha: sha } },
    },
    {
      event: "status",
      body: { ...past, sha, state: "success", context: marker },
      payload: { repository: { full_name }, sha },
    },
    {
      event: "repository_ruleset",
      body: { ...past, action: "edited", repository_ruleset: { id: 2, name: marker } },
      payload: { repository: { full_name } },
    },
    {
      event: "repository",
      body: { ...past, action: "edited" },
      payload: { repository: { full_name } },
    },
  ];
};

export const headersOf = (event: string, id: string, signature: string) => ({
  "x-hub-signature-256": signature,
  "x-github-event": event,
  "x-github-delivery": id,
});

/** One `POST` of these bytes. */
export const post = (headers: Readonly<Record<string, string>>, bytes: Uint8Array): Request =>
  new Request("https://receiver.invalid/webhook", {
    method: "POST",
    headers,
    body: new Uint8Array(bytes),
  });

/** One rightly signed delivery, as a request. */
export const delivered = Effect.fnUntraced(function* (event: string, id: string, body: unknown) {
  const bytes = bytesOf(body);

  return post(headersOf(event, id, yield* sign(bytes)), bytes);
});

// ---- the receiver

/** The options every law starts from: the made-up secret, nine seconds and one mebibyte. */
export const options = (listeners: Parameters<typeof Webhook.receive>[0]["listeners"]) => ({
  secret: Effect.succeed(Redacted.make(SECRET)),
  listeners,
  wait: Duration.seconds(9),
  bytes: ByteSize.mebibytes(1),
});

/** A listener that writes down what it hears under its own name, and saves it at once. */
export const recording = (
  heard: Array<{ readonly by: string; readonly heard: Webhook.Heard }>,
  by: string,
): Webhook.Listener => ({
  hear: (each) => Effect.sync(() => void heard.push({ by, heard: each })),
});

/** One request to a receiver, answered as a web server would send it. */
export const answer = Effect.fnUntraced(function* (
  receiver: ReturnType<typeof Webhook.receive>,
  request: Request,
) {
  const reply = HttpServerResponse.toWeb(
    yield* receiver.pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(request),
      ),
    ),
  );

  return {
    status: reply.status,
    headers: Object.fromEntries(reply.headers.entries()),
    body: yield* Effect.promise(() => reply.text()),
  };
});

/** The effect's value, with every line it logged at any level, as JSON text. */
export const logged = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const lines: Array<string> = [];
  const logger = Logger.map(Logger.formatStructured, (entry) => {
    lines.push(JSON.stringify(entry));
  });
  const value = yield* effect.pipe(
    Effect.provide(Logger.layer([logger])),
    Effect.provideService(References.MinimumLogLevel, "All"),
  );

  return { value, lines };
});
