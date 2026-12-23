import { expect, expectTypeOf, it } from "@effect/vitest";
import { Change, ProjectId } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { EntryId, Ledger, Revision, StorageFailed } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import * as Memory from "@kalfa/transport/memory";
import {
  Deferred,
  Duration,
  Effect,
  Fiber,
  Queue,
  Redacted,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import { connect, gateway } from "./Connection.ts";
import { projectHost } from "./Gateway.ts";
import { type SendDoor } from "./index.ts";
import { delivery, waitFor } from "./node.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { grantOf } from "./Preparation.ts";
import { authority, laptop } from "./Project.test-support.ts";
import { failed } from "./ProjectFile.ts";
import { decisions, facts, setup, setupOwner } from "./RoomFlow.test-support.ts";
import { issue, network, pinOf, place, wire } from "./Routing.test-support.ts";
import { routing } from "./Routing.ts";
import { fingerprint, mail as routed, type Owner } from "./RoutingLedger.ts";
import { id, read, wrap } from "./Send.test-support.ts";
import { failure } from "./Send.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { run } from "./Up.ts";

const outcome = <A, E extends { reason: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.match(effect, { onFailure: (error) => error.reason, onSuccess: () => "sent" });

it.effect.prop(
  "R1 only the owner orders the input while a disconnected laptop can edit",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        A,
        B,
        P,
        a,
        b,
        f,
        left,
        right,
        first,
        last,
        one,
        two,
        third,
        project,
        host,
        open,
        send,
        accepted,
        status,
        mail,
        links,
        mounts,
        local,
      } = yield* network(draw);
      expect(yield* A.mount(mounts[1]!.path)).toEqual(last);
      expect(yield* B.mount(mounts[0]!.path)).toEqual(first);
      const waiting = { _tag: "waiting", owner: last };
      expect(yield* send(A, last, two.to)).toEqual(waiting);
      const x = yield* open(a);
      yield* A.sync(x);
      expect(yield* status(A)).toEqual(waiting);
      expect(yield* send(B, last, two.to, local)).toMatchObject({
        _tag: "decided",
        decision: { _tag: "accepted" },
      });
      expect(yield* mail(b.ledger)).toHaveLength(1);
      expect(yield* mail(a.ledger)).toHaveLength(0);
      expect(yield* mail(f.ledger)).toHaveLength(0);
      yield* send(B, first, one.to);
      yield* send(A, project, third.to, local);
      // The project can stop after dispatch commits, before the first forward.
      const interrupted = routing({
        ledger: f.ledger,
        computer: { project: f.project, place: f.computer },
        root: f.root,
        programs: f.programs,
        host: { ...host, forward: () => Effect.fail(failure("unavailable")) },
        senders: [f.host],
      });
      expect(yield* outcome(send(interrupted, last, two.to))).toBe("unavailable");
      const y = yield* open(b);
      for (const action of [A.sync(x), B.sync(y), A.sync(x), B.sync(y)]) yield* action;
      expect(links).toEqual([left, right]);
      yield* accepted(A);
      yield* accepted(A, local);
      yield* accepted(B);
      yield* accepted(P);
      for (const [ledger, owners] of [
        [a.ledger, [right.issuer]],
        [b.ledger, [right.issuer, left.issuer, f.root]],
        [f.ledger, [left.issuer]],
      ] as const) {
        expect((yield* mail(ledger)).map((e) => e.body)).toMatchObject(
          owners.map((issuer) => ({ send: { issuer } })),
        );
        expect(yield* read(ledger, "processes/" + f.name)).toHaveLength(2);
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 explicit use selects and runs the installed project version through a local prompt",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setupOwner(draw);
      const shadow = yield* setupOwner({ ...draw, id: draw.id + 1 });
      const { rooms } = yield* f.memory();
      const local = yield* shadow.memory();
      const host = yield* projectHost(
        f.ledger,
        f.installed.computer,
        f.root,
        f.installed.programs,
        {
          rooms,
          options: f.options,
        },
      );
      const a = yield* laptop(f.owner);
      const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
      const binding = yield* host.register(prepared);
      expect(shadow.chain[0].actsFor).not.toEqual(binding.sender.actsFor);
      const link = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
      const calls = routing({
        ledger: a.ledger,
        computer: { project: f.project, place },
        root: prepared.issuer,
        binding,
        programs: [],
        senders: [binding.sender],
      });
      const prompt = () => local.prompt(shadow.path, { remote: calls.remote(link) });
      const p = yield* prompt();
      const q = yield* prompt();
      for (const line of [
        "from /public use ci",
        "ci --ticket 2",
        "from /bin use missing",
        "missing --ticket 1",
      ])
        expect(yield* p.line(line)).toMatchObject({ _tag: "refused" });
      for (const shell of [p, q])
        expect(yield* shell.line("from /bin use ci")).toEqual({ _tag: "local" });
      expect(yield* facts(f.ledger)).toEqual([]);
      expect(yield* p.line(f.first, f.key)).toMatchObject({ _tag: "accepted" });
      expect(yield* q.line(f.line(draw.id + 1, "another"), f.key)).toMatchObject({
        _tag: "accepted",
      });
      expect(yield* read(f.ledger)).toHaveLength(2);
      const steps = yield* decisions(f.ledger, 2);
      expect(steps).toMatchObject(
        [0, 1].map(() => ({ result: { _tag: "started" }, senders: [binding.sender] })),
      );
      const issued = (yield* read(f.ledger)).map(
        (e) =>
          Schema.decodeUnknownSync(Schema.Struct({ send: Schema.Struct({ issuer: Process.Id }) }))(
            e.body,
          ).send,
      );
      expect(issued[0]!.issuer).not.toBe(issued[1]!.issuer);
      expect(steps).toMatchObject(issued.map((send) => ({ send })));
      yield* waitFor(() => f.starts.length === 2);
      expect(f.starts).toEqual([draw.id, draw.id + 1]);
      expect(
        (yield* facts(f.ledger)).filter((e) => e.type === "starting").map((e) => e.body),
      ).toMatchObject([{}, ...issued.map(() => ({ program: f.registration, version: f.release }))]);
      expect(shadow.starts).toEqual([]);
      expect(yield* read(shadow.ledger)).toEqual([]);
      const line = {
        id: f.key,
        entry: "prompt" as const,
        source: f.first,
        choices: [{ room: "/bin", name: "ci", origin: { start: 0, end: 2 } }],
      };
      const pin = yield* pinOf(host, binding, f.path);
      const selected = yield* link.exchange({
        _tag: "prepare",
        pin,
        prompt: id(),
        path: f.path,
        line,
      });
      const parallel = yield* link.exchange({
        _tag: "prepare",
        pin,
        prompt: id(),
        path: f.path,
        line,
      });
      if (selected._tag !== "prepared" || parallel._tag !== "prepared")
        return expect.fail("two checked preparations");
      expect(selected.call.send.local).toEqual(parallel.call.send.local);
      expect(selected.call.send.issuer).not.toEqual(parallel.call.send.issuer);
      const changed = { ...selected.call, checked: { ...selected.call.checked!, selections: [] } };
      expect(
        yield* link.exchange({
          _tag: "commit",
          send: selected.call.send,
          fingerprint: fingerprint(changed),
        }),
      ).toMatchObject({ _tag: "failed" });
      for (const relation of ["reader", "user"]) {
        const path = "/public/" + relation;
        yield* f.add("public", relation, relation, "own");
        yield* f.setup(relation);
        const pin = yield* pinOf(host, binding, path);
        const result = yield* link.exchange({ _tag: "prepare", pin, prompt: id(), path, line });
        if (result._tag !== "prepared")
          return expect.fail("expected preparation before revocation");
        yield* f.grant(relation, relation, f.me, "Delete");
        expect(
          yield* link.exchange({
            _tag: "commit",
            send: result.call.send,
            fingerprint: fingerprint(result.call),
          }),
        ).toEqual({ _tag: "refused", reason: "denied" });
      }
      const stale = yield* projectHost(
        f.ledger,
        f.installed.computer,
        f.root,
        f.installed.programs,
        {
          rooms,
          options: {
            direct: new Map([[f.registration, { ...f.selected, version: version(draw.word + 2) }]]),
          },
        },
      );
      const wrong = yield* connect(yield* wire(stale), prepared, yield* a.home.signer(prepared));
      const broken = yield* local.prompt(shadow.path, { remote: calls.remote(wrong) });
      for (const line of ["from /bin use ci", f.second])
        expect(yield* broken.line(line)).toMatchObject({ _tag: "refused" });
      expect(yield* read(f.ledger)).toHaveLength(4);
      expect(f.starts).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 two verified connections prepare the same prompt under one issuer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const { rooms } = yield* f.memory();
      const both = yield* Deferred.make<void>();
      let racing = false;
      let readers = 0;
      const ledger = Ledger.of({
        ...f.ledger,
        transaction: (step) =>
          Effect.suspend(() => {
            let readPrompt = false;
            return wrap(f.ledger, (tx) => ({
              ...tx,
              read: (stream, revision, options) => {
                if (racing && stream === "os/prepared") readPrompt = true;
                return tx.read(stream, revision, options);
              },
            }))
              .transaction(step)
              .pipe(
                Effect.tap(() => {
                  if (!readPrompt) return Effect.void;
                  // Hold the first snapshot until both connections have taken one.
                  return ++readers === 1
                    ? Deferred.await(both)
                    : Deferred.succeed(both, undefined).pipe(Effect.asVoid);
                }),
              );
          }),
      });
      const host = yield* projectHost(ledger, f.installed.computer, f.root, f.installed.programs, {
        rooms,
        options: f.options,
      });
      const a = yield* laptop(f.owner);
      const prepared = yield* a.home.prepare(f.project, f.owner, f.device);
      yield* host.register(prepared);
      const link = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
      const line = {
        id: f.key,
        entry: "prompt" as const,
        source: f.first,
        choices: [{ room: "/bin", name: "ci", origin: { start: 0, end: 2 } }],
      };
      const other = yield* connect(yield* wire(host), prepared, yield* a.home.signer(prepared));
      const pin = yield* pinOf(host, yield* host.register(prepared), f.path);
      const repeated = { pin, _tag: "prepare", prompt: id(), path: f.path, line } as const;
      racing = true;
      const twin = yield* Effect.all([link.exchange(repeated), other.exchange(repeated)], {
        concurrency: 2,
      });
      racing = false;
      expect(twin[0]).toEqual(twin[1]);
      if (twin[0]._tag !== "prepared") return expect.fail("expected one prepared call");
      const commit = {
        _tag: "commit",
        send: twin[0].call.send,
        fingerprint: fingerprint(twin[0].call),
      } as const;
      const receipts = yield* Effect.all([link.exchange(commit), other.exchange(commit)], {
        concurrency: 2,
      });
      expect(receipts[0]).toEqual(receipts[1]);
      expect(receipts[0]._tag).toBe("accepted");
      expect(yield* read(f.ledger)).toHaveLength(1);
      const changedLine = {
        ...repeated,
        line: { ...line, source: f.line(draw.id + 1, "changed") },
      };
      const attempts = yield* Effect.all([link.exchange(repeated), other.exchange(changedLine)], {
        concurrency: 2,
      });
      expect(attempts).toMatchObject([twin[0], { _tag: "failed", reason: "conflict" }]);
      expect(yield* read(f.ledger)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R3 each lost reply reopens the same receipt and pending work yields",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        f,
        A,
        B,
        a,
        b,
        left,
        right,
        last,
        one,
        two,
        make,
        open,
        send,
        accepted,
        status,
        mail,
        local,
        fact,
        start,
      } = yield* network(draw);
      const restartA = () => make(a.ledger, left, [one.to]);
      yield* send(A, last, two.to);
      const x = yield* open(a);
      yield* restartA().sync(x);
      const y = yield* open(b);
      const broken = {
        ...y,
        exchange: (op: Parameters<typeof y.exchange>[0]) =>
          op._tag === "complete" ? Effect.fail(failed("temporary")()) : y.exchange(op),
      };
      expect(yield* outcome(B.sync(broken))).toBe("temporary");
      const original = yield* mail(b.ledger);
      expect(original).toHaveLength(1);
      // A retired input can still replay its original decision.
      yield* make(b.ledger, right, []).sync(yield* open(b));
      const lost = {
        ...x,
        exchange: (op: Parameters<typeof x.exchange>[0]) =>
          x.exchange(op).pipe(Effect.andThen(Effect.fail(failed("temporary")()))),
      };
      yield* Effect.flip(A.sync(lost));
      expect(yield* status(A)).toMatchObject({ _tag: "waiting" });
      yield* fact(b.ledger, {
        _tag: "exited",
        pid: two.pid,
        down: true,
        reason: { _tag: "defect", class: "Stop" },
      });
      yield* send(A, last, two.to, local);
      const refused = delivery("gone");
      const gone = { ...two.to, id: id() };
      yield* send(A, last, gone, refused);
      yield* restartA().sync(yield* open(a));
      yield* make(b.ledger, right, [two.to, gone]).sync(yield* open(b));
      yield* restartA().sync(yield* open(a));
      const before = yield* accepted(A);
      expect(yield* status(A, local)).toMatchObject({ _tag: "waiting" });
      expect(yield* status(A, refused)).toMatchObject({ decision: { _tag: "refused" } });
      yield* fact(b.ledger, { _tag: "ended", pid: two.pid });
      yield* fact(b.ledger, { _tag: "released", process: f.name, id: two.to.id });
      const next = yield* start(b.ledger);
      const replacement = make(b.ledger, right, [next.to, two.to]);
      yield* replacement.sync(y);
      yield* restartA().sync(x);
      expect(yield* status(A, local)).toMatchObject({
        decision: { _tag: "refused", reason: "NoProcess" },
      });
      expect(yield* status(A)).toEqual(before);
      expect(yield* mail(b.ledger)).toEqual(original);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R4 concurrent attempts agree only for an identical owner, chain and request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const {
        A,
        a,
        b,
        left,
        last,
        first,
        one,
        two,
        f,
        send,
        make,
        input,
        open,
        B,
        accepted,
        mail,
      } = yield* network(draw);
      const attempt = send(A, last, two.to);
      const replies = yield* Effect.all([attempt, attempt], { concurrency: 2 });
      expect(replies[0]).toEqual(replies[1]);
      const changed = { ...input(two.to), message: draw.word };
      const agent = yield* f.summon;
      const other = make(a.ledger, left, [one.to], agent);
      const conflicts = [
        send(A, first, two.to),
        send(A, { ...last, prefix: "new" }, two.to),
        issue(A, A.send(last, changed)),
        send(other, last, two.to),
        ...[
          { computer: f.computer },
          { room: "room" },
          { name: Process.Name.make("other") },
          { id: id() },
        ].map((patch) => send(A, last, { ...two.to, ...patch })),
      ];
      const x = yield* open(a);
      const y = yield* open(b);
      for (const conflict of conflicts) expect(yield* outcome(conflict)).toBe("conflict");
      yield* Effect.all([A.sync(x), A.sync(x)], { concurrency: 2 });
      yield* B.sync(y);
      yield* A.sync(x);
      expect(yield* attempt).toEqual(yield* accepted(A));
      for (const conflict of conflicts) expect(yield* outcome(conflict)).toBe("conflict");
      expect(yield* mail(b.ledger)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

const senderRemoved = (draw: Parameters<typeof network>[0]) =>
  Effect.gen(function* () {
    const {
      A,
      B,
      a,
      b,
      left,
      last,
      one,
      two,
      f,
      make,
      send,
      open,
      host,
      mail,
      right,
      local,
      accepted,
    } = yield* network(draw);
    const x = yield* open(a);
    const y = yield* open(b);
    const replacement = yield* laptop(f.owner);
    const other = yield* host.register(
      yield* replacement.home.prepare(f.project, f.owner, f.device),
    );
    const z = yield* open(replacement);
    const substitute = make(replacement.ledger, other, [two.to]);
    const agent = yield* f.summon;
    const delegated = make(a.ledger, left, [one.to], agent);
    const retired = delivery("retired");
    yield* send(delegated, last, { ...two.to, id: id() }, retired);
    yield* send(delegated, last, two.to);
    for (const change of [
      { project: ProjectId.make("other") },
      { root: id() },
      { issuer: id() },
      { prefix: "other" },
      { grant: right.grant },
      { sender: { ...left.sender, key: right.sender.key } },
      { sender: { ...left.sender, actsFor: right.sender.actsFor } },
    ]) {
      expect(yield* outcome(delegated.sync({ ...x, binding: { ...left, ...change } }))).toBe(
        "trust",
      );
    }
    yield* delegated.sync(x);
    yield* substitute.sync(z);
    expect(yield* mail(replacement.ledger)).toHaveLength(0);
    expect((yield* Effect.flip(B.sync(z))).reason).toBe("trust");
    const response = yield* y.exchange({ _tag: "receive" });
    if (response._tag !== "deliver") return expect.fail("expected saved call");
    const call = response.calls[1]!;
    const completion = {
      _tag: "complete",
      call,
      decision: { _tag: "refused", reason: "invalid" },
    } as const;
    for (const attempt of [
      z.exchange(completion),
      x.exchange(completion),
      y.exchange({ ...completion, call: { ...call, message: "changed" } }),
    ])
      expect(yield* attempt).toMatchObject({ _tag: "failed" });

    expect(yield* mail(b.ledger)).toHaveLength(0);
    yield* B.sync(y);
    yield* delegated.sync(x);
    yield* accepted(delegated);
    expect(yield* issue(delegated, delegated.status(retired))).toMatchObject({
      decision: { _tag: "refused", reason: "denied" },
    });
    expect((yield* mail(b.ledger))[0]?.metadata.identity).toEqual({
      _tag: "stamped",
      senders: [agent, left.sender],
    });
    yield* send(delegated, last, two.to, local);
    yield* delegated.sync(x);
    yield* f.leave(agent.id);
    yield* Effect.result(B.sync(y));
    expect((yield* Effect.flip(delegated.sync(x))).reason).toBe("access");
    yield* send(A, last, two.to, delivery("next"));
    yield* A.sync(x);
    yield* f.submit(Change.Revoked.make({ project: f.project, key: left.sender.key }), f.other);
    yield* Effect.result(B.sync(y));
    expect((yield* Effect.flip(A.sync(x))).reason).toBe("access");
    expect(yield* mail(b.ledger)).toHaveLength(1);
  }).pipe(Effect.scoped);
/** The call can't end any other way: nobody gets it, and the sender goes on. */
const receiverRemoved = (draw: Parameters<typeof network>[0]) =>
  Effect.gen(function* () {
    const n = yield* network(draw);
    const { f, A, B, a, b, left, last, one, two, third, project, make, open, send, status } = n;
    const settled = { _tag: "decided", decision: { _tag: "refused", reason: "denied" } };
    const [never, later, again] = ["never", "later", "again"].map((name) => delivery(name));
    const x = yield* open(a);
    const y = yield* open(b);
    yield* send(A, last, two.to);
    yield* A.sync(x);
    // The receiver is off and still in, so the call keeps waiting, also after each side restarts.
    const restarted = () => make(a.ledger, left, [one.to]);
    const reopened = Effect.gen(function* () {
      const computer = { project: f.project, place: f.computer };
      const host = yield* projectHost(f.ledger, computer, f.root, f.programs);
      const p = yield* a.home.saved;
      return yield* connect(yield* wire(host), p, yield* a.home.signer(p));
    });
    for (const link of [x, yield* reopened]) {
      yield* restarted().sync(link);
      expect(yield* status(A)).toEqual({ _tag: "waiting", owner: last });
    }
    // This one is still on the sender alone.
    yield* send(A, last, two.to, never);
    yield* f.submit(Change.Revoked.make({ project: f.project, key: n.right.sender.key }), f.device);
    const replacement = yield* laptop(f.owner);
    const other = yield* n.host.register(
      yield* replacement.home.prepare(f.project, f.owner, f.device),
    );
    expect(yield* outcome(A.sync(x))).toBe("sent");
    for (const local of [f.local, never]) expect(yield* status(A, local)).toEqual(settled);
    expect(yield* read(a.ledger, "os/answers")).toHaveLength(2);
    yield* send(A, project, third.to, later);
    yield* A.sync(x);
    yield* n.accepted(A, later);
    const link = yield* reopened;
    yield* restarted().sync(link);
    yield* send(restarted(), last, two.to, again);
    yield* restarted().sync(link);
    for (const local of [f.local, never, again])
      expect(yield* status(restarted(), local)).toEqual(settled);
    expect(yield* read(a.ledger, "os/answers")).toHaveLength(4);
    // Neither the removed computer nor the one in its place gets or finishes the call.
    const [saved] = [...(yield* routed(f.ledger).all("forward")).values()];
    const completion = {
      _tag: "complete",
      call: saved!.call,
      decision: { _tag: "refused", reason: "invalid" },
    } as const;
    expect((yield* Effect.flip(B.sync(y))).reason).toBe("access");
    expect(yield* y.exchange(completion)).toMatchObject({ _tag: "failed" });
    yield* Effect.flip(open(b));
    const z = yield* open(replacement);
    yield* make(replacement.ledger, other, [two.to]).sync(z);
    expect(yield* z.exchange(completion)).toMatchObject({ _tag: "failed" });
    for (const { ledger } of [b, replacement]) expect(yield* n.mail(ledger)).toHaveLength(0);
    expect(yield* read(f.ledger, "os/completed")).toHaveLength(0);
  }).pipe(Effect.scoped);
it.effect.prop(
  "R5 only the two registered computers and current contributors may finish the call: a removed sender loses access, and a call to a removed receiver is refused",
  draws,
  (draw) => Effect.andThen(senderRemoved(draw), receiverRemoved(draw)),
  depth,
);

it.effect.prop(
  "R5 a receipt that reached the project before its receiver was removed comes through, and one that had not is refused",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, B, a, b, last, right, two, open, send, status, accepted, mail, input } =
        yield* network(draw);
      const x = yield* open(a);
      const y = yield* open(b);
      const late = delivery("late");
      yield* send(A, last, two.to);
      yield* send(A, last, two.to, late);
      yield* A.sync(x);
      let ran: Parameters<typeof y.exchange>[0] | undefined;
      const lost = {
        ...y,
        exchange: (op: Parameters<typeof y.exchange>[0]) => {
          if (op._tag !== "complete" || op.call.send.local !== late) return y.exchange(op);
          ran = op;
          return Effect.fail(failed("temporary")());
        },
      };
      yield* Effect.flip(B.sync(lost));
      // The receiver took both calls. The project knows of the first alone, and the sender of neither.
      expect(yield* read(a.ledger, "os/answers")).toHaveLength(0);
      expect(yield* mail(b.ledger)).toHaveLength(2);
      const [completed] = yield* read(f.ledger, "os/completed");
      yield* f.submit(Change.Revoked.make({ project: f.project, key: right.sender.key }), f.device);
      expect(yield* y.exchange(ran!)).toMatchObject({ _tag: "failed" });
      expect(yield* outcome(A.sync(x))).toBe("sent");
      const got = yield* accepted(A);
      expect(completed?.body).toMatchObject({
        decision: got._tag === "decided" ? got.decision : undefined,
      });
      expect(yield* status(A, late)).toEqual({
        _tag: "decided",
        decision: { _tag: "refused", reason: "denied" },
      });
      // An id already used for another message is still a conflict, not a refusal.
      const changed = { ...input(two.to), message: "changed" };
      expect(yield* x.exchange({ _tag: "route", owner: last, request: changed })).toEqual({
        _tag: "failed",
        reason: "conflict",
      });
      expect(yield* read(f.ledger, "os/completed")).toHaveLength(1);
      expect(yield* read(a.ledger, "os/answers")).toHaveLength(2);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 only a removed receiver refuses a call: any other wrong receiver, a sender without the right, a removed sender or a failed read keeps its answer",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, a, b, left, right, last, host, two, open, input } = yield* network(draw);
      const x = yield* open(a);
      const unregistered = yield* laptop(f.owner);
      const p = yield* unregistered.home.prepare(f.project, f.owner, f.device);
      const revoke = (key: typeof p.key) =>
        f.submit(Change.Revoked.make({ project: f.project, key }), f.device);
      // A receiver that is still in and may not use the room is no removed one.
      const closed = "closed";
      yield* f.add("public", closed, closed, "own");
      for (const relation of ["reader", "user"]) yield* f.grant(closed, relation);
      yield* f.seal(closed);
      // Here the receiver may use the room, and the sender may only read it.
      const barred = "barred";
      yield* f.add("public", barred, barred, "own");
      yield* f.setup(barred);
      yield* f.grant(barred, "reader");
      const large = "x".repeat(200_000);
      const kept = (room: string, message: Schema.Json) =>
        ({
          _tag: "route",
          owner: last,
          request: { ...input(two.to, delivery("kept")), to: { ...two.to, room }, message },
        }) as const;
      // Nobody without the right is told about the size.
      for (const room of [barred, closed])
        for (const message of ["small", large])
          expect(yield* x.exchange(kept(room, message)), room + " " + message.length).toEqual({
            _tag: "failed",
            reason: "denied",
          });
      expect(yield* x.exchange(kept(two.to.room, large))).toEqual({
        _tag: "refused",
        reason: "invalid",
      });
      // A computer key that never registered is no receiver, in or out.
      yield* f.members.submit(yield* grantOf(p));
      yield* revoke(p.key);
      yield* revoke(right.sender.key);
      const route = (owner: Owner, name = "new") =>
        ({ _tag: "route", owner, request: input(two.to, delivery(name)) }) as const;
      expect(yield* x.exchange(route(last))).toEqual({ _tag: "refused", reason: "denied" });
      for (const change of [
        { project: ProjectId.make("other") },
        { root: id() },
        { issuer: id() },
        { prefix: "other" },
        { grant: left.grant },
        { sender: { ...right.sender, key: p.key } },
        { sender: { ...right.sender, key: left.sender.key } },
        { sender: { ...right.sender, actsFor: left.sender.actsFor } },
      ])
        expect(
          yield* x.exchange(route({ ...last, ...change })),
          JSON.stringify(change),
        ).toMatchObject({
          _tag: "failed",
        });
      const computer = { project: f.project, place: f.computer };
      let broken = "";
      const ledger = Ledger.of({
        ...f.ledger,
        read: (stream, ...rest) =>
          stream === broken
            ? Stream.fail(new StorageFailed({ cause: Redacted.make("test") }))
            : f.ledger.read(stream, ...rest),
      });
      const failing = yield* projectHost(ledger, computer, f.root, f.programs);
      for (const stream of ["os/computers", Identity.STREAM]) {
        broken = stream;
        expect(yield* failing.exchange(left, route(last))).toEqual({
          _tag: "failed",
          reason: "unavailable",
        });
      }
      // The sender may no longer use the room, so nothing about the receiver is told.
      yield* f.add("public", f.room, f.name, "own");
      yield* f.setup(f.room);
      const shut = { ...input(two.to, delivery("shut")), to: { ...two.to, room: f.room } };
      expect(yield* x.exchange({ _tag: "route", owner: last, request: shut })).toEqual({
        _tag: "failed",
        reason: "unauthenticated",
      });
      yield* f.submit(Change.Revoked.make({ project: f.project, key: left.sender.key }), f.other);
      expect(yield* x.exchange(route(last))).toMatchObject({ _tag: "failed" });
      expect(yield* host.exchange(left, route(last))).toMatchObject({ _tag: "failed" });
      expect(yield* read(f.ledger, "os/forward")).toHaveLength(0);
      expect(yield* read(b.ledger, f.inbox)).toHaveLength(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R6 unmatched answers, altered history and unauthorized writers cannot settle work",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, b, left, one, two, make, open, send, status, mail, last } =
        yield* network(draw);
      for (const stream of [
        "os/outgoing",
        "os/dispatched",
        "os/forward",
        "os/completed",
        "os/prepared",
        "os/answers",
      ]) {
        for (const source of [f.ledger, f.client])
          yield* Effect.flip(source.append(stream, EntryId.make("bad"), { type: "bad", body: {} }));
      }
      yield* send(A, last, two.to);
      let late = "";
      for (const rewrite of [
        (s: string) => {
          late = s;
          return s.replace(/"ref":"[^"]+"/u, '"ref":"wrong"');
        },
        () => late,
        (s: string) => s.replace("answerCall", "call"),
        (s: string) => s.replace(f.local, "other"),
        (s: string) => s.replace(last.issuer, id()),
        (s: string) => s.replace(two.to.id, id()),
        (s: string) => s.replace('"value":' + draw.id, '"value":-1'),
        (s: string) => s.replace('"ref":', '"extra":1,"ref":'),
        () => "{",
      ]) {
        const link = yield* open(a, rewrite);
        expect(yield* outcome(A.sync(link))).toBe("trust");
        expect(yield* status(A)).toMatchObject({ _tag: "waiting" });
      }
      const breakRow = (ledger: Ledger["Service"], field: string) =>
        wrap(ledger, (tx) => ({
          ...tx,
          read: (s, revision, options) => {
            const page = tx.read(s, revision, options);
            if (s !== "os/outgoing") return page;
            return {
              ...page,
              entries:
                field === "missing"
                  ? []
                  : page.entries.map((row) => ({
                      ...row,
                      [field]: field === "metadata" ? {} : "wrong",
                    })),
            };
          },
        }));
      for (const field of ["missing", "stream", "id", "type", "metadata", "body"]) {
        const broken = make(breakRow(a.ledger, field), left, [one.to]);
        expect((yield* Effect.flip(status(broken))).reason).toBe("unavailable");
      }
      expect(yield* mail(b.ledger)).toHaveLength(0);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 only temporary failure reconnects and a verified return resumes the held request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { A, a, b, f, B, host, left, last, two, open, send, status, accepted, mail } =
        yield* network(draw);
      const input = JSON.stringify({
        version: 1,
        name: "room",
        project: f.project,
        address: "wss://mini.local:4000/",
        ca: yield* authority(),
      });
      yield* send(A, last, two.to);
      const retry = { initial: Duration.millis(10), maximum: Duration.millis(20) };
      const lines: string[] = [];
      const output = (line: string) =>
        Effect.sync(() => {
          lines.push(line);
        });
      for (const reason of ["trust", "access", "unknown", "storage", "file"] as const) {
        let seen = 0;
        const failure = yield* Effect.flip(
          run(
            a.home,
            input,
            () =>
              Effect.suspend(() => {
                seen++;
                return Effect.fail(failed(reason)());
              }),
            output,
            retry,
            undefined,
            A,
          ),
        );
        expect(failure.reason).toBe(reason);
        expect(seen).toBe(1);
        expect(lines.at(-1)).toContain("os." + reason);
        expect(yield* status(A)).toEqual({ _tag: "stopped", reason });
      }
      expect(yield* mail(b.ledger)).toHaveLength(0);
      let tries = 0;
      const reconnect = () => (++tries === 1 ? Effect.fail(failed("temporary")()) : wire(host));
      const worker = yield* Effect.forkScoped(
        run(a.home, input, reconnect, output, retry, undefined, A),
      );
      yield* TestClock.adjust("9 millis");
      expect(tries).toBe(1);
      yield* TestClock.adjust("31 millis");
      expect(tries).toBe(2);
      // Signing can outlast a test clock advance. Wait for the
      // actual project write before letting the other computer pull its mail.
      const recorded = (ledger: Ledger["Service"], stream: string) =>
        Stream.runHead(ledger.follow(stream, Revision.make(0))).pipe(
          Effect.raceFirst(Fiber.join(worker)),
        );
      yield* recorded(f.ledger, "os/forward");
      yield* B.sync(yield* open(b));
      yield* recorded(f.ledger, "os/completed");
      yield* TestClock.adjust("30 millis");
      yield* recorded(a.ledger, "os/answers");
      yield* accepted(A);
      expect((yield* mail(b.ledger))[0]?.body).toMatchObject({
        send: { issuer: left.issuer, local: f.local },
      });
      yield* Fiber.interrupt(worker);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R8 a call whose answer is lost to two project stops keeps one receipt, and withdrawn access ends the return",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { A, a, f, host, left, project, third, send, status, accepted, mail } =
        yield* network(draw);
      const input = JSON.stringify({
        version: 1,
        name: "room",
        project: f.project,
        address: "wss://mini.local:4000/",
        ca: yield* authority(),
      });
      yield* send(A, project, third.to);
      const stopped = new Socket.CloseEvent(draw.order ? 1001 : 1005);
      const lines = yield* Queue.unbounded<string>();
      const settled: unknown[] = [];
      let dials = 0;
      let stop: Effect.Effect<void> = Effect.void;
      // The project saves its answer, then stops before the answer leaves.
      const dial = () =>
        Effect.gen(function* () {
          const losing = ++dials < 3;
          if (dials > 4) return yield* Effect.die("dialed after a refusal");
          const [client, server] = yield* Memory.pair;
          const writer = yield* server.writer;
          stop = Effect.ignore(writer.write(stopped));
          const socket = Socket.make({
            reader: server.reader,
            writer: Effect.succeed({
              writeAll: writer.writeAll,
              write: (frame) => {
                if (typeof frame !== "string" || !/"answerCall".*"accepted"/u.test(frame))
                  return writer.write(frame);
                settled.push(JSON.parse(frame).params.value.outcome);
                return losing ? stop : writer.write(frame);
              },
            }),
          });
          yield* Effect.forkScoped(
            Effect.scoped(gateway(host, socket, Duration.seconds(10))).pipe(Effect.ignore),
          );
          return client;
        });
      const worker = yield* Effect.forkScoped(
        run(
          a.home,
          input,
          dial,
          (line) => Queue.offer(lines, line).pipe(Effect.asVoid),
          { initial: Duration.millis(10), maximum: Duration.millis(20) },
          undefined,
          A,
        ),
      );
      const line = Effect.raceFirst(Queue.take(lines), Fiber.join(worker));
      const ready = `Connected to room as ${f.member}.`;
      for (const lost of [1, 2]) {
        expect(yield* line).toBe(ready);
        expect(yield* line).toBe("Waiting for room.");
        expect(dials).toBe(lost);
        yield* TestClock.adjust("10 millis");
      }
      expect(yield* line).toBe(ready);
      yield* Stream.runHead(a.ledger.follow("os/answers", Revision.make(0))).pipe(
        Effect.raceFirst(Fiber.join(worker)),
      );
      expect(settled).toHaveLength(3);
      expect(new Set(settled.map((outcome) => JSON.stringify(outcome))).size).toBe(1);
      expect(yield* accepted(A)).toMatchObject({ decision: settled[0] });
      expect(yield* mail(f.ledger)).toHaveLength(1);
      // The project comes back, but this computer lost its place meanwhile.
      yield* f.submit(Change.Revoked.make({ project: f.project, key: left.sender.key }), f.other);
      yield* stop;
      expect(yield* line).toBe("Waiting for room.");
      const failure = yield* Effect.flip(Fiber.join(worker)).pipe(
        Effect.raceFirst(Effect.forever(TestClock.adjust("20 millis"))),
      );
      expect(failure.reason).toBe("access");
      expect(yield* Queue.take(lines)).toContain("os.access");
      expect(dials).toBe(4);
      expect(yield* mail(f.ledger)).toHaveLength(1);
      expect(yield* status(A)).toMatchObject({ decision: settled[0] });
    }).pipe(Effect.scoped),
  depth,
);

// Plant: read every failed answer to `receive` or `complete` as a refusal.
it.effect.prop(
  "R9 only a refusal reads as lost access, and trouble on the project's own storage never does",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { A, a, B, b, last, two, open, send, accepted, mail } = yield* network(draw);
      yield* send(A, last, two.to);
      const [x, y] = [yield* open(a), yield* open(b)];
      for (const [reason, seen] of [
        ["unavailable", "storage"],
        ["denied", "access"],
      ] as const) {
        const answering = (link: typeof x, tag: string): typeof x => ({
          ...link,
          exchange: (op) =>
            op._tag === tag ? Effect.succeed({ _tag: "failed", reason }) : link.exchange(op),
        });
        expect(yield* outcome(A.sync(answering(x, "route")))).toBe(seen);
        expect(yield* outcome(A.sync(answering(x, "receive")))).toBe(seen);
        expect(yield* outcome(B.sync(answering(y, "complete")))).toBe(seen);
      }
      // The trouble passes, and the call still arrives once.
      yield* B.sync(y);
      yield* A.sync(x);
      yield* accepted(A);
      expect(yield* mail(b.ledger)).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

// The same worker the installed terminal runs, with a count of the times it dialed.
it.effect.prop(
  "R10 a saved call to a removed computer is refused, the next one goes out once, and only the sender's own removal ends its connection",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const { f, A, a, left, right, last, project, third, host, send, status, accepted, mail } =
        yield* network(draw);
      const input = JSON.stringify({
        version: 1,
        name: "room",
        project: f.project,
        address: "wss://mini.local:4000/",
        ca: yield* authority(),
      });
      let dials = 0;
      let syncs = 0;
      const counted: typeof host = {
        ...host,
        exchange: (binding, op) => {
          if (op._tag === "receive") syncs++;
          return host.exchange(binding, op);
        },
      };
      const retry = { initial: Duration.millis(10), maximum: Duration.millis(20) };
      const online = Effect.forkScoped(
        run(
          a.home,
          input,
          () => {
            dials++;
            return wire(counted);
          },
          () => Effect.void,
          retry,
          undefined,
          A,
        ),
      );
      const removed = Change.Revoked.make({ project: f.project, key: right.sender.key });
      yield* f.submit(removed, f.device);
      for (const round of [1, 2]) {
        // Both are saved while the sender is off, and the one nobody can take comes first.
        const [never, works] = [delivery("never" + round), delivery("works" + round)];
        yield* send(A, last, third.to, never);
        yield* send(A, project, third.to, works);
        const order = [...(yield* routed(a.ledger).pending("outgoing")).values()];
        expect(order.filter((item) => !item.decision).map((item) => item.call.send.local)).toEqual([
          never,
          works,
        ]);
        const worker = yield* online;
        const turns = (done: Effect.Effect<boolean, unknown>) =>
          Effect.repeat(Effect.andThen(TestClock.adjust("10 millis"), Effect.orDie(done)), {
            until: (value) => value,
          }).pipe(Effect.raceFirst(Fiber.join(worker)));
        const answers = read(a.ledger, "os/answers");
        yield* turns(Effect.map(answers, (rows) => rows.length === round * 2));
        expect(yield* status(A, never)).toEqual({
          _tag: "decided",
          decision: { _tag: "refused", reason: "denied" },
        });
        yield* accepted(A, works);
        // It goes on through more turns of its own sync, and sends nothing again.
        const synced = syncs;
        yield* turns(Effect.sync(() => syncs >= synced + 3));
        expect(worker.pollUnsafe()).toBeUndefined();
        expect(dials).toBe(round);
        expect(yield* mail(f.ledger)).toHaveLength(round);
        expect(yield* read(a.ledger, "os/answers")).toHaveLength(round * 2);
        if (round === 1) yield* Fiber.interrupt(worker);
        else {
          yield* f.submit(
            Change.Revoked.make({ project: f.project, key: left.sender.key }),
            f.other,
          );
          const failure = yield* Effect.flip(Fiber.join(worker)).pipe(
            Effect.raceFirst(Effect.forever(TestClock.adjust("10 millis"))),
          );
          expect(failure.reason).toBe("access");
          expect(dials).toBe(round);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R11 a sender removed at any moment while its call is taken in leaves the receiver connected, and only the receiver's own removal ends it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const moment of ["before receive", "before complete", "after complete"]) {
        const { f, A, B, a, b, left, right, last, project, third, two, open, send, ...n } =
          yield* network(draw);
        const x = yield* open(a);
        const y = yield* open(b);
        yield* send(A, last, two.to);
        yield* A.sync(x);
        const revoke = f
          .submit(Change.Revoked.make({ project: f.project, key: left.sender.key }), f.other)
          .pipe(Effect.orDie);
        const [when, tag] = moment.split(" ");
        const link: typeof y = {
          ...y,
          exchange: (op) => {
            if (op._tag !== tag) return y.exchange(op);
            return when === "before"
              ? Effect.andThen(revoke, y.exchange(op))
              : Effect.tap(y.exchange(op), () => revoke);
          },
        };
        expect(yield* outcome(B.sync(link)), moment).toBe("sent");
        expect(yield* n.mail(b.ledger)).toHaveLength(moment === "before receive" ? 0 : 1);
        expect(yield* read(f.ledger, "os/completed")).toHaveLength(
          moment === "after complete" ? 1 : 0,
        );
        // The receiver still sends, on the same connection and with nothing in between.
        yield* send(B, project, third.to);
        expect(yield* outcome(B.sync(y)), moment).toBe("sent");
        yield* n.accepted(B);
        yield* f.submit(
          Change.Revoked.make({ project: f.project, key: right.sender.key }),
          f.device,
        );
        expect(yield* outcome(B.sync(y)), moment).toBe("access");
      }
    }).pipe(Effect.scoped),
  depth,
);

it("type: sending requires a door and serving requires a scope", () => {
  type Calls = ReturnType<typeof routing>;
  expectTypeOf<Effect.Services<ReturnType<Calls["send"]>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<ReturnType<Calls["status"]>>>().toEqualTypeOf<SendDoor>();
  expectTypeOf<Effect.Services<ReturnType<Calls["serve"]>>>().toEqualTypeOf<Scope.Scope>();
});
