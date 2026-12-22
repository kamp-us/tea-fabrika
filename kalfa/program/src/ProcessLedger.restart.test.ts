import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { admittingLedger, check, failureOf, press } from "./InboxLedger.test-support.ts";
import { Journal, Process, Program, State, Tool } from "./index.ts";
import { memoryLedger, standIn } from "./JournalLedger.test-support.ts";
import { JournalLedger, ProcessLedger } from "./ledger.ts";
import {
  between,
  calm,
  goodNames,
  kid,
  makeLab,
  nameOf,
  open,
  pick,
  Poke,
  policyOf,
  registryOf,
  runsOf,
  servicesOf,
  settle,
  tracker,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { entriesOf, placeOn, serviceOf } from "./ProcessLedger.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

const depth = check(24);
const ready = (answer: typeof Process.StartAnswer.Type) => {
  if (answer._tag !== "started" || answer.id === undefined)
    throw new Error("expected a ready process");
  return { ...answer, id: answer.id };
};
const rows = (ledger: Parameters<typeof entriesOf>[0], name: typeof Process.Name.Type) =>
  entriesOf(ledger, ProcessLedger.streamOf(name));
const tags = (ledger: Parameters<typeof entriesOf>[0], name: typeof Process.Name.Type) =>
  Effect.map(rows(ledger, name), (entries) => entries.map((entry) => entry.type));

it.effect.prop(
  "I2 registration before init fixes the encoded arguments, owner and journal",
  { drawn: goodNames, n: between(1, 100) },
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const service = yield* serviceOf(placeOn(ledger, "host"));
      const name = nameOf(drawn + "/step");
      const parent = ready(
        yield* service.startChild({ name: nameOf(drawn), program: tracker }, { id: "parent" }),
      );
      const caller = { name: drawn, pid: parent.pid };
      const args = { count: n };
      const seen: number[] = [];
      const program = Program.make("count", {
        args: Schema.Struct({ count: Schema.NumberFromString }),
      }).pipe(
        Program.init(function* ({ args: snapshot }) {
          const entries = yield* rows(ledger, name);
          seen.push(entries.length);
          args.count++;
          seen.push(snapshot.count);
        }),
        Program.inputs(Poke, () => Effect.void),
      );
      const spec = { name, program, args, shutdown: n, room: "room", version: "build" };
      const answer = ready(yield* service.startChild(spec, { id: "start", caller }));
      expect(seen).toEqual([1, n]);
      const id = Process.Id.make(answer.id);
      const journal = drawn + "/step#" + id;
      const owner = { process: drawn, id: parent.id, pid: parent.pid };
      expect((yield* rows(ledger, name)).map((r) => r.body)).toEqual([
        expect.objectContaining({
          _tag: "starting",
          id,
          process: name,
          program: "count",
          journal,
          args: { count: String(n) },
          parent: owner,
          shutdown: n,
          request: expect.any(String),
          room: "room",
          version: "build",
        }),
        {
          _tag: "started",
          id,
          process: name,
          program: "count",
          journal,
          pid: answer.pid,
          place: "host",
          parent: owner,
        },
      ]);
      const nullable = Program.make("nullable", { args: Schema.Null }).pipe(
        Program.inputs(Poke, () => Effect.void),
      );
      const other = nameOf(drawn + "/null");
      ready(
        yield* service.startChild(
          { name: other, program: nullable, args: null },
          { id: "nullable" },
        ),
      );
      expect((yield* rows(ledger, other))[0]?.body).toHaveProperty("args", null);
      const original = (yield* rows(ledger, nameOf(drawn)))[0];
      expect(original?.body).not.toHaveProperty("args");
      const invalid = nameOf(drawn + "/invalid");
      const extra = { count: n, unknown: n };
      expect(
        (yield* service.startChild({ ...spec, name: invalid, args: extra }, { id: "invalid" }))
          ._tag,
      ).toBe("not_started");
      expect(seen).toEqual([1, n]);
      if (!original) return yield* Effect.die("no registration");
      const fields = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Json))(
        original.body,
      );
      const valid = { ...fields, process: invalid, journal: invalid + "#" + parent.id };

      for (const body of [
        original.body,
        { ...valid, id: "bad" },
        { ...valid, request: "unbound" },
        { ...valid, parent: owner },
        { ...valid, id },
      ]) {
        const corrupt = yield* memoryLedger();
        yield* corrupt.append(ProcessLedger.streamOf(invalid), EntryId.make("starting"), {
          type: "starting",
          body,
        });
        const reader = yield* serviceOf(placeOn(corrupt, "other"));
        expect(
          Exit.isFailure(
            yield* Effect.exit(reader.startChild({ ...spec, name: invalid }, { id: "other" })),
          ),
        ).toBe(true);
        expect(Exit.isFailure(yield* Effect.exit(reader.whereis(invalid)))).toBe(true);
      }
      expect(seen).toEqual([1, n]);
    }).pipe(Effect.provide(Layer.merge(Journal.layerMemory, makeLab().layer)), Effect.scoped),
  depth,
);

