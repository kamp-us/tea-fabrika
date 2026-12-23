import { expect, it } from "@effect/vitest";
import { BadEntry, EntryId, Ledger, Position, RemoteLedger, Revision } from "@kalfa/ledger";
import { Process, Program, State, Tool } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import { Deferred, Effect, Exit, Layer, Option, Queue, Result, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { actions, job, line, released } from "./Confirmation.test-support.ts";
import { denied, signals } from "./Control.test-support.ts";
import { hashInPlace, settle } from "./EndingRestart.test-support.ts";
import { guardFor } from "./Execution.ts";
import { type ControlRules, Script, SendDoor } from "./index.ts";
import { version } from "./Pack.test-support.ts";
import { lab, nameOf, request } from "./Pause.test-support.ts";
import { decisions, setup } from "./RoomFlow.test-support.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { acceptedOn, commands, Decision, sentTo } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

hashInPlace();

it.effect.prop(
  "P2 prompt and exec bind the public room name and skip shell callbacks",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { prompt, exec } = yield* f.memory();
      const p = yield* prompt(f.path, { control: () => Effect.succeed({ _tag: "local" }) });
      expect((yield* p.line(f.first))._tag).toBe("accepted");
      yield* decisions(f.ledger, 1);
      const pause = yield* p.line("pause @after", f.key);
      expect(pause._tag).toBe("accepted");
      expect(yield* p.line("pause @after", f.key)).toEqual(pause);
      expect((yield* exec("@after check --commit c1"))._tag).toBe("accepted");
      expect((yield* exec("@after pause"))._tag).toBe("accepted");
      expect((yield* exec(f.line(draw.word, "sibling")))._tag).toBe("accepted");
      yield* decisions(f.ledger, 2);
      expect(f.inputs).toEqual([]);
      expect((yield* exec("resume @after"))._tag).toBe("accepted");
      yield* f.received(2);
      expect(f.inputs[1]).toBe("ordinary pause");
      expect(f.inputs[0]).toMatchObject({ identity: { senders: f.chain } });
      expect(yield* read(f.ledger, signals)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P2 each contributor needs use and the independently selected action",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { room, me, them, book } = f;
      const agent = yield* f.summon;
      const who = "agent:" + encodeURIComponent(agent.id);
      const chain = yield* f.connect([f.host, agent]);
      yield* f.add("public", room, room, "own");
      yield* f.setup(room);
      yield* f.add(room, "nested", "nested");
      for (const r of ["reader", "user"]) yield* f.grant(room, r);
      for (const r of ["agentReader", "agentUser"]) yield* f.grant(room, r, who);
      for (const role of ["role:a", "role:b"]) {
        yield* f.fact(role, "owner", me, "First");
        yield* f.fact(role, "member", them);
        yield* f.fact(role, "agentMember", who);
      }
      const { to } = yield* f.fake(nameOf("job"), "nested");
      const exercise = Effect.fnUntraced(function* (rules: ControlRules, allow: boolean) {
        for (const action of ["pause", "resume"] as const) {
          book.set((effective, asked) =>
            effective === room && asked === action ? rules : { project: allow ? "deny" : "allow" },
          );
          expect((yield* chain.control(to, action))._tag).toBe(allow ? "accepted" : "refused");
        }
      });
      yield* exercise({}, true);
      yield* exercise({ project: "deny", everyone: "neutral" }, false);
      yield* exercise({ project: "deny", everyone: "allow" }, true);
      const roles = new Map([
        ["role:a", "allow"],
        ["role:b", "deny"],
      ] as const);
      for (const order of [roles, new Map([...roles].reverse())])
        yield* exercise(
          { roles: order, everyone: "deny", individuals: new Map([[me, "allow"]]) },
          true,
        );
      for (const subject of [me, them, who])
        yield* exercise({ roles, individuals: new Map([[subject, "deny"]]) }, false);
      yield* f.grant(room, "user", them, "Delete");
      yield* exercise({ everyone: "allow" }, false);
      yield* f.leave(agent.id);
      expect((yield* Effect.flip(chain.control(to, "pause"))).reason).toBe("unauthenticated");
      expect(book.checks).toBe(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P2 only the exact public holder can be controlled",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { to, fact } = yield* f.fake();
      const ask = request(to, "pause", "first");
      expect((yield* f.act(ask))._tag).toBe("accepted");
      for (const change of [
        { id: id() },
        { computer: Process.Place.make("wrong") },
        { room: "root" },
      ])
        expect((yield* f.control({ ...to, ...change }, "pause"))._tag).toBe("refused");
      for (const bad of [
        { ...ask, pid: "other" },
        { ...ask, confirmation: "wrong" },
        { ...ask, to: { ...to, pid: "other" } },
      ])
        expect((yield* Effect.flip(f.act(bad))).reason).toBe("invalid");
      expect((yield* Effect.flip(f.submit("resume @" + to.name, "exec", ask))).reason).toBe(
        "invalid",
      );
      expect((yield* f.control(to, "pause", nameOf("alias")))._tag).toBe("refused");
      for (const name of [
        Script.childName(to.id, 0),
        nameOf("rooms/shared"),
        nameOf("steps/private"),
        nameOf("unnamed/work"),
      ]) {
        const privateJob = yield* f.fake(name, "public", to);
        expect((yield* f.control(privateJob.to, "pause", nameOf("job")))._tag).toBe("refused");
      }
      yield* fact({ _tag: "closing", process: to.name, id: to.id });
      expect((yield* f.control(to, "resume"))._tag).toBe("refused");
      yield* fact({ _tag: "released", process: to.name, id: to.id });
      const replacement = yield* f.fake(to.name);
      expect((yield* f.control(to, "pause"))._tag).toBe("refused");
      expect(yield* f.inspect(replacement.to)).toMatchObject({ own: false, inherited: false });
      expect((yield* f.act(ask))._tag).toBe("accepted");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P3 private receipts and their transitions agree across cuts and retries",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { to } = yield* f.fake();
      const ask = request(to, "pause", "hold");
      const streams = ["os/pauses", "os/controls"];
      const retry = Effect.fnUntraced(function* (change: Parameters<typeof wrap>[1]) {
        const other = yield* f.connect([f.guest], wrap(f.ledger, change));
        expect((yield* Effect.flip(other.act(ask))).reason).toBe("unavailable");
      });
      for (const stream of streams) {
        yield* retry((tx) => ({
          ...tx,
          append: (s, k, e) =>
            s === stream ? Result.fail(new BadEntry({ part: "entry" })) : tx.append(s, k, e),
        }));
        for (const s of streams) expect(yield* read(f.ledger, s)).toEqual([]);
        yield* Effect.flip(
          f.client.append(stream, EntryId.make("fake"), { type: "pause", body: {} }),
        );
      }
      const saved = yield* f.act(ask);
      expect(saved._tag).toBe("accepted");
      expect(yield* f.act(ask)).toEqual(saved);
      const other = yield* f.connect([f.host]);
      expect((yield* Effect.flip(other.act(ask))).reason).toBe("conflict");
      expect((yield* Effect.flip(f.act({ ...ask, _tag: "resume" }))).reason).toBe("conflict");
      expect((yield* other.control(to, "pause"))._tag).toBe("accepted");
      expect((yield* f.control(to, "resume"))._tag).toBe("accepted");
      expect(yield* f.inspect(to)).toMatchObject({ own: false });
      f.book.set({ project: "deny" });
      expect(yield* f.act(ask)).toEqual(saved);
      expect(yield* f.control(to, "pause")).toEqual(denied);
      for (const stream of streams) {
        for (const patch of [
          { metadata: {} },
          { id: EntryId.make("bad") },
          { type: "bad" },
          { revision: Revision.make(42) },
          { position: Position.make(1) },
          { body: null },
        ]) {
          yield* retry((tx) => ({
            ...tx,
            get: (s, k) =>
              s === stream ? Option.map(tx.get(s, k), (e) => ({ ...e, ...patch })) : tx.get(s, k),
          }));
        }
        yield* retry((tx) => ({
          ...tx,
          read: (s, r) => (s === stream ? { entries: [], next: Option.none() } : tx.read(s, r)),
        }));
      }
      expect(yield* read(f.ledger, signals)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P4 only the last relevant clear releases a descendant",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { to: parent } = yield* f.fake();
      const { to: child } = yield* f.fake(nameOf("child"), "public", parent);
      const { to: grand } = yield* f.fake(nameOf("grand"), "public", child);
      const { to: peer } = yield* f.fake(nameOf("service"));
      const order = draw.order ? ([parent, child] as const) : ([child, parent] as const);
      for (const to of order) expect((yield* f.control(to, "pause"))._tag).toBe("accepted");
      expect(yield* f.inspect(child)).toMatchObject({ own: true, inherited: true });
      expect(yield* f.inspect(peer)).toMatchObject({ own: false, inherited: false });
      for (const to of order) {
        expect(yield* f.inspect(grand)).toMatchObject({ own: false, inherited: true });
        expect((yield* f.control(to, "resume"))._tag).toBe("accepted");
      }
      expect(yield* f.inspect(grand)).toMatchObject({ own: false, inherited: false });
      const { to: orphan } = yield* f.fake(nameOf("orphan"), "public", { ...parent, id: id() });
      expect((yield* Effect.flip(f.inspect(orphan))).reason).toBe("unavailable");
      yield* f.revoke;
      expect((yield* Effect.flip(f.inspect(child))).reason).toBe("unauthenticated");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P5 a revoked send is refused once in order without a refill",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const seen: unknown[] = [];
      const progress = yield* Queue.unbounded<void>();
      const remaining = State.make("remaining", { schema: Schema.Int, defaultValue: () => 2 });
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.Int, function* (n) {
          const left = yield* remaining;
          if (left) yield* remaining.set(left - 1);
          seen.push({ n, left, identity: (yield* Program.Step).metadata.identity });
          yield* Queue.offer(progress, undefined);
        }),
      );
      const f = yield* lab(draw, [worker]);
      const host = yield* f.connect([f.host]);
      const mixed = yield* f.connect([f.host, f.guest]);
      const registry = yield* host.open;
      const to = yield* f.start(registry, nameOf("worker"), worker);
      const peer = yield* f.start(registry, nameOf("other"), worker);
      yield* host.send(to, "initial", draw.word);
      yield* Queue.take(progress);
      expect((yield* host.control(to, "pause"))._tag).toBe("accepted");
      yield* mixed.send(to, "revoked", 1);
      yield* host.send(to, "second", 2);
      yield* host.send(to, "third", 3);
      yield* f.revoke;
      yield* host.send(peer, "proof", 4);
      yield* Queue.take(progress);
      expect(seen).toMatchObject([
        { left: 2, n: draw.word },
        { left: 2, n: 4 },
      ]);
      expect((yield* host.control(to, "resume"))._tag).toBe("accepted");
      yield* Queue.take(progress);
      yield* Queue.take(progress);
      expect(seen.slice(2)).toEqual(
        [2, 3].map((n, i) => ({
          n,
          left: 1 - i,
          identity: { _tag: "stamped", senders: [f.host] },
        })),
      );
      expect(yield* read(f.ledger, "os/refusals")).toHaveLength(1);
      expect((yield* read(f.ledger)).map((row) => row.body)).toMatchObject(
        Array.from({ length: 5 }, () => ({ decision: { _tag: "accepted" } })),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P5 a saved refusal survives a cut before the cursor and a later regrant",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const replies = yield* Queue.unbounded<string>();
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.String, (value) => Queue.offer(replies, value).pipe(Effect.asVoid)),
      );
      const f = yield* lab(draw, [worker]);
      yield* f.add("public", f.room, f.name, "own");
      yield* f.setup(f.room);
      for (const role of ["reader", "user"]) yield* f.grant(f.room, role);
      const cut = yield* Deferred.make<void>();
      const source = Ledger.of({
        ...f.ledger,
        transaction: (step) =>
          Effect.gen(function* () {
            let saved = false;
            const value = yield* f.ledger.transaction((tx) =>
              step({
                ...tx,
                append: (stream, key, row) => {
                  if (stream === "os/refusals") saved = true;
                  return tx.append(stream, key, row);
                },
              }),
            );
            if (saved) {
              yield* Deferred.succeed(cut, undefined);
              return yield* Effect.never;
            }
            return value;
          }),
      });
      const host = yield* f.connect([f.host], source);
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* host.open;
          const to = yield* f.start(registry, nameOf("worker"), worker, f.room);
          yield* host.control(to, "pause");
          yield* f.send(to, "blocked", "blocked");
          yield* f.grant(f.room, "user", f.them, "Delete");
          yield* host.control(to, "resume");
          yield* Deferred.await(cut);
          return to;
        }),
      );
      yield* f.grant(f.room, "user");
      yield* f.open;
      yield* f.send(to, "after", "after");
      expect(yield* Queue.take(replies)).toBe("after");
      expect(yield* read(f.ledger, "os/refusals")).toHaveLength(1);
      const { sent } = yield* f.ledger.transaction((tx) =>
        sentTo(tx, { name: "worker", version: version(1), program: worker }),
      );
      expect(sent.map(({ refused }) => refused)).toEqual([true, false]);
      const { tree, sendDoor } = yield* f.bind([f.guest]);
      const pin = (yield* tree.open(f.path)).read;
      const reader = commands(
        f.runner,
        { project: f.project, place: f.computer },
        [f.guest],
        [worker],
        f.root,
      );
      const snapshot = yield* reader
        .inspect({ read: pin })
        .pipe(Effect.provideService(SendDoor, sendDoor));
      expect(snapshot.team[0]).toMatchObject({
        receipt: { _tag: "placed" },
        work: { _tag: "refused", reason: "denied" },
      });
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "F10 a take saved before a crash never gets a refusal beside it, and the sender keeps one outcome",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const revoked of [false, true]) {
        const replies = yield* Queue.unbounded<string>();
        const worker = Program.make("worker").pipe(
          Program.inputs(Schema.String, (value) => Queue.offer(replies, value).pipe(Effect.asVoid)),
        );
        const saved = version(1);
        const versions = new Map<Program.Any, string>([[worker, saved]]);
        const f = yield* lab(draw, [worker], versions);
        yield* f.add("public", f.room, f.name, "own");
        yield* f.setup(f.room);
        for (const role of ["reader", "user"]) yield* f.grant(f.room, role);
        const cut = yield* Deferred.make<void>();
        // The take is saved and the host is lost before the journal has the input.
        const source = Ledger.of({
          ...f.ledger,
          transaction: (step) =>
            Effect.gen(function* () {
              let took = false;
              const value = yield* f.ledger.transaction((tx) =>
                step({
                  ...tx,
                  append: (stream, key, row) => {
                    if (stream === "os/takes") took = true;
                    return tx.append(stream, key, row);
                  },
                }),
              );
              if (!took) return value;
              yield* Deferred.succeed(cut, undefined);
              return yield* Effect.never;
            }),
        });
        const lost = yield* f.connect([f.host], source);
        const to = yield* Effect.scoped(
          Effect.gen(function* () {
            const registry = yield* lost.open;
            const to = yield* f.start(registry, nameOf("worker"), worker, f.room, saved);
            yield* f.send(to, "taken", "taken");
            yield* Deferred.await(cut);
            return to;
          }),
        );
        const [take] = yield* read(f.ledger, "os/takes");
        if (revoked) yield* f.grant(f.room, "user", f.them, "Delete");
        const host = yield* f.connect([f.host]);
        yield* host.open;
        yield* host.send(to, "after", "after");
        // Work that never ran asks for permission again. The saved take is not a run.
        if (!revoked) expect(yield* Queue.take(replies)).toBe("taken");
        expect(yield* Queue.take(replies)).toBe("after");
        const takes = yield* read(f.ledger, "os/takes");
        expect(takes).toHaveLength(2);
        expect(takes[0]).toEqual(take);
        expect(yield* read(f.ledger, "os/refusals")).toEqual([]);
        const { tree, sendDoor } = yield* f.bind([f.guest]);
        const sender = (yield* f.connect([f.guest])).commands;
        // The runner has moved past every input, so none of them is still waiting.
        yield* settle;
        const pin = (yield* tree.open(f.path)).read;
        const seen = yield* sender
          .inspect({ read: pin })
          .pipe(Effect.provideService(SendDoor, sendDoor));
        expect(seen.jobs).toMatchObject([{ id: to.id, pending: 0 }]);
        // Nobody may wait for a message that never runs, also once its sender has access back.
        const coming = acceptedOn(f.ledger, { name: "worker", version: saved, program: worker });
        const listed = Effect.map(
          coming((message) => message === "taken"),
          (found) => found.length,
        );
        expect(yield* listed).toBe(revoked ? 0 : 1);
        // Its step may have handed work over before the crash, so `sentTo` still has it, and nobody calls it refused.
        const { sent } = yield* f.ledger.transaction((tx) =>
          sentTo(tx, { name: "worker", version: saved, program: worker }),
        );
        expect(sent.map(({ to, refused }) => [to.id, refused])).toEqual([
          [to.id, false],
          [to.id, false],
        ]);
        if (revoked) yield* f.grant(f.room, "user");
        yield* settle;
        expect(yield* listed, "with access").toBe(revoked ? 0 : 1);
        const ask = job(to, draw.order ? "stop" : "kill", id());
        expect((yield* host.submit(line(ask), "prompt", ask))._tag).toBe("ending");
        yield* released(f.ledger, to.name);
        expect(yield* sender.find().pipe(Effect.provideService(SendDoor, sendDoor))).toMatchObject([
          { outcome: { _tag: revoked ? "interrupted" : "answered" } },
        ]);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P6 each handoff waits separately and a committed answer can settle once",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const events: string[] = [];
      let timerMetadata: Program.Metadata | undefined;
      const changed = yield* Queue.unbounded<void>();
      const record = (event: string) =>
        Effect.gen(function* () {
          events.push(event);
          yield* Queue.offer(changed, undefined);
        });
      const observed = (event: string) =>
        Effect.gen(function* () {
          while (!events.includes(event)) yield* Queue.take(changed);
        });
      const first = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const quick = Tool.make("quick", {
        parameters: Schema.Int,
        success: Schema.Int,
        execute: Effect.fnUntraced(function* (n) {
          yield* record("quick");
          yield* Deferred.succeed(first, undefined);
          yield* Deferred.await(release);
          return n;
        }),
      });
      const deferred = Tool.deferred("later", {
        parameters: Schema.Int,
        success: Schema.Int,
        error: Schema.String,
        execute: (n, _key, token) =>
          Effect.gen(function* () {
            tokens.push(token);
            yield* record("later" + n);
          }),
      });
      const tokens: Array<Tool.Token<"later", number, string>> = [];
      const peer = nameOf("peer");
      const other = Program.make("other").pipe(
        Program.inputs(Schema.Int, (n) => record("peer" + n)),
      );
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.Union([Schema.Int, deferred.answer, Process.Timeout]), function* (n) {
          if (typeof n === "number") {
            yield* Process.startTimer(5);
            yield* deferred(yield* quick(n));
            return;
          }
          if (n._tag === "timeout") {
            timerMetadata = (yield* Program.Step).metadata;
            yield* record("timer");
            yield* Process.send(peer, 4);
            return;
          }
          yield* record("answer");
          yield* Process.send(peer, 3);
        }),
      );
      const f = yield* lab(draw, [worker, other]);
      const registry = yield* f.open;
      const to = yield* f.start(registry, nameOf("worker"), worker);
      const sibling = yield* f.start(registry, peer, other);
      yield* f.send(to, "one", draw.word);
      yield* Deferred.await(first);
      expect((yield* f.control(to, "pause"))._tag).toBe("accepted");
      yield* Deferred.succeed(release, undefined);
      yield* f.send(sibling, "progress", 1);
      yield* observed("peer1");
      expect(events).toEqual(["quick", "peer1"]);
      yield* f.control(to, "resume");
      yield* observed("later" + draw.word);
      yield* f.control(to, "pause");
      const answer = Schema.encodeSync(Schema.toCodecJson(deferred.answer))(
        Tool.succeed(tokens[0]!, draw.word),
      );
      for (const key of ["reply", "repeat"]) yield* f.send(to, key, answer);
      yield* observed("answer");
      yield* TestClock.adjust(10);
      yield* f.send(sibling, "progress2", 2);
      yield* observed("peer2");
      expect(events).toEqual(["quick", "peer1", "later" + draw.word, "answer", "peer2"]);
      yield* f.control(to, "resume");
      yield* observed("timer");
      yield* observed("peer3");
      expect(timerMetadata).toEqual({});
      yield* observed("peer4");
      expect(events.filter((s) => s === "answer")).toHaveLength(1);
      expect(events.filter((s) => s === "quick")).toHaveLength(1);
      expect(yield* read(f.ledger, "inbox/peer")).toHaveLength(4);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P6 a deferred retry rejoins its original key during a pause",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const called = yield* Queue.unbounded<{
        key: string;
        token: Tool.Token<"pay", number, string>;
        n: number;
      }>();
      const answer = yield* Deferred.make<void>();
      const ready = yield* Deferred.make<void>();
      const pay = Tool.deferred("pay", {
        parameters: Schema.Int,
        success: Schema.Int,
        error: Schema.String,
        execute: (n, key, token) => Queue.offer(called, { n, key, token }).pipe(Effect.asVoid),
      });
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.Union([Schema.Int, pay.answer]), function* (n) {
          if (typeof n === "number") {
            if (n < 0) yield* Deferred.succeed(ready, undefined);
            else yield* pay(n);
          } else yield* Deferred.succeed(answer, undefined);
        }),
      );
      const f = yield* lab(draw, [worker]);
      const { first, to } = yield* Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* f.open;
          const to = yield* f.start(registry, nameOf("worker"), worker);
          yield* f.send(to, "start", draw.word);
          const first = yield* Queue.take(called);
          yield* f.send(to, "confirm", -1);
          yield* Deferred.await(ready);
          expect((yield* f.control(to, "pause"))._tag).toBe("accepted");
          return { to, first };
        }),
      );
      yield* f.revoke;
      const host = yield* f.connect([f.host]);
      yield* host.open;
      expect(yield* Queue.take(called)).toEqual(first);
      expect(yield* host.inspect(to)).toMatchObject({ own: true });
      const reply = Schema.encodeSync(Schema.toCodecJson(pay.answer))(
        Tool.succeed(first.token, draw.word),
      );
      yield* host.send(to, "settled", reply);
      yield* Deferred.await(answer);
      expect(yield* read(f.ledger, "os/handoffs")).toMatchObject([
        {
          body: {
            source: { identity: { senders: [f.guest] } },
            key: first.key,
            token: first.token,
          },
        },
      ]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P7 a held child claim releases the registry and survives cold replay",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const attempted = yield* Queue.unbounded<void>();
      const release = yield* Deferred.make<void>();
      const leaf = Program.make("leaf").pipe(Program.inputs(Schema.Int, () => Effect.void));
      const name = nameOf("leaf");
      const launched = yield* Queue.unbounded<boolean>();
      const job = Program.make("owner").pipe(
        Program.inputs(Schema.Int, function* () {
          yield* Queue.offer(attempted, undefined);
          yield* Deferred.await(release);
          const children = yield* Process.startChildren([{ name, program: leaf, room: "public" }]);
          yield* Queue.offer(launched, Option.isSome(children));
        }),
      );
      const f = yield* lab(draw, [job, leaf]);
      const scope = yield* Scope.fork(yield* Effect.scope);
      const registry = yield* f.open.pipe(Scope.provide(scope));
      const to = yield* f.start(registry, nameOf("owner"), job);
      yield* f.send(to, "start", draw.word);
      yield* Queue.take(attempted);
      expect((yield* f.control(to, "pause"))._tag).toBe("accepted");
      yield* Deferred.succeed(release, undefined);
      yield* f.start(registry, nameOf("peer"), leaf);
      expect(yield* read(f.ledger, "processes/leaf")).toEqual([]);
      if (draw.order) {
        yield* Scope.close(scope, Exit.void);
        const next = yield* f.open;
        yield* Queue.take(attempted);
        yield* f.start(next, nameOf("another"), leaf);
      }
      expect(yield* f.inspect(to)).toMatchObject({ own: true });
      expect(yield* read(f.ledger, "processes/leaf")).toEqual([]);
      expect((yield* f.control(to, "resume"))._tag).toBe("accepted");
      expect(yield* Queue.take(launched)).toBe(true);
      expect(
        (yield* read(f.ledger, "processes/leaf")).filter((e) => e.type === "starting"),
      ).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P5 missing receipt evidence leaves the same inbox row available for retry",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const observed = yield* Queue.unbounded<number>();
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.Int, (n) => Queue.offer(observed, n).pipe(Effect.asVoid)),
      );
      const f = yield* lab(draw, [worker]);
      const lost = yield* Deferred.make<void>();
      let down = true;
      const source = wrap(f.ledger, (tx) => ({
        ...tx,
        get: (stream, key) => {
          if (down && stream === "os/sends" && key.endsWith(":held")) {
            Deferred.doneUnsafe(lost, Effect.void);
            return Option.none();
          }
          return tx.get(stream, key);
        },
      }));
      const host = yield* f.connect([f.guest], source);
      const registry = yield* host.open;
      const to = yield* f.start(registry, nameOf("worker"), worker);
      const peer = yield* f.start(registry, nameOf("peer"), worker);
      yield* f.send(to, "held", draw.word);
      yield* Deferred.await(lost);
      yield* f.send(peer, "proof", -1);
      expect(yield* Queue.take(observed)).toBe(-1);
      expect((yield* read(f.ledger, "processes/worker")).map((e) => e.type)).not.toContain(
        "released",
      );
      expect(yield* read(f.ledger, "os/refusals")).toEqual([]);
      down = false;
      yield* TestClock.adjust("1 minute");
      expect(yield* Queue.take(observed)).toBe(draw.word);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P4 a closing owner refuses new work without waiting for a resume",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const owner = yield* f.fake();
      const { to } = yield* f.fake(nameOf("child"), "public", owner.to);
      const guard = guardFor(f.runner, { project: f.project, place: f.computer }, f.root).forJob(
        to,
        Effect.void,
      );
      const input = {
        id: Program.DeliveryId.make("timer:" + draw.id),
        metadata: { identity: { _tag: "stamped", senders: [f.guest] } },
        message: draw.word,
      };
      expect(yield* guard.input(input)).toBe(true);
      if (draw.order) expect((yield* f.control(owner.to, "pause"))._tag).toBe("accepted");
      yield* owner.fact({ _tag: "closing", process: owner.to.name, id: owner.to.id });
      expect(yield* f.inspect(to)).toEqual(denied);
      expect((yield* f.control(to, "resume"))._tag).toBe("refused");
      expect(yield* guard.input(input)).toBe(false);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: let a send go on when its owner is closing; refuse for `closing` alone; look at the direct owner alone. The change read of the app
