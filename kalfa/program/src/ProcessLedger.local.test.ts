import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger, Unreachable, type Entry } from "@kalfa/ledger";
import { Clock, Effect, Exit, Option, Redacted, Schedule, Schema } from "effect";
import { TestClock } from "effect/testing";

import { check } from "./InboxLedger.test-support.ts";
import { Journal, Process, Program } from "./index.ts";
import { entriesOf, memoryLedger } from "./JournalLedger.test-support.ts";
import { ProcessLedger } from "./ledger.ts";
import { nameOf, settle, until, untilEffect } from "./Process.test-support.ts";
import { current, draw, on, place, ready, rows } from "./ProcessLedger.recover.test-support.ts";

const fields = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json));
const depth = check(4);
const count = (history: readonly Entry[], type: string) =>
  history.filter((e) => e.type === type).length;
const service = Effect.fnUntraced(function* (drawn: string, n: number, beforeOutput = 0) {
  const ledger = yield* memoryLedger();
  const name = nameOf(drawn);
  const calls: number[] = [];
  let broken = false;
  const program = Program.make("local", { args: Schema.Int }).pipe(
    Program.inputs(Schema.Int, function* (value, { args }) {
      calls.push(args + value);
      if (value > 0 || (value === 0 && calls.length <= beforeOutput))
        return yield* Effect.die("handler");
      if (value === -1) return yield* Effect.fail("refused");
      broken = value === 0;
    }),
    Program.outputs(Schema.Int, function* () {
      if (broken) {
        broken = false;
        return yield* Effect.die("output");
      }
      return 1;
    }),
  );
  const install = (waits?: number[]) => {
    const restart = waits ? ProcessLedger.restartAfter(waits) : Schedule.recurs(1);
    const code = Program.supervise(program, { restart });
    const open = ProcessLedger.recover({
      place,
      programs: [code],
      versions: new Map([[code, "v"]]),
    });
    const start = (
      p: Process["Service"],
      id = "first",
      child = name,
      caller?: { name: string; pid: typeof Process.Pid.Type },
    ) =>
      p
        .startChild(
          { name: child, program: code, role: "root", version: "v", args: n },
          { id, ...(caller ? { caller } : {}) },
        )
        .pipe(Effect.map(ready));
    return { open, start };
  };
  const history = rows(ledger, name);
  const reaches = (type: string, total: number) =>
    untilEffect(history, (h) => count(h, type) >= total, type + " x" + total);
  return { ledger, name, install, history, calls, reaches };
});