it.effect.prop(
  "I3 one registration wins across places, including a lost reply or caller",
  { drawn: goodNames, length: between(1, 310) },
  ({ drawn, length }) => {
    const lab = makeLab();
    return Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const held = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const slow = standIn(ledger, undefined, { at: 0, held, release });
      const a = yield* serviceOf(placeOn(slow.service, "a"));
      const b = yield* serviceOf(placeOn(ledger, "b"));
      const name = nameOf(drawn + "/" + "x".repeat(length));
      const child = { name, program: kid, args: calm("child") };
      const loser = yield* Effect.forkChild(a.startChild(child, { id: "losing" }));
      yield* Deferred.await(held);
      const pending = yield* Effect.forkChild(
        b.startChild({ ...child, args: calm("child", { initHold: true }) }, { id: "winner" }),
      );
      yield* until(() => runsOf(lab.bench, "child/init") >= 1, "init");
      yield* Fiber.interrupt(pending);
      yield* Deferred.succeed(release, undefined);
      yield* settle();
      expect(runsOf(lab.bench, "child/init")).toBe(1);
      expect(slow.calls.some((c) => c.answer === "RevisionConflict")).toBe(true);
      const lost = yield* Fiber.join(loser);
      expect(lost._tag).toBe("already_present");
      expect(yield* a.startChild(child, { id: "winner" })).toEqual(lost);
      yield* open(lab.bench, "child/init");
      const first = ready(yield* b.startChild(child, { id: "winner" }));
      expect(lost).toEqual({ _tag: "already_present", id: first.id });
      expect(yield* a.startChild(child, { id: "winner" })).toEqual(first);
      const live = yield* a.startChild(child, { id: "live" });
      expect(live).toEqual({ ...first, _tag: "already_started" });
      yield* b.terminateChild({ name, id: first.id }, { id: "stop" });
      const c = yield* serviceOf(placeOn(ledger, "c"));
      for (const [id, answer] of [
        ["winner", first],
        ["losing", lost],
        ["live", live],
      ] as const) {
        expect(yield* c.startChild(child, { id })).toEqual(answer);
      }
      expect(yield* tags(ledger, name)).toEqual([
        "starting",
        "answered",
        "started",
        "answered",
        "closing",
        "exited",
        "released",
      ]);
      expect(runsOf(lab.bench, "child/init")).toBe(1);
      for (const [index, kept] of [
        [0, false],
        [0, true],
        [1, true],
      ] as const) {
        const memory = yield* memoryLedger();
        const broken = standIn(memory, {
          _tag: "Fails",
          kind: "append",
          at: index,
          failure: "Unreachable",
          kept,
        });
        const process = yield* serviceOf(placeOn(broken.service, "a"));
        const result = yield* Effect.exit(process.startChild(child, { id: "s" }));
        if (!kept) {
          const failure =
            Exit.isFailure(result) && result.cause.reasons.find(Cause.isDieReason)?.defect;
          expect(Schema.is(JournalLedger.ProgramUnavailable)(failure)).toBe(true);
          expect(yield* tags(memory, name)).toEqual([]);
        } else {
          if (Exit.isFailure(result)) return yield* Effect.failCause(result.cause);
          const winner = ready(result.value);
          expect(yield* tags(memory, name)).toEqual(["starting", "started"]);
          expect(
            yield* (yield* serviceOf(placeOn(memory, "b"))).startChild(child, { id: "s" }),
          ).toEqual(winner);
        }
      }
      expect(runsOf(lab.bench, "child/init")).toBe(3);
      for (const kept of [true, false]) {
        const memory = yield* memoryLedger();
        const broken = standIn(memory, {
          _tag: "Fails",
          kind: "append",
          at: 4,
          failure: "Unreachable",
          kept,
        });
        const process = yield* serviceOf(placeOn(broken.service, "a"));
        const launched = ready(yield* process.startChild({ name, program: tracker }, { id: "s" }));
        const stopped = yield* Effect.exit(
          process.terminateChild({ name, id: launched.id }, { id: "t" }),
        );
        expect(Exit.isSuccess(stopped), "only a confirmed release completes the stop").toBe(kept);
        if (!kept) {
          const error =
            Exit.isFailure(stopped) && stopped.cause.reasons.find(Cause.isDieReason)?.defect;
          expect(Schema.is(JournalLedger.ProgramUnavailable)(error)).toBe(true);
          expect(yield* process.startChild({ name, program: tracker }, { id: "late" })).toEqual({
            _tag: "already_present",
            id: launched.id,
          });
        }
      }
      const refused = yield* c.startChild(
        { ...child, args: calm("bad", { initTyped: true }) },
        { id: "fail" },
      );
      expect(refused).toEqual({ _tag: "not_started", reason: { _tag: "error", class: "Boom" } });
      const replacement = ready(yield* c.startChild(child, { id: "fresh" }));
      expect(replacement.id).not.toBe(first.id);
      expect(yield* a.startChild(child, { id: "fail" })).toEqual(refused);
      expect(yield* a.startChild(child, { id: "winner" })).toEqual(first);
      expect((yield* tags(ledger, name)).slice(-5)).toEqual([
        "starting",
        "answered",
        "released",
        "starting",
        "started",
      ]);
    }).pipe(Effect.provide(Layer.merge(Journal.layerMemory, lab.layer)), Effect.scoped);
  },
  depth,
);

