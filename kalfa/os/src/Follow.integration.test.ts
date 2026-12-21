import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door, Target } from "@kalfa/kernel";
import type { Ledger } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Effect, Result, Schema } from "effect";

import { picture, requests } from "./Follow.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, fileOf, seed, started } from "./node.test-support.ts";
import { openWith } from "./node.ts";
import { root } from "./Pack.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { message, observeOn, packOf, published, send, stream } from "./ScriptOrder.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "J10 an installed follow survives a nested lifetime and SQLite reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { pack } = yield* packOf([send]);
      for (const change of pack.changes) yield* f.change(change);
      const { tree, door, sendDoor } = yield* f.bind(f.chain);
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
      const name = Process.Name.make("task" + draw.id);
      const spec = Result.getOrThrow(plan.spec(name, f.room, {}, []));
      const { batch, readNext } = yield* Effect.gen(function* () {
        const p = yield* host;
        const { id } = started(
          yield* p.start(Target.make({ name, room: f.room, id: f.key }), spec),
        );
        const to = { id, name, room: f.room, computer: f.computer };
        const req = requests(to);
        const first = picture(yield* p.follow(req.open));
        expect(first.steps).toHaveLength(1);
        yield* p.submit(to, delivery("start"), message("cancel", "c" + draw.word));
        const observe = observeOn(ledger!);
        const right = Script.childName(id, 1);
        const worker = ProcessLedger.streamOf(right);
        const rows = yield* observe(worker, read(ledger!, worker), (entries) =>
          entries.some((r) => r.type === "started"),
        );
        const child = Schema.decodeUnknownSync(ProcessLedger.Started)(
          rows.find((r) => r.type === "started")!.body,
        );
        const journal = stream({ name: right, id: child.id! });
        yield* observe(journal, read(ledger!, journal), (entries) => published(entries).length > 0);
        yield* p.submit(to, delivery("check"), { _tag: "@wake" });
        const life = ProcessLedger.streamOf(name);
        yield* observe(life, read(ledger!, life), (entries) =>
          entries.some((r) => r.type === "released"),
        );
        const readNext = req.next(first.through);
        return { readNext, batch: picture(yield* p.follow(readNext)) };
      }).pipe(
        Effect.scoped,
        Effect.provideService(Door, door),
        Effect.provideService(SendDoor, sendDoor),
        Effect.provideService(Tree, tree),
      );
      expect(batch._tag).toBe("finished");
      expect(batch.steps.map((s) => s.name).slice(1)).toEqual([
        "left",
        "right",
        "sink",
        "audit",
        "worker",
      ]);
      expect(batch.changes.filter((c) => c._tag === "work")).toHaveLength(2);
      const reopened = yield* host;
      expect(
        yield* reopened.follow(readNext).pipe(Effect.provideService(SendDoor, sendDoor)),
      ).toEqual(batch);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
