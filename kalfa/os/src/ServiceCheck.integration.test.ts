import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect } from "effect";
import { Digest } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { openWith, type RootedHost } from "./node.ts";
import { build, native, root, script, source } from "./Pack.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { read } from "./Send.test-support.ts";
import { words } from "./ServiceCheck.test-support.ts";
import { prepareStartup } from "./StartFile.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "V4 an installed host refuses a real script whose service has no start line, and starts it after the line is saved on SQLite",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const pack = yield* build([
        script("task", "use @tracker\nfrom . use worker\nworker as w"),
        native("worker", source("worker", "worker", [])),
      ]);
      const services = yield* assemble("services", [
        native("listener", source("listener", "listener", [])),
      ]).pipe(Effect.provide(Digest.layerWebCrypto));
      for (const change of [...pack.changes, ...services.changes]) yield* f.change(change);
      for (const human of [f.them, "human:" + f.owner]) yield* f.grant("packs", "user", human);
      yield* f.grant("packs", "agentUser", "agent:" + encodeURIComponent(f.chain[1].id));
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, tree),
      );
      const installation = yield* prepareStartup({
        packs: [services],
        changes: [],
        direct: [],
        restart: ProcessLedger.restartAfter([0, 0]),
      });
      const file = yield* fileOf;
      let opened: RootedHost | undefined;
      const host = openWith(
        {
          ...f.installed,
          file,
          programs: plan.programs,
          versions: plan.versions,
          startup: { installation, grants: () => true },
        },
        (active) => {
          opened = active;
          return Effect.context<Tree>();
        },
      );
      const session = <A, E, R>(work: Effect.Effect<A, E, R>) =>
        Effect.scoped(work).pipe(
          Effect.provideService(Tree, tree),
          Effect.provideService(SendDoor, sendDoor),
        );
      yield* session(host);
      yield* seed(file, f.ledger);
      const attempt = Effect.gen(function* () {
        const prompt = yield* (yield* host)
          .fabsh({
            packs: new Map([["sample", pack]]),
            script: () => Effect.succeed(plan.declaration),
          })
          .prompt(f.path);
        status(yield* prompt.line("from /packs/sample use task"), "local");
        return yield* prompt.line("task as job");
      });
      yield* session(
        Effect.gen(function* () {
          expect(yield* attempt).toMatchObject({
            _tag: "refused",
            fault: { explanation: words.missing("tracker") },
          });
          expect(yield* read(opened!.ledger)).toEqual([]);
        }),
      );
      yield* session(
        Effect.gen(function* () {
          const line = "from /packs/services use listener\nsummon listener as tracker";
          yield* (yield* host).startup!.deploySource(line);
        }),
      );
      // The line is read back from the closed file by a new open.
      status(yield* session(attempt), "accepted");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
