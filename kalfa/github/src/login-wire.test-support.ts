// The words W1, W2 and W8 (Login.integration.test.ts) and their Worker (login-worker.test-support.ts) share: what the test asks, and
// what the Worker answers. Its own module, so the test reads it without loading the Worker.
import { Schema } from "effect";

import * as Login from "./Login.ts";

/** What the test asks the Worker: which login, and its parts. */
export const Ask = Schema.Struct({
  kind: Schema.Literals(["app", "installation"]),
  appId: Schema.Int,
  installationId: Schema.Int,
  key: Schema.String,
  /** W8: the App's public half as SPKI PEM text, which the stand-in HTTP client checks each JWT with. */
  publicKey: Schema.optionalKey(Schema.String),
  repositories: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
  permissions: Schema.optionalKey(Login.Permissions),
});

/** One request the fake was sent, as the Worker tells it back. */
export const Seen = Schema.Struct({
  route: Schema.String,
  path: Schema.String,
  body: Schema.optionalKey(Schema.Json),
  token: Schema.optionalKey(Schema.String),
});

/** What the Worker answers: what the fake was sent, and the failure the login and the call ended with, when they did. */
export const Answer = Schema.Struct({
  seen: Schema.Array(Seen),
  failure: Schema.optionalKey(
    Schema.Struct({
      operation: Schema.String,
      reason: Schema.String,
      login: Schema.optionalKey(Schema.String),
      cause: Schema.optionalKey(Schema.String),
      status: Schema.optionalKey(Schema.Int),
      message: Schema.optionalKey(Schema.String),
    }),
  ),
});

/** The installation token the fake gives. */
export const WORKER_TOKEN = "ghs_workerdFakeToken";
