import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import type { Ledger } from "@kalfa/ledger";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { status } from "./Fabsh.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, fileOf, seed } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { root } from "./Pack.test-support.ts";
import { mailOf, setup } from "./RoomFlow.test-support.ts";
import {
  message,
  observeOn,
  packOf,
  published,
  review,
  send,
  stream,
} from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "O8 installed fabsh recovers original sends and skips only canceled reviews on SQLite",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { pack, ordinary, reviews, received } = yield* packOf([send, review, send]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, sendDoor } = yield* f.bind(f.chain);
      const plan = yield* Script.prepare(pack, root, "task").pipe(
        Effect.provideService(Tree, tree),
      );
      const file = yield* fileOf;
      const options = { ...f.installed, file, programs: plan.programs, versions: plan.versions };
      let ledger: Ledger["Service"];
      const host = openWith(options, (active) => {
        ledger = active.ledger;
        return Effect.context<Tree>();
      }).pipe(Effect.provideService(Tree, tree));
      yield* Effect.scoped(host);
      yield* seed(file, f.ledger);
      const first = "c" + draw.id,
        next = "n" + draw.word;
      const tick = TestClock.adjust(
        Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults).recheck,
      );
      const original = yield* Effect.scoped(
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
          const to = decision.result.to;
          const children = yield* Effect.forEach(plan.children, (_, slot) =>
            Effect.gen(function* () {
              const name = Script.childName(to.id, slot);
              const worker = Option.getOrThrow(
                yield* observe(ProcessLedger.streamOf(name), p.whereis(name), Option.isSome),
              );
              return { name, id: worker.id! };
            }),
          );

          const publish = Effect.fnUntraced(function* (
            slot: number,
            key: string,
            value: string,
            count: number,
          ) {
            const call = message(slot === 0 ? "report" : "cancel", value);
            expect((yield* p.submit(to, delivery(key), call))._tag).toBe("accepted");
            const journal = stream(children[slot]!);
            // Do not spend the only clock advance while the publication still awaits application.
            yield* observe(
              journal,
              read(ledger!, journal),
              (rows) => published(rows).length === count,
            );
          });
          yield* publish(0, "first", first, 1);
          yield* tick;
          yield* received(2, 1);
          expect(ordinary).toEqual([first, first]);
          expect(reviews).toEqual([first]);
          yield* publish(0, "next", next, 2);
          yield* publish(1, "cancel", next, 1);
          return { to, children };
        }).pipe(Effect.provideService(SendDoor, sendDoor), Effect.provideService(Tree, tree)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* host;
          for (const { name, id } of original.children)
            expect(Option.getOrThrow(yield* p.whereis(name)).id).toBe(id);
          expect(
            (yield* p.submit(original.to, delivery("next"), message("report", next)))._tag,
          ).toBe("accepted");
          yield* tick;

          const life = ProcessLedger.streamOf(original.to.name);
          yield* observeOn(ledger!)(life, read(ledger!, life), (rows) =>
            rows.some((r) => r.type === "released"),
          );
          const sink = original.children[2]!;
          const sent = (yield* read(ledger!, "inbox/" + sink.name)).map(mailOf);
          expect(sent.map((m) => m.to.id)).toEqual(Array(4).fill(sink.id));
          expect(sent.map((m) => m.message)).toEqual(
            [first, first, next, next].map((commit) => ({ _tag: "check", data: { commit } })),
          );
          expect(new Set(sent.map((m) => m.send.local)).size).toBe(4);
          expect(reviews).toEqual([first]);
          expect(yield* read(ledger!, "inbox/" + original.children[3]!.name)).toHaveLength(2);
        }).pipe(Effect.provideService(Tree, tree), Effect.provideService(SendDoor, sendDoor)),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
