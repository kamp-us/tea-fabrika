import { expect, it } from "@effect/vitest";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, Exit, Fiber, Option, Result, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { frozen } from "./FollowLedger.ts";
import { waitFor } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { id as fresh, read } from "./Send.test-support.ts";
import { arrived, service } from "./ServiceChange.test-support.ts";
import { quiet, until } from "./StartActs.test-support.ts";
import { file, key, name, stop } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "U1 only the exact live service can change",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      expect(p.changeService).toBeTypeOf("function");
      const bad = [
        { id: fresh() },
        { name: name("other" + id) },
        { registration: "/etc/other" },
        { from: version(id + 2) },
        { to: version(id + 20) },
        { to: change.from },
      ];
      for (const [i, fields] of bad.entries()) {
        const attempt = { ...change, ...fields, request: key("bad" + i) };
        expect((yield* p.changeService(attempt))._tag).toBe("refused");
      }
      f.denied.add(change.registration);
      const refusal = yield* p.changeService(change);
      expect(refusal._tag).toBe("refused");
      f.denied.clear();
      expect(yield* p.changeService(change)).toEqual(refusal);
      expect((yield* read(f.ledger, "os/code")).some((e) => e.type === "code.refused")).toBe(true);
      yield* stop(p, f.root, change);
      expect((yield* p.changeService({ ...change, request: key("ended") }))._tag).toBe("refused");
      expect(f.events).toEqual([["init", "a", id]]);
      expect(yield* Effect.flip(f.open(f.a, [...f.revisions, ...f.revisions]))).toBeDefined();
    }),
  depth,
);

it.effect.prop(
  "U2 every saved key must round trip without invoking a default or callback",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const invalid = [
        "lazy",
        "missing",
        "wrong",
        "lossy",
        "negative",
        "encoding",
        "broken",
        "args",
        "noTimer",
      ];
      const f = yield* service(id, order, invalid);
      f.hooks.timer = true;
      f.hooks.output = Effect.never;
      const p = yield* f.open();
      const { change, journal } = yield* f.start(p);
      const before = yield* read(f.ledger, journal);
      for (const [i, kind] of invalid.entries()) {
        const attempt = { ...change, request: key(kind), to: version(id + 3 + i) };
        expect(yield* p.changeService(attempt)).toMatchObject({ ...attempt, _tag: "refused" });
      }
      expect(yield* read(f.ledger, journal)).toEqual(before);
      expect(f.events).toEqual([["init", "a", id]]);
      expect((yield* p.changeService(change))._tag).toBe("selected");
      expect(f.hooks.projections).toBe(0);
      expect(f.hooks.defaults).toBe(0);
      f.hooks.output = Effect.void;
      yield* TestClock.adjust(1000);
      yield* waitFor(() => f.events.length === 3);
      expect(f.events).toEqual([
        ["init", "a", id],
        ["timer", "b"],
        ["out", "b", id],
      ]);
    }),
  depth,
);

it.effect.prop(
  "U2 a service with no saved keys can switch before its first state write",
  draws,
  ({ id, order, word }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order, [], "empty");
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      expect((yield* p.changeService(change))._tag).toBe("selected");
      expect(f.events).toEqual([["init", "a", id]]);
      expect(f.hooks.defaults).toBe(0);
      const value = word + 1;
      yield* f.send(value, "first");
      yield* waitFor(() => f.events.length === 3);
      expect(f.events.slice(1)).toEqual([
        ["b", value, 0, id, "first", change.id],
        ["out", "b", value],
      ]);
      const next = { ...change, request: key("next"), from: change.to, to: version(id + 2) };
      expect((yield* p.changeService(next))._tag).toBe("refused");
      yield* f.send(1, "second");
      yield* waitFor(() => f.events.length === 5);
      expect(f.events.slice(3)).toEqual([
        ["b", 1, value, id, "second", change.id],
        ["out", "b", value + 1],
      ]);
    }),
  depth,
);

