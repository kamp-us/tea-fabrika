import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { Arbitrary, Clock, Effect, Layer, Result, Schedule, Schema } from "effect";

import { admittingLedger } from "../InboxLedger.test-support.ts";
import { Journal, Process, Program, State, Tool } from "../index.ts";
import { JournalLedger } from "../ledger.ts";
import { settle } from "../Process.test-support.ts";
import { at, listen, services } from "../ProcessLedger.signals.test-support.ts";
import { RegisteredRunnerObject, startHosted, supervise } from "./index.ts";
import { draws, project, started } from "./Registered.test-support.ts";
import { between, check } from "./Runner.test-support.ts";

const cases = {
  ...draws,
  wait: between(2, 190),
  now: between(200, 99999),
  waits: Arbitrary.array(between(0, 230), { maxLength: 4 }),
};
type Draw = {
  [K in keyof typeof cases]: (typeof cases)[K] extends Arbitrary.Arbitrary<infer A> ? A : never;
};
const depth = check(4);
const Later = Tool.deferred("later", {
  parameters: Schema.Int,
  error: Schema.Int,
  execute: (n) => Effect.fail(n),
});
const object = Schema.decodeUnknownSync(Schema.JsonObject);
const world = Effect.fnUntraced(function* (
  draw: Draw,
  waits: number[] = [draw.wait],
  exhaustion: "end" | "hold" | "room" = "hold",
  outputs = true,
  supplied?: RemoteLedger["Service"],
  /** Run a declared program that answers once, and whose provider refuses it. */
  once = false,
) {
  const f = yield* project(draw, false, supplied);
  const calls: string[] = [];
  const control = { now: draw.now, die: true, refuse: false };
  const base = yield* Clock.Clock;
  const clock = Layer.succeed(Clock.Clock, {
    currentTimeMillis: Effect.sync(() => control.now),
    currentTimeMillisUnsafe: () => control.now,
    currentTimeNanos: base.currentTimeNanos,
    currentTimeNanosUnsafe: () => base.currentTimeNanosUnsafe(),
    monotonicTimeNanos: base.monotonicTimeNanos,
    monotonicTimeNanosUnsafe: () => base.monotonicTimeNanosUnsafe(),
    sleep: (duration) => base.sleep(duration),
  });
  const total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });
  const body = Program.make("service", { args: Schema.Struct({ seed: Schema.Int }) }).pipe(
    Program.inputs(Schema.Union([Schema.Int, Process.Timeout, Later.answer]), function* (msg) {
      const { id } = yield* Program.Step;
      calls.push(id);
      if (msg === -1) {
        yield* Process.startTimer(draw.wait);
        return;
      }
      if (msg === -2) {
        yield* Later(draw.n);
        return;
      }
      if (msg === 0) return yield* Process.finish;
      if (control.die || id === "next") return yield* Effect.die(new RangeError("crash"));
      if (control.refuse) return yield* Effect.fail("no");
      yield* total.update((n) => n + draw.n);
    }),
    Program.init(({ args }) => total.set(args.seed)),
  );
  const summed = body.pipe(
    Program.outputs(Schema.Int, function* () {
      return yield* total;
    }),
  );
  const asker = Program.make("service", {
    args: { seed: Schema.Int },
    outputs: { total: Schema.Int },
    startup: { actions: [] },
    needs: [],
    inputs: { go: Schema.Int.annotate({ actions: [] }) },
    events: { done: Schema.Int.annotate({ final: true }) },
  });
  const asking = Program.bind({
    declaration: asker,
    implementation: Program.implement(asker, {
      inputs: {
        go: () =>
          Effect.gen(function* () {
            calls.push((yield* Program.Step).id);
            if (control.die) return yield* Effect.die(new RangeError("crash"));
            yield* Program.ask(() =>
              Effect.succeed<{ _tag: "found" } | { _tag: "failed"; reason: "denied" }>({
                _tag: "failed",
                reason: "denied",
              }),
            );
          }),
      },
      outputs: () => Effect.map(total, (value) => ({ total: value })),
    }),
  });
  const plain = once ? (Result.getOrThrow(asking) as unknown as typeof summed) : summed;
  const policy = { waits, exhaustion };
  const program = outputs ? supervise(plain, policy) : supervise(body, policy);
  const spec = { ...f.spec, program };
  const ledger = () => ({ namespace: { getByName: () => f.boundary }, name: "project" });
  const build = (id: string, selected = program) => {
    const Runner = RegisteredRunnerObject({
      programs: [{ ...spec, program: selected }],
      ledger,
      place: f.place,
      services: () => clock,
      settings: { retry: "500 millis", recheck: "200 millis", conflicts: 2, batch: draw.batch },
    });
    return new Runner(f.storage(id).state, {});
  };
  const objects = new Map<string, ReturnType<typeof build>>();
  const runners = {
    getByName(id: string) {
      if (f.faults.dispatch) throw new Error("offline");
      const runner = objects.get(id) ?? build(id);
      objects.set(id, runner);
      return runner;
    },
  };
  const launch = (selected = program, request = spec.request) =>
    startHosted({ place: f.place, runners }, { ...spec, program: selected, request }).pipe(
      Effect.provideService(RemoteLedger, f.writer),
    );
  const wake = (id: string, cold = false) =>
    Effect.promise(async () => {
      if (cold) objects.delete(id);
      await runners.getByName(id).alarm();
    });
  const exits = f.facts.pipe(
    Effect.map((rows) => rows.filter((r) => r.type === "exited").map((r) => object(r.body))),
  );
  const crash = Effect.fnUntraced(function* () {
    const first = started(yield* launch());
    yield* f.mail(first.id, "step");
    yield* wake(first.id);
    return first;
  });
  return {
    ...f,
    control,
    calls,
    plain,
    program,
    spec,
    policy,
    build,
    runners,
    launch,
    wake,
    exits,
    crash,
  };
});

