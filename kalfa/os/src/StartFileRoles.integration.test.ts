import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Schema } from "effect";
import { Digest } from "effect/crypto";

import { assemble } from "./build-pack.ts";
import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { build, native, root, script, source } from "./Pack.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { read } from "./Send.test-support.ts";
import { prepareStartup } from "./StartFile.ts";
import { depth, draws } from "./Tree.test-support.ts";

const watch = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof watch>>()(
  "start-file-roles-test/watch",
) {}

// Plants: give the prompt no way to the start file (main); fill the role with the process of the first open by a remembered id.
// Live: the real host waits for its clock now and then, and nothing here moves a test clock.
it.live.prop(
  "R11 property: on an installed host a typed line and a role nobody chose get the process the real start file started, by its saved id, also after the file is closed and opened again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const step = source("pull", "pull", []);
      const declaration = Program.make("pull", {
        ...step.spec,
        needs: [{ service: Watch, contract: watch }] as const,
      });
      const pull = { declaration, implementation: Program.implement(declaration, step.setup) };
      const pack = yield* build([
        script("fills", "use @own\nfrom . use pull\npull with { changes: @own } as p"),
        script("picks", "use @any\nfrom . use pull\npull with { changes: @any } as p"),
        native("pull", pull),
      ]);
      const services = yield* assemble("services", [
        native("listener", source("listener", "listener", [], [watch])),
      ]).pipe(Effect.provide(Digest.layerWebCrypto));
      for (const change of [...pack.changes, ...services.changes]) yield* f.change(change);
      yield* f.grant("packs", "user", f.them);
      const { tree, sendDoor } = yield* f.bind([f.guest]);
      const prepare = (name: string) =>
        Script.prepare(pack, root, name).pipe(Effect.provideService(Tree, tree));
      const plans = { fills: yield* prepare("fills"), picks: yield* prepare("picks") };
      const all = Object.values(plans);
      const installation = yield* prepareStartup({
        packs: [services],
        changes: [],
        direct: [],
        restart: ProcessLedger.restartAfter([0, 0]),
      });
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const host = openWith(
        {
          ...f.installed,
          file,
          senders: [f.guest],
          programs: [...new Set(all.flatMap((plan) => [...plan.programs]))],
          versions: new Map(all.flatMap((plan) => [...plan.versions])),
          startup: { installation, grants: () => true },
        },
        (active) => {
          ledger = active.ledger;
          return Effect.succeed(Context.make(Watch, { contract: watch, call: Effect.succeed }));
        },
      );
      const session = <A, E, R>(work: Effect.Effect<A, E, R>) =>
        Effect.scoped(work).pipe(
          Effect.provideService(Tree, tree),
          Effect.provideService(SendDoor, sendDoor),
        );
      yield* session(host);
      yield* seed(file, f.ledger);
      const lines = ["fills as one", "picks with { any: @own } as two"];
      let id: string | undefined;
      for (const open of ["first", "again"])
        yield* session(
          Effect.gen(function* () {
            const p = yield* host;
            const [report] = yield* p.startup!.deploySource(
              "from /packs/services use listener\nsummon listener as own",
            );
            const own = report!.actual!;
            id ??= own.id;
            expect(own.id).toBe(id);
            // No `top`: the installed product gives its prompts no lookup of their own either.
            const prompt = yield* p
              .fabsh({
                packs: new Map([["sample", pack]]),
                script: ({ name }) => Effect.succeed(plans[name as "fills"].declaration),
              })
              .prompt(f.path);
            for (const [i, line] of (draw.order ? lines : lines.toReversed()).entries()) {
              status(yield* prompt.line("from /packs/sample use " + line.slice(0, 5)), "local");
              const typed = line + "_" + open;
              status(yield* prompt.line(typed, delivery(open + i)), "accepted");
              const sent = (yield* p.find()).at(-1)!;
              const started = yield* Effect.repeat(p.step(sent.send), { until: (v) => !!v });
              if (started?.result._tag !== "started") return yield* Effect.die(started);
              const { name } = started.result.to;
              const [start] = yield* read(ledger, ProcessLedger.streamOf(name));
              expect(start!.body).toMatchObject({
                args: {
                  borrowed: [{ role: line.startsWith("fills") ? "own" : "any", name: "own", id }],
                },
              });
            }
          }),
        );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
