import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Revision } from "@kalfa/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, Option, Queue, Result, Schema, Stream } from "effect";

import { SendDoor } from "./index.ts";
import { delivery, disk, seed, fileOf, started } from "./node.test-support.ts";
import { Computer, open, openWith, type ProjectHost } from "./node.ts";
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

// Plant: refuse a second answer to one message, or answer the second use with the first use's token, and the program stops at "waiting".
it.effect.prop(
  "SB9 one saved message is answered once for each use it leads to, each with its own token, also after a reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const name = Process.Name.make("watcher");
      const version = draw.word.toString(16).padStart(64, "0");
      const states = ["waiting", "queued", "landed"] as const;
      const Ask = Schema.Struct({ first: Program.DeliveryId, seen: Schema.NullOr(Schema.String) });
      const Found = Schema.Struct({ first: Program.DeliveryId, state: Schema.String });
      const look: Tool.Deferred<"look", typeof Ask, typeof Found, typeof Schema.Never, Look> =
        Tool.deferred("look", {
          parameters: Ask,
          success: Found,
          execute: (ask, _key, token) =>
            Look.use((service) => service.call({ ...ask, token: token.id })),
        });
      const contract = {
        role: "watcher",
        path: [],
        version: "1",
        operation: "look",
        events: {},
        input: Schema.Struct({ ...Ask.fields, token: Schema.String }),
        answer: Schema.Void,
      } as const;
      class Look extends Context.Service<Look, Program.Provider<typeof contract>>()("test/Look") {}
      const seen: string[] = [];
      const declaration = Program.make("watcher", {
        args: {},
        inputs: {
          ready: Schema.Struct({ commit: Schema.String }).annotate({ actions: ["ready"] }),
          "@looked": look.answer.annotate({ actions: [] }),
        },
        events: {},
        outputs: {},
        startup: { actions: [] },
        needs: [{ service: Look, contract }],
      });
      const implementation = Program.implement(declaration, {
        inputs: {
          ready: () =>
            Program.gen(function* () {
              yield* look({ first: (yield* Program.Step).id, seen: null });
            }),
          "@looked": ({ result }) =>
            Program.gen(function* () {
              if (result._tag === "failure") return;
              const { first, state } = result.value;
              seen.push(state);
              if (state !== "landed") yield* look({ first, seen: state });
            }),
        },
      });
      const watcher = Result.getOrThrow(Program.bind({ declaration, implementation }));
      const asks = yield* Queue.unbounded<{
        readonly ask: typeof Ask.Type;
        readonly token: string;
        readonly recipient: typeof Process.Id.Type | undefined;
      }>();
      let host: ProjectHost | undefined;
      const file = yield* fileOf;
      const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
      const options = {
        file,
        computer,
        senders: [f.guest],
        programs: [watcher],
        versions: new Map([[watcher, version]]),
      } as const;
      const launch = openWith(options, (given) => {
        host = given;
        return Effect.succeed(
          Context.make(Look, {
            contract,
            call: ({ token, ...ask }) =>
              Effect.gen(function* () {
                const recipient = yield* ProcessLedger.Recipient;
                yield* Queue.offer(asks, { ask, token, recipient });
              }),
          }),
        );
      });
      yield* Effect.scoped(launch);
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(options.senders);
      const run = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
        eff.pipe(
          Effect.provideService(Door, door),
          Effect.provideService(SendDoor, sendDoor),
          Effect.scoped,
        );
      const message = { _tag: "ready", data: { commit: "c" + draw.id } };
      const tokens = new Set<string>();
      const firsts = new Set<string>();
      const answer = Effect.fnUntraced(function* (state: string) {
        const { ask, token, recipient } = yield* Queue.take(asks);
        tokens.add(token);
        firsts.add(ask.first);
        const bound = yield* host!
          .bind("watcher", version, ask.first, message)
          .pipe(Effect.provideService(ProcessLedger.Recipient, recipient));
        const reply = {
          _tag: "@looked",
          data: {
            _tag: "tool_answer",
            token: { tool: "look", id: token },
            result: { _tag: "success", value: { first: ask.first, state } },
          },
        };
        expect(yield* bound.answer(token, reply)).toBe(true);
        // The same answer again is the saved one, never a second message.
        expect(yield* bound.answer(token, reply)).toBe(true);
      });
      yield* run(
        Effect.gen(function* () {
          const p = yield* launch;
          const born = started(
            yield* p.start(
              { name, room: "public", id: delivery("start") },
              { name, program: watcher, version },
            ),
          );
          const to = { name, id: born.id, room: "public", computer: f.computer };
          expect((yield* p.submit(to, delivery("ready"), message))._tag).toBe("accepted");
          yield* answer(states[0]);
          if (!draw.order) yield* answer(states[1]);
          // The next use is handed over before the process stops, and once more when it is back.
          yield* Queue.peek(asks);
        }),
      );
      yield* Queue.clear(asks);
      yield* run(
        Effect.gen(function* () {
          yield* launch;
          if (draw.order) yield* answer(states[1]);
          yield* answer(states[2]);
          // Checking who sent an answer takes its own time, so wait for the program, not for a number of turns.
          yield* Effect.repeat(Effect.yieldNow, { until: () => seen.length >= states.length });
          yield* Effect.repeat(Effect.yieldNow, { times: 200 });
        }),
      );
      expect(seen).toEqual(states);
      expect(tokens.size).toBe(3);
      expect(firsts.size).toBe(1);
      expect(yield* Queue.size(asks)).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);
