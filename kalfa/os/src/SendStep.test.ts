import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Effect, Layer, Option, Queue, Result, Schedule, Schema } from "effect";

import { delivery, started } from "./node.test-support.ts";
import { lab, read } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "S2 two registered issuers share a use number through restart and name reuse",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const target = Process.Name.make("sink");
      const seen: string[] = [];
      const delivered = yield* Queue.unbounded<void>();
      const sink = Program.make("sink").pipe(
        Program.inputs(Schema.Int, function* () {
          seen.push((yield* Program.Step).id);
          yield* Queue.offer(delivered, undefined);
        }),
      );
      let cut = true;
      const relay = Program.supervise(
        Program.make("relay").pipe(
          Program.inputs(Schema.Int, function* (message) {
            yield* Process.send(target, message);
            if (cut) {
              cut = false;
              return yield* Effect.die("restart");
            }
          }),
        ),
        { restart: Schedule.recurs(1) },
      );
      const programs = [relay, sink];
      const { runner, computer: place, p, run, ledger } = yield* lab(draw, programs);
      const registry = yield* ProcessLedger.recover({ programs, place, sendFrom: p.sendFrom }).pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
      const room = "public";
      yield* registry.start({ name: target, program: sink, room }, { id: "sink" });
      const ids = [];
      const key = EntryId.make("m".repeat(255));
      const a = Process.Name.make("a");
      for (const [i, name] of [a, Process.Name.make("b"), a].entries()) {
        const first = started(
          yield* registry.start({ name, program: relay, room }, { id: String(i) }),
        );
        ids.push(first.id);
        const sent = yield* runner.append("inbox/" + name, i === 2 ? EntryId.make("new") : key, {
          type: "message",
          body: draw.word,
        });
        if (i === 0) {
          const changed = yield* Effect.repeat(registry.whereis(name), {
            until: (current) => Option.isSome(current) && current.value.pid !== first.pid,
          });
          expect(Option.getOrThrow(changed).id).toBe(first.id);
          yield* registry.terminateChild(name, { id: "stop" });
        }
        expect(sent.revision).toBeGreaterThan(0);
        yield* Queue.take(delivered);
      }
      const records = yield* run(p.find());
      expect(records.map((e) => e.send.issuer)).toEqual(ids);
      expect(records[0]?.send.local).toBe(records[1]?.send.local);
      expect(records[2]?.send.local).not.toBe(records[1]?.send.local);
      expect(new Set(seen).size).toBe(3);
      expect((yield* read(ledger, "inbox/sink")).map((e) => e.id)).toEqual(seen);
      expect(yield* read(ledger)).toHaveLength(3);
      yield* Effect.flip(
        registry.send(target, draw.id, {
          id: key,
          caller: { name: "a", pid: Process.Pid.make("fake") },
        }),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S7 a saved tool answer cannot hide a changed request, including a refused send",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const sink = Process.Name.make("sink");
      const missing = Process.Name.make("other");
      const answers: string[] = [];
      const replayed = yield* Queue.unbounded<void>();
      const target = Program.make("sink").pipe(Program.inputs(Schema.Int, () => Effect.void));
      let replay = false;
      const relay = Program.supervise(
        Program.make("relay").pipe(
          Program.inputs(Schema.Int, function* (message) {
            for (const name of [sink, missing, sink, missing]) {
              const changed = replay && answers.length >= 6;
              const answer = yield* Effect.result(
                Process.send(name, changed ? message + 1 : message),
              );
              answers.push(Result.isFailure(answer) ? answer.failure._tag : "accepted");
            }
            if (!replay) {
              replay = true;
              return yield* Effect.die("after tool answers");
            }
            yield* Queue.offer(replayed, undefined);
          }),
        ),
        { restart: Schedule.recurs(1) },
      );
      const programs = [relay, target];
      const {
        runner,
        computer: place,
        p,
        run,
        ledger,
        name,
        install,
        neighbor,
      } = yield* lab(draw, programs);
      const registry = yield* ProcessLedger.recover({ programs, place, sendFrom: p.sendFrom }).pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, runner),
      );
      const room = "public";
      yield* registry.start({ name: sink, program: target, room }, { id: "sink" });
      const { id } = started(
        yield* registry.start({ name, program: relay, room }, { id: "relay" }),
      );
      yield* run(p.submit({ room, computer: place, name, id }, delivery("trigger"), draw.id));
      yield* Queue.take(replayed);
      expect(answers).toEqual([
        "accepted",
        "NoProcess",
        "accepted",
        "NoProcess",
        "accepted",
        "NoProcess",
        "SendConflict",
        "SendConflict",
      ]);
      expect(yield* read(ledger, "inbox/sink")).toHaveLength(2);
      yield* registry.start({ name: missing, program: target, room }, { id: "later" });
      const fresh = yield* install([yield* neighbor]);
      const refused = (yield* fresh.run(fresh.p.find())).filter((r) => r.to.name === missing);
      expect(refused).toHaveLength(2);
      for (const row of refused) {
        expect(row.send.issuer).toBe(id);
        expect(row.to).toEqual({ name: missing, computer: place });
        expect(yield* fresh.run(fresh.p.lookup(row.send))).toEqual({
          _tag: "refused",
          reason: "NoProcess",
        });
      }
      expect(yield* read(ledger, "inbox/" + missing)).toEqual([]);
      expect(yield* read(ledger)).toHaveLength(5);
    }).pipe(Effect.scoped),
  depth,
);