it.effect.prop(
  "I4 restart keeps confirmed state, children and identity even at root exhaustion",
  { drawn: goodNames, confirmed: between(2, 5), failures: between(1, 3) },
  ({ drawn, confirmed, failures }) => {
    const lab = makeLab();
    return Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const p = yield* serviceOf(placeOn(ledger, "root"));
      const name = nameOf(drawn);
      const target = nameOf(drawn + "/step");
      const count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
      const seen: number[] = [];
      let deaths = 0;
      const parent = Program.make("root", { args: Schema.Int }).pipe(
        Program.init(({ args }) => count.set(args)),
        Program.inputs(Poke, function* ({ label }, { args }) {
          const value = yield* count;
          yield* count.set(value + 1);
          seen.push(value + args);
          if (label === "die" && deaths++ < failures) return yield* Effect.die("cut");
          if (label === "end") return yield* Effect.die("exhaust");
        }),
      );
      const program = Program.supervise(parent, { restart: policyOf(failures) });
      const spec = { name, program, args: confirmed, role: "root" as const };
      const first = ready(yield* p.startChild(spec, { id: "root" }));
      const child = ready(
        yield* p.startChild(
          { name: target, program: tracker },
          { id: "step", caller: { name, pid: first.pid } },
        ),
      );
      for (let i = 0; i < confirmed; i++)
        yield* p.send(name, Poke.make({ label: "next" }), { id: "s" + i });
      yield* p.send(name, Poke.make({ label: "die" }), { id: "cut" });
      yield* p.send(name, Poke.make({ label: "next" }), { id: "next" });
      yield* until(() => seen.length >= confirmed + failures + 2, "interrupted step replayed");
      expect(seen).toEqual([
        ...Array.from({ length: confirmed }, (_, i) => 2 * confirmed + i),
        ...Array(failures + 1).fill(3 * confirmed),
        3 * confirmed + 1,
      ]);
      const live = Option.getOrThrow(yield* p.whereis(name));
      expect(live.id).toBe(first.id);
      expect(live.pid).not.toBe(first.pid);
      const lives = (yield* rows(ledger, name))
        .filter((e) => e.type === "started")
        .map((e) => Schema.decodeUnknownSync(ProcessLedger.Started)(e.body));
      expect(new Set(lives.map((l) => l.pid)).size).toBe(failures + 1);
      for (const life of lives)
        expect(life).toMatchObject({ id: first.id, journal: name + "#" + first.id });
      yield* p.send(name, Poke.make({ label: "end" }), { id: "end" });
      yield* until(() => registryOf(p)?.lastExit(name)?._tag === "ended", "exhausted");
      yield* settle();
      expect(yield* p.startChild(spec, { id: "other" })).toEqual({
        _tag: "already_present",
        id: first.id,
      });
      expect(yield* tags(ledger, name)).not.toContain("released");
      expect(Option.getOrThrow(yield* p.whereis(target))).toMatchObject({
        id: child.id,
        pid: child.pid,
      });
      yield* p.terminateChild({ name, id: first.id }, { id: "explicit" });
      yield* p.terminateChild({ name, id: first.id }, { id: "repeat" });
      expect((yield* tags(ledger, name)).filter((t) => t === "released")).toHaveLength(1);
      expect(ready(yield* p.startChild(spec, { id: "fresh" })).id).not.toBe(first.id);
    }).pipe(
      Effect.provide(Layer.mergeAll(Journal.layerMemory, SupervisorMemory.layer, lab.layer)),
      Effect.scoped,
    );
  },
  depth,
);