it.effect.prop(
  "A2 only a fixed, valid policy survives a pending start and eviction",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const waits = [...draw.waits];
      const w = yield* world(draw, waits);
      const opaque = Program.supervise(w.plain, { restart: Schedule.recurs(1) });
      // @ts-expect-error: erased caller
      expect((yield* Effect.flip(w.launch(opaque)))._tag).toBe("BadRow");
      // @ts-expect-error: erased installation
      expect(() => w.build(crypto.randomUUID(), opaque)).toThrow();
      expect(yield* w.facts).toEqual([]);
      for (const wait of [-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
        expect(() => supervise(w.plain, { ...w.policy, waits: [wait] })).toThrow();
      }
      const extra = { ...w.policy, extra: true };
      expect(() => supervise(w.plain, extra)).toThrow();
      waits.push(draw.wait);
      w.faults.dispatch = true;
      yield* Effect.flip(w.launch());
      const starting = object((yield* w.facts)[0]?.body);
      expect(starting["restart"]).toEqual({ ...w.policy, waits: draw.waits });
      w.faults.dispatch = false;
      const changed = supervise(w.plain, w.policy);
      expect((yield* Effect.flip(w.launch(changed)))._tag).toBe("BadRow");
      const { id } = started(yield* w.launch());
      yield* w.mail(id, "step");
      yield* Effect.promise(async () => w.build(id, changed).alarm());
      expect(w.calls).toEqual([]);
      yield* w.wake(id, true);
      expect(w.calls).toEqual(["step"]);
      const overflow = yield* world(draw, [Number.MAX_SAFE_INTEGER]);
      const first = yield* overflow.crash();
      expect(overflow.storage(first.id).alarm()).toBeNull();
      expect(yield* overflow.exits).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

for (const cold of [true, false]) {
  it.effect.prop(
    "A3 one saved decision and successor across cuts " + (cold ? "after eviction" : "in place"),
    cases,
    (draw) =>
      Effect.gen(function* () {
        for (const cut of [
          "before",
          "after",
          "marker",
          "conflict",
          "publish",
          "ready",
          "live",
          "log",
        ]) {
          const w = yield* world(draw);
          const { id, pid } = started(yield* w.launch());
          yield* w.mail(id, "step");
          if (cut === "before") w.faults.before = "exited";
          if (cut === "after") w.faults.after = "exited";
          if (cut === "marker") w.faults.before = "owed";
          if (cut === "conflict") w.faults.conflicts = 3;
          if (cut === "log") w.faults.before = "restart";
          yield* w.wake(id);
          const exit = object(w.row(id)["crash"]);
          const decision = object(exit["decision"]);
          const due = draw.now + draw.wait;
          expect(decision).toMatchObject({
            _tag: "restart",
            delivery: "step",
            restarts: 1,
            at: draw.now,
            due,
          });
          expect(decision["next"]).not.toBe(pid);
          expect(w.storage(id).alarm()).toBe(due);
          if (cut === "conflict") expect(w.faults.conflicts).toBe(1);
          Object.assign(w.faults, { offline: false, before: "", after: "" });
          w.control.now = due - 1;
          yield* w.wake(id, cold);
          expect(w.calls).toEqual(["step"]);
          expect(yield* w.exits).toEqual([exit]);
          expect(
            (yield* w.facts).filter((e) => e.type === "owed" && object(e.body)["pid"] === pid),
          ).toHaveLength(1);
          if (cut !== "log")
            expect((yield* w.read("supervisor/" + w.name)).map((e) => e.body)).toMatchObject([
              {
                pid,
                restarts: 1,
                wait: draw.wait,
                reason: { _tag: "defect", class: "RangeError" },
              },
            ]);
          w.control.die = false;
          w.control.now = due;
          if (cut === "publish") w.faults.before = "started";
          if (cut === "ready") w.faults.after = "started";
          w.storage(id).cut.live = cut === "live";
          yield* w.wake(id, cold);
          if (["publish", "ready", "live"].includes(cut)) expect(w.calls).toEqual(["step"]);
          Object.assign(w.faults, { offline: false, before: "", after: "" });
          w.storage(id).cut.live = false;
          yield* w.wake(id, cold);
          yield* w.wake(id, cold);
          expect(w.calls).toEqual(["step", "step"]);
          expect(w.row(id)).toMatchObject({ pid: decision["next"] });
          expect((yield* w.facts).filter((e) => e.type === "started")).toHaveLength(2);
          expect(yield* w.outputs).toEqual([
            { _tag: "shown", answers: ["step"], value: draw.n + draw.seed },
          ]);
          expect(started(yield* w.launch())).toEqual({ id, pid });
        }
      }).pipe(Effect.scoped),
    depth,
  );
}

it.effect.prop(
  "A4 only confirmation resets the count, even without outputs",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const refuse of [true, false]) {
        const w = yield* world(draw, [0, draw.wait, ...draw.waits], "hold", draw.order);
        const { id } = yield* w.crash();
        yield* w.wake(id, true);
        yield* w.mail(id, "next");
        yield* w.wake(id);
        expect(w.calls).toEqual(["step", "step"]);
        w.control.die = false;
        w.control.refuse = refuse;
        w.control.now += draw.wait;
        yield* w.wake(id, true);
        expect(w.calls).toEqual(["step", "step", "step", "next"]);
        expect((yield* w.exits).map((e) => e["decision"])).toMatchObject([
          { delivery: "step", restarts: 1, due: draw.now },
          { delivery: "step", restarts: 2, due: draw.now + draw.wait },
          { delivery: "next", restarts: 1, due: w.control.now },
        ]);
        expect((yield* w.outputs).map((o) => object(o)["_tag"])).toEqual(
          draw.order ? [refuse ? "refused" : "shown"] : [],
        );
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A5 a due alarm replays the unfinished timer or local answer before queued mail",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const dormant = yield* world(draw, []);
      const { id: parked } = started(yield* dormant.launch());
      yield* dormant.mail(parked, "arm", -1);
      yield* dormant.wake(parked);
      dormant.control.now += draw.wait;
      yield* dormant.wake(parked);
      yield* dormant.wake(parked, true);
      expect(dormant.storage(parked).alarm()).toBeNull();
      expect(dormant.calls).toHaveLength(2);
      for (const mode of [-1, -2]) {
        const wait = draw.order ? draw.wait : 200 + draw.wait;
        const w = yield* world(draw, [wait]);
        yield* w.writer.append(w.inbox, EntryId.make("old"), { type: "message", body: draw.n });
        const { id } = started(yield* w.launch());
        yield* w.mail(id, "arm", mode);
        yield* w.wake(id);
        if (mode === -1) {
          w.control.now += draw.wait;
          expect(w.storage(id).alarm()).toBe(w.control.now);
          yield* w.wake(id, true);
        }
        const failed = w.calls[1];
        expect(failed).toMatch(mode === -1 ? /^timer:/ : /^answer:/);
        expect(w.storage(id).alarm()).toBe(w.control.now + Math.min(200, wait));
        const due = w.control.now + wait;
        if (draw.order) {
          yield* w.mail(crypto.randomUUID(), "other");
          for (let i = 0; i < draw.batch; i++) yield* w.mail(id, "m" + i);
        }
        w.control.now = due - 1;
        yield* w.wake(id, true);
        expect(w.storage(id).alarm()).toBe(due);
        expect(w.calls).toEqual(["arm", failed]);
        w.control.die = false;
        w.control.now = due + (draw.order ? 0 : draw.n);
        yield* w.wake(id, true);
        if (draw.order) expect(w.storage(id).alarm()).toBe(w.control.now);
        yield* w.wake(id);
        expect(w.calls).toEqual([
          "arm",
          failed,
          failed,
          ...(draw.order ? Array.from({ length: draw.batch }, (_, i) => "m" + i) : []),
        ]);
        expect(w.row(id)["floor"]).toBe(1);
        expect(w.storage(id).alarm()).toBe(w.control.now + 200);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A6 a monitor reports each pid's decision and a child keeps its own policy",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, [0]);
      const { id, pid } = started(yield* w.launch());
      const watcher = yield* at(w.writer);
      const { caller, heard } = yield* listen(watcher, Process.Name.make("watch"));
      const monitor = (target: typeof pid) =>
        watcher.monitor({ name: w.name, pid: target }, { caller, id: target });
      const first = yield* monitor(pid);
      const parent = { id, pid, process: w.name };
      const childPolicy = { ...w.policy, waits: [draw.wait] };
      const child = Effect.fnUntraced(function* (owner: typeof parent, issuer: string) {
        const childId = Process.Id.make(crypto.randomUUID());
        const process = Process.Name.make(w.name + "/" + childId);
        const request = JSON.stringify([issuer, "child"]);
        const stream = "processes/" + process;
        const body = {
          ...object((yield* w.facts)[0]?.body),
          _tag: "starting",
          parent: owner,
          id: childId,
          process,
          request,
          journal: process + "#" + childId,
          restart: childPolicy,
        };
        yield* w.writer.append(stream, EntryId.make("starting:" + childId), {
          type: "starting",
          body,
        });
        const build = () => w.build(childId, supervise(w.plain, childPolicy));
        const start = Effect.tryPromise(() =>
          build().start({ _tag: "registered", id: childId, process, request }),
        );
        return {
          childId,
          process,
          start,
          wake: Effect.promise(async () => build().alarm()),
          facts: w.read(stream),
        };
      });
      for (const invalid of [
        yield* child({ ...parent, id: Process.Id.make(crypto.randomUUID()) }, id),
        yield* child({ ...parent, pid: Process.Pid.make("stale") }, id),
        yield* child({ ...parent, process: Process.Name.make("missing") }, id),
        yield* child(parent, "app"),
      ]) {
        yield* Effect.flip(invalid.start);
        expect(yield* invalid.facts).toHaveLength(1);
      }
      const c = yield* child(parent, id);
      yield* c.start;
      yield* w.mail(id, "root");
      yield* w.wake(id);
      w.storage(id).cut.live = true;
      yield* w.wake(id, true);
      w.storage(id).cut.live = false;
      const next = Schema.decodeUnknownSync(Process.Pid)(w.row(id)["pid"]);
      const second = yield* monitor(next);
      yield* w.wake(id);
      yield* w.wake(id, true);
      expect(w.storage(id).alarm()).toBeNull();
      yield* w.mail(c.childId, "child", draw.n, c.process);
      yield* c.wake;
      expect(w.storage(c.childId).alarm()).toBe(draw.now + draw.wait);
      w.control.now += draw.wait;
      w.control.die = false;
      yield* c.wake;
      expect(w.calls.slice(-2)).toEqual(["child", "child"]);
      expect(
        (yield* c.facts).filter((e) => e.type === "started").map((e) => object(e.body)["parent"]),
      ).toEqual([parent, parent]);
      yield* settle();
      const reason = { _tag: "defect", class: "RangeError" };
      expect(heard).toEqual([
        { _tag: "down", ref: first, process: w.name, pid, reason, owed: true },
        { _tag: "down", ref: second, process: w.name, pid: next, reason, owed: false },
      ]);
      expect((yield* w.read("inbox/" + caller.name)).map((e) => e.id)).toEqual([
        "down:" + first,
        "down:" + second,
      ]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "A7 only one exact grant can cross exhaustion and a final stop wins",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const exhaustion of ["hold", "room", "end"] as const) {
        const w = yield* world(draw, [0], exhaustion);
        const { id, pid } = yield* w.crash();
        yield* w.wake(id, true);
        const failed = object((yield* w.exits)[1]);
        expect(failed).toMatchObject({ decision: { _tag: "stop", delivery: "step", restarts: 1 } });
        expect(w.storage(id).alarm()).toBeNull();
        const held = exhaustion !== "end";
        expect(w.storage(id).rows.size).toBe(Number(held));
        expect((yield* w.facts).filter((e) => e.type === "released")).toHaveLength(Number(!held));
        const last = Schema.decodeUnknownSync(Process.Pid)(failed["pid"]);
        const approval = { id, request: "manual" + draw.n, next: crypto.randomUUID() };
        const grant = { _tag: "owed", pid: last, approval };
        yield* w.fact({ _tag: "owed", pid: last });
        for (const invalid of [
          { ...grant, pid },
          { ...grant, approval: { ...approval, id: crypto.randomUUID() } },
          { ...grant, approval: { ...approval, next: pid } },
        ])
          yield* w.fact(invalid);
        yield* w.wake(id, true);
        expect(w.calls).toEqual(["step", "step"]);
        yield* w.fact(grant);
        w.control.die = draw.order;
        yield* w.wake(id, true);
        yield* w.fact(grant);
        yield* w.wake(id);
        if (exhaustion === "hold") {
          expect(w.row(id)["pid"]).toBe(approval.next);
          expect(w.calls).toEqual(["step", "step", "step"]);
          if (draw.order)
            expect((yield* w.exits).at(-1)).toMatchObject({
              pid: approval.next,
              decision: { _tag: "stop", restarts: 1 },
            });
          else expect(yield* w.outputs).toHaveLength(1);
        } else expect(w.calls).toHaveLength(2);
      }
      const ordinary = yield* world(draw);
      const ended = started(yield* ordinary.launch());
      yield* ordinary.mail(ended.id, "finish", 0);
      yield* ordinary.wake(ended.id);
      const fresh = started(yield* ordinary.launch(ordinary.program, "fresh"));
      expect(fresh.id).not.toBe(ended.id);
      yield* ordinary.fact({ _tag: "owed", pid: ended.pid });
      yield* ordinary.wake(ended.id, true);
      expect(ordinary.calls).toEqual(["finish"]);
      expect((yield* ordinary.facts).filter((e) => e.type === "released")).toHaveLength(1);
      for (const stop of ["ended", "closing", "race"]) {
        const w = yield* world(draw);
        const { id, pid } = yield* w.crash();
        if (stop === "race") w.faults.close = true;
        else if (stop === "closing") yield* w.fact({ _tag: "closing", id, process: w.name });
        else yield* w.fact({ _tag: "ended", pid });
        yield* w.fact({ _tag: "owed", pid });
        if (stop === "ended") {
          const observer = yield* at(w.writer);
          const refusal = yield* Effect.flip(observer.send(w.name, draw.n, { id: "late" }));
          expect(refusal._tag).toBe("NoProcess");
        }
        w.control.now += draw.wait;
        yield* w.wake(id, true);
        yield* w.wake(id);
        expect(w.calls).toEqual(["step"]);
        expect((yield* w.facts).filter((e) => e.type === "started")).toHaveLength(1);
        expect(w.storage(id).alarm()).toBeNull();
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A8 bad data parks, a transient outage retries, and a takeover spends nothing",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const bad of [
        "processes",
        "journal",
        "exited",
        "started",
        "shown",
        "refusal",
        "first",
        "last",
        "offline",
        "takeover",
      ]) {
        const w = yield* world(draw);
        const { id } = started(yield* w.launch());
        yield* w.mail(id, "step");
        if (bad === "started") {
          yield* w.wake(id);
          w.control.now += draw.wait;
        }
        if (bad === "first" || bad === "last") w.storage(id).cut.badList = bad === "first" ? 1 : 2;
        if (bad === "shown" || bad === "refusal") w.control.die = false;
        if (bad === "takeover") {
          const journal = yield* Journal.pipe(
            Effect.provide(JournalLedger.layer()),
            Effect.provideService(RemoteLedger, w.writer),
          );
          yield* journal.open(w.name + "#" + id);
        }
        w.faults.bad = bad;
        w.faults.offline = bad === "offline";
        yield* w.wake(id);
        if (bad === "offline") {
          expect(w.storage(id).alarm()).toBe(draw.now + 200);
          w.faults.offline = false;
          expect(w.calls).toEqual([]);
          yield* w.wake(id, true);
          expect((yield* w.exits)[0]).toMatchObject({ decision: { restarts: 1 } });
        } else {
          expect(w.storage(id).alarm(), bad).toBeNull();
          if (bad === "takeover")
            expect((yield* w.facts).filter((e) => e.type === "taken_over")).toHaveLength(1);
          if (bad !== "started" && bad !== "last") expect(yield* w.exits).toEqual([]);
        }
      }
      const stale = yield* world(draw);
      const old = yield* stale.crash();
      const taken = yield* Journal.pipe(
        Effect.provide(JournalLedger.layer()),
        Effect.provideService(RemoteLedger, stale.writer),
      );
      yield* taken.open(stale.name + "#" + old.id);
      stale.control.now += draw.wait;
      yield* stale.wake(old.id, true);
      expect((yield* stale.facts).filter((e) => e.type === "started")).toHaveLength(1);
      expect(stale.calls).toEqual(["step"]);
      expect(stale.storage(old.id).alarm()).toBeNull();
      const cut = yield* world(draw);
      const first = started(yield* cut.launch());
      yield* cut.mail(first.id, "interrupted");
      cut.storage(first.id).cut.crash = true;
      yield* cut.wake(first.id);
      expect(cut.storage(first.id).alarm()).toBe(draw.now + 200);
      expect(yield* cut.exits).toEqual([]);
      cut.storage(first.id).cut.crash = false;
      cut.control.die = false;
      yield* cut.wake(first.id, true);
      expect(cut.calls).toEqual(["interrupted", "interrupted"]);
      expect(cut.row(first.id)["pid"]).toBe(first.pid);
      const interrupted = yield* world(draw);
      interrupted.faults.before = "exited";
      const staged = yield* interrupted.crash();
      const proposal = interrupted.row(staged.id);
      const saved = object(proposal["crash"]);
      interrupted.faults.before = "";
      const pending = object(saved["decision"]);
      for (const patch of [
        { delivery: "different" },
        { restarts: 0 },
        { next: staged.pid },
        { due: draw.now },
      ]) {
        interrupted.storage(staged.id).state.storage.kv.put("hosted/" + interrupted.name, {
          ...proposal,
          crash: { ...saved, decision: { ...pending, ...patch } },
        });
        yield* interrupted.wake(staged.id, true);
        expect(yield* interrupted.exits).toEqual([]);
        expect(interrupted.storage(staged.id).alarm()).toBeNull();
      }
      const w = yield* world(draw);
      const { id, pid } = yield* w.crash();
      const row = w.row(id);
      const registration = object(row["registration"]);
      const request = Schema.decodeUnknownSync(Schema.String)(registration["request"]);
      w.storage(id).state.storage.kv.put("hosted/" + w.name, { broken: true });
      yield* Effect.flip(
        Effect.tryPromise(() =>
          w.runners.getByName(id).start({ _tag: "registered", id, process: w.name, request }),
        ),
      );
      expect(w.storage(id).alarm()).toBeNull();
      const crash = object(row["crash"]);
      const decision = object(crash["decision"]);
      w.control.now += draw.wait;
      for (const patch of [
        { next: pid },
        { next: "other" },
        { due: draw.now },
        { delivery: "wrong" },
        { restarts: 0 },
        { extra: 0 },
      ]) {
        const changed = { ...row, crash: { ...crash, decision: { ...decision, ...patch } } };
        w.storage(id).state.storage.kv.put("hosted/" + w.name, changed);
        yield* w.wake(id, true);
        expect(w.storage(id).alarm()).toBeNull();
        expect(w.row(id)).toEqual(changed);
        expect(w.calls).toEqual(["step"]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A9 a replayed timer or local answer keeps its exact outcome across an uncertain output append",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const mode of [-1, -2])
        for (const refuse of [false, true])
          for (const cut of ["pending", "before", "after"] as const) {
            const w = yield* world(draw);
            const { id } = started(yield* w.launch());
            yield* w.mail(id, "arm", mode);
            yield* w.wake(id);
            if (mode === -1) {
              w.control.now += draw.wait;
              yield* w.wake(id);
            }
            const interrupted = w.calls[1];
            expect(interrupted).toMatch(mode === -1 ? /^timer:/ : /^answer:/);
            w.control.now += draw.wait;
            w.control.die = false;
            w.control.refuse = refuse;
            if (cut === "pending") w.storage(id).cut.pending = true;
            else w.faults[cut] = refuse ? "refused" : "shown";
            yield* w.wake(id, draw.order);
            if (cut === "pending") {
              w.storage(id).cut.pending = false;
              expect(w.row(id)["pending"]).toBeUndefined();
              expect(yield* w.outputs).toHaveLength(1);
            } else w.faults[cut] = "";
            w.faults.offline = false;
            yield* w.wake(id, true);
            yield* w.wake(id);
            expect(w.calls).toEqual(["arm", interrupted, interrupted]);
            expect((yield* w.outputs).slice(1)).toEqual([
              refuse
                ? { _tag: "refused", answers: interrupted, error: "string" }
                : { _tag: "shown", answers: [interrupted], value: draw.seed + draw.n },
            ]);
          }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read the last values for it, and the page reads an answer from a program that was refused.
it.effect.prop(
  "A15 a step that died, ran again and was refused is told as refused, though the life stops before that is written",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of ["pending", "before", "after"] as const) {
        const w = yield* world(draw, [draw.wait], "hold", true, undefined, true);
        const { id } = started(yield* w.launch());
        yield* w.mail(id, "go", { _tag: "go", data: 1 } as never);
        yield* w.wake(id);
        expect(yield* w.outputs).toEqual([]);
        w.control.now += draw.wait;
        w.control.die = false;
        if (cut === "pending") w.storage(id).cut.pending = true;
        else w.faults[cut] = "refused";
        yield* w.wake(id, draw.order);
        if (cut === "pending") w.storage(id).cut.pending = false;
        else w.faults[cut] = "";
        w.faults.offline = false;
        yield* w.wake(id, true);
        yield* w.wake(id);
        expect(w.calls).toEqual(["go", "go"]);
        expect(yield* w.outputs).toEqual([{ _tag: "refused", answers: "go", error: "Refused" }]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A10 a temporary KV outage on either read keeps the earlier timer alarm",
  cases,
  (draw) =>
    Effect.gen(function* () {
      for (const cut of [1, 2, 3]) {
        const w = yield* world(draw);
        const { id } = started(yield* w.launch());
        yield* w.mail(id, "arm", -1);
        yield* w.wake(id);
        expect(w.storage(id).alarm()).toBe(draw.now + draw.wait);
        if (cut === 3) w.storage(id).cut.outage = true;
        else w.storage(id).cut.temporaryList = cut;
        yield* w.wake(id, true);
        w.storage(id).cut.outage = false;
        expect(w.storage(id).alarm()).toBe(draw.now + draw.wait);
        w.control.now += draw.wait;
        w.control.die = false;
        yield* w.wake(id, true);
        expect(w.calls).toEqual(["arm", expect.stringMatching(/^timer:/)]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A11 mail sent after the grant arrives after the interrupted step",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, [], "hold", true, yield* admittingLedger);
      const { id, pid } = yield* w.crash();
      yield* w.fact({
        _tag: "owed",
        pid,
        approval: { id, request: "approved", next: crypto.randomUUID() },
      });
      const observer = yield* at(w.writer);
      const outcome = yield* Effect.result(observer.send(w.name, draw.n, { id: "grantmail" }));
      expect(outcome._tag).toBe("Success");
      w.control.die = false;
      yield* w.wake(id, true);
      yield* w.wake(id);
      expect(w.calls).toEqual(["step", "step", "grantmail"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A12 a grant spends each request and pid once in separate namespaces",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, []);
      const { id, pid } = yield* w.crash();
      const next = crypto.randomUUID();
      const future = crypto.randomUUID();
      const grant = (failed: string, request: string, successor: string) =>
        w.fact({ _tag: "owed", pid: failed, approval: { id, request, next: successor } });
      yield* grant(pid, pid, next);
      yield* w.wake(id, true);
      expect(w.row(id)["pid"]).toBe(next);
      yield* grant(next, pid, crypto.randomUUID());
      yield* grant(next, "new", pid);
      yield* w.wake(id, draw.order);
      expect(w.calls).toEqual(["step", "step"]);
      const third = crypto.randomUUID();
      yield* grant(next, future, third);
      yield* w.wake(id, true);
      expect(w.row(id)["pid"]).toBe(third);
      yield* grant(third, "last", future);
      w.control.die = false;
      yield* w.wake(id, true);
      expect(w.row(id)["pid"]).toBe(future);
      expect(w.calls).toEqual(["step", "step", "step", "step"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "A13 an outage lasting a whole wake keeps the earlier restart deadline",
  cases,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw);
      const { id } = yield* w.crash();
      const due = draw.now + draw.wait;
      expect(w.storage(id).alarm()).toBe(due);
      w.storage(id).cut.outage = true;
      yield* w.wake(id, draw.order);
      expect(w.storage(id).alarm()).toBe(due);
      w.storage(id).cut.outage = false;
      w.control.now = due;
      w.control.die = false;
      yield* w.wake(id, true);
      yield* w.wake(id);
      expect(w.calls).toEqual(["step", "step"]);
    }).pipe(Effect.scoped),
  depth,
);
