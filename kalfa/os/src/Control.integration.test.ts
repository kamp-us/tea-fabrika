import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { type ControlRequest, Door } from "@kalfa/kernel";
import { RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Deferred, Effect, Option, Queue, Schema, Stream } from "effect";
import { vi } from "vitest";

import { approvals, decisions, denied, line, signals } from "./Control.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, disk, fileOf, seed, started, waitFor } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";
import * as Writers from "./Writers.ts";

it.effect.prop(
  "X8 SQLite retains the exact signal and decision under a different operator",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const book = approvals();
      const busy = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      const observed = yield* Queue.unbounded<boolean>();
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.Int, function* () {
          yield* Queue.offer(observed, Option.isSome(yield* Effect.serviceOption(RemoteLedger)));
        }),
      );
      const other = Process.Name.make("other");
      const job = Program.make("job").pipe(
        Program.inputs(Schema.Int, function* () {
          yield* Deferred.succeed(busy, undefined);
          yield* Deferred.await(resume);
        }),
      );
      const file = yield* fileOf;
      const name = Process.Name.make("t" + draw.id);
      const room = "public";
      const computer = Computer.cases.project.make({ place: f.computer, project: f.project });
      const options = {
        file,
        programs: [job, worker],
        computer,
        senders: [f.guest],
        authority: book.authority,
      } as const;
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(options.senders);
      // Each registered pid has its own reader, independent of its input handler.
      // Park both on the committed SQLite row, before either can deliver it.
      let held = 0;
      const park = Effect.acquireUseRelease(
        Effect.sync(() => held++),
        () => Effect.never,
        () => Effect.sync(() => held--),
      );
      const { ask, saved, workerId } = yield* Effect.scoped(
        Effect.gen(function* () {
          const stamp = Writers.stamped;
          const spy = vi.spyOn(Writers, "stamped").mockImplementationOnce((...args) =>
            Effect.map(stamp(...args), ({ runner, client }) => ({
              client,
              runner: {
                ...runner,
                read: (stream, after, options) => {
                  const rows = runner.read(stream, after, options);
                  return stream === signals ? Stream.mapEffect(rows, () => park) : rows;
                },
              },
            })),
          );
          const p = yield* open(options).pipe(
            Effect.ensuring(Effect.sync(() => spy.mockRestore())),
          );
          const life = started(
            yield* p
              .start({ name, room, id: delivery("start") }, { name, program: job })
              .pipe(Effect.provideService(Door, door)),
          );
          const workerId = started(
            yield* p
              .start({ name: other, room, id: delivery("other") }, { name: other, program: worker })
              .pipe(Effect.provideService(Door, door)),
          ).id;
          yield* p
            .send({ name: other, id: workerId }, delivery("before"), draw.word)
            .pipe(Effect.provideService(SendDoor, sendDoor));
          const ask: ControlRequest = {
            to: { name, room, id: life.id, pid: life.pid, computer: f.computer },
            local: delivery("answer"),
            action: draw.order ? "stop" : "kill",
            confirmation: "ref" + draw.word,
          };
          yield* p
            .submit({ name, room, id: life.id, computer: f.computer }, delivery("work"), draw.id)
            .pipe(Effect.provideService(SendDoor, sendDoor));
          yield* Deferred.await(busy);
          book.approve(ask, options.senders);
          const saved = yield* p.control(line(ask), "exec", ask);
          expect(saved._tag).toBe("accepted");
          yield* Deferred.succeed(resume, undefined);
          expect(yield* Queue.take(observed)).toBe(false);
          yield* waitFor(() => held === 2);
          expect(Option.getOrThrow(yield* p.whereis(name)).pid).toBe(life.pid);
          return { ask, saved, workerId };
        }),
      );
      expect(held).toBe(0);
      expect(book.checks).toBe(2);
      // Inspect disk after close, before recovery can write a new life.
      yield* Effect.scoped(
        Effect.gen(function* () {
          const ledger = yield* disk(file);
          const sent = yield* read(ledger, signals);
          const records = yield* read(ledger, decisions);
          const lives = yield* read(ledger, "processes/" + name);
          expect(sent).toHaveLength(1);
          expect(records).toHaveLength(1);
          expect(sent[0]?.body).toMatchObject({ process: name, id: ask.to.id, pid: ask.to.pid });
          expect(saved).toEqual({
            _tag: "accepted",
            entry: sent[0]?.id,
            position: sent[0]?.position,
            revision: sent[0]?.revision,
          });
          expect(records[0]?.body).toMatchObject({ decision: saved });
          for (const row of [...sent, ...records])
            expect(row.metadata.identity).toEqual({ _tag: "stamped", senders: options.senders });
          expect(
            lives.filter((row) => row.type === "started").map((row) => row.body),
          ).toMatchObject([{ id: ask.to.id, pid: ask.to.pid }]);
          expect(lives.filter((row) => row.type === "exited")).toEqual([]);
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open({ ...options, senders: [f.host] });
          expect((yield* Effect.flip(p.control(line(ask), "prompt", ask))).reason).toBe("conflict");
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          yield* p
            .send({ name: other, id: workerId }, delivery("after"), draw.id)
            .pipe(Effect.provideService(SendDoor, sendDoor));
          expect(yield* Queue.take(observed)).toBe(false);
          const before = yield* p.whereis(name);
          expect(yield* p.control(line(ask), "prompt", ask)).toEqual(saved);
          expect(yield* p.whereis(name)).toEqual(before);
          const replacement = Option.getOrThrow(before);
          expect(replacement.id).toBe(ask.to.id);
          expect(replacement.pid).not.toBe(ask.to.pid);
          const next = { ...ask, local: delivery("new") };
          expect((yield* p.control(line(next), "exec", next))._tag).toBe(denied._tag);
        }),
      );
      const ledger = yield* disk(file);
      for (const stream of [signals, decisions]) {
        const rows = yield* read(ledger, stream);
        expect(rows[0]?.metadata.identity).toEqual({ _tag: "stamped", senders: options.senders });
        if (stream === signals) expect(rows).toHaveLength(1);
        else expect(rows[0]?.body).toMatchObject({ decision: saved });
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