it.effect.prop(
  "I5 each exact monitor follows only its observed pid",
  { drawn: goodNames, signal: pick(["kill", "shutdown"] as const) },
  ({ drawn, signal }) => {
    const lab = makeLab();
    return Effect.gen(function* () {
      const p = yield* Process;
      const name = nameOf(drawn);
      const heard: Array<typeof Process.Down.Type> = [];
      const watcher = Program.make("watcher").pipe(
        Program.inputs(Process.Down, (down) =>
          Effect.sync(() => {
            heard.push(down);
          }),
        ),
      );
      const owner = nameOf(drawn + "/watcher");
      const caller = {
        name: owner,
        pid: ready(yield* p.startChild({ name: owner, program: watcher }, { id: "watcher" })).pid,
      };
      const supervised = Program.supervise(kid, { restart: policyOf(1) });
      const first = ready(
        yield* p.startChild(
          { name, program: supervised, args: calm(name, { stepDies: 1 }) },
          { id: "start" },
        ),
      );
      const old = { name, pid: first.pid };
      const ref = yield* p.monitor(old, { id: "first", caller });
      expect(heard).toEqual([]);
      yield* p.send(name, Poke.make({ label: "cut" }), { id: "cut" });
      yield* untilEffect(
        p.whereis(name),
        (w) => Option.isSome(w) && w.value.pid !== first.pid,
        "new life",
      );
      const current = Option.getOrThrow(yield* p.whereis(name));
      const stale = yield* p.monitor(old, { id: "stale", caller });
      const now = yield* p.monitor({ name, pid: current.pid }, { id: "current", caller });
      const dropped = yield* p.monitor({ name, pid: current.pid }, { id: "other", caller });
      yield* p.demonitor(dropped, { caller });
      for (const id of ["signal", "signal", "again"]) yield* p.exit(current.pid, signal, { id });
      yield* until(() => heard.length >= 3, "all monitors");
      yield* settle();
      expect(heard).toEqual([
        {
          _tag: "down",
          ref,
          process: name,
          pid: first.pid,
          reason: { _tag: "defect", class: "Crash" },
        },
        { _tag: "down", ref: stale, process: name, reason: { _tag: "noproc" } },
        {
          _tag: "down",
          ref: now,
          process: name,
          pid: current.pid,
          reason: { _tag: signal === "kill" ? "killed" : "shutdown" },
        },
      ]);
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  depth,
);

it.effect.prop(
  "I6 a flow starts in order and unwinds only its own ready steps backwards",
  { drawn: goodNames, n: between(4, 7) },
  ({ drawn, n }) =>
    Effect.gen(function* () {
      for (const denied of [0, 2, n - 1, n, "borrowed"] as const) {
        const events: string[] = [];
        const step = Program.make("step", { args: Schema.Int }).pipe(
          Program.init(function* ({ args }) {
            events.push("init" + args);
            if (args === denied) return yield* Effect.die("failed");
          }),
          Program.inputs(Schema.Union([Poke, Process.Exit]), (message, { args }) =>
            Effect.sync(() => {
              events.push(message._tag + args);
            }),
          ),
        );
        const name = nameOf(drawn);
        const borrowed = nameOf(drawn + "/service");
        const children = Array.from({ length: n }, (_, i) => ({
          name: denied === "borrowed" && i === 2 ? borrowed : nameOf(drawn + "/" + i),
          program: step,
          args: i,
        }));
        const flow = Program.make("flow").pipe(
          Program.inputs(Poke, function* () {
            const started = yield* Process.startChildren(children);
            if (Option.isSome(started)) {
              for (const child of children)
                yield* Process.send(child.name, Poke.make({ label: "work" }));
            }
            events.push(Option.isSome(started) ? "ready" : "failed");
          }),
        );
        yield* Effect.gen(function* () {
          const p = yield* Process;
          const service = ready(
            yield* p.startChild({ name: borrowed, program: step, args: -1 }, { id: "borrow" }),
          );
          ready(yield* p.startChild({ name, program: flow, role: "flow" }, { id: "flow" }));
          yield* p.send(name, Poke.make({ label: "launch" }), { id: "go" });
          yield* until(
            () =>
              events.includes("failed") ||
              events.includes("ready") ||
              registryOf(p)?.lastExit(name) !== undefined,
            "flow answered",
          );
          const count = denied === "borrowed" ? 2 : denied;
          const acquired = children.slice(0, count).map((c) => c.args);
          const launched = children
            .slice(0, denied === "borrowed" ? 2 : denied + 1)
            .map((c) => "init" + c.args);
          const stopped = acquired.toReversed().map((i) => "exit" + i);
          if (count === n) {
            yield* until(
              () => events.filter((e) => e.startsWith("poke")).length === n,
              "all steps work",
            );
            expect(events.slice(0, n + 1)).toEqual(["init-1", ...launched]);
            expect(events).toContain("ready");
            yield* p.terminateChild(name, { id: "stop" });
            expect(events.slice(-n)).toEqual(stopped);
          } else {
            expect(events).toEqual(["init-1", ...launched, ...stopped, "failed"]);
          }
          expect(Option.getOrThrow(yield* p.whereis(borrowed)).pid).toBe(service.pid);
        }).pipe(Effect.provide(Layer.merge(Process.layerMemory(), Journal.layerMemory)));
      }
    }),
  depth,
);

it.effect.prop(
  "I7 a killed flow joins nested cleanup before release and never stops a replacement",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const p = yield* serviceOf(placeOn(ledger, "host"));
      const name = nameOf(drawn);
      const nested = nameOf(drawn + "/group");
      const old = nameOf(drawn + "/old");
      const last = nameOf("step/" + drawn);
      const hold = yield* Deferred.make<void>();
      let asked = 0;
      const worker = Program.make("worker").pipe(
        Program.inputs(Process.Exit, function* () {
          asked++;
          yield* Deferred.await(hold);
        }),
      );
      const start = Effect.fnUntraced(function* (
        target: typeof name,
        id: string,
        caller?: { name: typeof name; pid: typeof Process.Pid.Type },
      ) {
        const a = ready(
          yield* p.startChild({ name: target, program: worker, role: "flow" }, { id, caller }),
        );
        return { name: target, pid: a.pid, id: a.id };
      });
      const parent = yield* start(name, "parent");
      const first = yield* start(old, "first", parent);
      yield* p.exit(first.pid, "kill", { id: "old" });
      yield* untilEffect(tags(ledger, old), (t) => t.includes("released"), "old released");
      const replacement = yield* start(old, "replacement", parent);
      const stale = yield* Effect.forkChild(
        Effect.flip(p.terminateChild(first, { id: "stale", caller: parent })),
      );
      yield* settle();
      expect(stale.pollUnsafe()).toEqual(Exit.succeed(new Process.NotChild({ process: old })));
      expect(Option.getOrThrow(yield* p.whereis(old)).pid).toBe(replacement.pid);
      yield* p.exit(replacement.pid, "kill", { id: "again" });
      yield* untilEffect(
        tags(ledger, old),
        (t) => t.filter((x) => x === "released").length === 2,
        "replacement released",
      );
      const borrowed = yield* start(old, "borrowed");
      const group = yield* start(nested, "group", parent);
      yield* start(last, "last", group);
      yield* p.exit(parent.pid, "kill", { id: "kill" });
      yield* until(() => asked === 1, "nested cleanup");
      for (const target of [name, nested, last])
        expect(yield* tags(ledger, target)).not.toContain("released");
      expect(yield* p.startChild({ name, program: worker }, { id: "early" })).toEqual({
        _tag: "already_present",
        id: parent.id,
      });
      yield* Deferred.succeed(hold, undefined);
      yield* untilEffect(tags(ledger, name), (t) => t.includes("released"), "flow released");
      const order: number[] = [];
      for (const target of [last, nested, name]) {
        const ends = (yield* rows(ledger, target)).filter((r) => r.type === "released");
        expect(ends).toHaveLength(1);
        order.push(...ends.map((r) => r.position));
      }
      expect(order).toEqual(order.toSorted((a, b) => a - b));
      expect(asked).toBe(2);
      expect(Option.getOrThrow(yield* p.whereis(old)).pid).toBe(borrowed.pid);
      const next = yield* start(name, "next");
      expect(next.id).not.toBe(parent.id);
      expect(
        (yield* rows(ledger, name)).filter((r) => r.type === "released").map((r) => r.body),
      ).toEqual([{ _tag: "released", process: name, id: parent.id }]);
    }).pipe(Effect.provide(Journal.layerMemory), Effect.scoped),
  depth,
);

it.effect.prop(
  "I8 each stop has its own deadline and neither cleanup nor a pending restart starts another life",
  { drawn: goodNames, ms: between(20, 90) },
  ({ drawn, ms }) => {
    const lab = makeLab();
    return Effect.gen(function* () {
      const p = yield* Process;
      const name = nameOf(drawn);
      const first = ready(
        yield* p.startChild({ name, program: tracker, role: "flow", shutdown: 0 }, { id: "flow" }),
      );
      const caller = { name, pid: first.pid };
      const events: number[] = [];
      const worker = Program.make("cleanup", { args: Schema.Int }).pipe(
        Program.inputs(Process.Exit, function* (_, { args }) {
          events.push(args);
          if (args === 1) return yield* Effect.never;
          if (args === 2) return yield* Effect.die("cleanup");
          yield* Effect.sleep(ms);
        }),
      );
      const program = Program.supervise(worker, { restart: policyOf(1) });
      const step = (i: number) => nameOf(drawn + "/" + i);
      for (const i of [1, 2, 3])
        ready(
          yield* p.startChild(
            { name: step(i), program, args: i, shutdown: i === 1 ? ms + 5 : ms * 2 },
            { id: "step" + i, caller },
          ),
        );
      const stopped = yield* Effect.forkChild(p.terminateChild(name, { id: "stop" }));
      yield* settle();
      yield* TestClock.adjust(ms - 1);
      expect(events).toEqual([3]);
      const again = yield* Effect.forkChild(p.terminateChild(name, { id: "join" }));
      yield* TestClock.adjust(1);
      yield* settle();
      yield* TestClock.adjust(ms + 4);
      yield* settle();
      expect(events).toEqual([3, 2, 1]);
      expect(stopped.pollUnsafe()).toBeUndefined();
      expect(again.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust(1);
      yield* settle();
      expect(stopped.pollUnsafe()).toEqual(Exit.void);
      expect(again.pollUnsafe()).toEqual(Exit.void);
      expect(registryOf(p)?.lastExit(step(1))).toMatchObject({ reason: { _tag: "killed" } });
      for (const phase of ["sleep", "policy"] as const) {
        const target = nameOf(drawn + "/" + phase);
        const restart =
          phase === "sleep"
            ? policyOf(1, ms)
            : Schedule.recurs(1).pipe(Schedule.tap(() => Effect.sleep(ms)));
        const supervised = Program.supervise(kid, { restart });
        ready(
          yield* p.startChild(
            {
              name: target,
              program: supervised,
              args: calm(phase, { stepDies: 1 }),
              shutdown: "1 minute",
            },
            { id: phase },
          ),
        );
        yield* p.send(target, Poke.make({ label: "cut" }), { id: "send" + phase });
        yield* until(() => runsOf(lab.bench, phase + "/step") === 1, "step died");
        yield* settle();
        const done = yield* Effect.forkChild(p.terminateChild(target, { id: "stop" + phase }));
        yield* settle();
        yield* TestClock.adjust(ms * 2);
        expect(runsOf(lab.bench, phase + "/step")).toBe(1);
        expect(done.pollUnsafe()).toEqual(Exit.void);
      }
    }).pipe(Effect.provide(servicesOf(lab)));
  },
  depth,
);

it.effect.prop(
  "I3 retry a committed claim after losing its reply and reconciliation read",
  { drawn: goodNames },
  ({ drawn }) => {
    const lab = makeLab();
    return Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const lost = standIn(ledger, {
        _tag: "Fails",
        kind: "append",
        at: 0,
        failure: "Unreachable",
        kept: true,
      });
      const broken = standIn(lost.service, {
        _tag: "Fails",
        kind: "read",
        at: 1,
        failure: "Unreachable",
        kept: false,
      });
      const p = yield* serviceOf(placeOn(broken.service, "a"));
      const name = nameOf(drawn);
      const spec = { name, program: kid, args: calm("first") };
      expect(Exit.isFailure(yield* Effect.exit(p.startChild(spec, { id: "s" })))).toBe(true);
      expect(yield* tags(ledger, name)).toEqual(["starting"]);
      const answer = ready(yield* p.startChild({ ...spec, args: calm("changed") }, { id: "s" }));
      expect(yield* p.startChild(spec, { id: "s" })).toEqual(answer);
      expect(runsOf(lab.bench, "first/init")).toBe(1);
      expect(runsOf(lab.bench, "changed/init")).toBe(0);
      expect(yield* tags(ledger, name)).toEqual(["starting", "started"]);
    }).pipe(Effect.provide(Layer.merge(Journal.layerMemory, lab.layer)), Effect.scoped);
  },
  check(5),
);

