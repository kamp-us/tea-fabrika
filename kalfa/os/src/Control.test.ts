import { expect, it } from "@effect/vitest";
import { BadEntry, Ledger, Position, RemoteLedger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, Fiber, Layer, Option, Result, Schema, Stream } from "effect";

import { decisions, denied, lab, line, signals } from "./Control.test-support.ts";
import { started, waitFor } from "./node.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "X6 exactly one authenticated decision survives failures, duplicates and name reuse",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { ledger, guest, host, room, book, install, request } = f;
      yield* f.add("public", room, room, "own");
      yield* f.setup(room);
      yield* f.grant(room, "reader");
      yield* f.grant(room, "user");
      const to = yield* f.start(room);
      const ask = request(to);
      book.approve(ask, [guest]);
      const retry = Effect.fnUntraced(function* (source: Ledger["Service"]) {
        const p = yield* install([guest], source);
        expect((yield* Effect.flip(p.act(ask))).reason).toBe("unavailable");
      });
      for (const when of [signals, decisions]) {
        yield* retry(
          wrap(ledger, (tx) => ({
            ...tx,
            append: (s, k, e) =>
              s === when ? Result.fail(new BadEntry({ part: "entry" })) : tx.append(s, k, e),
          })),
        );
        expect(yield* read(ledger, signals)).toEqual([]);
        expect(yield* read(ledger, decisions)).toEqual([]);
      }
      yield* retry(
        wrap(ledger, (tx) => ({
          ...tx,
          read: () => {
            throw new Error("offline");
          },
        })),
      );
      expect(yield* read(ledger, decisions)).toEqual([]);
      const [one, two] = yield* Effect.all([f.act(ask), f.act(ask, "exec")], {
        concurrency: "unbounded",
      });
      expect(one._tag).toBe("accepted");
      expect(two).toEqual(one);
      expect(yield* read(ledger, signals)).toHaveLength(1);
      expect(yield* read(ledger, decisions)).toHaveLength(1);
      const other = yield* install([guest], ledger, id());
      expect((yield* other.act(ask))._tag).toBe("accepted");
      expect(yield* read(ledger, signals)).toHaveLength(2);
      for (const which of [signals, decisions]) {
        yield* retry(
          wrap(ledger, (tx) => ({
            ...tx,
            get: (s, k) => (s === which ? Option.none() : tx.get(s, k)),
          })),
        );
        for (const patch of [{ body: null }, { metadata: {} }, { type: "wrong" }]) {
          yield* retry(
            wrap(ledger, (tx) => ({
              ...tx,
              get: (s, k) =>
                s !== which ? tx.get(s, k) : Option.map(tx.get(s, k), (e) => ({ ...e, ...patch })),
            })),
          );
        }
      }
      for (const patch of [{ revision: Revision.make(80) }, { position: Position.make(40) }])
        yield* retry(
          wrap(ledger, (tx) => ({
            ...tx,
            get: (s, k) =>
              s !== signals ? tx.get(s, k) : Option.map(tx.get(s, k), (e) => ({ ...e, ...patch })),
          })),
        );
      const changed = yield* install([host]);
      expect((yield* Effect.flip(changed.act(ask))).reason).toBe("conflict");
      const next = yield* install([yield* f.neighbor]);
      expect(yield* next.act(ask)).toEqual(one);
      for (const patch of [
        { action: "kill" as const },
        { confirmation: "other" },
        ...[
          { id: id() },
          { pid: Process.Pid.make("other") },
          { room: "public" },
          { computer: Process.Place.make("different") },
          { name: Process.Name.make("new") },
        ].map((delta) => ({ to: { ...to, ...delta } })),
      ]) {
        expect((yield* Effect.flip(next.act({ ...ask, ...patch }))).reason).toBe("conflict");
      }
      yield* f.factOf({ _tag: "released", id: to.id, process: to.name });
      const missing = request(to);
      book.approve(missing, [guest]);
      const p = yield* install();
      const no = { _tag: "refused", reason: "NoProcess" };
      expect(yield* p.act(missing)).toEqual(no);
      yield* f.start(room);
      book.set({ project: "deny" });
      expect(yield* p.act(missing)).toEqual(no);
      expect(yield* p.act(ask)).toEqual(one);
      yield* f.grant(room, "reader", f.them, "Delete");
      expect(yield* p.act(ask)).toEqual(denied);
      expect(yield* read(ledger, signals)).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "X7 prompt and exec recover a lost reply while the pid reader is blocked",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const received: unknown[] = [];
      const trap = Program.make("trap").pipe(
        Program.inputs(Process.Exit, (msg) =>
          Effect.sync(() => {
            received.push(msg);
          }),
        ),
      );
      const plain = Program.make("plain").pipe(Program.inputs(Schema.Int, () => Effect.void));
      const programs = [plain, trap];
      const f = yield* lab(draw, programs);
      const { runner, ledger, guest, book, computer, request, install } = f;
      const modes = draw.order ? (["prompt", "exec"] as const) : (["exec", "prompt"] as const);
      const blocked = yield* Deferred.make<void>();
      const slow = RemoteLedger.of({
        ...runner,
        read: (name, r, o) =>
          name === signals
            ? Stream.unwrap(Effect.as(Deferred.await(blocked), runner.read(name, r, o)))
            : runner.read(name, r, o),
      });
      const registry = yield* ProcessLedger.recover({ programs, place: computer }).pipe(
        Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
        Effect.provideService(RemoteLedger, slow),
      );
      const lost = Ledger.of({
        ...ledger,
        transaction: (step) => Effect.andThen(ledger.transaction(step), Effect.interrupt),
      });
      const cut = yield* install([guest], lost);
      const jobs = [];
      for (const action of ["stop", "kill"] as const)
        for (const program of programs) {
          const name = Process.Name.make(f.job + jobs.length);
          const room = "public";
          const life = started(yield* registry.start({ name, room, program }, { id: name }));
          const ask = request({ name, room, computer, id: life.id, pid: life.pid }, action);
          book.approve(ask, [guest]);
          const command = line(ask);
          for (const mode of modes) {
            expect(yield* f.submit(action + " @" + name, mode, ask)).toEqual({
              _tag: "confirmationRequired",
            });
            for (const invalid of [
              "stop --request r7",
              "exit",
              "pause @" + name,
              action + " @other --yes",
              command + " --yes",
              command + "\nexit",
              action === "stop" ? "kill @" + name + " --yes" : "stop @" + name + " --yes",
            ])
              expect((yield* Effect.flip(f.submit(invalid, mode, ask))).reason).toBe("invalid");
          }
          for (const mode of ["script", "draft"] as const) {
            // @ts-expect-error -- unsubmitted sources never authorize a control
            expect((yield* Effect.flip(f.submit(command, mode, ask))).reason).toBe("invalid");
          }
          yield* Fiber.await(yield* Effect.forkChild(cut.act(ask, modes[0])));
          const rows = yield* read(ledger, signals);
          expect(rows).toHaveLength(jobs.length + 1);
          expect(yield* read(ledger, decisions)).toHaveLength(rows.length);
          const last = rows.at(-1);
          const saved = yield* f.act(ask, modes[1]);
          expect(saved).toEqual({
            _tag: "accepted",
            entry: last?.id,
            revision: last?.revision,
            position: last?.position,
          });
          expect((yield* read(ledger, "processes/" + name)).some((e) => e.type === "exited")).toBe(
            false,
          );
          jobs.push({ ask, program, saved });
        }
      yield* Deferred.succeed(blocked, undefined);
      yield* waitFor(() => received.length === 1);
      expect(received).toEqual([{ _tag: "exit", reason: { _tag: "shutdown" } }]);
      for (const { ask, program, saved } of jobs) {
        const { name, pid, room } = ask.to;
        if (ask.action === "stop" && program === trap) {
          expect(Option.getOrThrow(yield* registry.whereis(name)).pid).toBe(pid);
          continue;
        }
        yield* Effect.repeat(registry.whereis(name), { until: Option.isNone });
        expect(
          (yield* read(ledger, "processes/" + name))
            .filter((e) => e.type === "exited")
            .map((e) => e.body),
        ).toEqual([
          { _tag: "exited", pid, reason: { _tag: ask.action === "kill" ? "killed" : "shutdown" } },
        ]);
        const replacement = started(
          yield* registry.start({ name, program: plain, room }, { id: name + "new" }),
        );
        expect(yield* f.act(ask, modes[0])).toEqual(saved);
        expect(Option.getOrThrow(yield* registry.whereis(name)).pid).toBe(replacement.pid);
      }
      expect(yield* read(ledger, signals)).toHaveLength(jobs.length);
      expect(yield* read(ledger, decisions)).toHaveLength(jobs.length);
    }).pipe(Effect.scoped),
  depth,
);
