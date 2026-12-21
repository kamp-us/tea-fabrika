import { expect, it } from "@effect/vitest";
import { EntryId, RemoteLedger } from "@kalfa/ledger";
import { Deferred, Effect, Exit, Fiber, Layer, Option, Stream } from "effect";
import { TestClock } from "effect/testing";

import { admittingLedger, check, inboxOf } from "./InboxLedger.test-support.ts";
import { Process, Program } from "./index.ts";
import { standIn } from "./JournalLedger.test-support.ts";
import {
  between,
  goodNames,
  makeLab,
  open,
  pick,
  Poke,
  settle,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { on, recover } from "./ProcessLedger.recover.test-support.ts";
import {
  at,
  hosted,
  listen,
  listener,
  live,
  names,
  plain,
  ready,
  say,
  services,
  signals,
  waitFor,
} from "./ProcessLedger.signals.test-support.ts";
import { entriesOf } from "./ProcessLedger.test-support.ts";
import { gatedPolicy } from "./Send.test-support.ts";

const depth = check(12);
const down = (ref: string, process: string, pid?: string) => ({
  _tag: "down",
  ref,
  process,
  ...(pid === undefined ? {} : { pid }),
  reason: { _tag: pid === undefined ? "noproc" : "shutdown" },
});

it.effect.prop(
  "S1 a monitor keeps its first ref and binds only a live exact observation",
  { base: goodNames, length: between(256, 580), reverse: pick([true, false]) },
  ({ base, length, reverse }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const a = yield* at(ledger, reverse ? "b" : "a");
      const b = yield* at(ledger, reverse ? "a" : "b");
      const { heard, caller } = yield* listen(a, watch);
      const absent = yield* a.monitor(target, { caller, id: "absent" });
      const { pid } = ready(
        yield* b.startChild({ name: target, program: plain }, { id: "target" }),
      );
      const stale = yield* a.monitor({ name: target, pid: caller.pid }, { caller, id: "stale" });
      const operation = { caller, id: "a:/" + "x".repeat(length) };
      const call = a.monitor({ name: target, pid }, operation);
      const [ref, other] = yield* Effect.all([call, call], { concurrency: "unbounded" });
      expect(ref).toBe(other);
      expect(new Set([ref, absent, stale]).size).toBe(3);
      yield* b.terminateChild(target, { id: "end" });
      ready(yield* b.startChild({ name: target, program: plain }, { id: "replacement" }));
      expect(yield* a.monitor(watch, operation)).toBe(ref);
      yield* b.terminateChild(target, { id: "end-again" });
      yield* settle();
      expect(heard).toEqual([down(absent, target), down(stale, target), down(ref, target, pid)]);
      expect((yield* entriesOf(ledger, signals)).map((e) => e.type)).toEqual([
        "monitor",
        "monitor",
        "monitor",
      ]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S1 competing proposals and a lost reply return the saved ref",
  { base: goodNames, n: between(1, 500) },
  ({ base, n }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const held = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const slow = standIn(
        ledger,
        { _tag: "Fails", kind: "append", at: 1, failure: "Unreachable", kept: true },
        { at: 0, held, release },
      );
      const a = yield* at(
        RemoteLedger.of({
          ...ledger,
          append: (...args) =>
            args[0] === signals ? slow.service.append(...args) : ledger.append(...args),
        }),
      );
      const { caller } = yield* listen(a, watch);
      const opts = { caller, id: "-".repeat(n) };
      const first = yield* Effect.forkChild(a.monitor(watch, opts));
      yield* settle();
      expect(yield* Deferred.isDone(held)).toBe(true);
      const winner = yield* a.monitor(target, opts);
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(first)).toBe(winner);
      expect((yield* entriesOf(ledger, signals)).map((e) => e.body)).toEqual([
        { _tag: "monitor", target, ref: winner },
      ]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S1 only the live part of a registration accepts monitors and links",
  { base: goodNames },
  ({ base }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const a = yield* at(ledger);
      const { caller, heard } = yield* listen(a, watch);
      const id = "11111111-1111-4111-8111-111111111111";
      const start = {
        process: target,
        id,
        place: "there",
        program: "old",
        journal: target + "#" + id,
      };
      const pid = Process.Pid.make("other");
      const facts = [
        { _tag: "starting", ...start, shutdown: 1, request: JSON.stringify(["app", base]) },
        { _tag: "started", ...start, pid },
        { _tag: "exited", pid, reason: { _tag: "defect", class: "Error" }, down: true },
        { _tag: "owed", pid },
        { _tag: "ended", pid },
        { _tag: "closing", id, process: target },
        { _tag: "released", id, process: target },
      ];
      const expected: unknown[] = [];
      for (const fact of facts) {
        yield* ledger.append("processes/" + target, EntryId.make(fact._tag), {
          type: fact._tag,
          body: fact,
        });
        if (fact._tag === "started") continue;
        const ref = yield* a.monitor(target, { caller, id: fact._tag });
        expect(yield* a.link(target, caller)).toEqual({ _tag: "noproc" });
        expected.push(down(ref, target));
      }
      yield* hosted(ledger, target, "replacement");
      yield* settle();
      expect(heard).toEqual(expected);
      expect((yield* inboxOf(ledger, watch)).map((e) => e.body)).toEqual(expected);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S2 sends precede every Down in creation order even after release and reuse",
  {
    base: goodNames,
    n: between(0, 4),
    count: between(2, 5),
    local: pick([true, false]),
    block: pick([true, false]),
  },
  ({ base, n, count, local, block }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const gate = yield* Deferred.make<void>();
      const a = yield* at(
        RemoteLedger.of({
          ...ledger,
          wait: (stream, after) => {
            const wait = ledger.wait(stream, after);
            return stream === signals ? Effect.andThen(Deferred.await(gate), wait) : wait;
          },
        }),
      );
      const b = local ? a : yield* at(ledger, "b");
      const w = yield* listen(a, watch);
      const t = yield* listen(b, target, "target");
      const { pid } = t.caller;
      const before = [];
      if (block) {
        yield* say(b, watch, "hold");
        yield* until(() => w.heard.length === 1, "watcher held");
        before.push(Poke.make({ label: "hold" }));
      }
      const after = [];
      for (let i = 0; i < count; i++) {
        const ref = yield* a.monitor(i % 2 ? { name: target, pid } : target, {
          caller: w.caller,
          id: "r" + i,
        });
        after.push(down(ref, target, pid));
      }
      for (let i = 0; i < n; i++) {
        const message = Poke.make({ label: "m" + i });
        yield* b.send(watch, message, { caller: t.caller, id: "s" + i });
        before.push(message);
      }
      yield* b.terminateChild(target, { id: "end" });
      ready(yield* b.startChild({ name: target, program: plain }, { id: "again" }));
      yield* Deferred.succeed(gate, undefined);
      yield* Deferred.succeed(w.gate, undefined);
      yield* settle();
      expect(w.heard).toEqual([...before, ...after]);
      expect((yield* inboxOf(ledger, watch)).map((e) => e.body)).toEqual([...before, ...after]);
      expect(t.heard).toEqual([{ _tag: "exit", reason: { _tag: "shutdown" } }]);
      expect(yield* inboxOf(ledger, target)).toEqual([]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S3 ownership, cancellation, and exact caller and input checks",
  { base: goodNames },
  ({ base }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target, peer } = names(base);
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const w = yield* listen(a, watch);
      const other = yield* listen(a, peer, "other");
      const { pid } = ready(
        yield* b.startChild({ name: target, program: plain }, { id: "target" }),
      );
      for (const caller of [
        { name: peer, pid: w.caller.pid },
        { name: watch, pid },
      ]) {
        expect(Exit.isFailure(yield* Effect.exit(a.monitor(target, { caller, id: "bad" })))).toBe(
          true,
        );
        expect(Exit.isFailure(yield* Effect.exit(a.link(target, caller)))).toBe(true);
        expect(Exit.isFailure(yield* Effect.exit(a.unlink(pid, caller)))).toBe(true);
      }
      expect(
        Exit.isFailure(
          yield* Effect.exit(b.monitor(watch, { caller: { name: target, pid }, id: "bad" })),
        ),
      ).toBe(true);
      const first = yield* a.monitor(target, { caller: w.caller, id: "first" });
      const second = yield* a.monitor(target, { caller: other.caller, id: "first" });
      expect(first).not.toBe(second);
      expect(Exit.isFailure(yield* Effect.exit(a.demonitor(first, other)))).toBe(true);
      yield* a.demonitor(Process.Ref.make("missing"), other);
      yield* a.demonitor(second, other);
      yield* a.demonitor(second, w);
      yield* b.terminateChild(target, { id: "end" });
      yield* a.demonitor(first, other);
      yield* a.demonitor(first, w);
      yield* settle();
      expect(w.heard).toEqual([down(first, target, pid)]);
      expect(other.heard).toEqual([]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S3 a watch survives its own restart, a link does not, and neither passes to a fresh registration",
  { base: goodNames, wait: between(1, 100) },
  ({ base, wait }) => {
    const lab = makeLab();
    return Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const heard: unknown[] = [];
      const program = Program.supervise(listener(heard), { restart: gatedPolicy("yes", wait) });
      const w = ready(yield* a.startChild({ name: watch, program }, { id: "w" }));
      const caller = { name: watch, pid: w.pid };
      const { pid } = ready(yield* b.startChild({ name: target, program: plain }, { id: "t" }));
      const ref = yield* a.monitor(target, { caller, id: "request" });
      expect(yield* a.link(target, caller)).toEqual({ _tag: "linked", pid });
      yield* say(a, watch, "die");
      yield* waitFor(ledger, watch, "exited");
      yield* b.terminateChild(target, { id: "end" });
      yield* open(lab.bench, "policy");
      yield* waitFor(ledger, watch, "owed");
      yield* TestClock.adjust(wait);
      yield* untilEffect(a.whereis(watch), Option.isSome, "watcher restarted");
      const next = yield* live(a, watch);
      expect(next.pid).not.toBe(w.pid);
      expect(
        yield* a.monitor(target, { caller: { name: watch, pid: next.pid }, id: "request" }),
      ).toBe(ref);
      yield* settle();
      expect(heard.slice(2)).toEqual([down(ref, target, pid)]);
      yield* a.terminateChild(watch, { id: "stop" });
      const fresh = yield* listen(a, watch, "fresh");
      const other = yield* a.monitor(target, { caller: fresh.caller, id: "request" });
      expect(other).not.toBe(ref);
      yield* settle();
      expect(fresh.heard).toEqual([down(other, target)]);
    }).pipe(Effect.provide(Layer.merge(services, lab.layer)), Effect.scoped);
  },
  depth,
);

it.effect.prop(
  "S3 admission checks the recipient inside a delayed append",
  { base: goodNames },
  ({ base }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const held = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const a = yield* at(
        RemoteLedger.of({
          ...ledger,
          append: (stream, id, entry, options) => {
            const save = ledger.append(stream, id, entry, options);
            return entry.type.startsWith("down:")
              ? Deferred.succeed(held, undefined).pipe(
                  Effect.andThen(Deferred.await(release)),
                  Effect.andThen(save),
                )
              : save;
          },
        }),
      );
      const w = yield* listen(a, watch);
      const ref = yield* a.monitor(target, { caller: w.caller, id: "missing" });
      yield* settle();
      expect(yield* Deferred.isDone(held)).toBe(true);
      yield* a.terminateChild(watch, { id: "stop" });
      const fresh = yield* listen(a, watch, "fresh");
      yield* Deferred.succeed(release, undefined);
      const body = down(ref, target);
      for (const type of ["down:" + w.registration, "exit:" + w.caller.pid]) {
        expect(
          Exit.isFailure(
            yield* Effect.exit(ledger.append("inbox/" + watch, EntryId.make(type), { type, body })),
          ),
        ).toBe(true);
      }
      yield* settle();
      expect(fresh.heard).toEqual([]);
      expect(yield* inboxOf(ledger, watch)).toEqual([]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S3 a recovered registration keeps its watches and cursor without inheriting links",
  { base: goodNames, n: between(1, 3) },
  ({ base, n }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const heard: unknown[] = [];
      const program = listener(heard);
      const first = yield* on(
        ledger,
        Effect.gen(function* () {
          const a = yield* recover(program, plain);
          const w = ready(yield* a.startChild({ name: watch, program }, { id: "watch" }));
          const caller = { name: watch, pid: w.pid };
          const t = ready(
            yield* a.startChild({ name: target, program: plain }, { id: "target", caller }),
          );
          for (let i = 0; i < n; i++) yield* say(a, watch, "poke" + i);
          yield* until(() => heard.length === n, "all earlier messages");
          const ref = yield* a.monitor(target, { caller, id: "watch" });
          yield* a.link(target, caller);
          yield* settle();
          return { ref, t };
        }),
      );
      yield* on(
        ledger,
        Effect.gen(function* () {
          const a = yield* recover(program, plain);
          const { pid } = yield* live(a, watch);
          const caller = { name: watch, pid };
          expect(yield* a.monitor(target, { caller, id: "watch" })).toBe(first.ref);
          const next = yield* live(a, target);
          expect(next.pid).not.toBe(first.t.pid);
          yield* a.exit(next.pid, "shutdown", { id: "end" });
          yield* settle();
          expect(heard).toEqual(
            Array.from({ length: n }, (_, i) => Poke.make({ label: "poke" + i })),
          );
          expect((yield* entriesOf(ledger, signals)).map((e) => e.type)).toEqual([
            "monitor",
            "link",
            "exit",
          ]);
          expect(Option.isNone(yield* a.whereis(target))).toBe(true);
        }),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S1 a supervised defect fires before the policy answers and no child link is implicit",
  { base: goodNames, wait: between(1, 50) },
  ({ base, wait }) => {
    const lab = makeLab();
    return Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { target, watch } = names(base);
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const w = yield* listen(a, watch);
      const parent = yield* listen(b, Process.Name.make(base + "/parent"), "parent");
      const program = Program.supervise(listener([]), { restart: gatedPolicy("yes", wait) });
      const { pid } = ready(
        yield* b.startChild({ name: target, program }, { id: "child", caller: parent.caller }),
      );
      const ref = yield* a.monitor(target, { id: "watch", caller: w.caller });
      yield* say(a, target, "die");
      yield* waitFor(ledger, target, "exited");
      yield* settle();
      const expected = [
        { _tag: "down", ref, process: target, pid, reason: { _tag: "defect", class: "Error" } },
      ];
      expect(w.heard).toEqual(expected);
      yield* open(lab.bench, "policy");
      yield* waitFor(ledger, target, "owed");
      yield* TestClock.adjust(wait);
      const next = yield* live(a, target);
      expect(next.pid).not.toBe(pid);
      yield* a.exit(next.pid, "kill", { id: "stop" });
      yield* settle();
      expect(w.heard).toEqual(expected);
      expect(parent.heard).toEqual([]);
    }).pipe(Effect.provide(Layer.merge(services, lab.layer)), Effect.scoped);
  },
  depth,
);

it.effect.prop(
  "S2 deaths on different streams during a scan still arrive in ledger order",
  { base: goodNames },
  ({ base }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target, peer } = names(base);
      const held = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let armed = false;
      const a = yield* at(
        RemoteLedger.of({
          ...ledger,
          read: (stream, after, options) => {
            const read = ledger.read(stream, after, options);
            if (!armed || stream !== "processes/" + peer) return read;
            armed = false;
            return Stream.unwrap(
              Deferred.succeed(held, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.as(read),
              ),
            );
          },
        }),
      );
      const b = yield* at(ledger, "b");
      const w = yield* listen(a, watch);
      const start = (name: typeof target) =>
        b.startChild({ name, program: plain }, { id: name }).pipe(Effect.map(ready));
      const t = yield* start(target);
      const p = yield* start(peer);
      const monitor = (name: typeof target) => a.monitor(name, { id: name, caller: w.caller });
      const first = yield* monitor(target);
      yield* settle();
      armed = true;
      const second = yield* monitor(peer);
      yield* settle();
      expect(yield* Deferred.isDone(held)).toBe(true);
      yield* b.terminateChild(target, { id: "first" });
      yield* b.terminateChild(peer, { id: "second" });
      yield* Deferred.succeed(release, undefined);
      yield* settle();
      expect(w.heard).toEqual([down(first, target, t.pid), down(second, peer, p.pid)]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);