it.effect.prop(
  "I7 retry release after cleanup without asking the child twice",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const broken = standIn(ledger, {
        _tag: "Fails",
        kind: "append",
        at: 0,
        failure: "Unreachable",
        kept: false,
      });
      const service = RemoteLedger.of({
        ...ledger,
        append: (stream, id, entry, options) =>
          (entry.type === "released" ? broken.service : ledger).append(stream, id, entry, options),
      });
      const p = yield* serviceOf(placeOn(service, "a"));
      const name = nameOf(drawn);
      let stops = 0;
      const worker = Program.make("worker").pipe(
        Program.inputs(Process.Exit, () =>
          Effect.sync(() => {
            stops++;
          }),
        ),
      );
      const { id } = ready(yield* p.startChild({ name, program: worker }, { id: "s" }));
      expect(
        Exit.isFailure(yield* Effect.exit(p.terminateChild({ name, id }, { id: "stop" }))),
      ).toBe(true);
      yield* p.terminateChild({ name, id }, { id: "retry" });
      yield* p.terminateChild({ name, id }, { id: "stop" });
      expect(stops).toBe(1);
      expect((yield* tags(ledger, name)).filter((t) => t === "released")).toHaveLength(1);
      expect(ready(yield* p.startChild({ name, program: worker }, { id: "fresh" })).id).not.toBe(
        id,
      );
    }).pipe(Effect.provide(Journal.layerMemory), Effect.scoped),
  check(5),
);