it.effect.prop(
  "U3 A finishes its output before B writes the next delivery",
  draws,
  ({ id, word, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const p = yield* f.open();
      const { change, journal, facts } = yield* f.start(p);
      const before = yield* read(f.ledger, journal);
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const hold = Deferred.succeed(entered, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
      );
      if (order) f.hooks.before = hold;
      else f.hooks.output = hold;
      yield* f.send(word, "first");
      yield* Deferred.await(entered);
      const result = yield* Effect.forkChild(p.changeService(change), { startImmediately: true });
      yield* Effect.yieldNow;
      expect((yield* read(f.ledger, facts)).some((e) => e.type === "selected")).toBe(false);
      yield* f.addressed(change.id, 2, "second");
      yield* Deferred.succeed(release, undefined);
      expect((yield* Fiber.join(result))._tag).toBe("selected");
      yield* arrived(() => f.events.length === 5);
      expect(f.events).toEqual([
        ["init", "a", id],
        ["a", word, id, id, "first", change.id],
        ["out", "a", id + word],
        ["b", 2, id + word, id, "second", change.id],
        ["out", "b", id + word + 2],
      ]);
      const history = yield* read(f.ledger, facts);
      const selected = history.find((e) => e.type === "selected")!;
      expect(history.filter((e) => e.type === "started")).toHaveLength(1);
      const entries = yield* read(f.ledger, journal);
      expect(entries.slice(0, before.length)).toEqual(before);
      expect(entries.filter((e) => e.type === "opened")).toHaveLength(2);
      for (const e of entries)
        expect(e.metadata.build).toEqual({
          registration: change.registration,
          version: e.position < selected.position ? change.from : change.to,
        });
    }),
  depth,
);

it.effect.prop(
  "U4 a pending incompatible delivery stays on A and a later one is denied by B",
  draws,
  ({ id, word, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order, ["narrow"]);
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      f.hooks.before = Deferred.succeed(entered, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
      );
      yield* f.send(1);
      yield* Deferred.await(entered);
      const to = version(id + 3);
      const next = yield* Effect.forkChild(p.changeService({ ...change, to }), {
        startImmediately: true,
      });
      f.state.change = (tx) => ({
        ...tx,
        read: (stream, after, opts) =>
          tx.read(stream, after, stream === "inbox/" + change.name ? { limit: 1 } : opts),
      });
      const count = 1 + (word % 4);
      for (let i = 0; i < count; i++) yield* f.send(i + 2);
      if (order) yield* f.addressed(change.id, -1, "m-1");
      else yield* f.send(-1);
      yield* Deferred.succeed(release, undefined);
      expect((yield* Fiber.join(next))._tag).toBe("refused");
      yield* arrived(() => f.events.length === 1 + 2 * (count + 2));
      expect(f.events.at(-2)).toMatchObject(["a", -1, expect.any(Number), id, "m-1", change.id]);
      expect((yield* p.changeService({ ...change, to, request: key("again") }))._tag).toBe(
        "selected",
      );
      yield* Effect.flip(f.send(-3));
      yield* Effect.flip(f.addressed(change.id, -3, "late"));
      yield* f.send(50);
      yield* waitFor(() => f.events.length === 1 + 2 * (count + 3));
      expect(f.events.at(-2)).toMatchObject([
        "narrow",
        50,
        expect.any(Number),
        id,
        "m50",
        change.id,
      ]);
    }),
  depth,
);

it.effect.prop(
  "U5 a lost reply and a stale retry never repeat a committed selection",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const p = yield* f.open();
      const { change, facts } = yield* f.start(p);
      let lost = false;
      f.state.change = (tx) => ({
        ...tx,
        append: (stream, k, row, ...rest) => {
          if (stream === facts && row.type === "selected" && !lost) {
            lost = true;
            f.state.ack = Effect.suspend(() => {
              f.state.ack = Effect.void;
              return Effect.die("reply lost");
            });
          }
          return tx.append(stream, k, row, ...rest);
        },
      });
      const first = yield* p.changeService(change);
      expect(first).toEqual({ ...change, _tag: "selected" });
      expect(lost).toBe(true);
      expect((yield* Effect.flip(p.changeService({ ...change, id: fresh() }))).reason).toBe(
        "conflict",
      );
      const c = version(id + 2);
      for (const [request, from, to] of [
        ["next", change.to, c],
        ["back", c, change.from],
      ] as const) {
        expect((yield* p.changeService({ ...change, from, to, request: key(request) }))._tag).toBe(
          "selected",
        );
        expect(yield* p.changeService(change)).toEqual(first);
      }
      const selected = (yield* read(f.ledger, facts)).filter((e) => e.type === "selected");
      expect(selected.map((e) => e.body)).toMatchObject([
        { version: change.to },
        { version: c },
        { version: change.from },
      ]);
      const found = yield* f.ledger.transaction((tx) =>
        Result.getOrThrow(ProcessLedger.registration(tx, change.name, change.id)),
      );
      expect(found.holder?.version).toBe(change.from);
      expect(found.original?.version).toBe(change.from);
    }),
  depth,
);

