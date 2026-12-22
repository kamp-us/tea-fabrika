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
      expect((yield* entriesOf(ledger, signals)).map((e) => e.type)).toEqual([
        "exit",
        "noproc",
        "exit",
      ]);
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

it.effect.prop(
  "S5 an exit to a missing pid keeps the first answer across places and retries",
  { base: goodNames, n: between(1, 340) },
  ({ base, n }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const { watch, target } = names(base);
      const w = yield* listen(a, watch);
      const t = yield* listen(b, target);
      const id = "q".repeat(n);
      const missing = Process.Pid.make("missing");
      const raw = { name: "raw", pid: Process.Pid.make("raw") };
      for (const call of [{ id }, { id, caller: raw }, { id, caller: w.caller }]) {
        yield* a.exit(missing, "shutdown", call);
        const retry = "caller" in call && call.caller === w.caller ? a : b;
        yield* retry.exit(t.caller.pid, "kill", call);
      }
      yield* settle();
      expect(yield* ends(ledger, target)).toEqual([]);
      expect(t.heard).toEqual([]);
      expect((yield* entriesOf(ledger, signals)).map((e) => e.type)).toEqual([
        "noproc",
        "noproc",
        "noproc",
      ]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S8 ordinary app ids cannot suppress a Down, a linked Exit or a direct Exit",
  { base: goodNames, n: between(1, 3) },
  ({ base, n }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const b = yield* at(ledger, "b");
      const { watch, target } = names(base);
      const expected: unknown[] = [];
      const claims = new Map<string, number>();
      let lost = false;
      // Claim the exact candidate ids through the ordinary send API. Lose the first
      // successful signal reply too, so the retry has to find the same fallback id.
      const a = yield* at(
        RemoteLedger.of({
          ...ledger,
          append: (stream, id, entry, options) =>
            Effect.gen(function* () {
              const append = ledger.append(stream, id, entry, options);
              if (
                stream !== "inbox/" + watch ||
                (!entry.type.startsWith("down:") && !entry.type.startsWith("exit:"))
              )
                return yield* append;
              const kind = entry.type.startsWith("down:")
                ? "down"
                : JSON.stringify(entry.metadata?.["signal"]);
              if ((claims.get(kind) ?? 0) < n) {
                claims.set(kind, (claims.get(kind) ?? 0) + 1);
                const msg = Poke.make({ label: "before" + expected.length });
                expected.push(msg);
                yield* b.send(watch, msg, { id }).pipe(Effect.orDie);
              }
              const placed = yield* append;
              if (!claims.has(kind + "kept")) {
                claims.set(kind + "kept", 1);
                expected.push(entry.body);
              }
              if (!lost) {
                lost = true;
                return yield* failureOf("Unreachable");
              }
              return placed;
            }),
        }),
      );
      const w = yield* listen(a, watch);
      const { pid } = ready(
        yield* b.startChild({ name: target, program: plain }, { id: "target" }),
      );
      const ref = yield* a.monitor(target, { caller: w.caller, id: "watch" });
      yield* a.link(target, w.caller);
      yield* b.terminateChild(target, { id: "end" });
      yield* settle();
      yield* b.exit(w.caller.pid, "shutdown", { id: "next" });
      yield* TestClock.adjust("30 seconds");
      yield* settle();
      expect(expected.filter((message) => !Schema.is(Poke)(message))).toEqual([
        exit("shutdown", pid),
        { _tag: "down", ref, pid, process: target, reason: { _tag: "shutdown" } },
        exit("shutdown"),
      ]);
      expect(w.heard).toEqual(expected);
      expect((yield* inboxOf(ledger, watch)).map((e) => e.body)).toEqual(expected);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S4 a link made while replaying a step can end the boot pid before it is ready",
  { base: goodNames, signal: pick(["shutdown", "kill"] as const) },
  ({ base, signal }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const { watch, target } = names(base);
      const t = yield* listen(b, target);
      const links: unknown[] = [];
      const program = Program.supervise(
        Program.make("booter").pipe(
          Program.inputs(Poke, function* () {
            links.push(yield* Process.link(target));
            if (links.length === 1) return yield* Effect.die(new Error("first life"));
            return yield* Effect.never;
          }),
        ),
        { restart: policyOf(2) },
      );
      const first = ready(
        yield* a
          .startChild({ name: watch, program }, { id: "watch" })
          .pipe(Effect.provideService(Process, a)),
      );
      yield* say(a, watch, "go");
      yield* until(() => links.length === 2, "linked during replay");
      expect(links[1]).toEqual({ _tag: "linked", pid: t.caller.pid });
      const last = (yield* entriesOf(ledger, signals)).at(-1);
      const { pid } = Schema.decodeUnknownSync(Schema.Struct({ pid: Process.Pid }))(
        last?.metadata["signal"],
      );
      expect(pid).not.toBe(first.pid);
      if (signal === "shutdown") yield* b.terminateChild(target, { id: "shutdown" });
      else yield* b.exit(t.caller.pid, "kill", { id: "kill" });
      yield* settle();
      expect((yield* ends(ledger, watch)).slice(1)).toEqual([
        { _tag: "exited", pid, reason: { _tag: signal === "kill" ? "killed" : "shutdown" } },
      ]);
      expect(links.length).toBe(2);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S8 a peer wait advances past unrelated entries and wakes on the next exit",
  { base: goodNames, n: between(1, 4) },
  ({ base, n }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const { watch, target } = names(base);
      const stream = "processes/" + target;
      const waits: number[] = [];
      const a = yield* at(
        RemoteLedger.of({
          ...ledger,
          wait: (name, after) => {
            if (name === stream) {
              waits.push(after);
              if (waits.at(-2) === after) return Effect.never;
            }
            return ledger.wait(name, after);
          },
        }),
      );
      const w = yield* listen(a, watch);
      yield* hosted(ledger, target, "old");
      const ref = yield* a.monitor(target, { id: "monitor", caller: w.caller });
      yield* settle();
      for (let i = 0; i < n; i++) {
        const saved = yield* ledger.append(stream, EntryId.make("extra" + i), {
          type: "unrelated",
          body: {},
        });
        yield* settle();
        expect(waits.at(-1)).toBe(saved.revision);
      }
      yield* ledger.append(stream, EntryId.make("exit"), {
        type: "exited",
        body: { _tag: "exited", pid: "old", reason: { _tag: "normal" } },
      });
      yield* settle();
      expect(w.heard).toEqual([
        { _tag: "down", process: target, pid: "old", ref, reason: { _tag: "normal" } },
      ]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S8 after a signal is kept an app can still send and retry using its id",
  { base: goodNames, n: between(1, 3) },
  ({ base, n }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const a = yield* at(ledger);
      const b = yield* at(ledger, "b");
      const { watch, target } = names(base);
      const w = yield* listen(a, watch);
      const t = ready(yield* b.startChild({ name: target, program: plain }, { id: "target" }));
      const ref = yield* a.monitor(target, { caller: w.caller, id: "watch" });
      yield* a.link(target, w.caller);
      yield* b.terminateChild(target, { id: "end" });
      yield* b.exit(w.caller.pid, "shutdown", { id: "direct" });
      yield* settle();
      const kept = yield* inboxOf(ledger, watch);
      expect(kept.map((e) => e.body)).toEqual([
        exit("shutdown", t.pid),
        { _tag: "down", ref, pid: t.pid, process: target, reason: { _tag: "shutdown" } },
        exit("shutdown"),
      ]);
      const expected = kept.map((e) => e.body);
      const message = Poke.make({ label: "app" });
      for (const signal of kept) {
        let id = signal.id;
        for (let index = 0; index < n; index++) {
          yield* a.send(watch, message, { id });
          yield* b.send(watch, message, { id });
          expect(
            Exit.isFailure(
              yield* Effect.exit(a.send(watch, Poke.make({ label: "changed" }), { id })),
            ),
          ).toBe(true);
          expected.push(message);
          const row = (yield* inboxOf(ledger, watch)).at(-1);
          if (!row) return yield* Effect.die("empty inbox");
          id = row.id;
        }
      }
      yield* b.exit(w.caller.pid, "shutdown", { id: "last" });
      yield* settle();
      expect(w.heard).toEqual([...expected, exit("shutdown")]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);

it.effect.prop(
  "S7 with no guard, an operation and the message that answers it name only their own source",
  { base: goodNames, by: pick(["monitor", "link"] as const) },
  ({ base, by }) =>
    Effect.gen(function* () {
      const ledger = yield* admittingLedger;
      const a = yield* at(ledger);
      const { watch, target } = names(base);
      const t = yield* listen(a, target, "target");
      const heard: string[] = [];
      const watcher = Program.make("watcher").pipe(
        Program.inputs(Schema.Union([Poke, Process.Down, Process.Exit]), function* (message) {
          if (message._tag === "poke") {
            if (by === "link") yield* Process.link(target);
            else yield* Process.monitor(target);
          }
          heard.push(message._tag);
        }),
      );
      ready(
        yield* a
          .startChild({ name: watch, program: watcher }, { id: "watch" })
          .pipe(Effect.provideService(Process, a)),
      );
      yield* say(a, watch, "go");
      yield* until(() => heard.length === 1, "the watch");
      yield* a.exit(t.caller.pid, "kill", { id: "kill" });
      yield* settle();
      expect(heard).toEqual(["poke", by === "link" ? "exit" : "down"]);
      const [operation] = yield* entriesOf(ledger, signals);
      expect(operation?.type).toBe(by);
      expect(Object.keys(operation!.metadata)).toEqual(["signal"]);
      const told = (yield* inboxOf(ledger, watch)).filter((e) => /^(?:down|exit):/u.test(e.type));
      expect(told.map((e) => Object.keys(e.metadata))).toEqual([["signal"]]);
    }).pipe(Effect.provide(services), Effect.scoped),
  depth,
);