// counts a job that is closing or being stopped as over for this reason.
it.effect.prop(
  "P4 a step at any depth of a job that is closing or being stopped has every new send refused, with nothing saved of it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { to: sink } = yield* f.fake(nameOf("sink"));
      const metadata = { identity: { _tag: "stamped", senders: [f.guest] } };
      const saved = Effect.gen(function* () {
        const sent = yield* read(f.ledger, "os/sends");
        return sent.length + (yield* read(f.ledger, "os/pending")).length;
      });
      for (const end of ["closing", "stopping"] as const)
        for (const deep of [false, true]) {
          const name = (part: string) => nameOf(part + end + deep);
          const owner = yield* f.fake(name("job"));
          const { to: child } = yield* f.fake(name("child"), "public", owner.to);
          const step = deep ? (yield* f.fake(name("grandchild"), "public", child)).to : child;
          const offer = (key: string) =>
            Effect.exit(
              f.commands.sendFrom(step.id, sink.name, key, draw.word, metadata, false, step.name),
            );
          const before = yield* saved;
          yield* offer("before");
          expect(yield* saved).toBe(before + 1);
          // A stop marks the steps it finds too. A closing job stands alone: its steps are closed one by one.
          if (end === "closing")
            yield* owner.fact({ _tag: end, process: owner.to.name, id: owner.to.id });
          else {
            const yes = job(owner.to, "stop", name("yes"));
            expect((yield* f.submit(line(yes), "prompt", yes))._tag).toBe("ending");
          }
          expect(Exit.isFailure(yield* offer("after"))).toBe(true);
          expect(yield* saved, `${end} ${deep}`).toBe(before + 1);
        }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P6 an installed init timer keeps its original authority through pause and reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const events: string[] = [];
      const observed = yield* Queue.unbounded<string>();
      const delay = 1 + (draw.word % 10);
      const worker = Program.make("worker").pipe(
        Program.init(() => Effect.asVoid(Process.startTimer(delay))),
        Program.inputs(Schema.Union([Schema.Int, Process.Timeout]), function* (value) {
          if (typeof value !== "number") {
            expect((yield* Program.Step).metadata).toEqual({});
            events.push("timer");
          } else {
            events.push("probe");
            yield* Queue.offer(observed, "probe");
          }
        }),
      );
      const f = yield* lab(draw, [worker]);
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const target = yield* f.start(yield* f.open, nameOf("timer"), worker);
          if (draw.order) yield* f.control(target, "pause");
          return target;
        }),
      );
      const host = yield* f.connect([f.host]);
      const revoked = draw.id % 2 === 1;
      if (revoked) yield* f.revoke;
      yield* host.open;
      yield* TestClock.adjust(delay + 1);
      if (draw.order) {
        expect(events).toEqual([]);
        yield* host.control(to, "resume");
      }
      yield* host.send(to, "proof", draw.id);
      yield* Queue.take(observed);
      expect(events).toEqual(revoked ? ["probe"] : ["timer", "probe"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P6 a committed answer passes a held input without advancing its cursor",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const tokens = yield* Queue.unbounded<Tool.Token<"later", number, string>>();
      const observed = yield* Queue.unbounded<string>();
      const later = Tool.deferred("later", {
        parameters: Schema.Int,
        success: Schema.Int,
        error: Schema.String,
        execute: (_n, _key, token) => Queue.offer(tokens, token).pipe(Effect.asVoid),
      });
      const worker = Program.make("worker").pipe(
        Program.inputs(Schema.Union([Schema.Int, later.answer, Process.Timeout]), function* (m) {
          if (m === -1) {
            if (draw.order) yield* Process.startTimer(5);
            yield* later(draw.word);
          } else
            yield* Queue.offer(
              observed,
              typeof m === "number" ? "ordinary" : m._tag === "timeout" ? "timer" : "answer",
            );
        }),
      );
      const peer = Program.make("peer").pipe(
        Program.inputs(Schema.Int, () => Queue.offer(observed, "peer").pipe(Effect.asVoid)),
      );
      const f = yield* lab(draw, [worker, peer]);
      const scope = yield* Scope.fork(yield* Effect.scope);
      const registry = yield* f.open.pipe(Scope.provide(scope));
      const to = yield* f.start(registry, nameOf("worker"), worker);
      const sibling = yield* f.start(registry, nameOf("peer"), peer);
      yield* f.send(to, "start", -1);
      const token = yield* Queue.take(tokens);
      expect((yield* f.control(to, "pause"))._tag).toBe("accepted");
      if (draw.order) yield* TestClock.adjust(6);
      else yield* f.send(to, "ordinary", draw.id);
      const reply = Schema.encodeSync(Schema.toCodecJson(later.answer))(
        Tool.succeed(token, draw.word),
      );
      yield* f.send(to, "reply", reply);
      yield* f.send(to, "duplicate", reply);
      yield* TestClock.adjust(1);
      yield* f.send(sibling, "probe", 1);
      const before: string[] = [];
      do before.push(yield* Queue.take(observed));
      while (before.at(-1) !== "peer");
      expect(before).toEqual(["answer", "peer"]);
      yield* Scope.close(scope, Exit.void);
      yield* f.open;
      yield* f.control(to, "resume");
      expect(yield* Queue.take(observed)).toBe(draw.order ? "timer" : "ordinary");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P6 a timer saved without a stamp recovers the initiating step or init",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const seen: string[] = [];
      const probe = yield* Deferred.make<void>();
      const armed = yield* Deferred.make<void>();
      const start = () => Effect.asVoid(Process.startTimer(50));
      const worker = Program.make("older").pipe(
        Program.init(() => (draw.order ? start() : Effect.void)),
        Program.inputs(Schema.Union([Schema.Int, Process.Timeout]), function* (value) {
          if (value === -1) {
            yield* start();
            return;
          }
          if (value === -2) {
            yield* Deferred.succeed(armed, undefined);
            return;
          }
          if (typeof value !== "number") {
            seen.push("timeout");
            expect((yield* Program.Step).metadata).toEqual({});
            return;
          }
          seen.push("probe");
          yield* Deferred.succeed(probe, undefined);
        }),
      );
      const f = yield* lab(draw, [worker]);
      const host = yield* f.connect([f.host]);
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          // A driver without the installation guard writes the earlier timer format.
          const registry = yield* ProcessLedger.recover({
            programs: [worker],
            place: f.computer,
            root: f.root,
          }).pipe(
            Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
            Effect.provideService(RemoteLedger, host.runner),
          );
          const target = yield* f.start(registry, nameOf("older"), worker);
          if (!draw.order) yield* f.send(target, "arm", -1);
          yield* host.send(target, "armed", -2);
          yield* Deferred.await(armed);
          return target;
        }),
      );
      const revoked = draw.id % 2 === 1;
      if (revoked) yield* f.revoke;
      yield* host.open;
      yield* TestClock.adjust(51);
      yield* host.send(to, "proof", draw.word);
      yield* Deferred.await(probe);
      expect(seen).toEqual(revoked && !draw.order ? ["probe"] : ["timeout", "probe"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "P6 an older child init timer belongs to the parent input, even when another sender opened the registry",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const events: string[] = [];
      const probe = yield* Deferred.make<void>();
      const ready = yield* Deferred.make<typeof Process.Id.Type>();
      const child = Program.make("child").pipe(
        Program.init(() => Effect.asVoid(Process.startTimer(50))),
        Program.inputs(Schema.Union([Schema.Int, Process.Timeout]), function* (value) {
          events.push(typeof value === "number" ? "probe" : "timer");
          if (typeof value === "number") yield* Deferred.succeed(probe, undefined);
        }),
      );
      const name = nameOf("child");
      const room = "public";
      const parent = Program.make("parent").pipe(
        Program.inputs(Schema.Int, function* () {
          const result = yield* Process.startChild({ program: child, name, room });
          if (result._tag === "started" && result.id) yield* Deferred.succeed(ready, result.id);
        }),
      );
      const programs = [child, parent];
      const f = yield* lab(draw, programs);
      const host = yield* f.connect([f.host]);
      const to = yield* Effect.scoped(
        Effect.gen(function* () {
          const registry = yield* ProcessLedger.recover({
            programs,
            place: f.computer,
            root: f.root,
          }).pipe(
            Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
            Effect.provideService(RemoteLedger, draw.order ? host.runner : f.runner),
          );
          const p = yield* f.start(registry, nameOf("parent"), parent);
          yield* (draw.order ? f : host).send(p, "start-child", draw.word);
          return { room, name, id: yield* Deferred.await(ready), computer: f.computer };
        }),
      );
      yield* f.revoke;
      yield* host.open;
      yield* TestClock.adjust(55);
      yield* host.send(to, "probe", draw.id);
      yield* Deferred.await(probe);
      expect(events).toEqual(draw.order ? ["probe"] : ["timer", "probe"]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: call every message a request; call the first message to a program a wake.
it.effect.prop(
  "R9 a program that another program starts gets no start message, and `sentTo` says of each later message whether it is a wake",
  { ...draws, wakes: draws.order },
  ({ wakes, ...draw }) =>
    Effect.gen(function* () {
      const ready = yield* Deferred.make<typeof Process.Id.Type>();
      const heard = yield* Queue.unbounded<unknown>();
      const Wake = Schema.TaggedStruct("@wake", {});
      const child = Program.make("child").pipe(
        Program.inputs(Schema.Union([Schema.Int, Wake]), (value) =>
          Effect.asVoid(Queue.offer(heard, value)),
        ),
      );
      const [name, room] = [nameOf("child"), "public"];
      const parent = Program.make("parent").pipe(
        Program.inputs(Schema.Int, function* () {
          const result = yield* Process.startChild({ program: child, name, room });
          if (result._tag === "started" && result.id) yield* Deferred.succeed(ready, result.id);
        }),
      );
      const f = yield* lab(draw, [child, parent]);
      const host = yield* f.connect([f.host]);
      const p = yield* f.start(yield* host.open, nameOf("parent"), parent);
      yield* host.send(p, "start-child", 1);
      const to = { room, name, id: yield* Deferred.await(ready), computer: f.computer };
      const kinds = Effect.gen(function* () {
        const { sent } = yield* f.ledger.transaction((tx) =>
          sentTo(tx, { name: "child", version: "any", program: child }),
        );
        return yield* Effect.forEach(sent, ({ kind }) => kind);
      });
      expect(yield* kinds).toEqual([]);
      const messages = wakes ? [{ _tag: "@wake" }, 1] : [1, { _tag: "@wake" }];
      for (const [n, message] of messages.entries()) {
        yield* host.send(to, "message" + n, message);
        expect(yield* Queue.take(heard)).toEqual(message);
      }
      expect(yield* kinds).toEqual(wakes ? ["wake", "request"] : ["request", "wake"]);
    }).pipe(Effect.scoped),
  depth,
);

/** A job whose steps wait for the law and then use a deferred tool, and the read of the messages it accepted. */
const asking = Effect.fnUntraced(function* (draw: { id: number; word: number; order: boolean }) {
  const begun = yield* Queue.unbounded<number>();
  const used = yield* Queue.unbounded<number>();
  const go = yield* Queue.unbounded<void>();
  const later = Tool.deferred("later", {
    parameters: Schema.Int,
    success: Schema.Int,
    error: Schema.String,
    execute: (n) => Queue.offer(used, n).pipe(Effect.asVoid),
  });
  const worker = Program.make("worker").pipe(
    Program.inputs(Schema.Union([Schema.Int, later.answer]), function* (n) {
      if (typeof n !== "number") return;
      yield* Queue.offer(begun, n);
      yield* Queue.take(go);
      yield* later(n);
    }),
  );
  const version = draw.word.toString(16).padStart(64, "0");
  const f = yield* lab(draw, [worker], new Map([[worker, version]]));
  yield* f.add("public", f.room, f.name, "own");
  yield* f.setup(f.room);
  for (const role of ["reader", "user"]) yield* f.grant(f.room, role);
  const host = yield* f.connect([f.host]);
  const registry = yield* host.open;
  const to = yield* f.start(registry, nameOf("worker"), worker, f.room);
  const wanted = draw.word;
  const list = acceptedOn(f.ledger, { name: "worker", version, program: worker });
  return {
    ...f,
    host,
    begun: Queue.take(begun),
    used: Queue.take(used),
    go: Queue.offer(go, undefined),
    to,
    wanted,
    /** The accepted messages that hold the wanted number. */
    listed: list((message) => message === wanted),
    /** Sends a number as the guest, or as the host, and gives how it is listed. */
    ask: Effect.fnUntraced(function* (n: number, by: "guest" | "host" = "guest") {
      const answer = yield* (by === "host" ? host : f).send(to, by + n, n);
      if (!Decision.guards.accepted(answer)) return yield* Effect.die(answer);
      return { process: to.name, recipient: to.id, id: Program.DeliveryId.make(answer.entry) };
    }),
    lose: f.grant(f.room, "user", f.them, "Delete"),
    regain: f.grant(f.room, "user"),
  };
});

it.effect.prop(
  "AO1 an accepted message is listed before its step, during it, and after it used its tool",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { host, to, wanted, ask, listed, begun, go, used } = yield* asking(draw);
      expect(yield* listed).toEqual([]);
      yield* host.control(to, "pause");
      const mine = yield* ask(wanted);
      const theirs = yield* ask(wanted, "host");
      yield* ask(wanted + 1);
      expect(yield* listed, "before its step, in the order they were sent").toEqual([mine, theirs]);
      yield* host.control(to, "resume");
      expect(yield* begun).toBe(wanted);
      expect(yield* listed, "during its step").toEqual([mine, theirs]);
      yield* go;
      expect(yield* used).toBe(wanted);
      yield* begun;
      expect(yield* listed, "after its step").toEqual([mine, theirs]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "AO2 a message its job set aside is never listed again, also with access back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* asking(draw);
      yield* f.host.control(f.to, "pause");
      const mine = yield* f.ask(f.wanted);
      yield* f.lose;
      expect(yield* f.listed, "not set aside yet").toEqual([mine]);
      yield* f.host.control(f.to, "resume");
      // The job takes its messages in order, so by the next one's step the first is set aside.
      yield* f.ask(f.wanted + 1, "host");
      expect(yield* f.begun).toBe(f.wanted + 1);
      expect(yield* read(f.ledger, "os/refusals")).toHaveLength(1);
      expect(yield* f.listed).toEqual([]);
      yield* f.regain;
      expect(yield* f.listed, "with access back").toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "AO3 a message whose step failed is never listed again, also with access back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* asking(draw);
      const mine = yield* f.ask(f.wanted);
      expect(yield* f.begun).toBe(f.wanted);
      yield* f.lose;
      expect(yield* f.listed, "its step still runs").toEqual([mine]);
      yield* f.go;
      yield* f.ask(f.wanted + 1, "host");
      expect(yield* f.begun).toBe(f.wanted + 1);
      expect(yield* read(f.ledger, "os/refusals"), "it was taken in").toEqual([]);
      expect(yield* f.listed).toEqual([]);
      yield* f.regain;
      expect(yield* f.listed, "with access back").toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: ask nothing about the job that holds the name, and the list cannot be read. A job that ended holds no name, so leaving out only the
// question whether it is gone stays green here. AO4 in `SendBind.test.ts` holds that one.
for (const action of actions)
  it.effect.prop(
    `AO6 a message a paused job never took is no longer listed once a person ends the job with ${action}, also after a reopen`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* asking(draw);
        yield* f.host.control(f.to, "pause");
        const mine = yield* f.ask(f.wanted);
        const ask = job(f.to, action, "end", { _tag: "ask" });
        const asked = yield* f.host.submit(line(ask), "prompt", ask);
        expect(asked._tag).toBe("confirmationRequired");
        expect(yield* f.listed, "asking ends nothing").toEqual([mine]);
        const yes = job(f.to, action, "yes");
        expect((yield* f.host.submit(line(yes), "prompt", yes))._tag).toBe("ending");
        yield* Effect.raceFirst(
          released(f.ledger, f.to.name),
          Effect.forever(Effect.andThen(TestClock.adjust("1 second"), Effect.yieldNow)),
        );
        expect(yield* f.listed).toEqual([]);
        yield* f.host.open;
        expect(yield* f.listed, "after a reopen").toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );
