import { expect, it } from "@effect/vitest";
import { ProjectId } from "@kalfa/identity";
import { child, EntryId, EntryName, Ledger, Unreachable } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import {
  Context,
  Deferred,
  Effect,
  Equal,
  Exit,
  Redacted,
  Fiber,
  Option,
  Schedule,
  Schema,
} from "effect";

import { status } from "./Fabsh.test-support.ts";
import { SendDoor } from "./index.ts";
import { delivery, started } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { decide, Input } from "./programs/Flow.ts";
import { checkInput, decisions, facts, mailOf, setup } from "./RoomFlow.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

it.effect.prop(
  "R2 only a permitted start or edge chooses the receiver",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { p, prompt, run, registry, client, rooms } = yield* f.memory();
      const q = yield* prompt();
      for (const line of [
        "",
        "// comment",
        "from /bin use ci",
        "# hi",
        "ps",
        "stop @after",
        "summon ci --ticket 1 as project",
        "ci",
        "ci --ticket x",
        "@a: ready -> @b.check",
      ]) {
        expect(yield* q.line(line)).not.toMatchObject({ _tag: "accepted" });
      }
      status(yield* q.line("from /bin use ci"), "local");
      for (const proof of [
        f.bind([]),
        f.bind(f.other),
        f.bind(f.chain.slice(0, -1)),
        f.bind(f.chain.toReversed()),
        f.bind(f.chain, f.ledger, ProjectId.make("other")),
        f.bind(f.chain, f.ledger, f.project, Process.Place.make("other")),
      ]) {
        const reply = yield* p
          .fabsh(f.options)
          .exec(f.path, f.first)
          .pipe(Effect.provideService(SendDoor, (yield* proof).sendDoor));
        expect(reply).toMatchObject({ _tag: "refused", fault: { code: "unauthenticated" } });
      }
      for (const patch of [{ room: "elsewhere" }, { version: version(draw.word + 2) }]) {
        status(
          yield* (yield* prompt(f.path, {
            direct: new Map([[f.registration, { ...f.selected, ...patch }]]),
          })).line(f.first),
          "refused",
        );
      }
      status(
        yield* (yield* prompt(f.path, { confirm: () => Effect.succeed("required") })).line(f.first),
        "confirmationRequired",
      );
      yield* f.add("public", "closed", "closed", "own");
      yield* f.setup("closed");
      yield* f.grant("closed", "reader");
      status(yield* (yield* prompt("/public/closed")).line(f.first), "refused");
      expect(yield* facts(f.ledger)).toEqual([]);
      expect(yield* read(f.ledger)).toEqual([]);
      const top = new Map<
        string,
        NonNullable<ReturnType<NonNullable<import("./Fabsh.ts").Fabsh["top"]>>>
      >();
      for (const alias of ["a", "b", "c", "d"]) {
        const name = Process.Name.make(alias);
        const { id } = started(
          yield* registry.start(
            {
              name,
              program: f.program,
              room: "public",
              args: { ticket: draw.id },
              version: f.release,
            },
            { root: f.root, id: alias, caller: { name: "root", pid: Process.Pid.make("root") } },
          ),
        );
        top.set(alias, {
          ...f.selected,
          registration: f.registration,
          to: { id, name, computer: f.computer, room: "public" },
        });
      }
      const edge = "@a: progress -> @b.verify max 3 per @c: progress then -> @d.verify";
      const before = yield* facts(f.ledger);
      status(
        yield* (yield* prompt(f.path, {
          top: (name) => ({ ...top.get(name)!, to: { ...top.get(name)!.to, id: id() } }),
        })).line(edge),
        "refused",
      );
      expect(yield* facts(f.ledger)).toEqual(before);
      status(
        yield* (yield* prompt(f.path, { top: (name) => top.get(name) })).line(edge),
        "refused",
      );
      // The ends are steps of this room, each started here by its own line.
      const steps = new Map<string, string>();
      for (const alias of top.keys()) {
        status(yield* q.line(`ci --ticket ${draw.id} as ${alias}`), "accepted");
        yield* decisions(f.ledger, steps.size + 1);
        steps.set(alias, (yield* rooms.local(f.room, alias))!.to.id);
      }
      status(yield* q.line(edge), "accepted");
      const receipt = (yield* run(p.find())).at(-1);
      const inbox = InboxLedger.streamOf(receipt!.to.name);
      const row = (yield* read(f.ledger, inbox)).at(-1);
      const mail = mailOf(row!);
      expect(mail.message).toMatchObject({
        from: { id: steps.get("a") },
        to: { id: steps.get("b") },
        cap: { otherwise: { id: steps.get("d") }, refill: { id: steps.get("c") } },
      });
      expect(yield* run(p.submit(mail.to, delivery("raw"), mail.message))).toMatchObject({
        _tag: "refused",
      });
      for (const stream of [inbox, "os/steps", ProcessLedger.streamOf(mail.to.name)]) {
        yield* Effect.flip(
          client.append(stream, EntryId.make("forged"), { type: "message", body: mail.message }),
        );
      }
      expect(yield* read(f.ledger, inbox)).toHaveLength(steps.size + 1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R3 a conditional choice survives a cut before readiness and a room rename",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const saved = yield* Deferred.make<void>();
      const source = Ledger.of({
        ...f.ledger,
        append: (stream, id, entry, options) =>
          entry.type === "started"
            ? Deferred.succeed(saved, undefined).pipe(Effect.andThen(Effect.never))
            : f.ledger.append(stream, id, entry, options),
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { exec } = yield* f.memory(Effect.succeed(true), source);
          yield* exec(f.first).pipe(Effect.forkScoped);
          yield* Deferred.await(saved);
          expect(yield* read(f.ledger)).toEqual([]);
        }),
      );
      const rows = yield* facts(f.ledger);
      expect(rows.map((e) => e.body)).toMatchObject([
        {
          _tag: "starting",
          role: "flow",
          parent: { id: f.root, process: "root" },
          room: f.room,
          place: f.computer,
          program: "/bin/flow",
          version: expect.any(String),
          id: expect.any(String),
          request: expect.any(String),
        },
      ]);
      yield* f.change({ _tag: "renamed", parent: "public", room: f.room, name: "renamed" });
      yield* f.add("public", "İşa" + draw.id, f.name);
      const { exec, p, run } = yield* f.memory();
      status(yield* exec(f.first, "/public/renamed"), "accepted");
      status(yield* exec(f.first), "accepted");
      const [a, b] = yield* run(p.find());
      expect(rows[0]!.body).toMatchObject({ id: a!.to.id, process: a!.to.name });
      expect(a!.to.id).not.toBe(b!.to.id);
      expect(yield* decisions(f.ledger, 2)).toMatchObject([
        { result: { _tag: "started" } },
        { result: { _tag: "started" } },
      ]);
      expect((yield* facts(f.ledger)).filter((row) => row.type === "starting")).toHaveLength(4);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R4 two first prompts and a delayed init give one name to one delivery",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const both = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      const init = yield* Deferred.make<void>();
      let calls = 0;
      const f = yield* setup(draw, Deferred.await(init));
      const host = yield* f.memory(
        Effect.gen(function* () {
          if (++calls === 2) yield* Deferred.succeed(both, undefined);
          yield* Deferred.await(resume);
          return true;
        }),
      );
      const other = yield* host.connect(f.other);
      const a = yield* host.prompt();
      const b = yield* other.prompt();
      const lines = [a.line(f.first, f.key), b.line(f.second, f.key)];
      const race = yield* Effect.all(draw.order ? lines : lines.toReversed(), {
        concurrency: "unbounded",
      }).pipe(Effect.forkScoped);
      yield* Deferred.await(both);
      yield* Deferred.succeed(resume, undefined);
      for (const r of yield* Fiber.join(race)) status(r, "accepted");
      expect(yield* read(f.ledger, "os/steps")).toEqual([]);
      yield* Deferred.succeed(init, undefined);
      const [winner, loser] = yield* decisions(f.ledger, 2);
      expect(winner).toMatchObject({ result: { _tag: "started" } });
      expect(loser).toMatchObject({ result: { _tag: "refused", reason: "occupied" } });
      const [left] = yield* host.run(host.p.find());
      const [right] = yield* other.run(other.p.find());
      expect(left!.to).toEqual(right!.to);
      expect(f.starts).toHaveLength(1);
      const [first] = yield* read(f.ledger, InboxLedger.streamOf(left!.to.name));
      expect(mailOf(first!).message).toMatchObject({
        start: { args: { ticket: String(f.starts[0]) } },
      });
      const starts = (yield* facts(f.ledger)).filter((row) => row.type === "starting");
      expect(starts).toHaveLength(2);
      expect(starts[1]!.body).toMatchObject({
        parent: { id: left!.to.id },
        room: f.room,
        program: f.registration,
        version: f.release,
      });
      expect(
        Option.getOrThrow(
          yield* host.registry.whereis(Process.Name.make(starts[1]!.stream.slice(10))),
        ).id,
      ).toBeDefined();
      for (const alias of ["a", "b", "", ""])
        status(yield* a.line(f.line(draw.word, alias)), "accepted");
      expect((yield* decisions(f.ledger, 6)).slice(2)).toMatchObject(
        Array.from({ length: 4 }, () => ({ result: { _tag: "started" } })),
      );
      expect(f.starts).toHaveLength(5);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 the exact stamped line and private outcome survive replay",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { prompt, run, p, connect } = yield* f.memory();
      const q = yield* prompt(f.path, { route: () => Effect.die("wrong route") });
      const receipt = yield* q.line(f.first, f.key);
      status(receipt, "accepted");
      const [saved] = yield* run(p.find());
      const [row] = yield* read(f.ledger, InboxLedger.streamOf(saved!.to.name));
      const mail = mailOf(row!);
      expect(mail.send.issuer).not.toBe(f.root);
      expect(mail.send).toEqual(saved!.send);
      expect(row?.metadata.identity).toEqual({ _tag: "stamped", senders: f.chain });
      const [decision] = yield* decisions(f.ledger, 1);
      expect(decision).toMatchObject({
        send: mail.send,
        to: mail.to,
        entry: row!.id,
        senders: f.chain,
        result: { _tag: "started" },
      });
      expect(yield* run(p.step(mail.send))).toEqual(decision);
      const other = yield* connect(f.other);
      expect((yield* Effect.flip(other.run(other.p.step(mail.send)))).reason).toBe("denied");
      expect(yield* q.line(f.first, f.key)).toEqual(receipt);
      expect(yield* q.line(f.second, f.key)).toMatchObject({
        _tag: "refused",
        fault: { code: "conflict" },
      });
      expect(yield* read(f.ledger)).toHaveLength(1);
      yield* f.revoke;
      status(yield* q.line(f.first, f.key), "refused");
      expect(f.starts).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R6 waiting reserves no name and a ready receiver needs no root",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      let up = false;
      let calls = 0;
      const { prompt, exec } = yield* f.memory(
        Effect.sync(() => {
          calls++;
          return up;
        }),
      );
      const q = yield* prompt();
      status(yield* q.line(f.first, f.key), "pending");
      expect(yield* facts(f.ledger)).toEqual([]);
      expect(yield* read(f.ledger)).toEqual([]);
      up = true;
      status(yield* exec(f.second), "accepted");
      yield* decisions(f.ledger, 1);
      up = false;
      status(yield* q.line(f.first, f.key), "accepted");
      expect((yield* decisions(f.ledger, 2))[1]).toMatchObject({
        result: { _tag: "refused", reason: "occupied" },
      });
      expect(calls).toBe(2);
      expect(f.starts).toEqual([draw.id + 1]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 direct input uses the local child under its own sender while the flow is down",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* f.memory();
      const q = yield* host.prompt(f.path, {
        top: () => {
          throw new Error("top shadowed");
        },
      });
      status(yield* q.line(f.first), "accepted");
      yield* decisions(f.ledger, 1);
      const [receipt] = yield* host.run(host.p.find());
      const where = Option.getOrThrow(yield* host.registry.whereis(receipt!.to.name));
      yield* host.runner.append(ProcessLedger.streamOf(receipt!.to.name), EntryId.make("down"), {
        type: "exited",
        body: {
          _tag: "exited",
          pid: where.pid,
          down: true,
          reason: { _tag: "defect", class: "Down" },
        },
      });
      const input = "@after check --commit c1";
      status(yield* q.line(input), "accepted");
      const other = yield* host.connect(f.other);
      status(yield* other.exec(input), "accepted");
      const [direct] = yield* other.run(other.p.find());
      expect(direct!.to.id).not.toBe(where.id);
      yield* checkInput(f, direct!.to.id!, draw.id);
      for (const name of [direct!.to.name, direct!.to.id, receipt!.to.name, "unknown"])
        status(yield* other.exec("@" + name + " check --commit c1"), "refused");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 current use is checked on the claim and again at dispatch",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const revoke = f
        .change({ _tag: "restricted", room: f.room })
        .pipe(Effect.orDie, Effect.as(true));
      const { exec } = yield* f.memory(revoke);
      status(yield* exec(f.first), "refused");
      expect(yield* facts(f.ledger)).toEqual([]);
      expect(yield* read(f.ledger)).toEqual([]);
      const next = yield* setup(draw);
      const ledger = Ledger.of({
        ...next.ledger,
        append: (stream, id, entry, options) =>
          next.ledger
            .append(stream, id, entry, options)
            .pipe(
              Effect.tap(() =>
                entry.type === "started" ? next.revoke.pipe(Effect.orDie) : Effect.void,
              ),
            ),
      });
      const other = yield* next.memory(Effect.succeed(true), ledger);
      status(yield* other.exec(next.first), "refused");
      expect(yield* read(ledger)).toEqual([]);
      expect((yield* facts(ledger)).filter((row) => row.type === "starting")).toHaveLength(1);
      expect(next.starts).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R3 an unrelated or unreadable holder never authorizes a replacement",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      let change: (body: Schema.Json) => Schema.Json = (body) => body;
      const source = wrap(f.ledger, (tx) => ({
        ...tx,
        read: (stream, after, options) => {
          const page = tx.read(stream, after, options);
          return stream.startsWith("processes/rooms/")
            ? { ...page, entries: page.entries.map((row) => ({ ...row, body: change(row.body) })) }
            : page;
        },
      }));
      let calls = 0;
      const host = yield* f.memory(
        Effect.sync(() => {
          calls++;
          return true;
        }),
        source,
      );
      const q = yield* host.prompt();
      status(yield* q.line(f.first), "accepted");
      yield* decisions(f.ledger, 1);
      const [registration] = yield* facts(f.ledger);
      const original = Schema.decodeUnknownSync(Schema.JsonObject)(registration!.body);
      const before = yield* facts(f.ledger);
      for (const patch of [
        { parent: { process: "other", id: id(), pid: "other" } },
        { room: "other" },
        { place: "other" },
        { role: "root" },
        { program: "/bin/other" },
        { version: version(42) },
        { request: JSON.stringify([JSON.stringify(["root", f.root]), "other"]) },
        { id: id() },
        { journal: "other" },
      ]) {
        change = (body) => (Equal.equals(body, original) ? { ...original, ...patch } : body);
        status(yield* q.line(f.second), "pending");
      }
      change = () => null;
      status(yield* q.line(f.second), "pending");
      expect(yield* facts(f.ledger)).toEqual(before);
      expect(yield* read(f.ledger)).toHaveLength(1);
      expect(calls).toBe(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 an interrupted step claim resumes as its original issuer under another operator",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const cut = yield* Deferred.make<void>();
      const source = Ledger.of({
        ...f.ledger,
        transaction: (step) =>
          Effect.suspend(() => {
            let starting = false;
            return f.ledger
              .transaction((tx) =>
                step({
                  ...tx,
                  append: (stream, id, entry) => {
                    if (stream.startsWith("processes/steps/") && entry.type === "starting")
                      starting = true;
                    return tx.append(stream, id, entry);
                  },
                }),
              )
              .pipe(
                Effect.tap(() =>
                  starting
                    ? Deferred.succeed(cut, undefined).pipe(Effect.andThen(Effect.never))
                    : Effect.void,
                ),
              );
          }),
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.memory(Effect.succeed(true), source);
          status(yield* host.exec(f.first), "accepted");
          yield* Deferred.await(cut);
        }),
      );
      const writes = yield* facts(f.ledger);
      const saved = writes.find((row) => row.stream.startsWith("processes/steps/"))!;
      const { id } = Schema.decodeUnknownSync(Schema.Struct({ id: Process.Id }))(saved.body);
      expect(yield* read(f.ledger, "os/steps")).toEqual([]);
      const reopened = yield* f.memory(Effect.die("root asked"), f.ledger, f.other);
      const [receipt] = yield* reopened.run(reopened.p.find());
      expect((yield* decisions(f.ledger, 1))[0]).toMatchObject({
        send: receipt!.send,
        senders: f.chain,
        result: { _tag: "started", to: { id } },
      });
      expect((yield* read(f.ledger, "os/steps"))[0]?.metadata.identity).toEqual({
        _tag: "stamped",
        senders: f.chain,
      });
      expect((yield* facts(f.ledger)).filter((row) => row.type === "starting")).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R6 a released name cannot redirect an earlier input or reopen a refused request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* f.memory();
      const q = yield* host.prompt();
      const first = yield* q.line(f.first);
      status(first, "accepted");
      const refusal = yield* q.line(f.second, f.key);
      const [winner, loser] = yield* decisions(f.ledger, 2);
      expect(loser).toMatchObject({ result: { _tag: "refused" } });
      const key = delivery("check");
      const input = "@after check --commit c1";
      const original = yield* q.line(input, key);
      status(original, "accepted");
      const seen = yield* host.run(host.p.find());
      const direct = seen[2]!;
      expect(winner).toMatchObject({ result: { _tag: "started", to: direct.to } });
      status(yield* q.line("@after finish"), "accepted");
      yield* Effect.repeat(host.registry.whereis(direct.to.name), { until: Option.isNone });
      expect(yield* q.line(f.second, f.key)).toEqual(refusal);
      expect(yield* decisions(f.ledger, 2)).toHaveLength(2);
      status(yield* q.line(f.second), "accepted");
      const saved = yield* decisions(f.ledger, 3);
      expect(saved[2]).toMatchObject({ result: { _tag: "started", to: { name: direct.to.name } } });
      expect(saved[2]).not.toMatchObject({ result: { to: { id: direct.to.id } } });
      expect(yield* q.line(input, key)).toEqual(original);
      const to = mailOf((yield* read(f.ledger, InboxLedger.streamOf(direct.to.name)))[0]!).to;
      expect(
        yield* host.run(
          host.p.submit(to, delivery("stale"), { _tag: "check", data: { commit: "c2" } }),
        ),
      ).toMatchObject({ _tag: "refused", reason: "NoProcess" });
      expect(f.inputs).toHaveLength(1);
      expect(f.starts).toEqual([draw.id, draw.id + 1]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R3 distinct saved room ids keep their own receiver even with an unpaired surrogate",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* f.memory();
      const ids = [f.room, String.fromCharCode(0xd800 + (draw.word % 2048)), "\ufffd"];
      const names = new Set<string>();
      for (const [index, room] of ids.entries()) {
        const path = "legacy" + index;
        if (index) yield* f.add("public", room, path);
        const prompt = yield* host.prompt(index ? "/public/" + path : f.path);
        status(yield* prompt.line("from /bin use ci"), "local");
        status(yield* prompt.line(f.first), "accepted");
        const [receipt] = yield* host.run(host.p.find(room));
        expect(receipt!.to.room).toBe(room);
        if (index === 0)
          expect(receipt!.to.name).toBe("rooms/" + Schema.encodeSync(Schema.StringFromHex)(room));
        names.add(receipt!.to.name);
      }
      expect(names.size).toBe(ids.length);
      yield* decisions(f.ledger, ids.length);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 a saved step shadows a public local binding and no private binding leaks",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const host = yield* f.memory();
      const name = Process.Name.make("worker");
      const { id } = started(
        yield* host.registry.start(
          {
            name,
            program: f.program,
            room: f.room,
            args: { ticket: draw.word },
            version: f.release,
          },
          { root: f.root, caller: { name: "root", pid: Process.Pid.make("root") }, id: "worker" },
        ),
      );
      const binding = {
        ...f.selected,
        registration: f.registration,
        to: { name, id, room: f.room, computer: f.computer },
      };
      const q = yield* host.prompt(f.path, {
        local: (room, alias) => (room === f.room && alias === "after" ? binding : undefined),
        top: () => {
          throw new Error("local binding shadowed");
        },
      });
      const input = "@after check --commit c1";
      status(yield* q.line(input), "accepted");
      expect((yield* host.run(host.p.find()))[0]!.to).toEqual(binding.to);
      status(yield* q.line(f.first), "accepted");
      const [winner] = yield* decisions(f.ledger, 1);
      status(yield* q.line(input), "accepted");
      const direct = (yield* host.run(host.p.find()))[2]!;
      expect(direct.to.id).not.toBe(id);
      expect(winner).toMatchObject({ result: { _tag: "started", to: direct.to } });
      const privateActor = {
        ...binding,
        to: { ...binding.to, name: direct.to.name, id: direct.to.id! },
      };
      for (const options of [{ local: () => privateActor }, { top: () => privateActor }])
        status(
          yield* (yield* host.prompt(f.path, options)).line("@other check --commit c1"),
          "refused",
        );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 bounded receiver exhaustion preserves the named child across reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const flow = {
        version: version(7),
        program: Program.supervise(
          Program.make("/bin/flow").pipe(
            Program.inputs(Input, function* (input) {
              if (Input.guards.start(input) && input.alias === "trip")
                return yield* Effect.die("receiver failed");
              yield* decide(input);
            }),
          ),
          { restart: Schedule.recurs(1) },
        ),
      };
      const f = yield* setup(draw, Effect.void, flow);
      const input = "@after check --commit c1";
      const original = yield* Effect.scoped(
        Effect.gen(function* () {
          const host = yield* f.memory();
          const q = yield* host.prompt();
          status(yield* q.line(f.first), "accepted");
          const [winner] = yield* decisions(f.ledger, 1);
          const [receipt] = yield* host.run(host.p.find());
          status(yield* q.line(f.line(draw.word, "trip")), "accepted");
          const rows = yield* Effect.repeat(
            read(f.ledger, ProcessLedger.streamOf(receipt!.to.name)),
            {
              until: (rows) => rows.some((r) => r.type === "ended"),
            },
          );
          expect(rows.map((r) => r.type)).toContain("owed");
          status(yield* q.line(input), "accepted");
          const direct = (yield* host.run(host.p.find()))[2]!;
          expect(winner).toMatchObject({ result: { _tag: "started", to: direct.to } });
          yield* f.received(1);
          return direct.to;
        }),
      );
      const reopened = yield* f.memory(Effect.die("root requested"));
      status(yield* reopened.exec(f.line(draw.id, "later")), "pending");
      const other = yield* reopened.connect(f.other);
      status(yield* other.exec(input), "accepted");
      yield* checkInput(f, original.id!, draw.id);
      expect((yield* facts(f.ledger)).map((row) => row.type)).not.toContain("released");
    }).pipe(Effect.scoped),
  depth,
);

