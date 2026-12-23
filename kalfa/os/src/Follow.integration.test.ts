import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door, Target } from "@kalfa/kernel";
import type { Ledger } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, Result, Schema, type Scope } from "effect";

import { picture, requests } from "./Follow.test-support.ts";
import { Script, SendDoor, Tree } from "./index.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { open, openWith } from "./node.ts";
import { root, version } from "./Pack.test-support.ts";
import { decide, Input } from "./programs/Flow.ts";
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

it.effect.prop(
  "J11 a job in SQLite keeps the folder its accepted line named when the path changes before its start",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const resume = yield* Deferred.make<void>();
      const program = Program.make("/bin/flow").pipe(
        Program.inputs(Input, function* (input) {
          yield* Deferred.await(resume);
          yield* decide(input);
        }),
      );
      const f = yield* setup(draw, Effect.void, { version: version(7), program }, "vault");
      const file = yield* fileOf;
      const options = { ...f.installed, file };
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const copy = Effect.gen(function* () {
        const ledger = yield* disk(file);
        for (const name of [Tree.stream, Permissions.STREAM]) {
          const saved = yield* read(ledger, name);
          for (const row of (yield* read(f.ledger, name)).slice(saved.length))
            yield* ledger.append(name, row.id, {
              type: row.type,
              body: row.body,
              metadata: row.metadata,
            });
        }
      }).pipe(Effect.scoped);
      const as = <A, E>(
        senders: readonly [typeof f.host],
        use: (
          host: Effect.Success<ReturnType<typeof open>>,
        ) => Effect.Effect<A, E, SendDoor | Scope.Scope>,
      ) =>
        Effect.gen(function* () {
          const { sendDoor } = yield* f.bind(senders);
          return yield* Effect.flatMap(open({ ...options, senders }), use).pipe(
            Effect.provideService(SendDoor, sendDoor),
          );
        }).pipe(Effect.scoped);
      const line = yield* as([f.host], (host) =>
        Effect.gen(function* () {
          const prompt = yield* host.fabsh(f.options).prompt(f.path);
          yield* prompt.line("from /public/vault use ci");
          expect((yield* prompt.line(f.first))._tag).toBe("accepted");
          const [sent] = yield* host.find();
          expect(yield* host.step(sent!.send)).toBeUndefined();
          return sent!.send;
        }),
      );
      // The line is saved and its job is not. The path changes while the project is closed.
      yield* f.change({ _tag: "renamed", parent: "public", room: "vault", name: "old" });
      yield* f.add("public", "vault2", "vault", "own");
      yield* f.setup("vault2");
      yield* copy;
      yield* Deferred.succeed(resume, undefined);
      const job = yield* as([f.host], (host) =>
        Effect.gen(function* () {
          const step = yield* Effect.repeat(host.step(line), { until: (step) => !!step });
          if (step?.result._tag !== "started") return yield* Effect.die("missing start");
          return step.result.to;
        }),
      );
      const answers: string[] = [];
      for (const room of ["vault2", "vault"]) {
        yield* f.grant(room, "reader");
        yield* copy;
        const reply = yield* as([f.guest], (host) =>
          Effect.result(host.follow(requests(job, room).open)),
        );
        answers.push(Result.isFailure(reply) ? reply.failure.reason : reply.success._tag);
        yield* f.grant(room, "reader", f.them, "Delete");
      }
      expect(answers).toEqual(["denied", "opened"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
