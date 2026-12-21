import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Effect, Option, Queue, Schema, Stream } from "effect";

import { SendDoor } from "./index.ts";
import { delivery, disk, seed, fileOf, started } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

it.effect.prop(
  "S10 SQLite preserves the original receipt across reopen, two issuers and name reuse",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const name = Process.Name.make("receiver");
      const seen: string[] = [];
      const delivered = yield* Queue.unbounded<void>();
      const sent = yield* Queue.unbounded<void>();
      const receiver = Program.make("receiver").pipe(
        Program.inputs(Schema.Int, function* (value) {
          seen.push((yield* Program.Step).id);
          yield* Queue.offer(delivered, undefined);
          if (value === -1) yield* Process.finish;
        }),
      );
      const replacement = Program.make("replacement").pipe(
        Program.inputs(Schema.String, () => Effect.void),
      );
      let attempts = 0;
      let blocked = true;
      const issuer = Program.make("issuer").pipe(
        Program.inputs(Schema.Int, function* (message) {
          yield* Process.send(name, message);
          attempts++;
          yield* Queue.offer(sent, undefined);
          if (blocked) yield* Effect.never;
        }),
      );
      const programs = [receiver, replacement, issuer];
      const file = yield* fileOf;
      const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
      const options = { file, computer, senders: [f.guest], programs } as const;
      const start = { name, room: "public", id: delivery("start") };
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(options.senders);
      const run = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
        eff.pipe(
          Effect.provideService(Door, door),
          Effect.provideService(SendDoor, sendDoor),
          Effect.scoped,
        );
      const local = delivery("original");
      const to = yield* run(
        Effect.gen(function* () {
          const p = yield* open(options);
          const first = started(yield* p.start(start, { name, program: receiver }));
          const to = { name, room: start.room, id: first.id, computer: f.computer };
          yield* p.submit(to, local, draw.id);
          for (const label of ["a", "b"]) {
            const other = Process.Name.make(label);
            const { id } = started(
              yield* p.start({ ...start, name: other }, { name: other, program: issuer }),
            );
            yield* p.submit({ ...to, name: other, id }, delivery("call-" + label), draw.id);
          }
          yield* Queue.takeN(delivered, 3);
          yield* Queue.takeN(sent, 2);
          expect(attempts).toBe(2);
          yield* p.send({ name, id: first.id }, delivery("end"), -1);
          yield* Effect.repeat(p.whereis(name), { until: Option.isNone });
          return to;
        }),
      );
      blocked = false;
      // The next operator opens the same file. Both unfinished steps must still use the guest's sender.
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* open({ ...options, senders: [f.host] });
          yield* Queue.takeN(sent, 2);
          expect(attempts).toBe(4);
        }),
      );
      const row = yield* Effect.scoped(
        Effect.gen(function* () {
          const ledger = yield* disk(file);
          const mail = yield* Stream.runCollect(ledger.read("inbox/" + name, Revision.make(0)));
          expect(mail.map((e) => e.id)).toEqual(seen);
          expect(mail).toHaveLength(4);
          return mail[0];
        }),
      );
      yield* run(
        Effect.gen(function* () {
          const p = yield* open(options);
          const next = started(
            yield* p.start(
              { ...start, id: delivery("replacement") },
              { name, program: replacement },
            ),
          );
          expect(next.id).not.toBe(to.id);
          const saved = yield* p.submit(to, local, draw.id);
          expect(saved).toEqual({
            _tag: "accepted",
            entry: row?.id,
            stream: row?.stream,
            position: row?.position,
            revision: row?.revision,
          });
          expect(
            (yield* Effect.flip(p.submit({ ...to, id: next.id }, local, draw.id))).reason,
          ).toBe("conflict");
          expect((yield* Effect.flip(p.submit(to, local, draw.id + 1))).reason).toBe("conflict");
          yield* p.send({ name, id: to.id }, local, draw.id);
          const all = yield* p.find();
          expect(all).toHaveLength(6);
          expect(new Set(all.map((r) => r.send.issuer)).size).toBe(3);
          expect(all[0]).toMatchObject({ to, decision: saved });
          expect(seen).toHaveLength(4);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
