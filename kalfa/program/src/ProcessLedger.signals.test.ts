import { expect, it } from "@effect/vitest";
import { AdmissionRefused, EntryId, RemoteLedger } from "@kalfa/ledger";
import {
  Cause,
  Deferred,
  Effect,
  ErrorReporter,
  Exit,
  Layer,
  Option,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { admittingLedger, check, failureOf, inboxOf } from "./InboxLedger.test-support.ts";
import { Journal, Process, Program } from "./index.ts";
import { JournalLedger } from "./ledger.ts";
import { guard } from "./Monitor.test-support.ts";
import { between, goodNames, pick, Poke, policyOf, settle, until } from "./Process.test-support.ts";
import {
  at,
  ends,
  hosted,
  listen,
  listener,
  live,
  names,
  plain,
  ready,
  rows,
  say,
  services,
  signals,
  stamp,
  waitFor,
} from "./ProcessLedger.signals.test-support.ts";
import { entriesOf } from "./ProcessLedger.test-support.ts";

const depth = check(12);
const exit = (reason: string, pid?: string) => ({
  _tag: "exit",
  ...(pid === undefined ? {} : { pid }),
  reason: { _tag: reason },
});
const reporting = (heard: Cause.Cause<unknown>[]) =>
  Layer.merge(
    services,
    ErrorReporter.layer([
      ErrorReporter.make(({ cause }) => {
        heard.push(cause);
      }),
    ]),
  );

it.effect.prop(
  "S4 a symmetric link can be canceled from either side and relinked once",
  {
    base: goodNames,
    reverse: pick([true, false]),
    relink: pick([true, false]),
    local: pick([true, false]),
  },
  ({ base, reverse, relink, local }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const a = yield* at(ledger);
      const b = local ? a : yield* at(ledger, "b");
      const { watch, target } = names(base);
      const w = yield* listen(a, watch);
      const t = yield* listen(b, target, "target");
      expect(yield* a.link(watch, w.caller)).toEqual({ _tag: "linked", pid: w.caller.pid });
      expect(yield* a.link(target, w.caller)).toEqual({ _tag: "linked", pid: t.caller.pid });
      yield* b.link(watch, t.caller);
      if (reverse) yield* b.unlink(w.caller.pid, t.caller);
      else yield* a.unlink(t.caller.pid, w.caller);
      if (relink) {
        yield* b.link(watch, t.caller);
        yield* b.link(watch, t.caller);
      }
      yield* a.exit(t.caller.pid, "kill", { id: "kill" });
      yield* settle();
      expect(yield* ends(ledger, target)).toEqual([
        { _tag: "exited", pid: t.caller.pid, reason: { _tag: "killed" } },
      ]);
      expect(w.heard).toEqual(relink ? [exit("killed", t.caller.pid)] : []);
      expect((yield* live(a, watch)).pid).toBe(w.caller.pid);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S4 an unlink saved during a peer read wins over the next death",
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
          read: (stream, after, options) => {
            const read = ledger.read(stream, after, options);
            return stream === "processes/" + target
              ? Stream.unwrap(
                  Deferred.succeed(held, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.as(read),
                  ),
                )
              : read;
          },
        }),
      );
      const b = yield* at(ledger, "b");
      const w = yield* listen(a, watch);
      const t = ready(yield* b.startChild({ name: target, program: plain }, { id: "target" }));
      const caller = { name: target, pid: t.pid };
      expect(yield* b.link(watch, caller)).toEqual({ _tag: "linked", pid: w.caller.pid });
      yield* settle();
      expect(yield* Deferred.isDone(held)).toBe(true);
      yield* b.unlink(w.caller.pid, caller);
      yield* b.terminateChild(target, { id: "end" });
      yield* Deferred.succeed(release, undefined);
      yield* settle();
      expect(w.heard).toEqual([]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S4 a cycle propagates one real exit per pid and normal reaches only traps",
  { base: goodNames, signal: pick(["shutdown", "kill"] as const) },
  ({ base, signal }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target, peer } = names(base);
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const c = yield* at(ledger, "c");
      const w = yield* listen(a, watch);
      const t = ready(yield* b.startChild({ name: target, program: plain }, { id: "target" }));
      const p = ready(yield* c.startChild({ name: peer, program: plain }, { id: "peer" }));
      const old = Process.Name.make(base + "/old");
      yield* hosted(ledger, old, "old");
      yield* a.link(old, w.caller);
      yield* b.link(old, { name: target, pid: t.pid });
      yield* ledger.append("processes/" + old, EntryId.make("exited:old"), {
        type: "exited",
        body: { _tag: "exited", pid: "old", reason: { _tag: "normal" } },
      });
      yield* settle();
      expect(w.heard).toEqual([exit("normal", "old")]);
      expect((yield* live(a, target)).pid).toBe(t.pid);
      yield* b.link(watch, { name: target, pid: t.pid });
      yield* c.link(target, { name: peer, pid: p.pid });
      yield* a.link(peer, w.caller);
      yield* a.exit(t.pid, signal, { id: "signal" });
      yield* settle();
      const reason = signal === "kill" ? "killed" : "shutdown";
      for (const [name, pid] of [
        [target, t.pid],
        [peer, p.pid],
      ] as const) {
        expect(yield* ends(ledger, name)).toEqual([
          { _tag: "exited", pid, reason: { _tag: reason } },
        ]);
      }
      expect(w.heard).toEqual([exit("normal", "old"), exit(reason, t.pid), exit(reason, p.pid)]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S5 direct signals interrupt blocked lives even under supervision and a stale exit misses a replacement",
  { base: goodNames, supervised: pick([true, false]), signal: pick(["shutdown", "kill"] as const) },
  ({ base, supervised, signal }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const w = yield* listen(a, watch);
      let entered = false;
      const lookalike = Schema.TaggedStruct("exit", { reason: Process.ExitReason });
      const blocked = Program.make("block").pipe(
        Program.inputs(Schema.Union([lookalike, Poke]), function* () {
          entered = true;
          yield* Effect.never;
        }),
      );
      const program = supervised ? Program.supervise(blocked, { restart: policyOf(2) }) : blocked;
      const t = ready(yield* b.startChild({ name: target, program }, { id: "target" }));
      yield* say(a, target, "hold");
      yield* until(() => entered, "blocked step");
      yield* a.exit(t.pid, signal, { id: "first", caller: w.caller });
      yield* settle();
      expect(yield* ends(ledger, target)).toEqual([
        { _tag: "exited", pid: t.pid, reason: { _tag: signal === "kill" ? "killed" : "shutdown" } },
      ]);
      expect((yield* rows(ledger, target)).map((e) => e.type)).toEqual([
        "starting",
        "started",
        "exited",
        "released",
      ]);
      const fresh = yield* listen(b, target, "fresh");
      yield* a.exit(t.pid, "kill", { id: "stale" });
      yield* a.exit(fresh.caller.pid, "kill", { id: "first", caller: w.caller });
      yield* a.exit(fresh.caller.pid, "shutdown", { id: "second", caller: w.caller });
      yield* settle();
      expect(fresh.heard).toEqual([exit("shutdown", w.caller.pid)]);
      expect((yield* live(a, target)).pid).toBe(fresh.caller.pid);
      expect((yield* entriesOf(ledger, signals)).length).toBe(2);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S5 a pending trapped delivery cannot block direct kill",
  { base: goodNames },
  ({ base }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { target } = names(base);
      const a = yield* at(ledger);
      let waiting = false;
      const b = yield* at(
        RemoteLedger.of({
          ...ledger,
          append: (stream, id, entry, options) =>
            entry.type.startsWith("exit:")
              ? Effect.suspend(() => {
                  waiting = true;
                  return Effect.never;
                })
              : ledger.append(stream, id, entry, options),
        }),
        "b",
      );
      const t = yield* listen(b, target);
      yield* say(a, target, "hold");
      yield* until(() => t.heard.length === 1, "blocked");
      yield* a.exit(t.caller.pid, "shutdown", { id: "trap" });
      yield* settle();
      expect(waiting).toBe(true);
      yield* a.exit(t.caller.pid, "kill", { id: "kill" });
      yield* settle();
      expect(yield* ends(ledger, target)).toEqual([
        { _tag: "exited", pid: t.caller.pid, reason: { _tag: "killed" } },
      ]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 sender metadata alone identifies a signal, and its first stamp survives retries",
  { base: goodNames, n: between(1, 500) },
  ({ base, n }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const a = yield* at(stamp(ledger, "one"));
      const b = yield* at(stamp(ledger, "two"), "b");
      const w = yield* listen(a, watch);
      const t = yield* listen(b, target);
      const id = "x".repeat(n);
      const { pid } = t.caller;
      const body = { _tag: "exit", id: t.registration, process: target, pid, signal: "shutdown" };
      yield* a.exit(pid, "shutdown", { id });
      yield* b.exit(pid, "kill", { id });
      yield* a.exit(pid, "shutdown", { id, caller: w.caller });
      const raw = { name: "raw", pid: Process.Pid.make("raw") };
      yield* a.exit(pid, "shutdown", { id, caller: raw });
      const entries = yield* entriesOf(ledger, signals);
      expect(entries.map((e) => e.body)).toEqual([body, body, body]);
      expect(entries.map((e) => e.metadata)).toEqual([
        { identity: { actor: "one" }, signal: { _tag: "app" } },
        {
          identity: { actor: "one" },
          signal: { _tag: "process", ...w.caller, id: w.registration },
        },
        { identity: { actor: "one" }, signal: { _tag: "process", ...raw } },
      ]);
      yield* ledger.append(signals, EntryId.make("extra"), {
        type: "exit",
        body: { ...body, by: "wrong", sender: "wrong" },
        metadata: { signal: { _tag: "process", name: "saved", pid: "saved" } },
      });
      yield* settle();
      expect(t.heard).toEqual([
        exit("shutdown"),
        exit("shutdown", w.caller.pid),
        exit("shutdown", "raw"),
        exit("shutdown", "saved"),
      ]);
      const inbox = yield* inboxOf(ledger, target);
      expect(inbox.map((e) => e.type)).toEqual(Array(4).fill("exit:" + pid));
      expect(inbox.map((e) => e.metadata["identity"])).toEqual(Array(4).fill({ actor: "two" }));
      expect(inbox.map((e) => e.metadata["signal"])).toEqual(
        [...entries.map((e) => e.id), "extra"].map((source) => ({ stream: signals, id: source })),
      );
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 malformed rows and wrong recipients never stop a life",
  { base: goodNames },
  ({ base }) => {
    const reported: Cause.Cause<unknown>[] = [];
    return Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const b = yield* at(ledger, "b");
      const w = yield* listen(b, watch);
      const t = yield* listen(b, target, "target");
      const body = {
        _tag: "exit",
        id: t.registration,
        process: target,
        pid: t.caller.pid,
        signal: "kill",
      };
      const valid = { type: "exit", body, metadata: { signal: { _tag: "app" } } };
      const invalid = [
        { type: "exit", body },
        { ...valid, metadata: { signal: { _tag: "app", pid: "wrong" } } },
        { ...valid, metadata: { signal: { _tag: "process", name: "bad" } } },
        { ...valid, body: { ...body, signal: "unknown" } },
        { ...valid, type: "link" },
      ];
      for (const [index, entry] of invalid.entries())
        yield* ledger.append(signals, EntryId.make("bad" + index), entry);
      for (const [index, wrong] of [
        { id: w.registration },
        { pid: w.caller.pid },
        { process: watch },
      ].entries())
        yield* ledger.append(signals, EntryId.make("wrong" + index), {
          ...valid,
          body: { ...body, ...wrong },
        });
      yield* settle();
      expect(reported.length).toBeGreaterThanOrEqual(invalid.length);
      expect((yield* live(b, target)).pid).toBe(t.caller.pid);
      expect((yield* live(b, watch)).pid).toBe(w.caller.pid);
      expect(t.heard).toEqual([]);
    }).pipe(Effect.provide(reporting(reported)), Effect.scoped);
  },
  depth,
);

it.effect.prop(
  "S7 takeover and reuse add no death, even on a restart after a real defect",
  { base: goodNames, restart: pick([true, false]) },
  ({ base, restart }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const { watch, target } = names(base);
      const w = yield* listen(a, watch);
      const program = listener([]);
      const t = ready(
        yield* b.startChild(
          {
            name: target,
            program: restart
              ? Program.supervise(program, { restart: policyOf(1, "1 second") })
              : program,
          },
          { id: "t" },
        ),
      );
      const ref = yield* a.monitor(target, { caller: w.caller, id: "monitor" });
      expect(yield* a.link(target, w.caller)).toEqual({ _tag: "linked", pid: t.pid });
      if (restart) {
        yield* say(a, target, "die");
        yield* waitFor(ledger, target, "owed");
      }
      yield* (yield* Journal).open(target + "#" + t.id);
      if (restart) yield* TestClock.adjust("1 second");
      else yield* say(a, target, "lost");
      yield* waitFor(ledger, target, "taken_over");
      ready(yield* b.startChild({ name: target, program: plain }, { id: "again" }));
      yield* b.terminateChild(target, { id: "end" });
      yield* settle();
      const reason = { _tag: "defect", class: "Error" };
      const expected = restart
        ? [
            { _tag: "exit", pid: t.pid, reason },
            { _tag: "down", pid: t.pid, reason, process: target, ref },
          ]
        : [];
      expect(w.heard).toEqual(expected);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S8 dropped wakes and transient failures retry one pending message and leave no waits",
  { base: goodNames, fault: pick(["read", "wait", "lost", "refused", "missed"] as const) },
  ({ base, fault }) => {
    const reported: Cause.Cause<unknown>[] = [];
    let active = 0;
    return Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { target } = names(base);
      let failed = false;
      const b = yield* at(
        RemoteLedger.of({
          ...ledger,
          read: (stream, after, options) => {
            if (stream === signals && fault === "read" && !failed) {
              failed = true;
              return Stream.fail(failureOf("Unreachable"));
            }
            return ledger.read(stream, after, options);
          },
          wait: (stream, after) =>
            stream !== signals
              ? ledger.wait(stream, after)
              : Effect.gen(function* () {
                  if (fault === "wait" && !failed) {
                    failed = true;
                    return yield* failureOf("StorageFailed");
                  }
                  active++;
                  return yield* (
                    fault === "missed" ? Effect.never : ledger.wait(stream, after)
                  ).pipe(
                    Effect.ensuring(
                      Effect.sync(() => {
                        active--;
                      }),
                    ),
                  );
                }),
          append: (stream, id, entry, options) =>
            Effect.gen(function* () {
              const append = ledger.append(stream, id, entry, options);
              if (
                entry.type.startsWith("exit:") &&
                !failed &&
                (fault === "lost" || fault === "refused")
              ) {
                failed = true;
                if (fault === "lost") yield* append;
                return yield* failureOf("Unreachable");
              }
              return yield* append;
            }),
        }),
        "b",
      );
      const a = yield* at(ledger);
      const t = yield* listen(b, target);
      yield* settle();
      yield* a.exit(t.caller.pid, "shutdown", { id: "app" });
      yield* settle();
      yield* TestClock.adjust("30 seconds");
      yield* settle();
      expect(t.heard).toEqual([exit("shutdown")]);
      expect(yield* inboxOf(ledger, target)).toHaveLength(1);
      expect(active).toBe(1);
      if (fault !== "missed") expect(reported.length).toBeGreaterThan(0);
    }).pipe(
      Effect.provide(reporting(reported)),
      Effect.scoped,
      Effect.tap(() => Effect.sync(() => expect(active).toBe(0))),
    );
  },
  check(20),
);

it.effect.prop(
  "S8 a permanent bad row is reported once, foreground faults and refusals do no work",
  { base: goodNames },
  ({ base }) => {
    const reported: Cause.Cause<unknown>[] = [];
    return Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const broken = failureOf("BadRow");
      const a = yield* at(
        RemoteLedger.of({
          ...ledger,
          read: (stream, after, options) =>
            stream === signals ? Stream.fail(broken) : ledger.read(stream, after, options),
        }),
      );
      const w = yield* listen(a, watch);
      yield* settle();
      expect(reported).toHaveLength(1);
      const result = yield* Effect.exit(a.monitor(target, { caller: w.caller, id: "monitor" }));
      expect(
        Exit.isFailure(result) && result.cause.reasons.find(Cause.isDieReason)?.defect,
      ).toEqual(new JournalLedger.ProgramUnavailable({ reason: broken }));
      const refused = new AdmissionRefused({ admission: "other", reason: "refused" });
      const b = yield* at(
        RemoteLedger.of({
          ...ledger,
          append: (stream, id, entry, options) =>
            stream === signals ? Effect.fail(refused) : ledger.append(stream, id, entry, options),
        }),
        "b",
      );
      expect(
        Exit.isFailure(yield* Effect.exit(b.exit(w.caller.pid, "kill", { id: "refused" }))),
      ).toBe(true);
      yield* TestClock.adjust("30 seconds");
      expect(reported).toHaveLength(1);
      expect(Option.isSome(yield* b.whereis(watch))).toBe(true);
      expect(yield* entriesOf(ledger, signals)).toEqual([]);
    }).pipe(Effect.provide(reporting(reported)), Effect.scoped);
  },
  depth,
);

it.effect.prop(
  "S9 a guard can refuse all five calls before they write",
  { base: goodNames },
  ({ base }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const a = yield* at(ledger);
      const { watch, target } = names(base);
      const { caller } = yield* listen(a, watch);
      const t = yield* listen(a, target, "t");
      const { pid } = t.caller;
      const calls = [
        a.monitor(target, { caller, id: "monitor" }),
        a.link(target, caller),
        a.unlink(pid, caller),
        a.exit(pid, "kill", { id: "exit" }),
        a.demonitor(Process.Ref.make("missing"), { caller }),
      ];
      for (const call of calls)
        expect((yield* Effect.flip(guard<unknown, never, never>(call)))._tag).toBe("Refused");
      yield* settle();
      expect(yield* entriesOf(ledger, signals)).toEqual([]);
      yield* Effect.all(calls);
      expect((yield* entriesOf(ledger, signals)).map((e) => e.type)).toEqual([
        "monitor",
        "link",
        "unlink",
        "exit",
      ]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);
