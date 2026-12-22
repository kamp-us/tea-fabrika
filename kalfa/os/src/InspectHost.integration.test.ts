import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { rowOf } from "@kalfa/fabsh";
import { type Ledger, Revision } from "@kalfa/ledger";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Schema } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { fileOf, seed } from "./node.test-support.ts";
import { bin, openWith } from "./node.ts";
import { build, native, root, script } from "./Pack.test-support.ts";
import { facts, setup } from "./RoomFlow.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const need = {
  role: "changes",
  path: ["watch"],
  operation: "watch_reviews",
  version: "1",
  input: Schema.Int,
  answer: Schema.Int,
  events: {},
} as const;
class Watch extends Context.Service<Watch, Program.Provider<typeof need>>()(
  "inspect-host-integration/watch",
) {}

// I5. Plants: answer a script from its declaration alone, or leave the programs out of the host, and this is red.
it.effect.prop(
  "I5 property: deps and help typed at a real prompt end with the installed plan's uses, and nothing they name starts",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const push = Program.make("push", {
        args: {},
        inputs: { go: Schema.Struct({}).annotate({ actions: [] }) },
        outputs: {},
        events: {},
        startup: { actions: [] },
        needs: [{ service: Watch, contract: need }],
      });
      const pack = yield* build([
        native("push", {
          declaration: push,
          implementation: Program.implement(push, { inputs: { go: () => Effect.void } }),
        }),
        script("task", "from . use push\ninputs go p.go\npush as p"),
      ]);
      for (const change of [...pack.changes, ...bin.changes]) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, tree),
      );
      const file = yield* fileOf;
      const options = { ...f.installed, file, programs: plan.programs, versions: plan.versions };
      let ledger: Ledger["Service"] | undefined;
      const host = openWith(options, (active) => {
        ledger = active.ledger;
        return Effect.succeed(
          Context.make(Watch, { contract: need, call: Effect.succeed }).pipe(
            Context.add(Tree, tree),
          ),
        );
      });
      yield* Effect.scoped(host);
      yield* seed(file, f.ledger);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* host;
          const prompt = yield* opened
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: () => Effect.succeed(plan.declaration),
            })
            .prompt("/public");
          const { refresh } = yield* prompt.display;
          expect((yield* refresh([]))?.imports.get("/bin")).toEqual(
            expect.arrayContaining(["deps", "help"]),
          );
          for (const [index, name] of (["deps", "help"] as const).entries()) {
            const reply = yield* prompt.line(`${name} --program task as ${name}`);
            expect(reply).toMatchObject({ _tag: "accepted" });
            const { send, to: room } = (yield* opened.find())
              .filter(({ to }) => to.name.startsWith("rooms/"))
              .at(index)!;
            while (!(yield* opened.step(send)))
              yield* ledger!.wait(
                "os/steps",
                (yield* read(ledger!, "os/steps")).at(-1)?.revision ?? Revision.make(0),
              );
            const step = yield* opened.step(send);
            if (step?.result._tag !== "started") return yield* Effect.die("not started");
            const { to } = step.result;
            const stream = ProcessLedger.streamOf(to.name);
            for (;;) {
              const rows = yield* read(ledger!, stream);
              if (rows.some((row) => row.type === "released")) break;
              yield* ledger!.wait(stream, rows.at(-1)!.revision);
            }
            const program = bin.programs[index]!;
            const seen = yield* ledger!
              .transaction((tx) => ({
                read: ProcessLedger.publications(tx, {
                  ...to,
                  owner: room.id!,
                  program,
                  version: bin.versions.get(program)!,
                }),
              }))
              .pipe(Effect.flatMap(({ read }) => read));
            const ended = Option.getOrThrow(seen).events.map(({ event }) => event);
            expect(ended).toMatchObject([
              name === "deps"
                ? { name: "listed", data: { uses: plan.uses.map(rowOf) } }
                : { name: "described", data: { name: "task", roles: [{ role: "changes" }] } },
            ]);
          }
          // The room's flow, `deps` and `help`. Neither `task` nor its step ever started.
          expect((yield* facts(ledger!)).filter((row) => row.type === "starting")).toHaveLength(3);
          status(yield* prompt.line("deps --program missing"), "refused");
        }).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor)),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
