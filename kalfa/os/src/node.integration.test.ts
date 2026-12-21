import { DatabaseSync } from "node:sqlite";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { HumanId, ProjectId } from "@kalfa/identity";
import { Door, StartRefused } from "@kalfa/kernel";
import { defaults, Ledger } from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, DateTime, Effect, Layer, Option, Path, Result, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import { acquire } from "./Computer.ts";
import * as Access from "./Door.ts";
import { depth, draws, fixture } from "./Host.test-support.ts";
import { SendDoor } from "./index.ts";
import {
  isolated,
  allowed,
  Call,
  delivery,
  fileOf,
  installation,
  started,
  target,
  waitFor,
} from "./node.test-support.ts";
import { Computer, open } from "./node.ts";
import { service } from "./ServiceChange.test-support.ts";

const read = (file: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(file)),
    (db) => Effect.sync(() => db.close()),
  );

const edit = (file: string, sql: string) =>
  read(file).pipe(
    Effect.tap((db) => Effect.sync(() => db.exec(sql))),
    Effect.asVoid,
    Effect.scoped,
  );

it.effect.prop(
  "R2 one file belongs to one computer and stays locked through handoff",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const calls: Array<typeof Call.Type> = [];
      const options = installation(file, (call) =>
        Effect.sync(() => {
          calls.push(call);
        }),
      );
      const { place, project } = options.computer;
      const personal = Computer.cases.personal.make({
        place,
        project,
        owner: HumanId.make("h" + draw.id),
      });
      const other = yield* fileOf;
      const occupied = yield* fileOf;
      yield* edit(occupied, "CREATE TABLE unrelated (data TEXT)");
      yield* Effect.flip(open({ ...options, file: occupied }));
      const original = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          expect((yield* Effect.flip(open(options))).reason).toBe("busy");
          const first = started(
            yield* p.start(target, { name: target.name, program: options.programs[0] }),
          );
          yield* p.send({ name: target.name, id: first.id }, delivery("work"), draw.id);
          yield* waitFor(() => calls.length === 1);
          expect((yield* Effect.flip(open(options))).reason).toBe("busy");
          const second = yield* open({ ...options, file: other, computer: personal });
          expect(yield* second.whereis(target.name)).toEqual(Option.none());
          return first;
        }),
      );
      for (const invalid of [
        "",
        ":memory:",
        "file::memory:?cache=shared",
        "file:test?mode=memory",
        file + "/missing",
      ]) {
        yield* Effect.flip(open({ ...options, file: invalid }));
      }
      for (const computer of [
        personal,
        { ...options.computer, project: ProjectId.make("other") },
        { ...options.computer, place: Process.Place.make("second") },
      ]) {
        expect((yield* Effect.flip(open({ ...options, computer }))).reason).toBe("computer");
      }
      expect(
        (yield* Effect.flip(
          open({ ...options, file: other, computer: { ...personal, owner: HumanId.make("else") } }),
        )).reason,
      ).toBe("computer");
      yield* Effect.flip(open({ ...options, programs: [] }));
      expect(calls).toHaveLength(1);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* open(options);
          expect(Option.getOrThrow(yield* p.whereis(target.name)).id).toBe(original.id);
          expect(
            yield* p.start(target, { name: target.name, program: options.programs[0] }),
          ).toEqual(original);
          yield* waitFor(() => calls.length >= 2);
          expect(calls).toEqual([calls[0], calls[0]]);
        }),
      );
      yield* edit(file, "UPDATE ledger_entries SET body='{}' WHERE position=1");
      yield* Effect.flip(open(options));
      yield* edit(file, "DELETE FROM ledger_entries WHERE position=1");
      yield* Effect.flip(open(options));
      const rewritten = yield* read(file).pipe(
        Effect.map((db) =>
          db.prepare("SELECT id FROM ledger_entries WHERE stream='computer'").get(),
        ),
        Effect.scoped,
      );
      expect(rewritten).toBeUndefined();
      expect(calls).toHaveLength(2);
    }).pipe(
      Effect.scoped,
      Effect.provideService(Door, allowed),
      Effect.provideService(SendDoor, isolated),
      Effect.provide(NodeServices.layer),
    ),
  depth,
);