it.effect.prop(
  "L2 each spent prefix survives repeated opens and a different delivery",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      for (const size of new Set([0, 1, 3, n % 5])) {
        for (const spent of Array.from({ length: size + 1 }, (_, k) => k))
          for (const opens of [0, 2]) {
            const { ledger, name, history, calls, reaches, install } = yield* service(
              drawn,
              n,
              spent - 1,
            );
            const waits = Array.from({ length: size }, () => 0);
            const original = install(waits);
            waits.push(0);
            const first = yield* on(
              ledger,
              Effect.gen(function* () {
                const p = yield* original.open;
                const reply = yield* original.start(p);
                if (spent) {
                  yield* p.send(name, 0, { id: "output" });
                  yield* until(() => calls.length === spent, "output");
                  yield* reaches("owed", spent);
                  yield* settle();
                }
                if (!opens) yield* p.send(name, 1, { id: "fault" });
                if (!opens) yield* reaches("ended", 1);
                return reply;
              }),
            );
            for (let i = 0; i < opens; i++)
              yield* on(
                ledger,
                Effect.gen(function* () {
                  const next = i === 0 ? original : install(Array(size + 2).fill(0));
                  const p = yield* next.open;
                  expect(yield* next.start(p)).toEqual(first);
                  expect((yield* current(p, name)).id).toBe(first.id);
                  if (i === opens - 1) {
                    yield* p.send(name, 1, { id: "fault" });
                    yield* reaches("ended", 1);
                  }
                }),
              );
            const facts = yield* history;
            expect(count(facts, "owed")).toBe(size);
            expect(count(facts, "ended")).toBe(1);
            expect(calls).toEqual([
              ...Array(spent).fill(n),
              ...Array(size - spent + 1).fill(n + 1),
            ]);
            const exits = facts.filter((e) => e.type === "exited");
            expect(exits.map((e) => fields(e.body).local)).toMatchObject([
              ...Array.from({ length: size }, (_, k) => ({ _tag: "restart", restarts: k + 1 })),
              { _tag: "stop", restarts: size },
            ]);
            yield* on(
              ledger,
              Effect.gen(function* () {
                const p = yield* original.open;
                expect(yield* p.whereis(name)).toEqual(Option.none());
                expect(yield* original.start(p)).toEqual(first);
              }),
            );
          }
      }
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "L3 only a later success or typed refusal restores the whole policy",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      for (const answer of [-2, -1, undefined]) {
        const { ledger, name, history, calls, reaches, install } = yield* service(drawn, n);
        const { open, start } = install([0, 0]);
        const other = nameOf(drawn + "/other");
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* open;
            yield* start(p);
            yield* start(p, "other", other);
            yield* p.send(name, 0, { id: "first" });
            yield* reaches("started", 2);
            yield* p.send(other, -2, { id: "unrelated" });
            if (answer !== undefined) yield* p.send(name, answer, { id: "settle" });
            yield* until(() => calls.length === (answer === undefined ? 2 : 3), "settlement");
            yield* settle();
          }),
        );
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* open;
            yield* p.send(name, 1, { id: "last" });
            yield* reaches("ended", 1);
            expect(count(yield* history, "owed")).toBe(answer === undefined ? 2 : 3);
            expect((yield* current(p, other)).pid).toBeDefined();
          }),
        );
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "L4 an owed pid resumes once at its original deadline unless stopped",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      for (const offset of [-1, 0, 1, undefined]) {
        const { ledger, name, history, calls, reaches, install } = yield* service(drawn, n);
        const { open, start } = install([n, 2 * n]);
        const now = yield* Clock.currentTimeMillis;
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* open;
            yield* start(p);
            yield* p.send(name, 1, { id: "fail" });
            yield* reaches("owed", 1);
          }),
        );
        const first = fields((yield* history).find((e) => e.type === "exited")!.body);
        expect(first.local).toMatchObject({ restarts: 1, at: now, due: now + n });
        yield* TestClock.adjust(n + (offset ?? -1));
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* open;
            if (offset === undefined || offset < 0) {
              yield* settle();
              expect(calls).toEqual([n + 1]);
              if (offset === undefined) yield* p.terminateChild(name, { id: "stop" });
              yield* TestClock.adjust(1);
            }
            if (offset === undefined) {
              expect(count(yield* history, "released")).toBe(1);
              expect(calls).toEqual([n + 1]);
              return;
            }
            yield* reaches("owed", 2);
            const second = fields((yield* history).filter((e) => e.type === "exited")[1]!.body);
            expect(second.pid).toBe(fields(first.local!).next);
            expect(second.local).toMatchObject({
              restarts: 2,
              due: now + 3 * n + Math.max(0, offset),
            });
            yield* TestClock.adjust(2 * n);
            yield* reaches("ended", 1);
            expect(calls).toEqual(Array(3).fill(n + 1));
          }),
        );
      }
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "L4 uncertain decisions park and lost replies keep one successor",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      for (const cut of ["exited", "owed", "ended"])
        for (const kept of [false, true]) {
          const { ledger, name, history, calls, reaches, install } = yield* service(drawn, n);
          const { open, start } = install([0]);
          let fault = true;
          const outage = RemoteLedger.of({
            ...ledger,
            append: (stream, id, row, options) => {
              const append = ledger.append(stream, id, row, options);
              if (!fault || row.type !== cut) return append;
              fault = false;
              const fail = Effect.fail(new Unreachable({ cause: Redacted.make("outage") }));
              return kept ? Effect.andThen(append, fail) : fail;
            },
          });
          yield* on(
            outage,
            Effect.gen(function* () {
              const p = yield* open;
              yield* start(p);
              yield* p.send(name, 1, { id: "die" });
              yield* until(() => !fault, "cut");
              yield* settle();
              if (!kept && cut !== "ended") expect(calls).toHaveLength(1);
              if (kept) yield* reaches("ended", 1);
            }),
          );
          yield* on(
            ledger,
            Effect.gen(function* () {
              const p = yield* open;
              yield* reaches("ended", 1);
              expect(yield* p.whereis(name)).toEqual(Option.none());
              const saved = yield* history;
              expect(count(saved, "owed")).toBe(1);
              expect(count(saved, "ended")).toBe(1);
              expect(calls).toHaveLength(!kept && cut === "exited" ? 3 : 2);
            }),
          );
        }
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "L6 legacy grants resume once and cannot silently replenish",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      for (const mode of ["owed", "live", "lost", "settled", "lostSettled"]) {
        const { ledger, name, history, calls, reaches, install } = yield* service(drawn, n);
        const legacy = install();
        if (mode.startsWith("lost")) {
          const outage = RemoteLedger.of({
            ...ledger,
            append: (stream, id, row, options) =>
              row.type === "exited"
                ? Effect.fail(new Unreachable({ cause: Redacted.make("lost exit") }))
                : ledger.append(stream, id, row, options),
          });
          yield* on(
            outage,
            Effect.gen(function* () {
              const p = yield* legacy.open;
              yield* legacy.start(p);
              yield* p.send(name, 0, { id: "output" });
              yield* reaches("started", 2);
            }),
          );
          expect((yield* history).map((e) => e.type)).toEqual([
            "starting",
            "started",
            "owed",
            "started",
          ]);
        } else {
          const first = yield* on(
            ledger,
            Effect.flatMap(legacy.open, (p) => legacy.start(p)),
          );
          const stream = ProcessLedger.streamOf(name);
          const pid = first.pid;
          for (const body of [
            { _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Error" } },
            { _tag: "owed", pid },
          ])
            yield* ledger.append(stream, EntryId.make(body._tag + ":" + pid), {
              type: body._tag,
              body,
            });
          if (mode !== "owed") {
            const next = Process.Pid.make("next" + n);
            yield* ledger.append(stream, EntryId.make("started:" + next), {
              type: "started",
              body: { ...fields((yield* history)[1]!.body), pid: next },
            });
          }
        }
        const before = calls.length;
        const registration = fields((yield* history)[0]!.body).id;
        const { open } = install([0, 0]);
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* open;
            expect((yield* current(p, name)).id).toBe(registration);
            if (mode === "settled" || mode === "lostSettled") {
              yield* p.send(name, -1, { id: "answer" });
              yield* until(() => calls.length === before + 1, "answer");
              yield* settle();
            }
          }),
        );
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* open;
            yield* p.send(name, 1, { id: "die" });
            yield* reaches("ended", 1);
            expect(count(yield* history, "owed")).toBe(
              mode === "settled" || mode === "lostSettled" ? 3 : 1,
            );
          }),
        );
      }
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "L6 inconsistent decisions and journal evidence prevent recovery",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const { ledger, name, history, install, reaches } = yield* service(drawn, n);
      const { open, start } = install([0, n]);
      const first = yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* open;
          const reply = yield* start(p);
          yield* p.send(name, 0, { id: "output" });
          yield* reaches("started", 2);
          yield* p.send(name, -1, { id: "answer" });
          yield* settle();
          return reply;
        }),
      );
      const records = [
        ...(yield* history),
        ...(yield* entriesOf(ledger, "journal/" + name + "#" + first.id)),
      ].sort((a, b) => a.position - b.position);
      const exit = fields(records.find((e) => e.type === "exited")!.body);
      expect(exit.local).toMatchObject({ _tag: "restart", restarts: 1 });
      const local = fields(exit.local!);
      for (const patch of [
        { pid: "wrong" },
        { local: { ...local, next: first.pid } },
        { local: { ...local, restarts: 2 } },
        { local: { ...local, due: n } },
        { local: { ...local, version: "wrong" } },
        { local: { ...local, role: "flow" } },
        { local: { ...local, id: crypto.randomUUID() } },
        { decision: { ...local, delivery: "other" } },
        { local: { ...local, waits: [n] } },
      ]) {
        const broken = yield* memoryLedger();
        for (const row of records)
          yield* broken.append(row.stream, row.id, {
            type: row.type,
            body: row.type === "exited" ? { ...exit, ...patch } : row.body,
          });
        expect(Exit.isFailure(yield* Effect.exit(on(broken, open))), JSON.stringify(patch)).toBe(
          true,
        );
      }
      const broken = yield* memoryLedger();
      let changed = false;
      for (const row of records) {
        const body = { ...fields(row.body) };
        if (
          row.type === "message" &&
          fields(body.record!).msg &&
          fields(fields(body.record!).msg!)._tag === "step_err"
        ) {
          const record = fields(body.record!);
          const msg = fields(record.msg!);
          body.record = { ...record, msg: { ...msg, cmd: { ...fields(msg.cmd!), id: "other" } } };
          changed = true;
        }
        yield* broken.append(row.stream, row.id, { type: row.type, body });
      }
      expect(changed).toBe(true);
      expect(Exit.isFailure(yield* Effect.exit(on(broken, open)))).toBe(true);
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "L4 a taken-over or stopped wait cannot run and no unsafe deadline is saved",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      yield* TestClock.adjust(n);
      for (const mode of ["taken_over", "ended", "overflow"]) {
        const { ledger, name, history, calls, reaches, install } = yield* service(drawn, n);
        const { open, start } = install([mode === "overflow" ? Number.MAX_SAFE_INTEGER : n]);
        yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* open;
            const { pid } = yield* start(p);
            yield* p.send(name, 1, { id: "fail" });
            yield* until(() => calls.length === 1, "first body");
            if (mode !== "overflow") {
              yield* reaches("owed", 1);
              const append = (type: string) =>
                ledger.append(ProcessLedger.streamOf(name), EntryId.make(type + ":" + pid), {
                  type,
                  body: { _tag: type, pid },
                });
              yield* append(mode);
              if (mode === "ended") yield* append("owed");
            }
            yield* settle();
            yield* TestClock.adjust(n);
            yield* settle();
            expect(calls).toEqual([n + 1]);
            expect(count(yield* history, "owed")).toBe(mode === "overflow" ? 0 : 1);
          }),
        );
        if (mode !== "overflow")
          yield* on(
            ledger,
            Effect.gen(function* () {
              const p = yield* open;
              expect(yield* p.whereis(name)).toEqual(Option.none());
              expect(calls).toEqual([n + 1]);
            }),
          );
      }
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "L5 a sleeping root leaves its child available and a reused name gets new waits",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const { ledger, name, history, install, reaches } = yield* service(drawn, n);
      const { open, start } = install([n]);
      const child = nameOf(drawn + "/child");
      const old = yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* open;
          const original = yield* start(p);
          const member = yield* start(p, "child", child, { name, pid: original.pid });
          yield* p.send(name, 1, { id: "fail" });
          yield* reaches("owed", 1);
          return { member, original };
        }),
      );
      const fresh = install([0, 0]);
      yield* on(
        ledger,
        Effect.gen(function* () {
          const p = yield* fresh.open;
          expect((yield* current(p, child)).id).toBe(old.member.id);
          expect(yield* p.whereis(name)).toEqual(Option.none());
          yield* p.terminateChild(name, { id: "stop" });
          const reply = yield* fresh.start(p, "new");
          expect(reply.id).not.toBe(old.original.id);
          yield* p.send(name, 1, { id: "again" });
          yield* reaches("ended", 1);
          const all = yield* history;
          expect(count(all.slice(all.findLastIndex((e) => e.type === "starting")), "owed")).toBe(2);
          expect((yield* current(p, child)).id).toBe(old.member.id);
        }),
      );
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "L4 opening the journal during a live or recovered wait fences the sleeper",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      for (const cold of [false, true]) {
        const { ledger, name, history, calls, reaches, install } = yield* service(drawn, n);
        const { open, start } = install([n]);
        const begin = Effect.gen(function* () {
          const p = yield* open;
          const first = yield* start(p);
          yield* p.send(name, 1, { id: "fault" });
          yield* reaches("owed", 1);
          return first;
        });
        yield* on(
          ledger,
          Effect.gen(function* () {
            const first = yield* cold ? Effect.scoped(begin) : begin;
            if (cold) yield* open;
            yield* settle();
            yield* (yield* Journal).open(name + "#" + first.id);
            yield* TestClock.adjust(n);
            yield* settle();
            expect(calls).toEqual([n + 1]);
            expect(count(yield* history, "started")).toBe(1);
          }),
        );
      }
    }).pipe(Effect.scoped),
  check(2),
);

