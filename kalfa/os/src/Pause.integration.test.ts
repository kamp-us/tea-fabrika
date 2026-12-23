import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import { Process, Program, State } from "@kalfa/program";
import { Effect, Option, Queue, Schema } from "effect";

import { SendDoor } from "./index.ts";
import { delivery, disk, fileOf, seed, started } from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { command, nameOf, request } from "./Pause.test-support.ts";
import { read } from "./Send.test-support.ts";
import { depth, draws, fixture } from "./Tree.test-support.ts";

it.effect.prop(
  "P8 both pauses survive SQLite reopening under another operator",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const room = "public";
      const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
      const file = yield* fileOf;
      const root = nameOf("job");
      const name = nameOf("child");
      const leaf = nameOf("leaf");
      const ready = yield* Queue.unbounded<typeof Process.Id.Type>();
      const messages = yield* Queue.unbounded<string>();
      const spent = State.make("spent", { schema: Schema.Int, defaultValue: () => 0 });
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.String, function* (value) {
          const before = yield* spent;
          yield* spent.set(before + 1);
          yield* Queue.offer(messages, value + "-" + before);
        }),
      );
      const child = Program.make("child").pipe(
        Program.inputs(Schema.String, function* (value) {
          if (value === "start") {
            yield* Queue.offer(
              ready,
              started(yield* Process.startChild({ program: worker, name: leaf, room })).id,
            );
            return;
          }
          const before = yield* spent;
          if (before < 2) yield* spent.set(before + 1);
          yield* Queue.offer(messages, value + "-" + before);
        }),
      );
      const parent = Program.make("job").pipe(
        Program.inputs(Schema.String, function* (value) {
          if (value === "start") {
            yield* Queue.offer(
              ready,
              started(yield* Process.startChild({ program: child, name, role: "flow", room })).id,
            );
          } else yield* Queue.offer(messages, value);
        }),
      );
      const options = {
        computer,
        file,
        programs: [parent, child, worker],
        senders: [f.guest],
      } as const;
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const operator = { ...options, senders: [f.host] } as const;
      const proof = yield* f.bind(options.senders);
      const other = yield* f.bind(operator.senders);
      const { p, c, g, peer } = yield* Effect.scoped(
        Effect.gen(function* () {
          const r = yield* open(options);
          const p = {
            name: root,
            id: started(
              yield* r.start(
                { name: root, id: delivery("start"), room },
                { name: root, program: parent, role: "flow" },
              ),
            ).id,
            room,
            computer: f.computer,
          };
          const sibling = nameOf("sibling");
          const peer = {
            name: sibling,
            id: started(
              yield* r.start(
                { name: sibling, id: delivery("other"), room },
                { name: sibling, program: worker },
              ),
            ).id,
          };
          yield* r.send({ name: p.name, id: p.id }, delivery("child"), "start");
          const c = { name, id: yield* Queue.take(ready), room, computer: f.computer };
          yield* r.send({ name, id: c.id }, delivery("leaf"), "start");
          const g = { name: leaf, id: yield* Queue.take(ready) };
          yield* r.send({ name, id: c.id }, delivery("spend"), "one");
          expect(yield* Queue.take(messages)).toBe("one-0");
          const declaration = Program.make("job", {
            args: {},
            inputs: {},
            outputs: {},
            events: {},
            startup: { actions: [] },
            needs: [],
          });
          const shell = r.fabsh({
            top: (actor) =>
              actor === p.name
                ? { declaration, registration: "job", version: "v1", to: p }
                : undefined,
          });
          const prompt = yield* shell.prompt("/public");
          const reply = yield* prompt.line("pause @job", delivery("pause-parent"));
          expect(reply._tag).toBe("accepted");
          expect(yield* prompt.line("pause @job", delivery("pause-parent"))).toEqual(reply);
          for (const [index, to] of [c, c].entries()) {
            const ask = request(to, "pause", "pause" + index);
            expect((yield* r.control(command(ask), "prompt", ask))._tag).toBe("accepted");
          }
          yield* r.send({ name, id: c.id }, delivery("revoked"), "bad");
          yield* r.send(g, delivery("grand"), "grand");
          yield* r.send(peer, delivery("peer"), "proof");
          expect(yield* Queue.take(messages)).toBe("proof-0");
          return { p, c, g, peer };
        }).pipe(
          Effect.provideService(Door, proof.door),
          Effect.provideService(SendDoor, proof.sendDoor),
        ),
      );
      yield* f.revoke;
      yield* seed(file, f.ledger);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const r = yield* open(operator);
          expect(yield* r.inspect({ to: c, name })).toMatchObject({ own: true, inherited: true });
          for (const key of ["two", "three"]) yield* r.send({ name, id: c.id }, delivery(key), key);
          const [one, two] = draw.order ? ([p, c] as const) : ([c, p] as const);
          const first = request(one, "resume", "first");
          expect((yield* r.control(command(first), "exec", first))._tag).toBe("accepted");
          expect(yield* r.inspect({ to: c, name })).toMatchObject({
            own: draw.order,
            inherited: !draw.order,
          });
          yield* r.send(peer, delivery("progress"), "next");
          expect(yield* Queue.take(messages)).toBe("next-1");
          const second = request(two, "resume", "second");
          expect((yield* r.control(command(second), "exec", second))._tag).toBe("accepted");
          expect(yield* Effect.forEach([1, 2], () => Queue.take(messages))).toEqual([
            "two-1",
            "three-2",
          ]);
          expect(Option.getOrThrow(yield* r.whereis(leaf)).id).toBe(g.id);
        }).pipe(Effect.provideService(SendDoor, other.sendDoor)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const r = yield* open(operator);
          expect(yield* r.inspect({ to: c, name })).toMatchObject({ own: false, inherited: false });
          yield* r.send({ name, id: c.id }, delivery("last"), "last");
          expect(yield* Queue.take(messages)).toBe("last-2");
        }).pipe(Effect.provideService(SendDoor, other.sendDoor)),
      );
      const saved = yield* disk(file);
      expect(yield* read(saved, "os/refusals")).toHaveLength(2);
      expect(yield* read(saved, "os/pauses")).toHaveLength(5);
      expect(yield* read(saved, "signals/program")).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