it.effect.prop(
  "U6 a restart and cold recovery run B alone and hold the id without B",
  draws,
  ({ id, word, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const change = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open();
          const { change } = yield* f.start(p);
          expect((yield* p.changeService(change))._tag).toBe("selected");
          f.hooks.crash = true;
          yield* f.send(word, "crash");
          yield* waitFor(() => f.events.length === 4);
          expect(f.events.slice(1)).toEqual([
            ["b", word, id, id, "crash", change.id],
            ["b", word, id, id, "crash", change.id],
            ["out", "b", id + word],
          ]);
          return change;
        }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open(f.a, []);
          expect(yield* p.availability()).toMatchObject({
            _tag: "waiting",
            missing: [{ id: change.id, version: change.to }],
          });
          yield* f.send(5, "cold");
        }),
      );
      const p = yield* f.open(f.b, []);
      yield* waitFor(() => f.events.length === 6);
      expect(f.events.at(-2)).toEqual(["b", 5, id + word, id, "cold", change.id]);
      expect(Option.getOrThrow(yield* p.registry.whereis(change.name)).id).toBe(change.id);
      expect((yield* p.changeService(change))._tag).toBe("selected");
    }),
  depth,
);

it.effect.prop(
  "U7 fresh reports use the effective choice while old proofs never change",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const p = yield* f.open();
      const { change, report } = yield* f.start(p);
      const use = p.use(key("old"), [change.name]);
      const before = yield* use;
      expect((yield* p.deploy(file("edited", f.summon(id + 1))))[0]?.actual).toEqual(report.actual);
      expect((yield* p.changeService(change))._tag).toBe("selected");
      expect(yield* p.deploy(f.original)).toEqual([report]);
      expect(yield* use).toEqual(before);
      const current = { ...report.actual, version: change.to };
      expect((yield* p.deploy(file("still", f.original.source)))[0]?.actual).toEqual(current);
      expect(yield* p.use(key("fresh"), [change.name])).toMatchObject({ starts: [current] });
      expect((yield* p.deploy(file("removed", "")))[0]?.actual).toEqual(current);
      expect((yield* p.use(key("absent"), [change.name]))._tag).toBe("refused");
      expect(f.events).toEqual([["init", "a", id]]);
    }),
  depth,
);

it.effect.prop(
  "U2 a pending handoff stays on A until the original reply settles",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      yield* f.send(-4);
      yield* waitFor(() => f.events.length === 3);
      expect((yield* p.changeService(change))._tag).toBe("refused");
      expect(f.attempts).toHaveLength(1);
      yield* f.reply();
      yield* waitFor(() => f.events.length === 5);
      expect(f.events.at(-2)).toEqual(["reply", "a", { _tag: "success", value: id }]);
      expect((yield* p.changeService({ ...change, request: key("after") }))._tag).toBe("selected");
      expect(f.attempts).toHaveLength(1);
    }),
  depth,
);