it.effect.prop(
  "L6 a late started fact cannot revive exhaustion or a canceled restart",
  draw,
  ({ drawn, n }) =>
    Effect.gen(function* () {
      for (const mode of ["held", "canceled", "legacy"]) {
        const { ledger, name, history, calls, reaches, install } = yield* service(drawn, n);
        const initial =
          mode === "legacy" ? install() : install(mode === "canceled" ? [n] : Array(n % 3).fill(0));
        const first = yield* on(
          ledger,
          Effect.gen(function* () {
            const p = yield* initial.open;
            const reply = yield* initial.start(p);
            yield* p.send(name, 1, { id: "fault" });
            yield* reaches(mode === "canceled" ? "owed" : "ended", 1);
            return reply;
          }),
        );
        const prior = fields((yield* history).find((e) => e.type === "started")!.body);
        let pid = Process.Pid.make("late" + n);
        if (mode === "canceled") {
          const exit = fields((yield* history).find((e) => e.type === "exited")!.body);
          pid = Schema.decodeUnknownSync(Process.Pid)(fields(exit.local!).next);
          yield* ledger.append(ProcessLedger.streamOf(name), EntryId.make("ended:" + first.pid), {
            type: "ended",
            body: { _tag: "ended", pid: first.pid },
          });
        }
        yield* ledger.append(ProcessLedger.streamOf(name), EntryId.make("started:" + pid), {
          type: "started",
          body: { ...prior, pid },
        });
        const attempts = calls.length;
        const reopened = yield* Effect.exit(on(ledger, install([0]).open));
        expect(calls, mode).toHaveLength(attempts);
        expect(Exit.isFailure(reopened), mode).toBe(true);
      }
    }).pipe(Effect.scoped),
  check(3),
);
