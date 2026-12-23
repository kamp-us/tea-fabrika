import { expect, it } from "@effect/vitest";
import { AgentId, ProjectId, type Sender } from "@kalfa/identity";
import { BadEntry, EntryId, Ledger, Revision } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { Context, Effect, Fiber, Option, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { SendDoor } from "./index.ts";
import { delivery } from "./node.test-support.ts";
import { roomHost } from "./RoomFlow.ts";
import { id, lab, read, wrap } from "./Send.test-support.ts";
import { commands } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";

it.effect.prop(
  "S3 only an exact authenticated request recovers a placement",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        install,
        start,
        guest,
        host,
        neighbor,
        local,
        summon,
        ledger,
        inbox,
        computer,
        project,
      } = yield* lab(draw);
      const { to } = yield* start();
      const agent = yield* summon;
      const chain = [guest, host, agent] as const;
      const { p, run } = yield* install(chain);
      const args = { a: draw.id, b: draw.word };
      const body = { _tag: "work", args, list: [draw.id, draw.id + 1] };
      const answer = yield* run(p.submit(to, local, body));
      expect(answer._tag).toBe("accepted");
      const second = yield* install([yield* neighbor, host, agent]);
      expect(
        yield* second.run(
          second.p.submit(to, local, {
            list: body.list,
            args: { b: args.b, a: args.a },
            _tag: "work",
          }),
        ),
      ).toEqual(answer);
      for (const patch of [
        { room: "other" },
        { computer: Process.Place.make("other") },
        { id: id() },
        { name: Process.Name.make("other") },
      ]) {
        expect((yield* Effect.flip(run(p.submit({ ...to, ...patch }, local, body)))).reason).toBe(
          "conflict",
        );
      }
      for (const patch of [
        { _tag: "changed" },
        { args: { ...args, a: args.a + 1 } },
        { list: body.list.toReversed() },
      ])
        expect((yield* Effect.flip(run(p.submit(to, local, { ...body, ...patch })))).reason).toBe(
          "conflict",
        );
      const changes: ReadonlyArray<readonly [Sender, ...Sender[]]> = [
        [host, host, agent],
        [guest, guest, agent],
        [guest, host, { ...agent, id: AgentId.make("new") }],
        [guest, host, { ...agent, actsFor: host.actsFor }],
        [guest, agent, host],
        [guest, host],
        [...chain, guest],
      ];
      for (const next of [...changes, chain]) {
        const who = next === chain ? undefined : next;
        const changed = yield* install(
          next,
          ledger,
          who ? computer : Process.Place.make("remote"),
          project,
          true,
        );
        expect((yield* Effect.flip(changed.run(changed.p.submit(to, local, body)))).reason).toBe(
          "conflict",
        );
      }
      const other = yield* install(chain, ledger, computer, ProjectId.make("other"), true);
      expect((yield* Effect.flip(other.run(other.p.submit(to, local, body)))).reason).toBe(
        "conflict",
      );
      expect(yield* read(ledger)).toHaveLength(1);
      expect(yield* read(ledger, inbox)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S4 the transaction authenticates every attempt and keeps a denial after regrant",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const {
        guest,
        host,
        summon,
        grant,
        setup,
        add,
        install,
        room,
        start,
        local,
        ledger,
        inbox,
        revoke,
      } = f;
      yield* add("public", room, f.name, "own");
      yield* setup(room);
      yield* grant(room, "user");
      const agent = yield* summon;
      const { to } = yield* start(room);
      const { p, run, client } = yield* install([host, guest, agent]);
      const body = { text: "private" + draw.id };
      const send = p.submit(to, local, body);
      const proof = (chain: readonly Sender[]) =>
        f
          .bind(chain)
          .pipe(
            Effect.flatMap(({ sendDoor }) =>
              Effect.flip(Effect.provideService(send, SendDoor, sendDoor)),
            ),
          );
      for (const chain of [
        [],
        [host],
        [guest, host, agent],
        [host, guest, { ...agent, id: AgentId.make("wrong") }],
        [host, { ...guest, actsFor: host.actsFor }, agent],
      ])
        expect((yield* proof(chain)).reason).toBe("unauthenticated");
      expect(yield* read(ledger)).toEqual([]);
      const extra = { ...to, issuer: id() };
      expect((yield* Effect.flip(run(p.submit(extra, local, body)))).reason).toBe("invalid");
      const sub = "agent:" + encodeURIComponent(agent.id);
      yield* grant(room, "agentUser", sub);
      const prepared = run(send);
      yield* grant(room, "agentUser", sub, "Delete");
      const denied = { _tag: "refused", reason: "denied" };
      expect(yield* prepared).toEqual(denied);
      yield* grant(room, "agentUser", sub);
      expect(yield* run(send)).toEqual(denied);
      expect((yield* Effect.flip(run(p.submit(to, local, "different")))).reason).toBe("conflict");
      expect(JSON.stringify(yield* read(ledger))).not.toContain(body.text);
      expect(yield* read(ledger, inbox)).toHaveLength(0);
      const next = p.submit(to, delivery("next"), body);
      expect((yield* run(next))._tag).toBe("accepted");
      for (const stream of ["os/sends", "os/pending", inbox]) {
        const row = (yield* read(ledger, stream === inbox ? inbox : "os/sends"))[0];
        if (!row) return yield* Effect.die("missing evidence");
        const key = EntryId.make("fake");
        const entry = {
          type: row.type,
          body: row.body,
          metadata: { identity: row.metadata.identity ?? null, writer: { _tag: "runner" } },
        };
        yield* Effect.flip(client.append(stream, key, entry));
        yield* Effect.flip(client.transaction((tx) => tx.append(stream, key, entry)));
      }
      yield* revoke;
      for (const attempt of [send, next, p.submit(to, delivery("new"), body)])
        expect((yield* Effect.flip(run(attempt))).reason).toBe("unauthenticated");
      expect(yield* read(ledger)).toHaveLength(2);
      expect(yield* read(ledger, inbox)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S5 down waits for the original registration and final answers outlive it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const { ledger, guest, start, install, inbox, fact, local } = f;
      const { run, p } = yield* install(
        [guest],
        wrap(ledger, (tx) => ({ ...tx, read: (s, r, o) => tx.read(s, r, { ...o, limit: 1 }) })),
      );
      const { to, pid } = yield* start();
      const send = run(p.submit(to, local, draw.id));
      yield* fact({ _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } });
      const timeout = yield* Effect.forkChild(send);
      yield* Stream.runHead(ledger.follow("os/pending", Revision.make(0)));
      yield* TestClock.adjust("11 seconds");
      expect(yield* Fiber.join(timeout)).toEqual({ _tag: "pending" });
      expect(yield* read(ledger)).toEqual([]);
      expect((yield* Effect.flip(run(p.submit({ ...to, id: id() }, local, draw.id)))).reason).toBe(
        "conflict",
      );
      const retry = yield* Effect.forkChild(send);
      yield* Effect.repeat(Effect.yieldNow, { times: 10 });
      yield* fact({ _tag: "owed", pid });
      const saved = yield* Fiber.join(retry);
      expect(saved._tag).toBe("accepted");
      yield* fact({ _tag: "closing", process: to.name, id: to.id });
      const gone = { _tag: "refused", reason: "NoProcess" };
      expect(yield* run(p.submit(to, delivery("closing"), 0))).toEqual(gone);
      yield* fact({ _tag: "released", process: to.name, id: to.id });
      expect(yield* run(p.submit(to, delivery("released"), 0))).toEqual(gone);
      const next = yield* start("public", "new");
      expect(yield* send).toEqual(saved);
      expect(yield* run(p.submit(to, delivery("old"), 0))).toEqual(gone);
      yield* Effect.flip(run(p.send({ name: to.name, id: to.id }, delivery("past"), draw.id)));
      expect(yield* run(p.submit(to, delivery("past"), draw.id))).toEqual(gone);
      yield* fact({
        _tag: "exited",
        pid: next.pid,
        down: true,
        reason: { _tag: "defect", class: "Stop" },
      });
      const no = yield* Effect.forkChild(run(p.submit(next.to, delivery("no"), 1)));
      yield* Stream.runHead(ledger.follow("os/pending", Revision.make(1)));
      yield* fact({ _tag: "ended", pid: next.pid });
      expect(yield* Fiber.join(no)).toEqual(gone);
      expect(yield* read(ledger, inbox)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S6 decisions and placements survive cuts and race as one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { install, guest, ledger, inbox, start, local, run, p, root } = yield* lab(draw);
      const { to } = yield* start();
      const body = draw.id;
      const send = (source: typeof ledger) =>
        Effect.gen(function* () {
          const current = yield* install([guest], source);
          return yield* current.run(current.p.submit(to, local, body));
        });
      for (const when of ["before", "second"]) {
        const source = wrap(ledger, (tx) => ({
          ...tx,
          append: (s, key, entry) =>
            when === "before" || s === "os/sends"
              ? Result.fail(new BadEntry({ part: "entry" }))
              : tx.append(s, key, entry),
        }));
        expect((yield* Effect.flip(send(source))).reason).toBe("unavailable");
        expect(yield* read(ledger, inbox)).toEqual([]);
        expect(yield* read(ledger)).toEqual([]);
      }
      const lost = Ledger.of({
        ...ledger,
        transaction: (step) => Effect.andThen(ledger.transaction(step), Effect.interrupt),
      });
      yield* Fiber.await(yield* Effect.forkChild(send(lost)));
      const [row] = yield* read(ledger, inbox);
      const answer = yield* send(ledger);
      expect(answer).toEqual({
        _tag: "accepted",
        stream: inbox,
        entry: row?.id,
        position: row?.position,
        revision: row?.revision,
      });
      for (const [i, values] of [
        [body, body],
        [body, body + 1],
        [body + 1, body],
      ].entries()) {
        const key = delivery("race" + i);
        const raced = yield* Effect.forEach(
          values,
          (v) => Effect.result(run(p.submit(to, key, v))),
          { concurrency: "unbounded" },
        );
        const accepted = raced.filter(Result.isSuccess);
        expect(accepted).toHaveLength(i === 0 ? 2 : 1);
        for (const result of raced)
          if (Result.isFailure(result)) expect(result.failure.reason).toBe("conflict");
        if (i === 0) expect(raced[0]).toEqual(raced[1]);
      }
      expect(yield* read(ledger, inbox)).toHaveLength(4);
      expect(yield* read(ledger)).toHaveLength(4);
      const edited = wrap(ledger, (tx) => ({
        ...tx,
        get: (s, k) =>
          s === inbox && k === row?.id
            ? Option.map(tx.get(s, k), (entry) => ({
                ...entry,
                body: {
                  ...Schema.decodeUnknownSync(Schema.JsonObject)(entry.body),
                  message: body + 1,
                },
              }))
            : tx.get(s, k),
      }));
      const check = yield* install([guest], edited);
      for (const result of [
        yield* Effect.result(check.run(check.p.lookup({ issuer: root, local }))),
        yield* Effect.result(check.run(check.p.find())),
        yield* Effect.result(send(edited)),
        yield* Effect.result(check.run(check.p.submit(to, local, body + 1))),
      ])
        expect(result).toMatchObject({ _tag: "Failure", failure: { reason: "unavailable" } });
      for (const broken of [inbox, "os/sends"]) {
        const source = wrap(ledger, (tx) => ({
          ...tx,
          get: (s, k) =>
            s !== broken
              ? tx.get(s, k)
              : s === inbox
                ? Option.none()
                : Option.map(tx.get(s, k), (entry) => ({ ...entry, body: {} })),
        }));
        expect((yield* Effect.flip(send(source))).reason).toBe("unavailable");
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S8 controls are refused before and after decoding, and occupied ids are displaced",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const encoded = Program.make("codec").pipe(
        Program.inputs(Schema.fromJsonString(Schema.Json), () => Effect.void),
      );
      const raw = Program.make("raw").pipe(Program.inputs(Schema.Json, () => Effect.void));
      const { start, run, p, runner, inbox, ledger, fact } = yield* lab(draw, [raw, encoded]);
      for (const program of ["raw", "codec"]) {
        const { to, pid } = yield* start("public", program);
        const down = { _tag: "down", process: to.name, ref: "ref", reason: { _tag: "noproc" } };
        const exit = { _tag: "exit", pid, reason: { _tag: "normal" } };
        const timeout = { _tag: "timeout", ref: "ref", at: "2026-12-04T00:00:00.000Z" };
        for (const [i, control] of [down, exit, timeout].entries()) {
          for (const [j, body] of (program === "raw"
            ? [control]
            : [control, JSON.stringify(control), "broken"]
          ).entries()) {
            const key = delivery(program + i + "-" + j);
            expect(yield* run(p.submit(to, key, body)), key).toEqual({
              _tag: "refused",
              reason: "invalid",
            });
          }
        }
        if (program === "raw") {
          expect(yield* run(p.submit(to, delivery("timer:forged"), 0))).toEqual({
            _tag: "refused",
            reason: "invalid",
          });
          for (const [i, type] of [
            "message",
            "down:" + to.id,
            "exit:" + pid,
            "message:prior",
          ].entries()) {
            const key = EntryId.make("old" + i);
            yield* runner.append(inbox, key, { type, body: draw.id });
            const receipt = yield* run(p.submit(to, delivery(key), draw.id));
            expect(receipt).toMatchObject({ _tag: "accepted" });
            expect(receipt).not.toHaveProperty("entry", key);
          }
        }
        yield* fact({ _tag: "released", process: to.name, id: to.id });
      }
      expect(yield* read(ledger, inbox)).toHaveLength(8);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S9 a new device finds readable admissions and only its own joint refusals",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        host,
        guest,
        room,
        add,
        grant,
        setup,
        start,
        install,
        neighbor,
        ledger,
        inbox,
        name,
        root,
        local,
        computer,
        project,
      } = yield* lab(draw);
      yield* add("public", room, name, "own");
      yield* setup(room);
      yield* grant(room, "reader");
      yield* grant(room, "user");
      const { to } = yield* start(room);
      const issue = yield* install([guest, host]);
      for (const key of [local, delivery("same"), delivery("x".repeat(255))])
        yield* issue.run(issue.p.submit(to, key, draw.id));
      yield* grant(room, "user", undefined, "Delete");
      yield* issue.run(issue.p.submit(to, delivery("no"), draw.id));
      const fresh = yield* install(
        [yield* neighbor],
        wrap(ledger, (tx) => ({ ...tx, read: (s, r) => tx.read(s, r, { limit: 1 }) })),
      );
      const heads = ledger.transaction((tx) =>
        [inbox, "os/sends", "os/pending"].map((s) => tx.head(s)),
      );
      const before = yield* heads;
      const all = yield* fresh.run(fresh.p.find());
      expect(all.map((e) => e.send.local)).toEqual([local, "same", "x".repeat(255), "no"]);
      expect(all.map((e) => e.decision._tag)).toEqual([
        "accepted",
        "accepted",
        "accepted",
        "refused",
      ]);
      for (const row of all) {
        expect(row.to).toEqual(to);
        expect(Object.keys(row).toSorted()).toEqual(["decision", "send", "to"]);
        expect(yield* fresh.run(fresh.p.lookup(row.send))).toEqual(row.decision);
      }
      expect(yield* fresh.run(fresh.p.find("none"))).toEqual([]);
      expect(
        yield* fresh.run(fresh.p.lookup({ issuer: root, local: delivery("missing") })),
      ).toEqual({ _tag: "pending" });
      const other = yield* install([host]);
      expect(yield* other.run(other.p.find())).toEqual(all.slice(-1));
      expect((yield* Effect.flip(other.run(other.p.lookup({ issuer: root, local })))).reason).toBe(
        "denied",
      );
      const foreign = yield* install([guest], ledger, computer, ProjectId.make(project + "new"));
      expect((yield* Effect.flip(foreign.run(foreign.p.find()))).reason).toBe("unauthenticated");
      expect(yield* heads).toEqual(before);
      yield* grant(room, "reader", undefined, "Delete");
      expect(yield* fresh.run(fresh.p.find())).toEqual([]);
      expect(yield* read(ledger, inbox)).toHaveLength(3);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S9 a missing destination remains visible to its requester after the name is taken",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { p, run, start, name, local, root, neighbor, install, host, ledger, inbox, computer } =
        yield* lab(draw);
      const recipient = { name, id: id() };
      const attempt = run(p.send(recipient, local, draw.id));
      yield* Effect.flip(attempt);
      yield* start();
      yield* Effect.flip(attempt);
      const send = { issuer: root, local };
      const decision = { _tag: "refused", reason: "NoProcess" };
      const fresh = yield* install([yield* neighbor]);
      expect(yield* fresh.run(fresh.p.find())).toEqual([
        { send, to: { ...recipient, computer }, decision },
      ]);
      expect(yield* fresh.run(fresh.p.find("public"))).toEqual([]);
      expect(yield* fresh.run(fresh.p.lookup(send))).toEqual(decision);
      const other = yield* install([host]);
      expect(yield* other.run(other.p.find())).toEqual([]);
      expect((yield* Effect.flip(other.run(other.p.lookup(send)))).reason).toBe("denied");
      expect(yield* read(ledger)).toHaveLength(1);
      expect(yield* read(ledger, inbox)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

/** A job in a room of its own, which the guest may use until `lose`. It can go down, or miss its program version. */
const teamed = Effect.fnUntraced(function* (draw: { id: number; word: number; order: boolean }) {
  const f = yield* lab(draw);
  const room = "team" + draw.word;
  yield* f.add("public", room, room, "own");
  yield* f.setup(room);
  yield* f.grant(room, "reader");
  yield* f.grant(room, "user");
  const { to, pid } = yield* f.start(room);
  const place = { project: f.project, place: f.computer };
  const raw = Context.make(Ledger, f.ledger);
  // This host has no version of the job's program.
  const rooms = roomHost(
    { build: undefined, computer: place, programs: [], versions: new Map() },
    f.runner,
    f.root,
    raw,
  );
  const bare = commands(f.runner, place, [f.guest], f.programs, f.root, raw, rooms);
  const life = {
    id: to.id,
    process: to.name,
    journal: to.name + "#" + to.id,
    program: "text",
    place: to.computer,
  };
  const waiting = read(f.ledger, "os/pending");
  /** The first answer of a send, or `waiting` as soon as a request is saved to wait. */
  const first = <A, E>(send: Effect.Effect<A, E, SendDoor>) =>
    Effect.raceFirst(
      f.run(send),
      Stream.runHead(f.ledger.follow("os/pending", Revision.make(0))).pipe(Effect.as("waiting")),
    );
  return {
    ...f,
    to,
    bare,
    waiting,
    first,
    lose: f.grant(room, "user", f.them, "Delete"),
    regain: f.grant(room, "user"),
    down: f.fact({ _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } }),
    back: f.fact({ ...life, _tag: "started", pid: crypto.randomUUID() }),
  };
});
const refusal = { _tag: "refused", reason: "denied" };

it.effect.prop(
  "S11 a sender without use of the room is denied and leaves nothing waiting, whether the job runs, is down or lacks its program version",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* teamed(draw);
      yield* f.lose;
      const denied = Effect.fnUntraced(function* (p: typeof f.p, at: string) {
        const key = delivery(at);
        expect(yield* f.first(p.submit(f.to, key, draw.id)), at).toEqual(refusal);
        expect(yield* f.waiting, at).toEqual([]);
        expect((yield* read(f.ledger)).at(-1)?.body, at).toMatchObject({
          send: { local: key },
          decision: refusal,
        });
      });
      yield* denied(f.p, "running");
      yield* denied(f.bare, "running-without-version");
      yield* f.down;
      yield* denied(f.p, "down");
      yield* denied(f.bare, "down-without-version");
      expect(yield* read(f.ledger, f.inbox)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S11 a sender with use of the room waits for a job that is down or lacks its program version, and is delivered later",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* teamed(draw);
      const absent = f.run(f.bare.admit(f.to, delivery("absent"), draw.id));
      expect(yield* absent).toEqual({ _tag: "pending" });
      yield* f.down;
      const down = f.run(f.p.admit(f.to, f.local, draw.id));
      expect(yield* down).toEqual({ _tag: "pending" });
      expect(yield* f.waiting).toHaveLength(2);
      expect(yield* read(f.ledger)).toEqual([]);
      yield* f.back;
      for (const key of [delivery("absent"), f.local])
        expect((yield* f.run(f.p.admit(f.to, key, draw.id)))._tag, key).toBe("accepted");
      expect(yield* read(f.ledger, f.inbox)).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S11 a waiting send whose sender loses use keeps waiting, and is decided by the use its sender has when the job is back",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* teamed(draw);
      yield* f.down;
      const send = f.run(f.p.admit(f.to, f.local, draw.id));
      expect(yield* send).toEqual({ _tag: "pending" });
      yield* f.lose;
      expect(yield* send).toEqual({ _tag: "pending" });
      expect(yield* f.waiting).toHaveLength(1);
      expect(yield* read(f.ledger)).toEqual([]);
      if (draw.order) yield* f.regain;
      yield* f.back;
      expect(yield* send).toMatchObject(draw.order ? { _tag: "accepted" } : refusal);
      expect(yield* read(f.ledger, f.inbox)).toHaveLength(draw.order ? 1 : 0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S11 a saved decision is replayed as it was, whatever use its sender has now and whether the job is down",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* teamed(draw);
      const accept = f.run(f.p.submit(f.to, f.local, draw.id));
      const refuse = f.run(f.p.submit(f.to, delivery("no"), draw.id));
      const accepted = yield* accept;
      expect(accepted._tag).toBe("accepted");
      yield* f.lose;
      expect(yield* refuse).toEqual(refusal);
      yield* f.down;
      expect(yield* accept).toEqual(accepted);
      yield* f.regain;
      expect(yield* refuse).toEqual(refusal);
      expect(yield* f.waiting).toEqual([]);
      expect(yield* read(f.ledger)).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S11 a script's send to its own child and a send to a shared room wait only with use, and only on their own path",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* teamed(draw);
      const { room, computer } = f.to;
      const register = Effect.fnUntraced(function* (
        name: string,
        {
          role,
          parent,
        }: { role?: "flow"; parent?: { process: string; id: string; pid: string } } = {},
      ) {
        const to = { name: Process.Name.make(name), room, id: id(), computer };
        const pid = Process.Pid.make(crypto.randomUUID());
        const life = {
          id: to.id,
          process: name,
          journal: name + "#" + to.id,
          program: "text",
          place: computer,
          ...(parent ? { parent } : {}),
        };
        for (const body of [
          {
            ...life,
            ...(role ? { role } : {}),
            _tag: "starting",
            room,
            shutdown: 5,
            request: JSON.stringify([parent?.id ?? "app", to.id]),
          },
          { ...life, _tag: "started", pid },
          { _tag: "exited", pid, down: true, reason: { _tag: "defect", class: "Stop" } },
        ])
          yield* f.runner.append("processes/" + name, EntryId.make(crypto.randomUUID()), {
            type: body._tag,
            body,
          });
        return { to, pid };
      });
      const flow = yield* register("parent", { role: "flow" });
      const { to: child } = yield* register("child", {
        parent: { process: flow.to.name, id: flow.to.id, pid: flow.pid },
      });
      const { to: shared } = yield* register("rooms/" + room);
      const metadata = { identity: { _tag: "stamped", senders: [f.guest] } };
      const own = (issuer: typeof flow.to.id, key: string) =>
        f.first(
          f.p.scripts.dispatch(issuer, {
            to: child,
            local: delivery(key),
            message: draw.id,
            metadata,
          }),
        );
      const { read: proof } = yield* (yield* f.browser([f.guest])).open("/public");
      const request = {
        message: draw.id,
        range: { start: 0, end: 0 },
        room: proof,
        selections: [],
        endpoints: [],
        to: shared,
        shared: true,
      } as const;
      const share = (key: string, checked?: typeof request) =>
        f.run(f.p.admit(shared, delivery(key), draw.id, checked));
      const last = Effect.map(read(f.ledger), (rows) => rows.at(-1)?.body);

      // Another path never waits, with use or without.
      yield* own(id(), "other-parent");
      expect(yield* last).toMatchObject({ decision: refusal });
      expect(yield* share("direct")).toEqual(refusal);
      expect(yield* f.waiting).toEqual([]);

      yield* f.lose;
      yield* own(flow.to.id, "child-without");
      expect(yield* last).toMatchObject({
        send: { local: "child-without" },
        decision: refusal,
      });
      expect(yield* share("shared-without", request)).toEqual(refusal);
      expect(yield* f.waiting).toEqual([]);

      yield* f.regain;
      yield* own(flow.to.id, "child-with");
      expect((yield* f.waiting).map((row) => row.body)).toMatchObject([
        { send: { local: "child-with" } },
      ]);
      expect(yield* share("shared-with", request)).toEqual({ _tag: "pending" });
      expect(yield* f.waiting).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: check the size before use, and it is red.
it.effect.prop(
  "S11 a sender without use of the room who sends a message over the size limit gets the answer a small one gets, and only one with use reads the size",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* teamed(draw);
      const large = "x".repeat(200_000);
      const size = expect.stringContaining("The limit is 200 KB.");
      const tried = (p: typeof f.p, local: string) =>
        Effect.result(f.first(p.submit(f.to, delivery(local), large)));
      const both = [
        ["here", f.p],
        ["bare", f.bare],
      ] as const;
      for (const fate of ["runs", "down"]) {
        if (fate === "down") yield* f.down;
        for (const [name, p] of both)
          expect(yield* tried(p, name + fate), name + fate).toMatchObject({
            failure: { reason: "too-large", explanation: size },
          });
        expect(yield* f.waiting, fate).toEqual([]);
        yield* f.lose;
        for (const [name, p] of both)
          expect(yield* tried(p, name + fate), name + fate).toMatchObject({ success: refusal });
        expect(yield* f.waiting, fate).toEqual([]);
        yield* f.regain;
      }
      expect(yield* read(f.ledger, f.inbox)).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plants: check the size of a waiting send before its sender's use, never check it, or let it change its words. Each is red.
it.effect.prop(
  "S11 a send that waits when the size limit is lowered keeps waiting without use, is told the size with use, and is delivered once it fits again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* teamed(draw);
      const lower = commands(
        f.runner,
        { project: f.project, place: f.computer, messageBytes: 1_000 },
        [f.guest],
        f.programs,
        f.root,
      );
      const message = "x".repeat(1_500);
      const tried = (p: Pick<typeof f.p, "admit">) =>
        Effect.result(f.run(p.admit(f.to, f.local, message)));
      const again = f.run(lower.submit(f.to, f.local, message));
      yield* f.down;
      expect(yield* tried(f.p)).toMatchObject({ success: { _tag: "pending" } });
      // Only an answer may change its words while it waits.
      const other = f.run(f.p.admit(f.to, f.local, "other"));
      expect((yield* Effect.flip(other)).reason).toBe("conflict");
      yield* f.lose;
      expect(yield* tried(lower)).toMatchObject({ success: { _tag: "pending" } });
      yield* f.regain;
      expect((yield* Effect.flip(again)).reason).toBe("too-large");
      expect(yield* f.waiting).toHaveLength(1);
      expect(yield* read(f.ledger)).toEqual([]);
      yield* f.back;
      expect(yield* tried(f.p)).toMatchObject({ success: { _tag: "accepted" } });
    }).pipe(Effect.scoped),
  depth,
);