it.effect.prop(
  "U5 an unreadable commit parks A and recovery observes the durable winner",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const change = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open();
          const { change, facts, journal } = yield* f.start(p);
          f.state.change = (tx) => ({
            ...tx,
            append: (stream, k, row, ...rest) => {
              if (stream === facts && row.type === "selected")
                f.state.ack = Effect.suspend(() => {
                  f.state.change = () => {
                    throw new Error("unreadable");
                  };
                  f.state.ack = Effect.void;
                  return Effect.die("lost");
                });
              return tx.append(stream, k, row, ...rest);
            },
          });
          expect((yield* Effect.flip(p.changeService(change))).reason).toBe("unavailable");
          f.state.change = (tx) => tx;
          expect(yield* p.registry.whereis(change.name)).toEqual(Option.none());
          const history = yield* read(f.ledger, facts);
          expect(history.at(-1)?.type).toBe("selected");
          expect((yield* read(f.ledger, journal)).at(-1)!.position).toBeLessThan(
            history.at(-1)!.position,
          );
          yield* f.send(1);
          expect(f.events).toHaveLength(1);
          return change;
        }),
      );
      const p = yield* f.open(f.b, []);
      yield* waitFor(() => f.events.length === 3);
      expect(f.events.at(-2)).toEqual(["b", 1, id, id, "m1", change.id]);
      expect((yield* p.changeService(change))._tag).toBe("selected");
    }),
  depth,
);

it.effect.prop(
  "U5 racing changes have one winner and a protected selection",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const p = yield* f.open();
      const { change, facts } = yield* f.start(p);
      const second = { ...change, request: key("second"), to: version(id + 2) };
      const attempts = order ? [change, second] : [second, change];
      const results = yield* Effect.forEach(attempts, p.changeService, {
        concurrency: "unbounded",
      });
      expect(results.map((r) => r._tag).sort()).toEqual(["refused", "selected"]);
      const winner = results.find((r) => r._tag === "selected")!;
      const history = yield* read(f.ledger, facts);
      const fact = history.find((e) => e.type === "selected")!;
      expect(fact.body).toMatchObject({ id: change.id, version: winner.to });
      expect(
        (yield* Effect.flip(
          f.human.runner.append(facts, key("forged"), { type: "selected", body: fact.body }),
        ))._tag,
      ).toBe("AdmissionRefused");
      for (const edit of [
        { from: version(id + 8) },
        { id: fresh() },
        { journalRevision: 0 },
        { inboxRevision: 10 },
      ]) {
        f.state.change = (tx) => ({
          ...tx,
          read: (stream, after, opts) => {
            const page = tx.read(stream, after, opts);
            return {
              ...page,
              entries: page.entries.map((e) =>
                e.stream !== facts || e.type !== "selected"
                  ? e
                  : {
                      ...e,
                      body: {
                        ...Schema.decodeUnknownSync(ProcessLedger.Selected)(e.body),
                        ...edit,
                      },
                    },
              ),
            };
          },
        });
        expect((yield* Effect.flip(p.changeService(change))).reason).toBe("history");
      }
    }),
  depth,
);

it.effect.prop(
  "U4 a send after the inbox check must still fit before selection",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order, ["narrow"]);
      const p = yield* f.open();
      const { change, facts } = yield* f.start(p);
      let sent = false;
      f.state.change = (tx) => ({
        ...tx,
        read: (stream, after, opts) => {
          const page = tx.read(stream, after, opts);
          if (!sent && stream === "inbox/" + change.name) {
            sent = true;
            f.state.ack = Effect.suspend(() => {
              f.state.ack = Effect.void;
              return f.send(-1).pipe(Effect.asVoid, Effect.orDie);
            });
          }
          return page;
        },
      });
      const result = yield* p.changeService({ ...change, to: version(id + 3) });
      expect(sent).toBe(true);
      expect(result._tag).toBe("refused");
      expect((yield* read(f.ledger, facts)).some((e) => e.type === "selected")).toBe(false);
      yield* waitFor(() => f.events.length === 3);
      expect(f.events.at(-2)).toEqual(["a", -1, id, id, "m-1", change.id]);
    }),
  depth,
);

it.effect.prop(
  "U5 ending a busy pid settles queued and blocked change offers",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const p = yield* f.open();
      const { change, facts } = yield* f.start(p);
      const entered = yield* Deferred.make<void>();
      f.hooks.before = Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never));
      yield* f.send(1);
      yield* Deferred.await(entered);
      const pending = yield* Effect.forEach(
        [change, { ...change, request: key("another"), to: version(id + 2) }],
        (request) => Effect.forkChild(p.changeService(request), { startImmediately: true }),
      );
      yield* Effect.yieldNow;
      yield* p.registry.terminateChild(change, {
        root: f.root,
        signal: "kill",
        id: "stop" + change.id,
        caller: { name: "root", pid: Process.Pid.make("caller") },
      });
      for (const fiber of pending) expect((yield* Fiber.join(fiber))._tag).toBe("refused");
      expect((yield* read(f.ledger, facts)).some((e) => e.type === "selected")).toBe(false);
    }),
  depth,
);