const Started = Schema.Struct({
  result: Schema.Struct({ to: ProcessLedger.Addressed.fields.to }),
});

// R8. Plant: let the refusal of the room host be a failure, or save no decision for it; or let `requests` take a refused row's sender from any
// writer, or from none.
it.effect.prop(
  "R8 a script's send whose sender may not use the room any more is refused on record, one already accepted stays accepted, and the room's requests still read",
  draws,
  (draw) =>
    Effect.forEach(
      ["room", "key"] as const,
      (lost) =>
        Effect.gen(function* () {
          const f = yield* setup(draw);
          const { p, exec, run, connect } = yield* f.memory(undefined, undefined, f.other);
          // The host runs as the owner, who stays.
          const owner = yield* connect(f.other);
          status(yield* exec(f.first), "accepted");
          yield* decisions(f.ledger, 1);
          const [receipt] = yield* run(p.find());
          const [row] = yield* read(f.ledger, InboxLedger.streamOf(receipt!.to.name));
          const [step] = (yield* decisions(f.ledger, 1)).map((body) =>
            Schema.decodeUnknownSync(Started)(body),
          );
          const send = (local: string) =>
            owner.p.scripts.dispatch(receipt!.to.id!, {
              to: step!.result.to,
              local: delivery(local),
              message: { _tag: "check", data: { commit: "c1" } },
              metadata: row!.metadata,
            });
          const answers = Effect.map(read(f.ledger), (rows) =>
            rows.slice(1).map((saved) => {
              const { send, decision } = saved.body as {
                readonly send: { readonly local: string };
                readonly decision: { readonly _tag: string; readonly reason?: string };
              };
              return [send.local, decision._tag, decision.reason];
            }),
          );
          yield* send("early");
          if (lost === "key") yield* f.revoke;
          else {
            yield* f.change({ _tag: "restricted", room: f.room });
            yield* f.setup(f.room);
          }
          for (const local of ["early", "late", "late"]) yield* send(local);
          expect(yield* answers).toEqual([
            ["early", "accepted", undefined],
            ["late", "refused", "denied"],
          ]);
          const { read: pin } = yield* (yield* f.browser(f.other)).open(f.path);
          expect((yield* owner.run(owner.p.inspect({ read: pin }))).team).toHaveLength(1);
          if (lost === "key") return;
          // A member writes a refusal that names the owner as its sender.
          const { runner } = yield* stamped(Context.make(Ledger, f.ledger), [f.guest]);
          // Their own copy of the script's `started` row makes them no host of it.
          const flow = ProcessLedger.streamOf(receipt!.to.name);
          const life = (yield* read(f.ledger, flow)).find((one) => one.type === "started")!;
          yield* runner.append(flow, EntryId.make("copied"), { type: life.type, body: life.body });
          const [row1] = (yield* read(f.ledger)).slice(-1);
          const { send: late, ...body } = Schema.decodeUnknownSync(Schema.JsonObject)(row1!.body);
          const named = { ...(late as { readonly issuer: string }), local: "named" };
          const readers = [{ _tag: "human", id: f.owner }];
          yield* runner.append(
            "os/sends",
            child(EntryName.make(named.issuer), EntryId.make("named")),
            {
              type: "decision",
              body: { ...body, send: named, requester: readers[0]!, senders: readers },
            },
          );
          expect((yield* owner.run(owner.p.inspect({ read: pin }))).team).toHaveLength(1);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  depth,
);

// R9. Plant: save any failure of a script's send as its refusal.
it.effect.prop(
  "R9 a script's send that fails while its sender may still use the room saves no answer, and is accepted when it is sent again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      let fails = false;
      const source = Ledger.of({
        ...f.ledger,
        transaction: (step) =>
          Effect.suspend(() => {
            if (!fails) return f.ledger.transaction(step);
            fails = false;
            return Effect.fail(new Unreachable({ cause: Redacted.make("away") }));
          }),
      });
      const { p, exec, run } = yield* f.memory(undefined, source);
      status(yield* exec(f.first), "accepted");
      const [step] = (yield* decisions(f.ledger, 1)).map((body) =>
        Schema.decodeUnknownSync(Started)(body),
      );
      const [receipt] = yield* run(p.find());
      const [row] = yield* read(f.ledger, InboxLedger.streamOf(receipt!.to.name));
      const send = p.scripts.dispatch(receipt!.to.id!, {
        to: step!.result.to,
        local: delivery("again"),
        message: { _tag: "check", data: { commit: "c1" } },
        metadata: row!.metadata,
      });
      fails = true;
      expect(Exit.isFailure(yield* Effect.exit(send))).toBe(true);
      expect(yield* read(f.ledger)).toHaveLength(1);
      yield* send;
      expect((yield* read(f.ledger)).slice(1).map((saved) => saved.body)).toMatchObject([
        { decision: { _tag: "accepted" } },
      ]);
    }).pipe(Effect.scoped),
  depth,
);
