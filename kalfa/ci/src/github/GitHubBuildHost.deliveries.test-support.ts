// Synthetic webhook bytes over the same Mac as @kalfa/github's verification laws.
import { Arbitrary, Effect, Layer, Option, Redacted, Schema } from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import { between, LOWER, text } from "../BuildHost.test-support.ts";
import {
  cancelTexture,
  hostSettings,
  standInLayer,
  WORKFLOW,
} from "./GitHubBuildHost.test-support.ts";
import * as Host from "./index.ts";

export const draw = {
  drawn: cancelTexture,
  owner: text(LOWER, 1, 10),
  name: text(LOWER, 1, 12),
  run: between(1, 1_000_000_000),
};

type Input = {
  [K in keyof typeof draw]: (typeof draw)[K] extends Arbitrary.Arbitrary<infer A> ? A : never;
};

export const options = ({ owner, name }: Input) => ({
  settings: hostSettings(),
  repository: new Host.Repository({ owner, name }),
});

export const deliveryWorld = (input: Input, network = 0) =>
  Host.layerWithDeliveries(options(input)).pipe(
    Layer.provideMerge(standInLayer({ poll: "10 seconds", network })),
    Layer.merge(Mac.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))),
  );

export const settle = TestClock.adjust(0);
const bytes = (text: string) => new TextEncoder().encode(text);
export const secret = Redacted.make("fixture-secret");
export const sign = Effect.fnUntraced(function* (event: string, id: string, payload: unknown) {
  const body = bytes(typeof payload === "string" ? payload : JSON.stringify(payload));
  const key = yield* Mac.key(Mac.hmacSha256, bytes(Redacted.value(secret)));
  const tag = yield* (yield* Mac.Mac).sign(key, body);
  return {
    body,
    headers: {
      "X-GitHub-Event": event,
      "X-GitHub-Delivery": id,
      "X-Hub-Signature-256": "sha256=" + Schema.encodeSync(Schema.Uint8ArrayFromHex)(tag),
    },
  };
});

export const events = ({ owner, name, run }: Input) => {
  const repository = { full_name: (owner + "/" + name).toUpperCase() };
  const extra = { repository, sender: { login: "fixture-user" } };
  return [
    {
      event: "workflow_run",
      payload: { ...extra, workflow_run: { id: run, status: "queued" } },
      malformed: [{ workflow_run: { id: "bad" } }],
    },
    {
      event: "workflow_job",
      payload: { ...extra, workflow_job: { run_id: run, conclusion: "skipped" } },
      malformed: [{ workflow_job: { run_id: null } }],
    },
    {
      event: "deployment_protection_rule",
      payload: { ...extra, action: "requested", environment: "fixture-env" },
      malformed: [{ action: "requested" }, { action: "approved", environment: "fixture-env" }],
    },
  ] as const;
};

export const ready = Effect.fnUntraced(function* (input: Input, index: 0 | 1 | 2 = 0) {
  const { event, payload } = events(input)[index];
  const delivery = yield* sign(event, "fixture-" + index, payload);
  const verified = yield* (yield* Host.Deliveries).verify(secret, delivery);
  return Option.getOrThrow(verified).wake;
});

export const runAt = (input: Input, head_branch: string, at: number) => ({
  event: "push",
  workflow: WORKFLOW,
  head_branch,
  head_sha: input.drawn.pool,
  status: "in_progress",
  conclusion: null,
  created: at,
  updated: at,
  started: at,
  attempt: 1,
});
