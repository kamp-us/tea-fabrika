import { expect, it } from "@effect/vitest";
import {
  AgentId,
  AgentName,
  Change,
  HumanId,
  ProjectId,
  Sender,
  Signed,
  SignIn,
} from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { Ledger } from "@kalfa/ledger";
import { Context, Effect, Option, Result, Struct } from "effect";
import { TestClock } from "effect/testing";

import { projectHost } from "./Gateway.ts";
import { membership, removal, submit } from "./MiniMember.ts";
import { target as receiver } from "./MiniReceiver.ts";
import { delivery } from "./node.test-support.ts";
import { laptop } from "./Project.test-support.ts";
import {
  all,
  copy,
  encoded,
  everyPlace,
  interposed,
  key,
  list,
  remove,
  removes,
  world,
  type Computer,
  type Draw,
  type World,
} from "./Removal.test-support.ts";
import { setup } from "./RoomFlow.test-support.ts";
import { pinOf, place } from "./Routing.test-support.ts";
import { type Call, mail } from "./RoutingLedger.ts";
import { id } from "./Send.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

const drawn = <A>(draw: Draw, items: readonly A[]) => items[(draw.id + draw.word) % items.length]!;
const address = () => ({ room: receiver.room, name: receiver.name, computer: place, id: id() });
const personal = ({ binding }: Computer) => ({ _tag: "personal", ...binding }) as const;
const agent = (name: string) => ({ id: AgentId.make("agent:" + name), name: AgentName.make(name) });
const summon = (w: World, name: string, { device }: Computer) =>
  w.submit(Change.Joined.make({ project: w.project, agent: agent(name) }), device);
/** The computer ends its own access, as `revoke-self` and `apply remove.json` do. */
const leave = Effect.fnUntraced(function* (w: World, { prepared, device }: Computer) {
  yield* removal(w.members, prepared, yield* w.revoke(prepared.key, device));
});
const works = Effect.fnUntraced(function* (w: World, computer: Computer, on = w.host) {
  const link = yield* w.enter(on, computer);
  expect((yield* link.exchange({ _tag: "receive" }))._tag).toBe("deliver");
});