it.effect.prop(
  "I7 close admission before a trapped shutdown is observable in another place",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const p = yield* serviceOf(placeOn(ledger, "a"));
      const q = yield* serviceOf(placeOn(ledger, "b"));
      const name = nameOf(drawn);
      const hold = yield* Deferred.make<void>();
      const asked = yield* Deferred.make<void>();
      const worker = Program.make("worker").pipe(
        Program.inputs(Process.Exit, function* () {
          yield* Deferred.succeed(asked, undefined);
          yield* Deferred.await(hold);
        }),
      );
      const spec = { name, program: worker };
      const { id } = ready(yield* p.startChild(spec, { id: "start" }));
      const stopping = yield* Effect.forkChild(p.terminateChild({ name, id }, { id: "stop" }));
      yield* Deferred.await(asked);
      const contender = yield* q.startChild(spec, { id: "late" });
      const send = yield* Effect.exit(q.send(name, Poke.make({ label: "late" }), { id: "late" }));
      const append = yield* Effect.exit(press(ledger, name, "late"));
      expect(yield* tags(ledger, name)).not.toContain("released");
      yield* Deferred.succeed(hold, undefined);
      yield* Fiber.join(stopping);
      expect(contender).toEqual({ _tag: "already_present", id });
      expect(Exit.isFailure(send) && Cause.squash(send.cause)).toEqual(
        new Process.NoProcess({ process: name }),
      );
      expect(Exit.isFailure(append) && Cause.squash(append.cause)).toMatchObject({
        _tag: "AdmissionRefused",
        reason: "no process",
      });
    }).pipe(Effect.provide(Journal.layerMemory), Effect.scoped),
  check(5),
);

