import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { root } from "./Pack.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import {
  message,
  observeOn,
  packOf,
  published,
  saves,
  send,
  stream,
} from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);
const round = Effect.andThen(
  TestClock.adjust(recheck),
  Effect.repeat(Effect.yieldNow, { times: 300 }),
);

// Plants: as for I1 and I3 in ScriptIdle.test.ts.
it.effect.prop(
  "I1, I3 on SQLite: an installed host's empty looks add no row to its file, and an event saved just before it closes is handled once when it opens again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { pack, ordinary, received } = yield* packOf([send]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, tree),
      );
      const file = yield* fileOf;
      let ledger: Ledger["Service"];
      const host = openWith(
        { ...f.installed, file, programs: plan.programs, versions: plan.versions },
        (active) => {
          ledger = active.ledger;
          return Effect.context<Tree>();
        },
      ).pipe(Effect.provideService(Tree, tree));
      yield* Effect.scoped(host);
      yield* seed(file, f.ledger);
      const size = Effect.gen(function* () {
        let rows = 0;
        for (const name of yield* Stream.runCollect(ledger!.streams("")))
          rows += (yield* read(ledger!, name)).length;
        return rows;
      });
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* host;
          const observe = observeOn(ledger!);
          const prompt = yield* p
            .fabsh({
              packs: new Map([["sample", pack]]),
              script: () => Effect.succeed(plan.declaration),
            })
            .prompt(f.path);
          status(yield* prompt.line("from /packs/sample use task"), "local");
          status(yield* prompt.line("task as after", f.key), "accepted");
          const [request] = yield* p.find();
          const decision = yield* observe("os/steps", p.step(request!.send), (v) => !!v);
          if (decision?.result._tag !== "started") return yield* Effect.die("missing script");
          const { to } = decision.result;
          const name = Script.childName(to.id, 0);
          const left = Option.getOrThrow(
            yield* observe(ProcessLedger.streamOf(name), p.whereis(name), Option.isSome),
          );
          const say = Effect.fnUntraced(function* (value: string, count: number) {
            const call = message("report", value);
            expect((yield* p.submit(to, delivery(value), call))._tag).toBe("accepted");
            const journal = stream({ name, id: left.id! });
            yield* observe(
              journal,
              read(ledger!, journal),
              (rows) => published(rows).length === count,
            );
          });
          yield* say("one", 1);
          for (let i = 0; i < 3; i++) yield* round;
          yield* received(1);
          for (let i = 0; i < 3; i++) yield* round;
          const before = yield* size;
          for (let i = 0; i < 30; i++) yield* round;
          expect(yield* size).toBe(before);
          yield* say("two", 2);
          return to;
        }).pipe(Effect.provideService(SendDoor, sendDoor), Effect.provideService(Tree, tree)),
      );
      expect(ordinary).toEqual(["one"]);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* host;
          // The clock stands still: the first look comes with the opening.
          yield* received(2);
          for (let i = 0; i < 3; i++) yield* round;
          expect(ordinary).toEqual(["one", "two"]);
          const events = saves(yield* read(ledger!, stream(to))).filter(
            ({ state }) => state.choice?.trigger._tag === "event",
          );
          expect(events).toHaveLength(2);
        }).pipe(Effect.provideService(SendDoor, sendDoor), Effect.provideService(Tree, tree)),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