it.effect.prop(
  "R3 the current door checks the saved room and only a bound recipient gets mail",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const {
        installed: { project, room, caller },
        request,
        services,
        revoke,
      } = yield* fixture(draw);
      const check = Access.layer(project, caller).pipe(Layer.provide(services));
      const seen: Program.Step["Service"][] = [];
      const program = Program.make("receiver").pipe(
        Program.inputs(Schema.Union([Schema.Int, Process.Timeout]), function* () {
          seen.push(yield* Program.Step);
        }),
      );
      const options = {
        file,
        computer: Computer.cases.project.make({ project, place: Process.Place.make("place") }),
        programs: [program],
        senders: [caller],
      } as const;
      const p = yield* open(options);
      const start = { ...request, room };
      const child = { name: start.name, program };
      const send = (...args: Parameters<typeof p.send>) =>
        p.send(...args).pipe(
          Effect.provideServiceEffect(
            SendDoor,
            Effect.map(
              Door.use((door) => door.check(start)),
              () =>
                SendDoor.of(() =>
                  Result.succeed({
                    project,
                    computer: options.computer.place,
                    senders: options.senders,
                    gate: { check: () => Result.void },
                  }),
                ),
            ),
          ),
        );
      const refuse = Effect.flip(p.start(start, child));
      for (const reason of ["unavailable", "unauthenticated", "denied"] as const) {
        const door = Door.of({ check: () => Effect.fail(new StartRefused({ reason })) });
        expect((yield* refuse.pipe(Effect.provideService(Door, door))).reason).toBe(reason);
      }
      yield* Effect.gen(function* () {
        expect(
          (yield* Effect.flip(p.start({ ...start, room: room + "other" }, child))).reason,
        ).toBe("denied");
        yield* Effect.flip(p.start(start, { ...child, name: Process.Name.make("other") }));
        const first = started(yield* p.start(start, child));
        const to = { name: start.name, id: first.id };
        yield* Effect.flip(
          send({ ...to, id: Process.Id.make(crypto.randomUUID()) }, delivery("wrong"), 1),
        );
        yield* Effect.flip(send(to, delivery("timer:forged"), 1));
        const timeout = Schema.encodeSync(Schema.toCodecJson(Process.Timeout))({
          _tag: "timeout",
          ref: Process.Ref.make("timer"),
          at: DateTime.makeUnsafe(0),
        });
        yield* Effect.flip(send(to, delivery("forged"), timeout));
        yield* send(to, delivery("real"), draw.name);
        yield* waitFor(() => seen.length >= 1);
        expect(seen).toMatchObject([
          {
            id: "real",
            metadata: {
              identity: { _tag: "stamped", senders: [caller] },
              writer: { _tag: "runner" },
            },
          },
        ]);
        yield* revoke;
        expect((yield* refuse).reason).toBe("unauthenticated");
        expect((yield* Effect.flip(send(to, delivery("again"), 2))).reason).toBe("unauthenticated");
        expect(seen).toHaveLength(1);
      }).pipe(Effect.provide(check));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  depth,
);

for (const order of ["task", "timer"] as const) {
  it.effect.prop(
    "R7 R8 SQLite resumes an interrupted request with " + order + " first",
    draws,
    (draw) =>
      Effect.gen(function* () {
        const file = yield* fileOf;
        const calls: Array<typeof Call.Type> = [];
        const seen: string[] = [];
        let blocked = true;
        const options = installation(file, () => Effect.void);
        const check = Tool.deferred("check", {
          parameters: Schema.Int,
          success: Schema.Int,
          error: Schema.String,
          execute: (_n, key, token) =>
            Effect.gen(function* () {
              const recipient = yield* ProcessLedger.Recipient;
              if (!recipient) return yield* Effect.die("missing recipient");
              calls.push({ key, token, recipient });
              if (blocked) return yield* Effect.never;
            }),
        });
        const program = Program.make("checks").pipe(
          Program.inputs(
            Schema.Union([Schema.Int, check.answer, Process.Timeout]),
            function* (message) {
              if (typeof message === "number") {
                yield* Process.startTimer(20);
                yield* check(message);
              } else {
                seen.push((yield* Program.Step).id);
              }
            },
          ),
        );
        const launch = open({ ...options, programs: [program] });
        const first = yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* launch;
            const original = started(yield* p.start(target, { name: target.name, program }));
            yield* p.send({ name: target.name, id: original.id }, delivery("run"), draw.id);
            yield* waitFor(() => calls.length > 0);
            expect((yield* Effect.flip(launch)).reason).toBe("busy");
            return original;
          }),
        );
        blocked = false;
        if (order === "timer") yield* TestClock.adjust(21);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* launch;
            expect(calls).toEqual([calls[0], calls[0]]);
            if (order === "timer") yield* waitFor(() => seen.length === 1);
            const token = Schema.decodeUnknownSync(check.token)(calls[0]?.token);
            const body = Schema.encodeSync(Schema.toCodecJson(check.answer))(
              Tool.succeed(token, draw.name),
            );
            for (const id of ["reply", "duplicate"])
              yield* p.send({ name: target.name, id: first.id }, delivery(id), body);
            yield* waitFor(() => seen.includes("reply"));
            if (order === "task") yield* TestClock.adjust(20);
            yield* waitFor(() => seen.length >= 2);
            yield* Effect.repeat(Effect.yieldNow, { times: 150 });
          }),
        );
        yield* Effect.scoped(Effect.andThen(launch, TestClock.adjust(100)));
        const expected = ["reply", expect.stringMatching(/^timer:/u)];
        expect(seen).toEqual(order === "task" ? expected : expected.toReversed());
        expect(calls).toHaveLength(2);
      }).pipe(
        Effect.scoped,
        Effect.provideService(Door, allowed),
        Effect.provideService(SendDoor, isolated),
        Effect.provide(NodeServices.layer),
      ),
    depth,
  );
}