it.effect.prop(
  "I4 decode the saved args again when a step mutates them and crashes",
  { n: between(1, 50) },
  ({ n }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const p = yield* serviceOf(placeOn(ledger, "a"));
      const name = nameOf("restore");
      const seen: number[] = [];
      const child = Program.make("worker", {
        args: Schema.Struct({ n: Schema.NumberFromString }),
      }).pipe(
        Program.inputs(Poke, function* (_, { args }) {
          seen.push(args.n);
          if (seen.length === 1) {
            Object.assign(args, { n: 99 });
            return yield* Effect.die("cut");
          }
        }),
      );
      const program = Program.supervise(child, { restart: policyOf(1) });
      ready(yield* p.startChild({ name, program, args: { n } }, { id: "s" }));
      yield* p.send(name, Poke.make({ label: "cut" }), { id: "cut" });
      yield* until(() => seen.length === 2, "step retried");
      expect(seen).toEqual([n, n]);
    }).pipe(
      Effect.provide(Layer.merge(Journal.layerMemory, SupervisorMemory.layer)),
      Effect.scoped,
    ),
  check(5),
);

it.effect.prop(
  "I2 preserve the first answer across places before checking changed arguments",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      const ledger = yield* memoryLedger();
      const p = yield* serviceOf(placeOn(ledger, "a"));
      const q = yield* serviceOf(placeOn(ledger, "b"));
      const name = nameOf(drawn);
      const program = Program.make("worker", { args: Schema.Struct({ n: Schema.Number }) }).pipe(
        Program.inputs(Poke, () => Effect.void),
      );
      const good = { name, program, args: { n: 7 } };
      const bad = { name, program, args: { n: 7, extra: "omitted" } };
      const result = yield* p.startChild(bad, { id: "invalid" });
      expect(result._tag).toBe("not_started");
      expect(JSON.stringify(yield* rows(ledger, name))).not.toContain("omitted");
      const retry = yield* q.startChild(good, { id: "invalid" });
      expect(retry).toEqual(result);
      const answer = ready(yield* p.startChild(good, { id: "valid" }));
      expect(yield* q.startChild(bad, { id: "valid" })).toEqual(answer);
      yield* p.terminateChild({ name, id: answer.id }, { id: "stop" });
      const third = yield* serviceOf(placeOn(ledger, "c"));
      expect(yield* third.startChild(good, { id: "invalid" })).toEqual(result);
      expect(yield* third.startChild(bad, { id: "valid" })).toEqual(answer);
    }).pipe(Effect.provide(Journal.layerMemory), Effect.scoped),
  check(5),
);

it.effect.prop(
  "I3 resume a saved pid-only start without inventing an id or dispatching",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      const name = nameOf(drawn);
      const pid = Process.Pid.make("old");
      const old = Tool.make("program.startChild", {
        parameters: Schema.Struct({ name: Process.Name, program: Schema.String }),
        success: Schema.TaggedStruct("started", { pid: Process.Pid }),
        execute: () => Effect.succeed({ _tag: "started" as const, pid }),
      });
      const before = Program.make("owner").pipe(
        Program.inputs(Poke, function* () {
          yield* old({ name, program: "worker" });
          return yield* Effect.die("cut");
        }),
      );
      let starts = 0;
      const program = Program.make("worker").pipe(
        Program.init(() =>
          Effect.sync(() => {
            starts++;
          }),
        ),
        Program.inputs(Poke, () => Effect.void),
      );
      const answers: unknown[] = [];
      const after = Program.make("owner").pipe(
        Program.inputs(Poke, function* () {
          answers.push(yield* Process.startChild({ name, program }));
        }),
      );
      expect(
        Exit.isFailure(
          yield* Stream.make(Poke.make({ label: "cut" })).pipe(
            before(),
            Stream.runDrain,
            Effect.exit,
          ),
        ),
      ).toBe(true);
      yield* Stream.empty.pipe(after(), Stream.runDrain);
      expect(answers).toEqual([{ _tag: "started", pid }]);
      expect(starts).toBe(0);
    }).pipe(Effect.provide(Layer.merge(Process.layerMemory(), Journal.layerMemory))),
  check(5),
);

/** Lose one reply, then keep confirmation reads offline until the test restores the connection. */
const interruptDecision = (
  memory: RemoteLedger["Service"],
  name: typeof Process.Name.Type,
  type: "started" | "answered" | "released",
  kept: boolean,
  reads: number,
) => {
  const cut = standIn(memory, {
    _tag: "Fails",
    kind: "append",
    at: 0,
    kept,
    failure: "Unreachable",
  });
  const target = ProcessLedger.streamOf(name);
  let armed = false;
  const ledger = RemoteLedger.of({
    ...memory,
    append: (stream, id, entry, options) => {
      if (stream !== target || entry.type !== type || armed)
        return memory.append(stream, id, entry, options);
      armed = true;
      return cut.service.append(stream, id, entry, options);
    },
    read: (stream, after, options) =>
      armed && stream === target && reads-- > 0
        ? Stream.fail(failureOf("Unreachable"))
        : memory.read(stream, after, options),
  });
  return {
    ledger,
    restore: () => {
      reads = 0;
    },
  };
};

