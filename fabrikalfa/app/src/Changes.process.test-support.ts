// The processes of A3: each opens the project file, the host file and the bare Git repository on its own, and shares nothing in memory
// with the one before it. Every mode but the last stops for good right after one host write, before its reply, until the test kills it.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

import { NodeServices } from "@effect/platform-node";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { Repository } from "@kalfa/git/Repository";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { Context, Duration, Effect, Layer, Schema } from "effect";
import { Digest } from "effect/crypto";

import {
  asker,
  changeHost,
  commits,
  Edits,
  gitSettings,
  pack,
  prepare,
  propose,
} from "./Changes.test-support.ts";
import { database, Target } from "./CI.test-support.ts";

/** Each mode that is killed, and the host write it is killed after. */
export const kills = { branch: "commit 1", later: "commit 2", open: "open 1" } as const;
export const branch = "fabrikalfa/42-tea";

export const Seen = Schema.fromJsonString(
  Schema.Struct({ events: Schema.Array(Schema.Json), changes: Schema.Array(Schema.Json) }),
);
const saved = Schema.fromJsonString(Target);

const run = Effect.fnUntraced(function* (mode: string, root: string, base: CommitId) {
  const file = (key: string) => root + "/" + key;
  const sends = () => (existsSync(file("sends")) ? readFileSync(file("sends"), "utf8") : "");
  const git = Context.get(
    yield* Layer.build(Git.layer({ path: file("repo.git"), settings: gitSettings })),
    Repository,
  );
  // The first process makes the accepted edit. The later ones read what it saved, as they would from the project's rows.
  const known = existsSync(file("edits"))
    ? Schema.decodeUnknownSync(Edits)(readFileSync(file("edits"), "utf8"))
    : [];
  const meets = {
    read: Effect.void,
    write: <A, E, R>(what: "commit" | "open", effect: Effect.Effect<A, E, R>) =>
      Effect.gen(function* () {
        const send = `${what} ${sends().split(what).length}`;
        appendFileSync(file("sends"), send + "\n");
        const answer = yield* effect;
        if (Object.entries(kills).some(([known, at]) => known === mode && at === send)) {
          writeFileSync(file("landed-" + mode), "");
          return yield* Effect.never;
        }
        return answer;
      }),
  };
  const db = fromNodeSqlite(yield* database(file("host.db")));
  const host = yield* changeHost(git, db, meets, known);
  const first = !existsSync(file("project.db"));
  const installed = yield* prepare(
    file("project.db"),
    yield* pack,
    first,
    Duration.millis(25),
    host.context,
  );
  const app = yield* installed.open("caller");
  if (first) {
    const { to, target } = yield* app.start("one", branch);
    const ids = yield* host.edits.accept(asker, base, commits);
    writeFileSync(file("edits"), Schema.encodeSync(Edits)(host.edits.all()));
    const answer = yield* app.submit(to, "d1", propose(base, ids));
    if (answer._tag !== "accepted") return yield* Effect.die(answer);
    writeFileSync(file("target"), Schema.encodeSync(saved)(target));
  }
  if (mode !== "finish") return yield* Effect.never;
  const target = Schema.decodeUnknownSync(saved)(readFileSync(file("target"), "utf8"));
  const events = yield* app.events(target, 1);
  const changes = yield* host.changesOf(branch);
  writeFileSync(
    file("seen"),
    Schema.encodeSync(Seen)({
      events: events.map(({ event }) => Schema.decodeUnknownSync(Schema.Json)(event)),
      changes,
    }),
  );
});

if (import.meta.main) {
  const [mode = "", root = "", base = ""] = process.argv.slice(2);
  await Effect.runPromise(
    run(mode, root, CommitId.make(base)).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
}
