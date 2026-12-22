// The processes of D7: each opens the project file, the host file and the bare Git repository on its own, and shares nothing in memory with
// the one before it. Every mode but the last stops for good at one point, until the test kills it.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

import { NodeServices } from "@effect/platform-node";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Context, Duration, Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";

import { gitSettings } from "./Changes.test-support.ts";
import { database, Target } from "./CI.test-support.ts";
import {
  deliveryHost,
  packWith,
  prepare,
  queued,
  review,
  waiting,
} from "./Delivery.test-support.ts";

/** Where each process is killed: the host has the request and its reply is lost, the queue is shown, or the merge is saved and not told. */
export const Mode = Schema.Literals(["asked", "queued", "saved", "finish"]);
export const Seen = Schema.fromJsonString(
  Schema.Struct({ landings: Schema.Array(Schema.Json), shown: Schema.Json }),
);
const saved = Schema.fromJsonString(Target);

export const hostAt = Effect.fnUntraced(function* (
  root: string,
  send?: Parameters<typeof deliveryHost>[2],
) {
  const path = root + "/repo.git";
  const git = Context.get(
    yield* Layer.build(Git.layer({ path, settings: gitSettings })),
    Repository,
  );
  return yield* deliveryHost(git, fromNodeSqlite(yield* database(root + "/host.db")), send);
});

const run = Effect.fnUntraced(function* (mode: typeof Mode.Type, root: string, c1: string) {
  const file = (key: string) => root + "/" + key;
  const reach = Effect.sync(() => {
    writeFileSync(file(mode), "");
  }).pipe(Effect.andThen(Effect.never));
  const host = yield* hostAt(root, (request) =>
    Effect.gen(function* () {
      appendFileSync(file("sends"), "queue\n");
      const entry = yield* request;
      return mode === "asked" ? yield* reach : entry;
    }),
  );
  const first = !existsSync(file("project.db"));
  const poll = Duration.millis(25);
  const installed = yield* prepare(file("project.db"), yield* packWith(), first, poll, host.hosts);
  const app = yield* installed.open("caller", mode === "saved" ? { answering: () => reach } : {});
  if (first) {
    const { to, target } = yield* app.start("deliver as merger");
    const answer = yield* app.submit(to, "d1", { _tag: "ready", data: { commit: c1 } });
    if (answer._tag !== "accepted") return yield* Effect.die(answer);
    yield* app.shows(target, waiting(review));
    writeFileSync(file("target"), Schema.encodeSync(saved)(target));
  }
  const target = Schema.decodeUnknownSync(saved)(readFileSync(file("target"), "utf8"));
  if (mode === "queued") {
    yield* app.shows(target, queued(c1));
    return yield* reach;
  }
  if (mode !== "finish") return yield* Effect.never;
  yield* app.landings(target, 1);
  yield* Effect.sleep(Duration.times(poll, 8));
  const seen = {
    landings: Schema.decodeUnknownSync(Schema.Array(Schema.Json))(
      (yield* app.landings(target, 1)).map(({ data }) => data),
    ),
    shown: Schema.decodeUnknownSync(Schema.Json)(yield* app.shown(target)),
  };
  writeFileSync(file("seen"), Schema.encodeSync(Seen)(seen));
});

if (import.meta.main) {
  const [mode, root = "", c1 = ""] = process.argv.slice(2);
  await Effect.runPromise(
    run(Schema.decodeUnknownSync(Mode)(mode), root, c1).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