it.effect(
  "R9 scenario: a separate owner dies at handoff and one successor follows its exact request",
  () =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const worker = (yield* Path.Path).resolve(import.meta.dirname, "process.test-support.ts");
      const child = yield* (yield* ChildProcessSpawner.ChildProcessSpawner).spawn(
        ChildProcess.make(process.execPath, [worker, file]),
      );
      const first = yield* child.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runHead,
        Effect.map(Option.getOrThrow),
        Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Call))),
      );
      const seen: Array<typeof Call.Type> = [];
      const options = installation(file, (call) =>
        Effect.sync(() => {
          seen.push(call);
        }),
      );
      expect((yield* Effect.flip(open(options))).reason).toBe("busy");
      expect(seen).toEqual([]);
      yield* child.kill({ killSignal: "SIGKILL" });
      const next = yield* open(options);
      expect(Option.getOrThrow(yield* next.whereis(target.name)).id).toBe(first.recipient);
      yield* waitFor(() => seen.length > 0);
      expect(seen).toEqual([first]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect.prop(
  "V7 SQLite holds a paused fix across installations until the exact executable returns",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const base = installation(file, () => Effect.void);
      const a = "a".repeat(64),
        b = a.slice(0, -1) + "b";
      const calls: unknown[] = [];
      let paused = true;
      const make = (version: string) =>
        Program.make("fix").pipe(
          Program.inputs(Schema.Int, function* (n) {
            if (paused) {
              calls.push("paused");
              yield* Effect.never;
            }
            calls.push([version, n, yield* ProcessLedger.Recipient]);
          }),
        );
      const cold = (...versions: string[]) => {
        const programs = versions.map(make);
        return { ...base, programs, versions: new Map(programs.map((p, i) => [p, versions[i]!])) };
      };
      const first = yield* Effect.scoped(
        Effect.gen(function* () {
          const options = cold(a);
          const host = yield* open(options);
          const start = started(
            yield* host.start(target, {
              name: target.name,
              program: options.programs[0]!,
              version: a,
            }),
          );
          yield* host.send({ name: target.name, id: start.id }, delivery("pending"), draw.id);
          yield* waitFor(() => calls.length === 1);
          return start;
        }),
      );
      paused = false;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const waiting = yield* open(cold(b));
          expect(yield* waiting.availability()).toMatchObject({
            _tag: "waiting",
            missing: [
              { process: target.name, id: first.id, registration: "fix", version: a, path: [] },
            ],
          });
          expect(yield* waiting.whereis(target.name)).toEqual(Option.none());
          expect((yield* Effect.flip(open(cold(a)))).reason).toBe("busy");
          expect(calls).toEqual(["paused"]);
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const restored = yield* open(cold(b, a));
          expect(Option.getOrThrow(yield* restored.whereis(target.name)).id).toBe(first.id);
          yield* waitFor(() => calls.length >= 2);
          expect(calls).toEqual(["paused", [a, draw.id, first.id]]);
        }),
      );
      yield* edit(file, "DELETE FROM ledger_entries WHERE stream LIKE 'journal/%'");
      yield* Effect.flip(Effect.scoped(open(cold(b))));
      expect(calls).toHaveLength(2);
    }).pipe(
      Effect.scoped,
      Effect.provideService(Door, allowed),
      Effect.provideService(SendDoor, isolated),
      Effect.provide(NodeServices.layer),
    ),
  depth,
);

it.effect.prop(
  "U6 SQLite reopens the selected service only with its saved executable",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const file = yield* fileOf;
      const f = yield* service(draw.id, draw.name % 2 === 0);
      const connect = Effect.gen(function* () {
        const db = yield* acquire(file);
        return Context.get(
          yield* Layer.build(
            Sqlite.layer(Sqlite.fromNodeSqlite(db), defaults, f.admission.list).pipe(
              Layer.provide(f.admission.layer),
            ),
          ),
          Ledger,
        );
      });
      const change = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open(f.a, f.revisions, yield* connect);
          const { change } = yield* f.start(p);
          expect((yield* p.changeService(change))._tag).toBe("selected");
          expect((yield* Effect.flip(acquire(file))).reason).toBe("busy");
          return change;
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open(f.a, [], yield* connect);
          expect(yield* p.availability()).toMatchObject({
            _tag: "waiting",
            missing: [{ id: change.id, version: change.to }],
          });
        }),
      );
      const p = yield* f.open(f.b, [], yield* connect);
      expect(yield* p.availability()).toMatchObject({
        _tag: "ready",
        required: [{ id: change.id, version: change.to }],
      });
      expect((yield* p.changeService(change))._tag).toBe("selected");
      expect(f.events).toEqual([["init", "a", draw.id]]);
    }).pipe(Effect.provide(NodeServices.layer)),
  depth,
);