it.effect.prop(
  "R1 a person removes their own computers from another of their own, the owner also a member's, and nobody else any",
  draws,
  (draw) =>
    Effect.gen(function* () {
      for (const counts of [
        { a: 1, b: 1, c: 1 },
        { a: 2, b: 2, c: 1 },
      ]) {
        const w = yield* world(draw, counts);
        const may = (by: Computer, target: Computer) =>
          by !== target &&
          (by.human === target.human || (by.human === "a" && target.human !== "a"));
        const pairs = w.computers.flatMap((by) =>
          w.computers.map((target) => [by, target] as const),
        );
        const before = yield* all(w.ledger);
        for (const by of w.computers) {
          const link = yield* w.enter(w.host, by);
          const rows = yield* list(link);
          expect(rows.map((row) => row.removal !== undefined)).toEqual(
            w.computers.map((target) => may(by, target)),
          );
          for (const target of w.computers)
            if (!may(by, target))
              expect(
                yield* remove(link, target.number, yield* w.revoke(target.device.key, by.device)),
              ).toBe("refused");
        }
        expect(yield* all(w.ledger)).toEqual(before);
        for (const [by, target] of pairs.filter(([by, target]) => may(by, target))) {
          const ledger = yield* copy(w.ledger);
          const host = yield* w.open(ledger);
          expect(yield* removes(w, yield* w.enter(host, by), by, target.number)).toBe("removed");
          const now = Option.getOrThrow(yield* (yield* membership(ledger)).view);
          expect(w.computers.filter((c) => Option.isNone(now.sender(c.prepared.key)))).toEqual([
            target,
          ]);
        }
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R2 a refused caller changes nothing: another person, project, key, text, signer or no signature",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 2, b: 2, c: 1 });
      const [a1, a2] = w.of("a") as [Computer, Computer];
      const [b1, b2] = w.of("b") as [Computer, Computer];
      const [c1] = w.of("c") as [Computer];
      const { revoke, project } = w;
      const fine = b1.device.key;
      const change = Change.Revoked.make({ project, key: fine });
      const other = yield* Signed.make(change, a1.device);
      const link = yield* w.enter(w.host, a1);
      const before = yield* all(w.ledger);
      const attempts: [Computer, number, string][] = [
        // Right text, wrong hand: a device this connection doesn't hold.
        [a1, b1.number, yield* revoke(fine, a2.device)],
        [a1, b1.number, yield* revoke(fine, b2.device)],
        [a1, b1.number, yield* revoke(fine, w.command)],
        [a1, b1.number, yield* revoke(fine, yield* key)],
        [c1, b1.number, yield* revoke(fine, c1.device)],
        [c1, b1.number, yield* revoke(fine, a1.device)],
        [b1, a1.number, yield* revoke(a1.device.key, b1.device)],
        // Right hand, wrong text.
        [a1, b1.number, yield* revoke(fine, a1.device, ProjectId.make("other"))],
        [a1, b1.number, yield* revoke(b2.device.key, a1.device)],
        [a1, b1.number, yield* revoke(b1.prepared.key, a1.device)],
        [a1, b1.number, yield* revoke(w.command.key, a1.device)],
        [a1, b2.number, yield* revoke(fine, a1.device)],
        [a1, w.computers.length + 1, yield* revoke(fine, a1.device)],
        [a1, 0, yield* revoke(fine, a1.device)],
        [a1, a1.number, yield* revoke(a1.prepared.key, a1.device)],
        [
          a1,
          b1.number,
          encoded(
            yield* Signed.make(
              Change.Granted.make({ project, key: (yield* key).key, kind: "human" }),
              a1.device,
            ),
          ),
        ],
        // No good signature.
        [a1, b1.number, "unsigned"],
        [a1, b1.number, JSON.stringify(change)],
        [a1, b1.number, encoded(new Signed.Signed({ ...other, body: other.body + " " }))],
        [a1, b1.number, encoded(other).replace("{", "{ ")],
        [
          a1,
          b1.number,
          encoded(
            new Signed.Signed({
              ...other,
              signature: (yield* Signed.make(change, a2.device)).signature,
            }),
          ),
        ],
      ];
      for (const [index, [by, number, revoked]] of attempts.entries())
        expect(
          yield* remove(by === a1 ? link : yield* w.enter(w.host, by), number, revoked),
          "attempt " + index,
        ).toBe("refused");
      expect(yield* all(w.ledger)).toEqual(before);
      expect(yield* remove(link, b1.number, encoded(other))).toBe("removed");
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R3 a computer that is off is removed: its next request and its next sign-in fail, with its old file and grant",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 1 });
      const [a] = w.of("a") as [Computer];
      const [b] = w.of("b") as [Computer];
      // A connection that was open before is no way around the removal either.
      const old = yield* w.enter(w.host, b);
      expect(yield* removes(w, yield* w.enter(w.host, a), a, b.number)).toBe("removed");
      const after = yield* all(w.ledger);
      for (const op of [
        { _tag: "receive" },
        { _tag: "computers" },
        {
          _tag: "route",
          owner: personal(a),
          request: { to: address(), local: delivery("late" + draw.id), message: draw.word },
        },
        { _tag: "submit", request: { to: address(), local: delivery("sub"), message: draw.word } },
      ] as const)
        expect((yield* old.exchange(op))._tag).toBe("failed");
      for (const host of [w.host, yield* w.open()]) {
        yield* Effect.flip(w.enter(host, b));
        yield* Effect.flip(host.register(b.prepared));
        yield* works(w, a, host);
      }
      expect(yield* all(w.ledger)).toEqual(after);
      expect(yield* w.isIn(b.device.key)).toBe(false);
      expect(yield* w.isIn(b.prepared.key)).toBe(false);
    }).pipe(Effect.scoped),
  depth,
);

/** The removal as a second host on the same Ledger would save it. */
const taken = Effect.fnUntraced(function* (ledger: Ledger["Service"], signed: Signed.Signed) {
  yield* (yield* membership(ledger)).submit(signed);
});
const settled = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const saved = yield* all(ledger);
  const gone = saved.find((e) => e.stream === Identity.STREAM && e.type === "revoked")!;
  return { gone, late: saved.filter((e) => e.position > gone.position) };
});