it.effect.prop(
  "U5 a saved refusal still requires the runner's matching code record",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      f.denied.add(change.registration);
      const before = yield* p.changeService(change);
      expect(before._tag).toBe("refused");
      f.denied.clear();
      f.state.change = (tx) => ({
        ...tx,
        get: (stream, k) => (stream === "os/code" ? Option.none() : tx.get(stream, k)),
      });
      const replay = yield* Effect.result(p.changeService(change));
      expect(replay).toMatchObject({ _tag: "Failure", failure: { reason: "history" } });
      f.state.change = (tx) => tx;
      expect(yield* p.changeService(change)).toEqual(before);
    }),
  depth,
);

it.effect.prop(
  "U6 an orphan selection cannot restart a service without its startup evidence",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open();
          const { change } = yield* f.start(p);
          expect((yield* p.changeService(change))._tag).toBe("selected");
        }),
      );
      const empty = (stream: string) => (stream === "os/startup" ? "empty" : stream);
      f.state.change = (tx) => ({
        ...tx,
        head: (stream) => tx.head(empty(stream)),
        read: (stream, after, opts) => tx.read(empty(stream), after, opts),
      });
      const reopened = yield* Effect.result(f.open(f.b, []));
      expect(reopened._tag).toBe("Failure");
      expect(reopened).toMatchObject({ failure: { reason: "history" } });
      expect(f.state.opens).toBe(1);
    }),
  depth,
);

it.effect.prop(
  "U1 system programs cannot switch even if summoned by a project",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order, [], "system");
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      expect(change.registration).toBe("/bin/counter");
      expect((yield* p.changeService(change))._tag).toBe("refused");
    }),
  depth,
);

it.effect.prop(
  "U2 independently built events keep their wire, value and final contracts",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order, ["different", "final"], "events");
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      for (const i of [3, 4]) {
        const attempt = { ...change, request: key("events" + i), to: version(id + i) };
        expect((yield* p.changeService(attempt))._tag).toBe("refused");
      }
      expect((yield* p.changeService(change))._tag).toBe("selected");
    }),
  depth,
);

it.effect.prop(
  "U2 a separately built service keeps its original binding on change and reopen",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order, [], "provider");
      const binding = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open();
          const { change, report } = yield* f.start(p);
          const binding = report.actual!.bindings[0]!.id;
          yield* f.send(1);
          yield* waitFor(() => f.events.length === 3);
          expect(f.calls.at(-1)).toEqual([change.registration, binding, 1]);
          f.state.compatible = false;
          expect((yield* p.changeService({ ...change, request: key("unavailable") }))._tag).toBe(
            "refused",
          );
          f.state.compatible = true;
          expect((yield* p.changeService(change))._tag).toBe("selected");
          yield* f.send(2);
          yield* waitFor(() => f.events.length === 5);
          expect(f.events.at(-2)).toMatchObject(["b", 2, id + 1, id, "m2", change.id]);
          expect(f.calls.at(-1)).toEqual([change.registration, binding, 2]);
          return binding;
        }),
      );
      yield* f.open(f.b, []);
      yield* f.send(3);
      yield* waitFor(() => f.events.length === 7);
      expect(f.calls.at(-1)).toEqual(["/etc/counter", binding, 3]);
    }),
  depth,
);

