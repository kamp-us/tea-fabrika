import { expect, it } from "@effect/vitest";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Context, Layer, Deferred, Effect, Option, Queue, Schema } from "effect";
import { TestClock } from "effect/testing";

import { actions, job, line, released } from "./Confirmation.test-support.ts";
import { signals } from "./Control.test-support.ts";
import { ends } from "./EndingRestart.test-support.ts";
import { none as nothing } from "./Given.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { lab, nameOf } from "./Pause.test-support.ts";
import { reader } from "./Read.ts";
import { facts } from "./RoomFlow.test-support.ts";
import { roomHost } from "./RoomFlow.ts";
import { id, read } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

const room = "public";
it.effect.prop(
  "F6 and F8 changing a tree requires a new question and release joins children in reverse start order",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const ready = yield* Queue.unbounded<string>();
      const exits: string[] = [];
      const child = Program.make("child").pipe(
        Program.inputs(Process.Exit, () =>
          Effect.sync(() => {
            exits.push("child");
          }),
        ),
      );
      const worker = Program.make("owner").pipe(
        Program.inputs(Schema.Union([Schema.String, Process.Exit]), function* (value) {
          if (typeof value !== "string") {
            exits.push("owner");
            return;
          }
          const name = nameOf(value);
          const startedChild = started(
            yield* Process.startChild({
              program: child,
              room,
              name,
              shutdown: (draw.word % 20) + 1,
            }),
          );
          yield* Queue.offer(ready, startedChild.id);
        }),
      );
      const f = yield* lab(draw, [worker, child]);
      const registry = yield* f.open;
      const peer = yield* f.start(registry, nameOf("peer"), child);
      for (const action of actions) {
        exits.length = 0;
        const name = nameOf(action + "job");
        const owner =
          action === "stop"
            ? yield* f.start(registry, name, worker)
            : {
                id: started(
                  yield* registry.start(
                    { program: worker, name, room },
                    {
                      id: name,
                      root: f.root,
                      caller: { name: "root", pid: Process.Pid.make("root") },
                    },
                  ),
                ).id,
                name,
                room,
                computer: f.computer,
              };
        const submit = (choice: "ask" | "fresh") => {
          const ask = job(owner, action, id(), { _tag: choice });
          return f.submit(line(ask), "exec", ask);
        };
        const names = ["zz" + action, "aa" + action];
        const children = [];
        const preview = yield* submit("ask");
        expect(preview._tag).toBe("confirmationRequired");
        for (const name of names) {
          yield* f.send(owner, name, name);
          children.push(yield* Queue.take(ready));
        }
        const changed = yield* submit("fresh");
        expect(changed._tag).toBe("confirmationRequired");
        expect(changed).not.toEqual(preview);
        expect((yield* submit("fresh"))._tag).toBe("ending");
        const row = (yield* read(f.ledger, "os/endings")).at(-1);
        expect(row?.body).toMatchObject({ choice: { owned: children.map((id) => ({ id })) } });
        yield* TestClock.adjust("6 seconds");
        const ended = yield* released(f.ledger, owner.name);
        expect(ended.filter((r) => r.type === "exited")).toMatchObject([
          { body: { reason: { _tag: action === "stop" ? "shutdown" : "killed" } } },
        ]);
        const releases = (yield* facts(f.ledger)).filter((r) => r.type === "released").slice(-3);
        expect(releases.map((r) => r.stream)).toEqual(
          [...names.toReversed(), owner.name].map((n) => "processes/" + n),
        );
        expect(exits).toEqual(action === "kill" ? ["child", "child"] : ["owner", "child", "child"]);
        expect(Option.getOrThrow(yield* registry.whereis(peer.name)).id).toBe(peer.id);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F9 stopping an owed or down job cancels recovery before loading its code",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const action of actions) {
        const f = yield* lab(draw);
        const { to, fact } = yield* f.fake(nameOf("dead" + action));
        const stream = "processes/" + to.name;
        const pid = Schema.decodeUnknownSync(Schema.Struct({ pid: Process.Pid }))(
          (yield* read(f.ledger, stream)).at(-1)?.body,
        ).pid;
        const reason = { _tag: "defect", class: "failure" };
        yield* fact({ _tag: "exited", pid, down: true, reason });
        if (draw.order) yield* fact({ _tag: "owed", pid });
        const ask = job(to, action, id());
        expect((yield* f.submit(line(ask), "prompt", ask))._tag).toBe("ending");
        expect(yield* read(f.ledger, signals)).toEqual([]);
        const startedRow = (yield* read(f.ledger, stream)).find((r) => r.type === "started")!;
        const retry = () =>
          fact({
            ...Schema.decodeUnknownSync(Schema.JsonObject)(startedRow.body),
            _tag: "started",
            pid: id(),
          });
        expect((yield* Effect.result(retry()))._tag).toBe("Failure");
        const owed = fact({ _tag: "owed", pid });
        expect((yield* Effect.result(owed))._tag).toBe("Failure");
        if (draw.order) yield* fact({ _tag: "closing", process: to.name, id: to.id });
        const other = yield* f.connect([f.host]);
        yield* Effect.scoped(other.open);
        const end = yield* read(f.ledger, stream);
        expect(end.filter((r) => r.type === "exited")).toMatchObject([{ body: { reason } }]);
        expect(end.filter((r) => r.type === "ended")).toMatchObject([{ body: { pid } }]);
        expect(end.at(-1)?.type).toBe("released");
        expect((yield* Effect.result(retry()))._tag).toBe("Failure");
        expect((yield* Effect.result(owed))._tag).toBe("Failure");
        expect((yield* f.submit(line(ask), "prompt", ask))._tag).toBe("ended");
        yield* f.fake(to.name);
        expect((yield* Effect.result(retry()))._tag).toBe("Failure");
        expect((yield* Effect.result(owed))._tag).toBe("Failure");
        expect((yield* f.submit(line(ask), "prompt", ask))._tag).toBe("ended");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F10 interrupted, quiet and never taken sends retain separate private outcomes",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const probe = yield* Deferred.make<Effect.Effect<void>>();
      const checked = yield* Deferred.make<void>();
      const busy = yield* Deferred.make<void>();
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.String, function* (s) {
          if (s === "relay") {
            yield* Process.send(nameOf("second"), "ok");
            yield* Process.send(nameOf("second"), "history");
          }
          if (s === "history") yield* Deferred.into(yield* Deferred.await(probe), checked);
          if (s === "block") {
            yield* Deferred.succeed(busy, undefined);
            yield* Effect.never;
          }
        }),
      );
      const f = yield* lab(draw, [worker]);
      const registry = yield* f.open;
      const to = yield* f.start(registry, nameOf("test"), worker);
      const home = { project: f.project, place: f.computer };
      const other = yield* f.connect([f.host]);
      const sender = commands(f.runner, home, [f.guest], [worker], f.root);
      const issuer = id();
      const peer = commands(other.runner, home, [f.host], [worker], issuer);
      const mine = (yield* f.bind([f.guest])).sendDoor;
      const theirs = (yield* f.bind([f.host])).sendDoor;
      yield* f.send(to, "quiet", "ok");
      yield* f.send(to, "same", "block");
      yield* Deferred.await(busy);
      const local = delivery("same");
      const receipt = yield* peer
        .submit(to, local, "wait")
        .pipe(Effect.provideService(SendDoor, theirs));
      expect(receipt).toMatchObject({ _tag: "accepted" });
      expect(yield* read(f.ledger, "os/takes")).toHaveLength(2);
      const ask = job(to, "kill", id());
      expect((yield* f.submit(line(ask), "prompt", ask))._tag).toBe("ending");
      yield* released(f.ledger, to.name);
      const history = yield* sender.find().pipe(Effect.provideService(SendDoor, mine));
      expect(history).toMatchObject([
        { outcome: { _tag: "answered" } },
        { outcome: { _tag: "interrupted" } },
      ]);
      expect(yield* peer.find().pipe(Effect.provideService(SendDoor, theirs))).toMatchObject([
        { outcome: { _tag: "untouched" } },
      ]);
      expect(
        yield* peer.lookup({ issuer, local }).pipe(Effect.provideService(SendDoor, theirs)),
      ).toEqual(receipt);
      expect(
        (yield* Effect.flip(
          sender.result({ issuer, local }).pipe(Effect.provideService(SendDoor, mine)),
        )).reason,
      ).toBe("denied");
      const pin = yield* reader(f.runner, f.project, f.computer, [f.guest]).open("/public");
      const notices = yield* sender.notices(pin.read).pipe(Effect.provideService(SendDoor, mine));
      // `quiet` was answered, as the history above says, so nothing is told of it.
      expect(notices).toMatchObject([
        { text: "Your input same was interrupted. Its result is unknown." },
        { actor: f.guest.actsFor, text: "Ended @test. The name is free." },
      ]);
      const wrong = peer
        .result({ issuer, local })
        .pipe(
          Effect.provideService(ProcessLedger.Recipient, f.root),
          Effect.provideService(SendDoor, theirs),
        );
      expect((yield* Effect.flip(wrong)).reason).toBe("denied");
      expect(yield* read(f.ledger)).toHaveLength(3);
      const second = yield* f.start(registry, nameOf("second"), worker);
      yield* Deferred.succeed(
        probe,
        Effect.gen(function* () {
          expect(yield* ProcessLedger.Recipient).toBe(second.id);
          const old = history[0]!.send;
          expect((yield* Effect.flip(sender.result(old))).reason).toBe("denied");
          const own = yield* sender.find();
          expect(own.map((row) => row.send.issuer)).toEqual([second.id, second.id]);
          expect(yield* sender.find(room)).toEqual(own);
          expect(own[0]?.outcome?._tag).toBe("answered");
          expect(yield* sender.result(own[0]!.send)).toEqual(own[0]?.outcome);
          expect((yield* sender.notices(pin.read)).map((n) => n.text)).not.toContain(
            notices[0]!.text,
          );
        }).pipe(Effect.provideService(SendDoor, mine), Effect.orDie),
      );
      yield* f.send(second, "relay", "relay");
      yield* Deferred.await(checked);
      const all = yield* sender.find(room).pipe(Effect.provideService(SendDoor, mine));
      expect(all.slice(0, 2)).toEqual(history);
      expect(all.filter((row) => row.send.issuer === second.id)).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F19 an independent kill proceeds while a stop waits for its shutdown limit",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const busy = yield* Deferred.make<void>();
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.Union([Process.Exit, Schema.String]), function* (s) {
          if (s === "block") {
            yield* Deferred.succeed(busy, undefined);
            yield* Effect.never;
          }
        }),
      );
      const f = yield* lab(draw, [worker]);
      const registry = yield* f.open;
      const slow = yield* f.start(registry, nameOf("slow"), worker);
      const idle = yield* f.start(registry, nameOf("idle"), worker);
      yield* f.send(slow, "slow", "block");
      yield* Deferred.await(busy);
      const stop = job(slow, "stop", id());
      expect((yield* f.submit(line(stop), "prompt", stop))._tag).toBe("ending");
      yield* TestClock.adjust("1 millis");
      const kill = job(idle, "kill", id());
      expect((yield* f.submit(line(kill), "prompt", kill))._tag).toBe("ending");
      yield* TestClock.adjust("1 second");
      const end = yield* Effect.repeat(
        Effect.andThen(Effect.yieldNow, read(f.ledger, "processes/idle")),
        { until: (rows) => rows.at(-1)?.type === "released", times: 500 },
      );
      expect(end.at(-1)?.type).toBe("released");
      expect((yield* read(f.ledger, "processes/slow")).at(-1)?.type).not.toBe("released");
      yield* TestClock.adjust("20 seconds");
      const final = yield* released(f.ledger, slow.name);
      expect(final.filter((r) => r.type === "exited")).toMatchObject([
        { body: { reason: { _tag: "killed" } } },
      ]);
      expect((yield* f.submit(line(stop), "prompt", stop))._tag).toBe("ended");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F20 an installed owner releases its missing child before itself",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const ready = yield* Deferred.make<void>();
      const child = Program.make("child").pipe(Program.inputs(Process.Exit, () => Effect.void));
      const owner = Program.make("owner").pipe(
        Program.inputs(Schema.String, function* () {
          started(
            yield* Process.startChild({
              name: nameOf("c"),
              program: child,
              room,
              version: version(1),
            }),
          );
          yield* Deferred.succeed(ready, undefined);
        }),
      );
      const f = yield* lab(draw, [owner, child]);
      const home = { project: f.project, place: f.computer };
      const raw = Context.make(Ledger, f.ledger);
      const open = (programs: Program.Any[]) => {
        const rooms = roomHost(
          { build: undefined, computer: home, programs, versions: new Map([[child, version(1)]]) },
          f.runner,
          f.root,
          raw,
        );
        const p = commands(f.runner, home, [f.guest], rooms.programs, f.root, raw, rooms);
        return rooms
          .recover(p.sendFrom, p.scripts, nothing)
          .pipe(
            Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
            Effect.provideService(RemoteLedger, f.runner),
          );
      };
      const to = yield* Effect.gen(function* () {
        const r = yield* open([owner, child]);
        const to = yield* f.start(r, nameOf("first"), owner);
        yield* f.send(to, "abc", "spawn");
        yield* Deferred.await(ready);
        return to;
      }).pipe(Effect.scoped);
      const resumed = yield* open([owner]);
      // The open does not wait for its cut step, which may end after it.
      const found = yield* Effect.repeat(
        Effect.andThen(Effect.yieldNow, resumed.whereis(to.name)),
        { until: Option.isSome },
      );
      expect(Option.isSome(found)).toBe(true);
      expect(Option.isNone(yield* resumed.whereis(nameOf("c")))).toBe(true);
      const ask = job(to, draw.order ? "stop" : "kill", id());
      expect((yield* f.submit(line(ask), "prompt", ask))._tag).toBe("ending");
      yield* TestClock.adjust("15 seconds");
      yield* Effect.repeat(Effect.andThen(Effect.yieldNow, read(f.ledger, "processes/first")), {
        until: (rows) => rows.at(-1)?.type === "released",
        times: 500,
      });
      const releases = (yield* facts(f.ledger)).filter((row) => row.type === "released");
      expect(releases.map((row) => row.stream)).toEqual(["processes/c", "processes/first"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F20 a stopped or killed job takes every step it started with it, for a start file job and a flow alike, and a job it only uses stays up",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const v = version(1);
      const board = nameOf("board");
      for (const role of ["root", "flow"] as const)
        for (const action of actions)
          // Decided while the job runs, or while its project is closed.
          for (const running of [true, false]) {
            const ready = yield* Queue.unbounded<string>();
            const leaf = Program.make("leaf").pipe(
              Program.inputs(Schema.String, () => Effect.void),
            );
            // A script starts its plain steps with no role and its script steps as flows.
            const nested = Program.make("nested").pipe(
              Program.inputs(Schema.String, function* (name) {
                started(
                  yield* Process.startChild({
                    name: nameOf(name),
                    program: leaf,
                    room,
                    version: v,
                  }),
                );
                yield* Queue.offer(ready, name);
              }),
            );
            const owner = Program.make("owner").pipe(
              Program.inputs(Schema.String, function* (name) {
                yield* Process.startChildren([
                  { name: nameOf(name + "leaf"), program: leaf, room, version: v },
                  {
                    name: nameOf(name + "nested"),
                    program: nested,
                    room,
                    version: v,
                    role: "flow",
                  },
                ]);
                yield* Process.send(board, name);
                yield* Queue.offer(ready, name);
              }),
            );
            const programs = [owner, nested, leaf];
            const f = yield* lab(draw, programs);
            const home = { project: f.project, place: f.computer };
            const raw = Context.make(Ledger, f.ledger);
            const { sendDoor } = yield* f.bind([f.guest]);
            const versions = new Map<Program.Any, string>(programs.map((p) => [p, v]));
            const open = Effect.gen(function* () {
              const rooms = roomHost(
                { build: undefined, computer: home, programs, versions },
                f.runner,
                f.root,
                raw,
              );
              const p = commands(f.runner, home, [f.guest], rooms.programs, f.root, raw, rooms);
              const registry = yield* rooms
                .recover(p.sendFrom, p.scripts, nothing)
                .pipe(
                  Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
                  Effect.provideService(RemoteLedger, f.runner),
                );
              return { registry, p };
            });
            const where = (
              registry: Effect.Success<typeof open>["registry"],
              names: readonly string[],
            ) =>
              Effect.forEach(names, (name) =>
                Effect.map(registry.whereis(nameOf(name)), (at) => Option.getOrUndefined(at)?.id),
              );
            const tree = (name: string) => [name, name + "leaf", name + "nested", name + "deep"];
            const mine = tree("mine");
            const others = [board, ...tree("peer")];
            const none = mine.map(() => undefined);
            const ask = Effect.fnUntraced(function* (to: Parameters<typeof job>[0]) {
              const request = job(to, action, id());
              expect((yield* f.submit(line(request), "prompt", request))._tag).toBe("ending");
              return request;
            });
            const { to, kept, request } = yield* Effect.gen(function* () {
              const { registry, p } = yield* open;
              const start = Effect.fnUntraced(function* (
                name: string,
                program: typeof leaf | typeof owner,
              ) {
                const answer = yield* registry.start(
                  { name: nameOf(name), program, room, version: v, role },
                  {
                    id: name,
                    root: f.root,
                    caller: { name: "root", pid: Process.Pid.make("root") },
                  },
                );
                return {
                  name: nameOf(name),
                  id: started(answer).id,
                  room,
                  computer: f.computer,
                };
              });
              yield* start(board, leaf);
              const send = (to: Parameters<typeof job>[0], body: string) =>
                p.submit(to, delivery(body), body).pipe(
                  Effect.provideService(SendDoor, sendDoor),
                  Effect.tap((sent) => Effect.sync(() => expect(sent._tag).toBe("accepted"))),
                );
              const grow = Effect.fnUntraced(function* (name: string) {
                const to = yield* start(name, owner);
                yield* send(to, name);
                yield* Queue.take(ready);
                const inner = name + "nested";
                const { id } = Option.getOrThrow(yield* registry.whereis(nameOf(inner)));
                yield* send({ ...to, name: nameOf(inner), id: id! }, name + "deep");
                yield* Queue.take(ready);
                return to;
              });
              yield* grow("peer");
              const to = yield* grow("mine");
              const kept = yield* where(registry, others);
              for (const at of [...kept, ...(yield* where(registry, mine))])
                expect(at).toBeDefined();
              if (!running) return { to, kept, request: undefined };
              const request = yield* ask(to);
              expect((yield* ends(f.ledger, to.name)).at(-1)?.type).toBe("released");
              expect(yield* where(registry, mine)).toEqual(none);
              expect(yield* where(registry, others)).toEqual(kept);
              return { to, kept, request };
            }).pipe(Effect.scoped);
            const decision = request ?? (yield* ask(to));
            // The rows of each job that say it started, one more after each open it was up for.
            const lives = Effect.forEach([...others, ...mine], (name) =>
              Effect.map(
                read(f.ledger, "processes/" + name),
                (rows) => rows.filter((row) => row.type === "started").length,
              ),
            );
            const before = yield* lives;
            const { registry } = yield* open;
            // The reopen starts what is still up, and nothing the stopped job owned.
            expect(yield* where(registry, others)).toEqual(kept);
            expect(yield* where(registry, mine)).toEqual(none);
            expect(yield* lives).toEqual(
              before.map((count, i) => (i < others.length ? count + 1 : count)),
            );
            for (const name of mine) {
              const rows = yield* read(f.ledger, "processes/" + name);
              expect(rows.filter((row) => row.type === "exited")).toHaveLength(1);
              expect(rows.at(-1)?.type).toBe("released");
            }
            const releases = (yield* facts(f.ledger)).filter((row) => row.type === "released");
            expect(releases.map((row) => row.stream)).toEqual(
              ["minedeep", "minenested", "mineleaf", "mine"].map((name) => "processes/" + name),
            );
            expect((yield* f.submit(line(decision), "prompt", decision))._tag).toBe("ended");
          }
    }).pipe(Effect.scoped),
  depth,
);