it.effect.prop(
  "R4 a removal at any place among a write's steps comes before it, and saves nothing of it, or after it",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 1 });
      const [a] = w.of("a") as [Computer];
      const [b] = w.of("b") as [Computer];
      const signed = yield* Signed.make(
        Change.Revoked.make({ project: w.project, key: b.device.key }),
        a.device,
      );
      const request = (name: string) => ({
        to: address(),
        local: delivery(name),
        message: draw.word,
      });
      const here = { _tag: "project", project: w.project, root: w.root } as const;
      // One call by `a` waits for `b`, and one of the project's own is too large to forward.
      const waiting = yield* w.enter(w.host, a);
      yield* waiting.exchange({ _tag: "route", owner: personal(b), request: request("ask") });
      const pulled = yield* (yield* w.enter(w.host, b)).exchange({ _tag: "receive" });
      if (pulled._tag !== "deliver") return expect.fail("no call to answer");
      const answered = yield* copy(w.ledger);
      const host = Sender.cases.command.make({ key: w.command.key, actsFor: HumanId.make("a") });
      const { runner } = yield* stamped(Context.make(Ledger, answered), [host]);
      const own: Call = {
        origin: here,
        owner: personal(b),
        send: { issuer: w.root, local: delivery("own") },
        senders: [host],
        to: address(),
        message: "x".repeat(200),
      };
      yield* mail(runner).put("outgoing", { call: own });
      for (const [stream, source, op] of [
        ["os/forward", w.ledger, { _tag: "route", owner: personal(a), request: request("write") }],
        ["os/sends", w.ledger, { _tag: "route", owner: here, request: request("write") }],
        ["os/sends", w.ledger, { _tag: "submit", request: request("write") }],
        [
          "os/completed",
          w.ledger,
          {
            _tag: "complete",
            call: pulled.calls[0]!,
            decision: { _tag: "refused", reason: "invalid" },
          },
        ],
        ["os/answers", answered, { _tag: "receive" }],
      ] as const) {
        const seen = new Set<string>();
        yield* everyPlace((at) =>
          Effect.gen(function* () {
            const ledger = yield* copy(source);
            const start = (yield* all(ledger)).filter((e) => e.stream === stream).length;
            const point = interposed(ledger, at, taken(ledger, signed));
            const link = yield* w.enter(yield* w.open(point.ledger, 100), b);
            point.arm();
            const reply = yield* link.exchange(op);
            const done = point.past();
            yield* point.finish;
            const { late } = yield* settled(ledger);
            const kept = (yield* all(ledger)).filter((e) => e.stream === stream).length > start;
            expect(late, stream + " at " + at).toEqual([]);
            if (op._tag !== "receive") expect(reply._tag !== "failed").toBe(kept);
            seen.add(kept ? "kept" : "refused");
            return done;
          }).pipe(Effect.scoped),
        );
        expect(seen, stream).toEqual(new Set(["refused", "kept"]));
      }
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R4 a removal at any place while a line is prepared saves the line before it or not at all",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* setup(draw);
      const programs = f.installed.programs;
      const { home } = yield* laptop(f.owner);
      const prepared = yield* home.prepare(f.project, f.owner, f.device);
      const from = yield* projectHost(f.ledger, f.installed.computer, f.root, programs);
      const binding = yield* from.register(prepared);
      const signed = yield* Signed.make(
        Change.Revoked.make({ project: f.project, key: prepared.key }),
        f.device,
      );
      const seen = new Set<string>();
      yield* everyPlace((at) =>
        Effect.gen(function* () {
          const ledger = yield* copy(f.ledger, programs);
          const { rooms } = yield* f.memory(undefined, ledger);
          const point = interposed(ledger, at, taken(ledger, signed));
          const host = yield* projectHost(point.ledger, f.installed.computer, f.root, programs, {
            rooms,
            options: f.options,
          });
          const pin = yield* pinOf(host, binding, f.path);
          point.arm();
          const reply = yield* host.exchange(binding, {
            _tag: "prepare",
            pin,
            prompt: id(),
            path: f.path,
            line: {
              id: f.key,
              entry: "prompt",
              source: f.first,
              choices: [{ room: "/bin", name: "ci", origin: { start: 0, end: 2 } }],
            },
          });
          const done = point.past();
          yield* point.finish;
          const { late } = yield* settled(ledger);
          const kept = (yield* all(ledger)).some((e) => e.stream === "os/prepared");
          expect(late, "at " + at).toEqual([]);
          expect(reply._tag === "prepared").toBe(kept);
          seen.add(reply._tag);
          return done;
        }).pipe(Effect.scoped),
      );
      expect(seen).toEqual(new Set(["failed", "prepared"]));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R4 a removal at any place among the steps of a sign-in ends it there or at its next request",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 1 });
      const [a] = w.of("a") as [Computer];
      const [b] = w.of("b") as [Computer];
      const signed = yield* Signed.make(
        Change.Revoked.make({ project: w.project, key: b.device.key }),
        a.device,
      );
      const seen = new Set<string>();
      yield* everyPlace((at) =>
        Effect.gen(function* () {
          const ledger = yield* copy(w.ledger);
          const point = interposed(ledger, at, taken(ledger, signed));
          const host = yield* w.open(point.ledger);
          point.arm();
          const link = yield* Effect.result(w.enter(host, b));
          seen.add(link._tag);
          const done = point.past();
          yield* point.finish;
          if (Result.isSuccess(link))
            expect((yield* link.success.exchange({ _tag: "receive" }))._tag).toBe("failed");
          yield* Effect.flip(w.enter(host, b));
          return done;
        }).pipe(Effect.scoped),
      );
      expect(seen).toEqual(new Set(["Success", "Failure"]));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R4 a second removal at any place is told so and adds nothing, and a signer who is out removes nobody",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 2, b: 2 });
      const [a1, a2] = w.of("a") as [Computer, Computer];
      const [b1, b2] = w.of("b") as [Computer, Computer];
      const line = yield* w.revoke(b1.device.key, a1.device);
      yield* everyPlace((at) =>
        Effect.gen(function* () {
          const ledger = yield* copy(w.ledger);
          const by = drawn(draw, [a2, b2]);
          const second = yield* w.enter(yield* w.open(ledger), by);
          const replies: string[] = [];
          const point = interposed(
            ledger,
            at,
            Effect.gen(function* () {
              replies.push(
                yield* remove(second, b1.number, yield* w.revoke(b1.device.key, by.device)),
              );
            }),
          );
          const link = yield* w.enter(yield* w.open(point.ledger), a1);
          point.arm();
          replies.push(yield* remove(link, b1.number, line));
          const done = point.past();
          yield* point.finish;
          expect(replies.toSorted(), "at " + at).toEqual(["already", "removed"]);
          const revoked = (yield* w.changes(ledger)).filter((e) => e.type === "revoked");
          expect(revoked).toHaveLength(1);
          // The reply was lost, so the same line comes again.
          expect(yield* remove(link, b1.number, line)).toBe("already");
          expect(yield* w.changes(ledger)).toHaveLength((yield* w.changes()).length + 1);
          return done;
        }).pipe(Effect.scoped),
      );
      const seen = new Set<string>();
      yield* everyPlace((at) =>
        Effect.gen(function* () {
          const ledger = yield* copy(w.ledger);
          // `b` drops one of two computers from the other, and the owner drops that other one.
          const drop = yield* Signed.make(
            Change.Revoked.make({
              project: w.project,
              // The computer's key alone, so only the connection says that it is out.
              key: draw.order ? b2.prepared.key : b2.device.key,
            }),
            a1.device,
          );
          const point = interposed(ledger, at, taken(ledger, drop));
          const link = yield* w.enter(yield* w.open(point.ledger), b2);
          point.arm();
          const reply = yield* remove(link, b1.number, yield* w.revoke(b1.device.key, b2.device));
          const done = point.past();
          yield* point.finish;
          const { late } = yield* settled(ledger);
          const revoked = (yield* w.changes(ledger)).filter((e) => e.type === "revoked");
          expect(late).toHaveLength(reply === "removed" ? 1 : 0);
          expect(revoked, "at " + at).toHaveLength(reply === "removed" ? 2 : 1);
          if (reply === "removed")
            expect(revoked[1]?.body).toMatchObject({ signed: { key: a1.device.key } });
          else expect(reply).toBe("failed");
          seen.add(reply);
          return done;
        }).pipe(Effect.scoped),
      );
      expect(seen).toEqual(new Set(["removed", "failed"]));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 a replacement and every other computer keep working when an old removal comes again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 2 });
      const [a] = w.of("a") as [Computer];
      const [b1, b2] = w.of("b") as [Computer, Computer];
      const link = yield* w.enter(w.host, a);
      const other = yield* w.enter(w.host, b2);
      // The other computer already holds a call by the one that leaves.
      yield* (yield* w.enter(w.host, b1)).exchange({
        _tag: "route",
        owner: personal(b2),
        request: { to: address(), local: delivery("last"), message: draw.word },
      });
      const pulled = yield* other.exchange({ _tag: "receive" });
      if (pulled._tag !== "deliver") return expect.fail("no call");
      const line = yield* w.revoke(b1.device.key, a.device);
      expect(yield* remove(link, b1.number, line)).toBe("removed");
      // It answers that call after the removal. Nothing is saved, and it goes on.
      const decision = { _tag: "refused", reason: "NoProcess" } as const;
      const [call] = pulled.calls;
      const before = yield* all(w.ledger);
      expect(yield* other.exchange({ _tag: "complete", call: call!, decision })).toEqual(decision);
      expect(
        yield* other.exchange({ _tag: "complete", call: { ...call!, message: "new" }, decision }),
      ).toMatchObject({ _tag: "failed" });
      expect(yield* all(w.ledger)).toEqual(before);
      expect(yield* other.exchange({ _tag: "receive" })).toEqual({ _tag: "deliver", calls: [] });

      // The same person's next computer, on a device let in by one they have or by a new invite.
      const human = HumanId.make("b");
      let device = yield* key;
      if (draw.order)
        yield* w.submit(
          Change.Granted.make({ project: w.project, key: device.key, kind: "human" }),
          b2.device,
        );
      else device = yield* w.invited(human, "sameHuman");
      const next = yield* w.add(human, device);
      const stays = draw.order ? [a, b2, next] : [a, next];
      const head = (yield* all(w.ledger)).length;
      expect(yield* remove(link, b1.number, line)).toBe("already");
      expect(yield* remove(link, next.number, line)).toBe("refused");
      expect(yield* all(w.ledger)).toHaveLength(head);
      for (const host of [w.host, yield* w.open()])
        for (const computer of stays) yield* works(w, computer, host);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 a removed sender's old call never keeps another computer from its calls",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 1, c: 1 });
      const [a] = w.of("a") as [Computer];
      const [b] = w.of("b") as [Computer];
      const [c] = w.of("c") as [Computer];
      const { id: agentId, name } = agent("scout");
      yield* w.submit(
        Change.Joined.make({ project: w.project, agent: { id: agentId, name } }),
        b.device,
      );
      const host = Sender.cases.command.make({ key: w.command.key, actsFor: a.human });
      const helper = Sender.cases.agent.make({ id: agentId, name, actsFor: b.human });
      const outgoing = Effect.fnUntraced(function* (
        local: string,
        senders: Call["senders"],
        message: string,
      ) {
        const { runner } = yield* stamped(Context.make(Ledger, w.ledger), senders);
        yield* mail(runner).put("outgoing", {
          call: {
            origin: { _tag: "project", project: w.project, root: w.root },
            owner: personal(c),
            send: { issuer: w.root, local: delivery(local) },
            senders,
            to: address(),
            message,
          },
        });
      });
      // Too large to forward, so the project answers its own call as `c` asks for its calls.
      yield* outgoing("old", [helper, host], "x".repeat(200));
      yield* outgoing("new", [host], "y");
      const signed = yield* Signed.make(
        Change.Revoked.make({ project: w.project, key: b.device.key }),
        a.device,
      );
      const seen = new Set<number>();
      yield* everyPlace((at) =>
        Effect.gen(function* () {
          const ledger = yield* copy(w.ledger);
          const point = interposed(ledger, at, taken(ledger, signed));
          const link = yield* w.enter(yield* w.open(point.ledger, 100), c);
          point.arm();
          const reply = yield* link.exchange({ _tag: "receive" });
          const done = point.past();
          yield* point.finish;
          expect(reply, "at " + at).toMatchObject({ _tag: "deliver", calls: [{ message: "y" }] });
          const { late } = yield* settled(ledger);
          expect(late.filter((e) => e.stream === "os/answers")).toEqual([]);
          seen.add((yield* all(ledger)).filter((e) => e.stream === "os/answers").length);
          return done;
        }).pipe(Effect.scoped),
      );
      expect(seen).toEqual(new Set([0, 1]));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R5 a receiver removed at any place among a call's steps leaves it waiting or refused, never the sender without access",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 1 });
      const [a] = w.of("a") as [Computer];
      const [b] = w.of("b") as [Computer];
      const signed = yield* Signed.make(
        Change.Revoked.make({ project: w.project, key: b.device.key }),
        a.device,
      );
      const seen = new Set<string>();
      yield* everyPlace((at) =>
        Effect.gen(function* () {
          const ledger = yield* copy(w.ledger);
          const point = interposed(ledger, at, taken(ledger, signed));
          const link = yield* w.enter(yield* w.open(point.ledger), a);
          const call = {
            _tag: "route",
            owner: personal(b),
            request: { to: address(), local: delivery("ask"), message: draw.word },
          } as const;
          point.arm();
          const reply = yield* link.exchange(call);
          const done = point.past();
          yield* point.finish;
          expect(["pending", "refused"], "at " + at).toContain(reply._tag);
          expect((yield* settled(ledger)).late).toEqual([]);
          const refused = { _tag: "refused", reason: "denied" };
          for (const _ of [1, 2]) expect(yield* link.exchange(call)).toEqual(refused);
          seen.add(reply._tag);
          return done;
        }).pipe(Effect.scoped),
      );
      expect(seen).toEqual(new Set(["pending", "refused"]));
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R6 the agents a removed device let in leave with it, and every other agent stays",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 2 });
      const [a] = w.of("a") as [Computer];
      const [b1, b2] = w.of("b") as [Computer, Computer];
      const { project } = w;
      for (const [name, device] of [
        ["scout", b1.device],
        ["other", b2.device],
        ["forge", b1.device],
        ["mine", a.device],
        ["left", b1.device],
      ] as const)
        yield* w.submit(Change.Joined.make({ project, agent: agent(name) }), device);
      yield* w.submit(Change.Left.make({ project, agent: agent("left").id }), b2.device);
      yield* w.submit(
        Change.Granted.make({
          project,
          key: (yield* key).key,
          kind: "agent",
          agent: agent("keyed"),
        }),
        b1.device,
      );
      const link = yield* w.enter(w.host, a);
      const leaves = (yield* list(link)).map((row) => row.removal?.agents.toSorted());
      expect(leaves).toEqual(
        w.computers.map((c) =>
          c === b1 ? ["forge", "keyed", "scout"] : c === b2 ? ["other"] : undefined,
        ),
      );
      expect(yield* removes(w, link, a, b1.number)).toBe("removed");
      const now = yield* w.view;
      expect(now.agentsFor(b1.human).map((each) => each.name)).toEqual(["other"]);
      expect(now.agentsFor(a.human).map((each) => each.name)).toEqual(["mine"]);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R7 only the computer's key goes when its device also let in another computer or the project's own key",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 2, b: 1 });
      const [first] = w.of("b") as [Computer];
      const { project } = w;
      const shared = yield* w.add(first.human, first.device);
      const [gone, stays] = draw.order ? [first, shared] : [shared, first];
      yield* w.submit(Change.Joined.make({ project, agent: agent("scout") }), first.device);
      // `a`'s first device let in the key the project itself runs on. The second one removes it.
      const mine = w.of("a");
      const granted = (yield* w.view).keys.find((k) => k.id === w.command.key)!;
      const creator = mine.find(
        (c) => granted.origin._tag === "granted" && c.device.key === granted.origin.grantedBy,
      )!;
      const by = mine.find((c) => c !== creator)!;
      const link = yield* w.enter(w.host, by);
      expect((yield* list(link)).find((row) => row.number === gone.number)?.removal).toEqual({
        key: gone.prepared.key,
        agents: [],
      });
      // Naming the device would take the other one too, so that is refused.
      expect(yield* remove(link, gone.number, yield* w.revoke(gone.device.key, by.device))).toBe(
        "refused",
      );
      expect(yield* removes(w, link, by, gone.number)).toBe("removed");
      yield* Effect.flip(w.enter(w.host, gone));
      yield* works(w, stays);
      expect((yield* w.view).agentsFor(first.human)).toHaveLength(1);
      // With the other one out, the device itself goes.
      expect(yield* removes(w, link, by, stays.number)).toBe("removed");
      expect(yield* w.isIn(first.device.key)).toBe(false);
      expect((yield* w.view).agentsFor(first.human)).toHaveLength(0);

      expect(
        yield* remove(link, creator.number, yield* w.revoke(creator.device.key, by.device)),
      ).toBe("refused");
      expect(yield* removes(w, link, by, creator.number)).toBe("removed");
      yield* Effect.flip(w.enter(w.host, creator));
      expect(yield* w.isIn(w.command.key)).toBe(true);
      // The project starts again on its own key, and the computer that is left works.
      expect((yield* submit(w.members, [], w.command)).actsFor).toBe("a");
      yield* works(w, by, yield* w.open());
    }).pipe(Effect.scoped),
  depth,
);

