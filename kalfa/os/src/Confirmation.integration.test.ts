import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process, Program } from "@kalfa/program";
import { Deferred, Effect, FileSystem, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { acquire } from "./Computer.ts";
import { job, line } from "./Confirmation.test-support.ts";
import { signals } from "./Control.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { facts } from "./RoomFlow.test-support.ts";
import { read } from "./Send.test-support.ts";
import { formats, rowsOf } from "./SendExport.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

it.effect.prop(
  "F13 SQLite keeps questions and the original decision through an operator change",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const file = yield* fileOf;
      const name = Process.Name.make("t" + draw.id);
      const program = Program.make("worker").pipe(Program.inputs(Schema.Int, () => Effect.void));
      const options = {
        file,
        programs: [program],
        senders: [f.guest],
        computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
      } as const;
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(options.senders);
      const room = "public";
      const action = draw.order ? "stop" : "kill";
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const r = yield* open(options);
          const { id } = started(
            yield* r
              .start({ name, room, id: delivery("start") }, { name, program })
              .pipe(Effect.provideService(Door, door)),
          );
          const to = { name, id, room, computer: f.computer };
          const accepted = yield* r
            .submit(to, delivery("work"), draw.word)
            .pipe(Effect.provideService(SendDoor, sendDoor));
          expect(accepted._tag).toBe("accepted");
          const seen = yield* Effect.repeat(
            Effect.andThen(
              Effect.yieldNow,
              r.find(room).pipe(Effect.provideService(SendDoor, sendDoor)),
            ),
            { until: (rows) => !!rows[0]?.outcome, times: 2000 },
          );
          expect(seen[0]?.outcome).toMatchObject({ _tag: "answered" });
          const ask = job(to, action, "ask", { _tag: "ask" });
          expect((yield* r.control(line(ask), "exec", ask))._tag).toBe("confirmationRequired");
          return to;
        }),
      );
      const yes = job(to, action, "answer");
      const answer = yield* Effect.scoped(
        Effect.gen(function* () {
          const r = yield* open(options);
          return yield* r.control(line(yes), "prompt", yes);
        }),
      );
      expect(answer._tag).toBe("ending");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const other = yield* open({ ...options, senders: [f.host] });
          expect(yield* other.whereis(name)).toEqual(Option.none());
          expect((yield* Effect.flip(other.control(line(yes), "prompt", yes))).reason).toBe(
            "conflict",
          );
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const saved = yield* disk(file);
          expect(yield* read(saved, signals)).toHaveLength(1);
          expect(yield* read(saved, "os/endings")).toHaveLength(1);
          expect(
            (yield* read(saved, "processes/" + name)).filter((r) => r.type === "released"),
          ).toHaveLength(1);
        }),
      );
      const r = yield* open(options);
      const history = yield* r.find(room).pipe(Effect.provideService(SendDoor, sendDoor));
      expect(history).toMatchObject([
        { decision: { _tag: "accepted" }, outcome: { _tag: "answered" } },
      ]);
      expect(
        yield* r.result(history[0]!.send).pipe(Effect.provideService(SendDoor, sendDoor)),
      ).toEqual(history[0]?.outcome);
      expect(yield* r.control(line(yes), "prompt", yes)).toEqual({ ...answer, _tag: "ended" });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

it.effect.prop(
  "F13 SQLite resumes each parent and child cleanup cut with the original private send results",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const fs = yield* FileSystem.FileSystem;
      const file = yield* fileOf;
      const room = "public";
      const name = Process.Name.make("owner" + draw.id);
      const step = Process.Name.make("child" + draw.word);
      const busy = yield* Deferred.make<void>();
      const child = Program.make("step").pipe(Program.inputs(Schema.String, () => Effect.void));
      const program = Program.make("worker").pipe(
        Program.inputs(Schema.String, function* (input) {
          if (input === "launch")
            started(yield* Process.startChild({ name: step, program: child, room }));
          if (input === "block") {
            yield* Deferred.succeed(busy, undefined);
            yield* Effect.never;
          }
        }),
      );
      const options = {
        file,
        programs: [program, child],
        senders: [f.guest],
        computer: Computer.cases.project.make({ project: f.project, place: f.computer }),
      } as const;
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(options.senders);
      const host = (yield* f.bind([f.host])).sendDoor;
      const files = Effect.fnUntraced(function* (
        posts: Effect.Success<ReturnType<typeof open>>["posts"],
        includeMine = true,
      ) {
        const pin = yield* posts!.open("/public");
        return yield* Effect.forEach(formats, (format) =>
          posts!.exportRoom(pin, { format, includeMine }),
        );
      });
      const { yes, answer, accepted, kept } = yield* Effect.scoped(
        Effect.gen(function* () {
          const r = yield* open(options);
          const { id } = started(
            yield* r
              .start(
                { name, room, id: delivery("start") },
                { name, program, role: "flow", shutdown: 1 },
              )
              .pipe(Effect.provideService(Door, door)),
          );
          const to = { name, id, room, computer: f.computer };
          const accepted = [];
          for (const input of ["launch", "block", "waiting"]) {
            const receipt = yield* r
              .submit(to, delivery(input), input)
              .pipe(Effect.provideService(SendDoor, sendDoor));
            expect(receipt._tag).toBe("accepted");
            accepted.push(receipt);
            if (input === "block") yield* Deferred.await(busy);
          }
          const yes = job(to, draw.order ? "stop" : "kill", "end");
          const answer = yield* r.control(line(yes), "exec", yes);
          expect(answer._tag).toBe("ending");
          // The SQLite reader can start the shutdown timer after the control returns.
          const complete = yield* Effect.repeat(
            Effect.andThen(
              TestClock.adjust("1 millis"),
              Effect.andThen(Effect.yieldNow, r.control(line(yes), "exec", yes)),
            ),
            { until: (a) => a._tag === "ended", times: 2000 },
          );
          expect(complete).toEqual({ ...answer, _tag: "ended" });
          const kept = yield* files(r.posts).pipe(Effect.provideService(SendDoor, sendDoor));
          return { yes, answer, accepted, kept };
        }),
      );
      const saved = yield* Effect.scoped(
        Effect.gen(function* () {
          const db = yield* disk(file);
          const committed = (yield* read(db, "os/controls")).at(-1)!;
          const rows = yield* facts(db);
          const cleanup = rows.filter((row) => row.position > committed.position);
          expect(cleanup.filter((row) => row.type === "released").map((row) => row.stream)).toEqual(
            ["processes/" + step, "processes/" + name],
          );
          expect(cleanup.filter((row) => row.type === "exited")).toMatchObject([
            { stream: "processes/" + name, body: { reason: { _tag: "killed" } } },
            { stream: "processes/" + step, body: { reason: { _tag: "shutdown" } } },
          ]);
          return {
            committed,
            starts: rows.filter((row) => row.type === "started"),
            cleanup,
            signals: yield* read(db, signals),
            ending: yield* read(db, "os/endings"),
          };
        }),
      );
      // The end is saved in one entry, so its two results keep the order they were accepted in.
      for (const file of kept)
        expect(rowsOf(file).map((row) => row.text)).toEqual([
          "Your input " + delivery("launch") + " was answered.",
          "Your input " + delivery("block") + " was interrupted. Its result is unknown.",
          "Your input " + delivery("waiting") + " was never taken.",
        ]);
      const ending = saved.cleanup.find(
        (row) => row.type === "exited" && row.stream === "processes/" + name,
      )!;
      expect(saved.starts).toHaveLength(2);
      expect(saved.signals).toHaveLength(1);
      expect(saved.ending).toHaveLength(1);
      for (const cut of [saved.committed, ...saved.cleanup]) {
        // Each cleanup append follows the committed control transaction. Keep its exact SQLite prefix.
        const copy = yield* fileOf;
        yield* fs.copyFile(file, copy);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const db = yield* acquire(copy);
            db.prepare("DELETE FROM ledger_entries WHERE position > ?").run(cut.position);
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const other = yield* open({ ...options, file: copy, senders: [f.host] });
            expect(yield* other.find(room).pipe(Effect.provideService(SendDoor, host))).toEqual([]);
            const theirs = yield* files(other.posts).pipe(Effect.provideService(SendDoor, host));
            for (const file of theirs) expect(file.through).toBe("empty history");
            for (const target of [name, step])
              expect(yield* other.whereis(target)).toEqual(Option.none());
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const db = yield* disk(copy);
            const rows = yield* facts(db);
            expect(rows.filter((row) => row.type === "released").map((row) => row.stream)).toEqual([
              "processes/" + step,
              "processes/" + name,
            ]);
            expect(rows.filter((row) => row.type === "exited")).toHaveLength(2);
            expect(rows.filter((row) => row.type === "started")).toEqual(saved.starts);
            for (const start of saved.starts) {
              const { pid } = Schema.decodeUnknownSync(Schema.Struct({ pid: Process.Pid }))(
                start.body,
              );
              expect(
                rows.filter((row) => row.stream === start.stream && row.type === "exited"),
              ).toMatchObject([{ body: { pid } }]);
            }
            for (const fact of saved.cleanup.filter((row) => row.position <= cut.position))
              expect(rows).toContainEqual(fact);
            expect(yield* read(db, signals)).toEqual(saved.signals);
            expect(yield* read(db, "os/endings")).toEqual(saved.ending);
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const original = yield* open({ ...options, file: copy });
            const history = yield* original
              .find(room)
              .pipe(Effect.provideService(SendDoor, sendDoor));
            expect(history.map((row) => row.decision)).toEqual(accepted);
            expect(history.map((row) => row.outcome?._tag)).toEqual([
              "answered",
              "interrupted",
              "untouched",
            ]);
            const [again, plain] = yield* Effect.all([
              files(original.posts),
              files(original.posts, false),
            ]).pipe(Effect.provideService(SendDoor, sendDoor));
            // A cut that still holds the end reopens to the same file. Before it, only the end's time can move.
            const texts = (all: typeof kept) => all.map((f) => rowsOf(f).map((row) => row.text));
            expect(texts(again)).toEqual(texts(kept));
            if (cut.position >= ending.position) expect(again).toEqual(kept);
            for (const file of plain) expect(file.through).toBe("empty history");
            for (const row of history)
              expect(
                yield* original.result(row.send).pipe(Effect.provideService(SendDoor, sendDoor)),
              ).toEqual(row.outcome);
            expect(yield* original.control(line(yes), "exec", yes)).toEqual({
              ...answer,
              _tag: "ended",
            });
          }),
        );
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