it.effect.prop(
  "I3 recover the original ready pid after losing both the reply and its confirmation",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      const name = nameOf(drawn);
      for (const supervised of [false, true]) {
        for (const reads of [1, Number.POSITIVE_INFINITY]) {
          const memory = yield* memoryLedger();
          const cut = interruptDecision(memory, name, "started", true, reads);
          const a = yield* serviceOf(placeOn(cut.ledger, "a"));
          const b = yield* serviceOf(placeOn(memory, "b"));
          let inits = 0;
          const child = Program.make("worker").pipe(
            Program.init(() =>
              Effect.sync(() => {
                inits++;
              }),
            ),
            Program.inputs(Poke, () => Effect.void),
          );
          const spec = {
            name,
            program: supervised ? Program.supervise(child, { restart: policyOf(1) }) : child,
          };
          const first = yield* Effect.exit(a.startChild(spec, { id: "s" }));
          cut.restore();
          const committed = (yield* rows(memory, name)).filter((row) => row.type === "started");
          expect(committed).toHaveLength(1);
          const { pid, id } = Schema.decodeUnknownSync(ProcessLedger.Started)(committed[0]?.body);
          const expected = { _tag: "started", pid, id };
          if (Exit.isSuccess(first)) expect(first.value).toEqual(expected);
          expect(yield* b.startChild(spec, { id: "s" })).toEqual(expected);
          expect(yield* a.startChild(spec, { id: "s" })).toEqual(expected);
          expect(yield* tags(memory, name)).not.toContain("answered");
          expect(yield* a.whereis(name)).toEqual(yield* b.whereis(name));
          expect(inits).toBe(1);
        }
      }
    }).pipe(
      Effect.provide(Layer.merge(Journal.layerMemory, SupervisorMemory.layer)),
      Effect.scoped,
    ),
  check(4),
);

it.effect.prop(
  "I7 resume a refused init after a lost decision without caching a storage failure",
  { drawn: goodNames },
  ({ drawn }) =>
    Effect.gen(function* () {
      const name = nameOf(drawn);
      for (const [type, kept, reads, stop] of [
        ["released", false, 0, true],
        ["released", false, 0, false],
        ["released", true, 1, false],
        ["answered", false, 0, false],
        ["answered", true, 1, true],
      ] as const) {
        const memory = yield* memoryLedger();
        const cut = interruptDecision(memory, name, type, kept, reads);
        const a = yield* serviceOf(placeOn(cut.ledger, "a"));
        const b = yield* serviceOf(placeOn(memory, "b"));
        let inits = 0;
        const program = Program.make("worker").pipe(
          Program.init(function* () {
            inits++;
            return yield* Effect.die(new Error("init failed"));
          }),
          Program.inputs(Poke, () => Effect.void),
        );
        const spec = { name, program };
        const first = yield* Effect.exit(a.startChild(spec, { id: "s" }));
        cut.restore();
        if (stop) yield* a.terminateChild(name, { id: "recover" });
        const refused = { _tag: "not_started", reason: { _tag: "defect", class: "Error" } };
        if (Exit.isSuccess(first)) expect(first.value).toEqual(refused);
        expect(yield* a.startChild(spec, { id: "s" })).toEqual(refused);
        expect(yield* b.startChild(spec, { id: "s" })).toEqual(refused);
        expect(yield* a.startChild(spec, { id: "s" })).toEqual(refused);
        expect(yield* tags(memory, name)).toEqual(["starting", "answered", "released"]);
        expect(inits).toBe(1);
      }
    }).pipe(Effect.provide(Journal.layerMemory), Effect.scoped),
  check(4),
);

// I21. Plant: end them first to last, or by name alone.
it.effect.prop(
  "I21 a flow ends its own named steps last first, and no process that another one started",
  { drawn: goodNames, n: between(1, 5) },
  ({ drawn, n }) =>
    Effect.gen(function* () {
      const events: string[] = [];
      const step = Program.make("step", { args: Schema.Int }).pipe(
        Program.inputs(Process.Exit, (_, { args }) =>
          Effect.sync(() => {
            events.push("exit" + args);
          }),
        ),
      );
      const name = nameOf(drawn);
      const other = nameOf(drawn + "/service");
      const children = Array.from({ length: n }, (_, i) => ({
        name: nameOf(drawn + "/" + i),
        program: step,
        args: i,
      }));
      const flow = Program.make("flow").pipe(
        Program.inputs(Poke, function* () {
          yield* Process.startChildren(children);
          yield* ProcessLedger.endChildren([other, ...children.map((c) => c.name), other]);
          events.push("done");
        }),
      );
      yield* Effect.gen(function* () {
        const p = yield* Process;
        const service = ready(
          yield* p.startChild({ name: other, program: step, args: -1 }, { id: "other" }),
        );
        ready(yield* p.startChild({ name, program: flow, role: "flow" }, { id: "flow" }));
        yield* p.send(name, Poke.make({ label: "go" }), { id: "go" });
        yield* until(
          () => events.includes("done") || registryOf(p)?.lastExit(name) !== undefined,
          "flow answered",
        );
        expect(events).toEqual([...children.toReversed().map((c) => "exit" + c.args), "done"]);
        for (const child of children)
          expect(Option.isNone(yield* p.whereis(child.name))).toBe(true);
        expect(Option.getOrThrow(yield* p.whereis(other)).pid).toBe(service.pid);
      }).pipe(Effect.provide(Layer.merge(Process.layerMemory(), Journal.layerMemory)));
    }),
  depth,
);