const day = 86_400_000;
it.effect.prop(
  "R9 the list: a number never moves, this computer is right, and each date and connection is the project's own",
  draws,
  (draw) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(day * 20_000);
      const w = yield* world(draw, { a: 1, b: 2 });
      const [a] = w.of("a") as [Computer];
      const [b1, b2] = w.of("b") as [Computer, Computer];
      const base = (c: Computer) => ({ number: c.number, human: c.human, added: day * 20_000 });
      const link = yield* w.enter(w.host, a);
      const rows = Effect.map(list(link), (all) => all.map(Struct.omit(["removal"])));
      const row = (c: Computer, connected: boolean) => ({
        ...base(c),
        connected,
        here: c === a,
        owner: c.human === "a",
        left: true,
      });
      expect(yield* rows).toEqual(w.computers.map((c) => row(c, c === a)));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* w.enter(w.host, b1);
          // The same computer twice. One of the two may drop first.
          yield* Effect.scoped(w.enter(w.host, b1));
          yield* Effect.yieldNow;
          const own = yield* list(yield* w.enter(w.host, b2));
          expect(own.filter((r) => r.here).map((r) => r.number)).toEqual([b2.number]);
          expect(yield* rows).toEqual(w.computers.map((c) => row(c, true)));
        }),
      );
      yield* Effect.repeat(rows, { until: (now) => now.filter((r) => r.connected).length === 1 });
      // Its connection stays open and says nothing through the removal, and the list shows it as removed only.
      yield* w.enter(w.host, b1);
      expect(yield* rows).toEqual(w.computers.map((c) => row(c, c === a || c === b1)));
      yield* TestClock.adjust(day);
      expect(yield* removes(w, link, a, b1.number)).toBe("removed");
      yield* TestClock.adjust(day);
      const device = yield* key;
      yield* w.submit(
        Change.Granted.make({ project: w.project, key: device.key, kind: "human" }),
        b2.device,
      );
      const next = yield* w.add(b2.human, device);
      expect(next.number).toBe(w.computers.length + 1);
      const now = [
        ...w.computers.map((c) =>
          c === b1 ? { ...row(c, false), removed: day * 20_001, left: false } : row(c, c === a),
        ),
        { ...row(next, false), added: day * 20_002 },
      ];
      expect(yield* rows).toEqual(now);
      // Nothing of it is lost by a restart but who is connected.
      const again = yield* w.enter(yield* w.open(), a);
      expect((yield* list(again)).map(Struct.omit(["removal"]))).toEqual(now);
      // No key is told but the one this connection may remove, and none of a computer that is out.
      const told = yield* list(yield* w.enter(w.host, b2));
      expect(told.map((r) => r.removal?.key)).toEqual(
        [...w.computers, next].map((c) => (c === next ? device.key : undefined)),
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R11 a removal takes out whatever of that computer is still in the project, once, and only for who may",
  draws,
  (draw) =>
    Effect.gen(function* () {
      yield* TestClock.setTime(day * 20_000);
      const w = yield* world(draw, { a: 1, b: 2, c: 1 });
      const [a] = w.of("a") as [Computer];
      const [b1, b2] = w.of("b") as [Computer, Computer];
      const [c] = w.of("c") as [Computer];
      yield* summon(w, "scout", b1);
      yield* summon(w, "other", b2);
      yield* summon(w, "forge", b1);
      yield* leave(w, b1);
      yield* TestClock.adjust(day);
      const row = Effect.fnUntraced(function* (by: Computer) {
        const rows = yield* list(yield* w.enter(w.host, by));
        const { removed, left, removal } = rows.find((r) => r.number === b1.number)!;
        return { removed, left, removal };
      });
      const first = { removed: day * 20_000, left: true };
      const leaves = { key: b1.device.key, agents: ["scout", "forge"] };
      for (const by of [a, b2]) expect(yield* row(by)).toEqual({ ...first, removal: leaves });
      expect(yield* row(c)).toEqual({ ...first, removal: undefined });

      const before = yield* all(w.ledger);
      const [by, other] = draw.order ? [a, b2] : [b2, a];
      const link = yield* w.enter(w.host, by);
      const line = yield* w.revoke(b1.device.key, by.device);
      for (const [from, revoked] of [
        [c, yield* w.revoke(b1.device.key, c.device)],
        [by, yield* w.revoke(b1.device.key, other.device)],
        [by, yield* w.revoke(b1.prepared.key, by.device)],
        [by, yield* w.revoke(b1.prepared.key, b1.device)],
        [by, "unsigned"],
      ] as const)
        expect(yield* remove(yield* w.enter(w.host, from), b1.number, revoked)).toBe("refused");
      expect(yield* all(w.ledger)).toEqual(before);

      // Two at once, with the second at every place among the first one's steps.
      yield* everyPlace((at) =>
        Effect.gen(function* () {
          const ledger = yield* copy(w.ledger);
          const second = yield* w.enter(yield* w.open(ledger), other);
          const replies: string[] = [];
          const point = interposed(
            ledger,
            at,
            Effect.gen(function* () {
              const revoked = yield* w.revoke(b1.device.key, other.device);
              replies.push(yield* remove(second, b1.number, revoked));
            }),
          );
          const first = yield* w.enter(yield* w.open(point.ledger), by);
          point.arm();
          replies.push(yield* remove(first, b1.number, line));
          const done = point.past();
          yield* point.finish;
          expect(replies.toSorted(), "at " + at).toEqual(["already", "removed"]);
          expect(yield* all(ledger)).toHaveLength(before.length + 1);
          return done;
        }).pipe(Effect.scoped),
      );

      expect(yield* removes(w, link, by, b1.number)).toBe("removed");
      expect(yield* w.isIn(b1.device.key)).toBe(false);
      expect((yield* w.view).agentsFor(b1.human).map((each) => each.name)).toEqual(["other"]);
      for (const each of [a, b2, c])
        expect(yield* row(each)).toEqual({ ...first, left: false, removal: undefined });
      expect(yield* remove(link, b1.number, line)).toBe("already");
      expect(yield* all(w.ledger)).toHaveLength(before.length + 1);
      for (const each of [a, b2, c]) yield* works(w, each);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R11 nothing is left to take while the device's other computer or the project's own key is still in",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 2, b: 1 });
      const [first] = w.of("b") as [Computer];
      const second = yield* w.add(first.human, first.device);
      const [gone, stays] = draw.order ? [first, second] : [second, first];
      yield* summon(w, "scout", first);
      const granted = (yield* w.view).keys.find((k) => k.id === w.command.key)!;
      const creator = w
        .of("a")
        .find(
          (c) => granted.origin._tag === "granted" && c.device.key === granted.origin.grantedBy,
        )!;
      const by = w.of("a").find((c) => c !== creator)!;
      yield* leave(w, gone);
      yield* leave(w, creator);
      const link = yield* w.enter(w.host, by);
      const before = yield* all(w.ledger);
      for (const each of [gone, creator]) {
        const row = (yield* list(link)).find((r) => r.number === each.number)!;
        expect([row.left, row.removal]).toEqual([false, undefined]);
        for (const named of [each.device.key, each.prepared.key])
          expect(yield* remove(link, each.number, yield* w.revoke(named, by.device))).toBe(
            "already",
          );
      }
      expect(yield* all(w.ledger)).toEqual(before);
      expect(yield* w.isIn(w.command.key)).toBe(true);
      yield* works(w, stays);

      // Once the other one ended its own access too, one removal takes what is left of both.
      yield* leave(w, stays);
      expect(yield* removes(w, link, by, gone.number)).toBe("removed");
      expect(yield* w.isIn(first.device.key)).toBe(false);
      expect((yield* w.view).agentsFor(first.human)).toHaveLength(0);
      expect((yield* list(link)).filter((r) => r.left).map((r) => r.number)).toEqual([by.number]);
      expect(yield* remove(link, stays.number, yield* w.revoke(first.device.key, by.device))).toBe(
        "already",
      );
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R12 after a removal, the device key and the agents it let in can neither read nor sign",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 2 });
      const [a] = w.of("a") as [Computer];
      const [b1, b2] = w.of("b") as [Computer, Computer];
      yield* summon(w, "scout", b1);
      yield* summon(w, "other", b2);
      const old = yield* w.enter(w.host, b1);
      const link = yield* w.enter(w.host, b2);
      const as = (name: string) => Sender.cases.agent.make({ ...agent(name), actsFor: b1.human });
      const acts = Effect.fnUntraced(function* (name: string) {
        const read = yield* link.exchange({ _tag: "openRoom", path: "/public", agent: as(name) });
        const sent = yield* link.exchange({
          _tag: "route",
          owner: personal(a),
          request: {
            to: address(),
            local: delivery(name + (yield* all(w.ledger)).length),
            message: draw.word,
            agent: as(name),
          },
        });
        return [read._tag, sent._tag];
      });
      const good = ["openedRoom", "pending"];
      expect([yield* acts("scout"), yield* acts("other")]).toEqual([good, good]);
      yield* leave(w, b1);
      const by = draw.order ? a : b2;
      const asked = by === b2 ? link : yield* w.enter(w.host, by);
      expect(yield* removes(w, asked, by, b1.number)).toBe("removed");
      const host = yield* w.open();
      const before = yield* all(w.ledger);
      expect(yield* acts("scout")).toEqual(["failed", "failed"]);
      for (const op of [
        { _tag: "computers" },
        { _tag: "receive" },
        { _tag: "openRoom", path: "/public" },
        { _tag: "openRoom", path: "/public", agent: as("scout") },
      ] as const)
        expect((yield* old.exchange(op))._tag).toBe("failed");
      yield* Effect.flip(w.enter(host, b1));
      // The device key signs in as nobody and changes nothing, on any connection or on none.
      const proven = SignIn.fromBytes(new Uint8Array(32));
      yield* Effect.flip(
        host.authenticate(yield* SignIn.prove(w.project, proven, b1.device), proven),
      );
      for (const change of [
        Change.Granted.make({ project: w.project, key: (yield* key).key, kind: "computer" }),
        Change.Joined.make({ project: w.project, agent: agent("late") }),
        Change.Revoked.make({ project: w.project, key: b2.device.key }),
      ])
        yield* Effect.flip(w.submit(change, b1.device));
      for (const target of [a, b2])
        for (const on of [link, asked])
          expect(
            yield* remove(on, target.number, yield* w.revoke(target.device.key, b1.device)),
          ).toBe("refused");
      yield* Effect.flip(host.register(b1.prepared));
      expect(yield* all(w.ledger)).toEqual(before);
      expect(yield* acts("other")).toEqual(good);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R12 whoever asks, a removal never leaves the owner without a device key that is in",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 2, b: 2 });
      const [a1, a2] = w.of("a") as [Computer, Computer];
      const shared = yield* w.add(a1.human, a1.device);
      const everyone = [...w.computers, shared];
      const kept = Effect.map(w.view, (now) =>
        now.keys.some((k) => k.kind === "human" && k.human === "a" && k.state._tag === "in"),
      );
      // One of the owner's computers may have ended its own access first.
      if (draw.word % 2) yield* leave(w, drawn(draw, [a1, a2, shared]));
      const turn = (draw.id + draw.word) % everyone.length;
      for (const by of [...everyone.slice(turn), ...everyone.slice(0, turn)]) {
        const link = yield* Effect.result(w.enter(w.host, by));
        if (Result.isFailure(link)) continue;
        for (const target of everyone)
          for (const named of [target.device.key, target.prepared.key, w.command.key])
            for (const signer of [by.device, a1.device, a2.device]) {
              yield* remove(link.success, target.number, yield* w.revoke(named, signer));
              expect(yield* kept).toBe(true);
            }
      }
      expect(yield* w.isIn(w.command.key)).toBe(true);
      // The rest of the project is gone by now, so the owner's last computer is the one that stays.
      const stays = everyone.filter((c) => c.human === "a");
      const works = yield* Effect.forEach(stays, (c) => Effect.result(w.enter(w.host, c)));
      expect(works.some(Result.isSuccess)).toBe(true);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "R10 a removed computer's connection can change no membership",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const w = yield* world(draw, { a: 1, b: 3 });
      const [a] = w.of("a") as [Computer];
      const [b1, b2, b3] = w.of("b") as [Computer, Computer, Computer];
      const old = yield* w.enter(w.host, b1);
      const other = yield* w.enter(w.host, b2);
      if (draw.order)
        expect(yield* removes(w, yield* w.enter(w.host, a), a, b1.number)).toBe("removed");
      else yield* removal(w.members, b1.prepared, yield* w.revoke(b1.prepared.key, b1.device));
      const before = yield* w.changes();
      for (const target of [b2, b3, a, b1])
        for (const named of [target.device.key, target.prepared.key]) {
          const signed = yield* w.revoke(named, b1.device);
          expect(yield* remove(old, target.number, signed)).toBe("failed");
          // Nor does its signature count on a connection that is still good.
          expect(yield* remove(other, target.number, signed)).not.toBe("removed");
        }
      yield* Effect.flip(w.enter(w.host, b1));
      expect(yield* w.changes()).toEqual(before);
      yield* works(w, b3);
    }).pipe(Effect.scoped),
  depth,
);