// Plants: ask only the room's own list of names; find a name in every room.
it.effect(
  "P9 a prompt pauses a job that the host started in its room, and no job of another room",
  () =>
    Effect.gen(function* () {
      const f = yield* fixture({ id: 3, word: 4, order: false });
      const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
      const file = yield* fileOf;
      yield* f.add("public", "other", "other", "inherited");
      const job = Program.make("job").pipe(Program.inputs(Schema.String, () => Effect.void));
      const options = { computer, file, programs: [job], senders: [f.host] } as const;
      yield* Effect.scoped(open(options));
      yield* seed(file, f.ledger);
      const { door, sendDoor } = yield* f.bind(options.senders);
      yield* Effect.gen(function* () {
        const r = yield* open(options);
        for (const [text, room] of [
          ["here", "public"],
          ["there", "other"],
        ] as const) {
          const name = nameOf(text);
          started(yield* r.start({ name, id: delivery(text), room }, { name, program: job }));
        }
        const prompt = yield* r.fabsh({}).prompt("/public");
        for (const action of ["pause", "resume"]) {
          expect(yield* prompt.line(action + " @here")).toMatchObject({ _tag: "accepted" });
          for (const name of ["there", "nobody"])
            expect(yield* prompt.line(action + " @" + name)).toMatchObject({
              _tag: "refused",
              fault: { code: "unknown-actor" },
            });
        }
      }).pipe(Effect.provideService(Door, door), Effect.provideService(SendDoor, sendDoor));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