for (const mode of ["filter", "transform", "range"] as const) {
  it.effect.prop(
    "U2 a changed " + mode + " cannot reinterpret a published event",
    draws,
    ({ id, order, word }) =>
      Effect.gen(function* () {
        const f = yield* service(id, order, ["different"], mode);
        const p = yield* f.open();
        const { change, facts, journal } = yield* f.start(p);
        yield* f.send(word + 1);
        yield* waitFor(() => f.events.length === 3);
        const observe = Effect.fnUntraced(function* (build: typeof f.a, version: string) {
          const view = yield* ProcessLedger.observation(
            frozen(yield* read(f.ledger, facts), yield* read(f.ledger, journal)),
            {
              name: change.name,
              id: change.id,
              owner: f.root,
              version,
              program: build.entries.get(change.registration)!.program,
            },
          );
          return Option.getOrThrow(view).events;
        });
        const before = yield* observe(f.a, change.from);
        expect(before).toMatchObject([{ event: { name: "answered", data: { watch: word + 1 } } }]);
        expect(
          (yield* p.changeService({ ...change, to: version(id + 3), request: key("bad") }))._tag,
        ).toBe("refused");
        expect(yield* observe(f.a, change.from)).toEqual(before);
        if (mode === "filter" || mode === "range") {
          expect((yield* p.changeService(change))._tag).toBe("selected");
          expect(yield* observe(f.b, change.to)).toEqual(before);
        }
      }),
    depth,
  );
}

it.effect.prop(
  "U6 the selected service decides whether to restart both live and after cold recovery",
  draws,
  ({ id, order, word }) =>
    Effect.gen(function* () {
      for (const cold of [false, true]) {
        const f = yield* service(id, order, [], "noRestart");
        const select = Effect.gen(function* () {
          const p = yield* f.open();
          const started = yield* f.start(p);
          expect((yield* p.changeService(started.change))._tag).toBe("selected");
          return started;
        });
        const { facts, change } = yield* cold ? Effect.scoped(select) : select;
        if (cold) yield* f.open(f.b, []);
        f.hooks.crash = true;
        yield* f.send(word, "crash");
        const history = yield* Effect.repeat(read(f.ledger, facts), {
          until: (entries) => entries.some((e) => e.type === "owed" || e.type === "ended"),
        });
        expect(history.at(-1)?.type).toBe("ended");
        expect(history.some((e) => e.type === "owed")).toBe(false);
        expect(f.events.slice(1)).toEqual([["b", word, id, id, "crash", change.id]]);
      }
    }),
  depth,
);

it.effect.prop(
  "U6 a spent restart keeps its policy until a body settles",
  draws,
  ({ id, order, word }) =>
    Effect.gen(function* () {
      for (const shared of [undefined, 1 + (id % 3)]) {
        for (const cold of [false, true]) {
          const f = yield* service(id, order, [], "noRestart", shared);
          const restart = Effect.gen(function* () {
            const p = yield* f.open();
            const { change, facts } = yield* f.start(p);
            f.hooks.output = Effect.die("after confirmation");
            yield* f.send(word, "first");
            yield* Effect.repeat(read(f.ledger, facts), {
              until: (entries) => entries.filter((e) => e.type === "started").length === 2,
            });
            f.hooks.output = Effect.void;
            return { p, change };
          });
          const settle = Effect.gen(function* () {
            const { p, change } = yield* cold ? Effect.scoped(restart) : restart;
            const active = cold ? yield* f.open() : p;
            expect((yield* active.changeService(change))._tag).toBe("refused");
            yield* f.send(1, "second");
            yield* waitFor(() => f.events.length === 4);
            expect(f.events.at(-1)).toEqual(["out", "a", id + word + 1]);
            return { active, change };
          });
          const { active, change } = yield* cold ? Effect.scoped(settle) : settle;
          const resumed = cold ? yield* f.open() : active;
          expect((yield* resumed.changeService({ ...change, request: key("settled") }))._tag).toBe(
            "selected",
          );
          expect(f.events).toHaveLength(4);
        }
      }
    }),
  depth,
);

// U8. Plant: ask for the actions of the version the project's files name, not of the one that runs.
it.effect.prop(
  "U8 a switched service works by itself while the project has the grants its running version asks for, and stops when one is gone",
  draws,
  ({ id, order }) =>
    Effect.gen(function* () {
      const f = yield* service(id, false, ["reader"]);
      f.hooks.timer = true;
      f.hooks.granted.add("read");
      const p = yield* f.open();
      const { change } = yield* f.start(p);
      expect((yield* p.changeService({ ...change, to: version(id + 3) }))._tag).toBe("selected");
      if (order) f.hooks.granted.delete("read");
      yield* TestClock.adjust("2 seconds");
      const timers = () => f.events.filter((e) => Array.isArray(e) && e[0] === "timer");
      yield* order ? quiet : until(Effect.sync(() => timers().length > 0));
      expect(timers()).toEqual(order ? [] : [["timer", "reader"]]);
    }),
  depth,
);

// Which version runs in the end: the one that reads, or the plain one the project's files name.
const ways = {
  "after a reopen": "reader",
  "after it switched back": "a",
  "after it switched back and a reopen": "a",
  "after a stop and a new start": "a",
} as const;
for (const [way, running] of Object.entries(ways))
  // U8. Plant: ask for the actions of the version the project's files name, not of the one that runs.
  it.effect.prop(
    `U8 ${way}, a service works by itself exactly while the project has the grants of the version that runs`,
    draws,
    ({ id, order }) =>
      Effect.forEach(["all", "no read", "none"] as const, (left) =>
        Effect.gen(function* () {
          const f = yield* service(id, order, ["reader"]);
          f.hooks.timer = true;
          f.hooks.granted.add("read");
          const outer = yield* Effect.scope;
          let scope = yield* Scope.fork(outer);
          let p = yield* f.open().pipe(Scope.provide(scope));
          const { change } = yield* f.start(p);
          const to = version(id + 3);
          expect((yield* p.changeService({ ...change, to }))._tag).toBe("selected");
          if (way.includes("back")) {
            const back = { ...change, request: key("back"), from: to, to: change.from };
            expect((yield* p.changeService(back))._tag).toBe("selected");
          }
          if (way.includes("reopen")) {
            yield* Scope.close(scope, Exit.void);
            scope = yield* Scope.fork(outer);
            p = yield* f.open().pipe(Scope.provide(scope));
          }
          if (way.includes("stop")) {
            yield* stop(p, f.root, change);
            const again = yield* p.use(key("again"), [change.name]);
            expect(again).toMatchObject({ _tag: "ready", starts: [{ version: change.from }] });
            expect(again).not.toMatchObject({ starts: [{ id: change.id }] });
          }
          if (left !== "all") f.hooks.granted.delete("read");
          if (left === "none") f.denied.add(change.registration);
          const works = left === "all" || (left === "no read" && running === "a");
          yield* TestClock.adjust("2 seconds");
          const timers = () => f.events.filter((e) => Array.isArray(e) && e[0] === "timer");
          yield* works ? until(Effect.sync(() => timers().length > 0)) : quiet;
          expect(timers(), left).toEqual(works ? [["timer", running]] : []);
        }).pipe(Effect.scoped),
      ),
    depth,
  );

// SO5. Plants: give a replacement no members, or the installed build's; judge its provider by what the installed build lists.
it.effect.prop(
  "SO5 a service gets its host's optional members by the contracts of the version that runs, after a switch, a reopen and a switch back, and cannot switch to a version whose provider has others",
  draws,
  ({ id, order, word }) =>
    Effect.gen(function* () {
      const f = yield* service(id, order, [], "members");
      const outer = yield* Effect.scope;
      let scope = yield* Scope.fork(outer);
      let p = yield* f.open().pipe(Scope.provide(scope));
      const { change } = yield* f.start(p);
      let sent = 0;
      const peeks = Effect.fnUntraced(function* (kind: string) {
        const value = word + ++sent;
        yield* f.send(value, "m" + sent);
        const seen = () => f.events.filter((e) => Array.isArray(e) && e[0] === "peek");
        yield* until(Effect.sync(() => seen().length === sent));
        expect(seen()).toHaveLength(sent);
        expect(seen().at(-1)).toEqual(["peek", kind, value * 10]);
      });
      yield* peeks("a");
      f.hooks.foreign = true;
      expect((yield* p.changeService({ ...change, request: key("other") }))._tag).toBe("refused");
      f.hooks.foreign = false;
      yield* peeks("a");
      expect((yield* p.changeService(change))._tag).toBe("selected");
      yield* peeks("b");
      yield* Scope.close(scope, Exit.void);
      scope = yield* Scope.fork(outer);
      p = yield* f.open().pipe(Scope.provide(scope));
      yield* peeks("b");
      const back = { ...change, request: key("back"), from: change.to, to: change.from };
      expect((yield* p.changeService(back))._tag).toBe("selected");
      yield* peeks("a");
    }).pipe(Effect.scoped),
  depth,
);
