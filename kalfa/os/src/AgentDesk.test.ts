// Ticket 4387: what the project checks before a summon or a stop reaches its agents. The project's gateway is the real
// one, over a Ledger with the rules of an installed project. Only the desk behind the checks is a stand-in.
import { expect, it } from "@effect/vitest";
import {
  AgentId,
  AgentName,
  Change,
  ProjectId,
  Sender,
  Signed,
  type Signer,
} from "@kalfa/identity";
import { RoomId } from "@kalfa/kernel";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Deferred, Effect, Fiber, Result, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { signedPair, standIn } from "./AgentDesk.test-support.ts";
import { patience } from "./AgentDesk.ts";
import { agentRooms } from "./AgentRoom.ts";
import { Operation } from "./AgentWire.ts";
import { projectHost } from "./Gateway.ts";
import { membership } from "./MiniMember.ts";
import { roomName, stepName } from "./Pause.ts";
import { laptop } from "./Project.test-support.ts";
import { id } from "./Send.test-support.ts";
import { keyOf } from "./Send.ts";
import { interrupted, plainLedger } from "./SignedChange.test-support.ts";
import { draws, fixture } from "./Tree.test-support.ts";

const refused = { _tag: "agentRefused", reason: "refused" };
const missing = { _tag: "agentRefused", reason: "missing" };
const runs = { _tag: "agentRuns", takesTurns: false };
const settings = { harness: "claude_code", model: "m" };

/** A project with agents, and the laptops of its two people. */
const house = Effect.fnUntraced(function* (draw: Parameters<typeof fixture>[0]) {
  const f = yield* fixture(draw);
  const raw = yield* plainLedger(f);
  const { calls, ledger } = interrupted(raw);
  const host = yield* projectHost(ledger, { project: f.project, place: f.computer }, id(), []);
  const desk = standIn();
  yield* host.installAgents(desk.desk);
  const members = yield* membership(raw);
  const submit = (change: Change.Change, signer: typeof f.device) =>
    Signed.make(change, signer).pipe(Effect.flatMap((signed) => members.submit(signed)));
  const register = Effect.fnUntraced(function* (human: typeof f.member, device: typeof f.device) {
    const { home } = yield* laptop(human);
    const prepared = yield* home.prepare(f.project, human, device);
    return { prepared, binding: yield* host.register(prepared), key: yield* home.signer(prepared) };
  });
  const mine = yield* register(f.member, f.other);
  const theirs = yield* register(f.owner, f.device);
  const kinds = Effect.map(
    Stream.runCollect(raw.read("identity/membership", Revision.make(0))),
    (rows) => rows.map(({ type }) => type),
  );
  const agents = Effect.map(members.view, (view) =>
    view._tag === "Some" ? view.value.agentsFor(f.member).map((agent) => agent.id) : [],
  );
  const grant = Effect.fnUntraced(function* (kind: "human" | "command", signer: typeof f.device) {
    const key = yield* f.key("granted");
    yield* submit(Change.Granted.make({ project: f.project, kind, key: key.key }), signer);
    return key;
  });
  return { f, calls, host, desk, submit, grant, mine, theirs, kinds, agents };
});
const part = Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,8}$/u)));
const by = [
  "their own device",
  "their own device",
  "another person's device",
  "a second device of theirs",
  "a device that is out",
  "the laptop's own key",
  "the project's key",
  "two devices",
  "another name",
  "another id",
  "another project",
  "another text",
] as const;

// Expected: only the first of the list gets through. Every other pair is signed as well as it can be.
it.effect.prop(
  "S2 a summon and a stop are taken only with both changes signed by the asking laptop's own device",
  {
    draw: Arbitrary.all(draws),
    name: part,
    by: Arbitrary.schema(Schema.Literals(by)),
    op: Arbitrary.schema(Schema.Literals(["summon", "stop", "kill"])),
  },
  ({ draw, name, by, op }) =>
    Effect.gen(function* () {
      const { f, host, desk, submit, grant, mine, kinds, agents } = yield* house(draw);
      const agent = "a-" + draw.word;
      const { project } = f;
      const good = yield* signedPair(project, agent, name, f.other);
      if (op !== "summon") {
        yield* host.exchange(mine.binding, { _tag: "summonAgent", ...good, ...settings });
        expect(yield* agents).toEqual([agent]);
      }
      let signer: Signer<unknown, never> = f.other;
      if (by === "another person's device") signer = f.device;
      if (by === "a second device of theirs") signer = yield* grant("human", f.other);
      if (by === "the project's key") signer = yield* grant("command", f.device);
      if (by === "the laptop's own key") signer = mine.key;
      if (by === "a device that is out") {
        const out = yield* grant("human", f.other);
        yield* submit(Change.Revoked.make({ project, key: out.key }), f.other);
        signer = out;
      }
      const leaver = by === "two devices" ? yield* grant("human", f.other) : signer;
      const given = yield* signedPair(
        by === "another project" ? ProjectId.make(project + "x") : project,
        by === "another id" ? agent + "x" : agent,
        by === "another name" ? name + "x" : name,
        signer,
        leaver,
      ).pipe(Effect.orDie);
      const sent = {
        id: good.id,
        joined: given.joined + (by === "another text" ? " " : ""),
        left: given.left,
      };
      const before = yield* kinds;
      const calls = desk.calls.length;
      const answer = yield* host.exchange(
        mine.binding,
        op === "summon"
          ? { _tag: "summonAgent", ...sent, name: good.name, ...settings }
          : { _tag: "stopAgent", ...sent, how: op },
      );
      if (by === "their own device") {
        expect(answer).toEqual(op === "summon" ? runs : { _tag: "agentEnded" });
        expect((yield* kinds).slice(before.length)).toEqual([op === "summon" ? "joined" : "left"]);
        expect(desk.calls).toHaveLength(calls + 1);
        return;
      }
      expect(answer).toEqual(refused);
      expect(yield* kinds).toEqual(before);
      expect(desk.calls).toHaveLength(calls);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 60, full: 300 }) } },
);

// The law above spoils both changes at once, or lets another device sign the `left`. Here one of the two stays good.
it.effect.prop(
  "S2 one good change does not carry a bad one: a wrong signer, project, agent or text in either is refused",
  {
    draw: Arbitrary.all(draws),
    name: part,
    op: Arbitrary.schema(Schema.Literals(["summon", "stop", "kill"])),
  },
  ({ draw, name, op }) =>
    Effect.gen(function* () {
      const { f, host, desk, grant, mine, kinds } = yield* house(draw);
      const agent = "a-" + draw.word;
      const { project } = f;
      const good = yield* signedPair(project, agent, name, f.other);
      const second = yield* grant("human", f.other);
      if (op !== "summon")
        yield* host.exchange(mine.binding, { _tag: "summonAgent", ...good, ...settings });
      const before = yield* kinds;
      const calls = desk.calls.length;
      const longer = (text: string) => text + " ";
      const wrong = {
        "a second device of theirs": yield* signedPair(project, agent, name, second),
        "another person's device": yield* signedPair(project, agent, name, f.device),
        "another project": yield* signedPair(ProjectId.make(project + "x"), agent, name, f.other),
        "another id": yield* signedPair(project, agent + "x", name, f.other),
        "another text": { joined: longer(good.joined), left: longer(good.left) },
      };
      for (const half of ["joined", "left"] as const)
        for (const [what, bad] of Object.entries(wrong)) {
          const { id, joined, left } =
            half === "joined" ? { ...good, joined: bad.joined } : { ...good, left: bad.left };
          const answer = yield* host.exchange(
            mine.binding,
            op === "summon"
              ? { _tag: "summonAgent", id, joined, left, name: good.name, ...settings }
              : { _tag: "stopAgent", id, joined, left, how: op },
          );
          expect(answer, `${half}: ${what}`).toEqual(refused);
          expect(yield* kinds, `${half}: ${what}`).toEqual(before);
          expect(desk.calls, `${half}: ${what}`).toHaveLength(calls);
        }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

it.effect.prop(
  "S2 a laptop that is removed between the ask and the save adds nothing",
  {
    draw: Arbitrary.all(draws),
    name: part,
    at: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 12 }))),
    which: Arbitrary.schema(Schema.Literals(["laptop", "device"])),
    op: Arbitrary.schema(Schema.Literals(["summon", "stop"])),
  },
  ({ draw, name, at, which, op }) =>
    Effect.gen(function* () {
      const { f, calls, host, submit, grant, mine, kinds } = yield* house(draw);
      const second = yield* grant("human", f.other);
      const given = yield* signedPair(f.project, "a-" + draw.word, name, f.other);
      const summon = { _tag: "summonAgent", ...given, ...settings } as const;
      if (op === "stop") yield* host.exchange(mine.binding, summon);
      const before = (yield* kinds).length;
      const key = which === "laptop" ? mine.prepared.key : f.other.key;
      let gone = false;
      const start = calls.count;
      calls.before = (n) =>
        Effect.suspend(() => {
          if (gone || n < start + at) return Effect.void;
          gone = true;
          return Effect.orDie(submit(Change.Revoked.make({ project: f.project, key }), second));
        });
      const { id, joined, left } = given;
      const answer = yield* host.exchange(
        mine.binding,
        op === "summon" ? summon : { _tag: "stopAgent", id, joined, left, how: "stop" },
      );
      const added = (yield* kinds).slice(before);
      const wanted = op === "summon" ? "joined" : "left";
      // What is saved was saved before the removal, and only then the person hears that it is done.
      if (["agentRuns", "agentEnded"].includes(answer._tag)) {
        expect(added[0]).toBe(wanted);
      } else {
        expect(gone).toBe(true);
        expect(added).toEqual(["revoked"]);
      }
      expect(added.indexOf("revoked") === 0 && added.includes(wanted)).toBe(false);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 60, full: 300 }) } },
);

it.effect.prop(
  "S2 another person's agent reads like one that is not there, and nobody else ends it",
  {
    draw: Arbitrary.all(draws),
    name: part,
    how: Arbitrary.schema(Schema.Literals(["stop", "kill"])),
  },
  ({ draw, name, how }) =>
    Effect.gen(function* () {
      const { f, host, desk, mine, theirs, agents } = yield* house(draw);
      const summoned = yield* signedPair(f.project, "a-" + draw.word, name, f.other);
      yield* host.exchange(mine.binding, { _tag: "summonAgent", ...summoned, ...settings });
      const look = (binding: typeof mine.binding, at: string) =>
        host.exchange(binding, { _tag: "agent", name: at as typeof summoned.name });
      expect(yield* look(mine.binding, name)).toEqual({
        _tag: "agentFound",
        had: false,
        agent: { id: summoned.id, settings },
      });
      expect(yield* look(theirs.binding, name)).toEqual(yield* look(theirs.binding, name + "x"));
      const calls = desk.calls.length;
      const end = Effect.fnUntraced(function* (agent: AgentId) {
        const { id, joined, left } = yield* signedPair(f.project, agent, name, f.device);
        return yield* host.exchange(theirs.binding, { _tag: "stopAgent", id, joined, left, how });
      });
      expect(yield* end(summoned.id)).toEqual(missing);
      expect(yield* end((summoned.id + "x") as AgentId)).toEqual(missing);
      expect(desk.calls).toHaveLength(calls);
      expect(yield* agents).toEqual([summoned.id]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

it.effect.prop(
  "S2 an agent that holds a key of its own reads like one that is not there, and no stop here ends it",
  {
    draw: Arbitrary.all(draws),
    name: part,
    how: Arbitrary.schema(Schema.Literals(["stop", "kill"])),
  },
  ({ draw, name, how }) =>
    Effect.gen(function* () {
      const { f, host, desk, submit, mine, kinds, agents } = yield* house(draw);
      const { id, joined, left } = yield* signedPair(f.project, "keyed", name, f.other);
      const agent = { id, name: AgentName.make(name) };
      const { key } = yield* f.key("own");
      yield* submit(
        Change.Granted.make({ project: f.project, kind: "agent", key, agent }),
        f.other,
      );
      const before = yield* kinds;
      const look = (at: string) =>
        host.exchange(mine.binding, { _tag: "agent", name: AgentName.make(at) });
      expect(yield* look(name)).toEqual({ _tag: "agentFound", had: false });
      expect(yield* look(name)).toEqual(yield* look(name + "x"));
      expect(
        yield* host.exchange(mine.binding, { _tag: "stopAgent", id, joined, left, how }),
      ).toEqual(missing);
      expect(desk.calls).toEqual([]);
      expect(yield* kinds).toEqual(before);
      expect(yield* agents).toEqual([id]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

it.effect.prop(
  "D1 one summon or stop runs at a time, and one that hangs holds the others up for a bounded time",
  { draw: Arbitrary.all(draws), name: part, waiting: Arbitrary.schema(Schema.Literals([1, 2, 3])) },
  ({ draw, name, waiting }) =>
    Effect.gen(function* () {
      const { f, host, desk, mine, theirs, kinds } = yield* house(draw);
      const summon = Effect.fnUntraced(function* (n: number) {
        const [who, device] = n ? [theirs, f.device] : [mine, f.other];
        const given = yield* signedPair(f.project, "a-" + n, name + n, device);
        return yield* host.exchange(who!.binding, {
          _tag: "summonAgent",
          ...given,
          ...settings,
        });
      });
      const entered = yield* Deferred.make<void>();
      desk.hooks.before = Effect.andThen(Deferred.succeed(entered, undefined), Effect.never);
      const hanging = yield* Effect.forkChild(summon(0));
      yield* Deferred.await(entered);
      desk.hooks.before = Effect.void;
      const others = yield* Effect.forEach(
        Array.from({ length: waiting }, (_, n) => n + 1),
        (n) => Effect.forkChild(summon(n)),
      );
      yield* TestClock.adjust("1 second");
      expect(desk.calls).toHaveLength(1);
      yield* TestClock.adjust(patience);
      expect(yield* Fiber.join(hanging)).toEqual({ _tag: "failed", reason: "unavailable" });
      for (const other of others) expect(yield* Fiber.join(other)).toEqual(runs);
      expect((yield* kinds).filter((kind) => kind === "joined")).toHaveLength(waiting);
      // The one that hung can be asked for again.
      expect(yield* summon(0)).toEqual(runs);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 6, full: 40 }) } },
);

it.effect.prop(
  "D2 a connection that is cut leaves what runs to finish, and takes away what only waits",
  { draw: Arbitrary.all(draws), name: part },
  ({ draw, name }) =>
    Effect.gen(function* () {
      const { f, host, desk, mine, theirs, kinds } = yield* house(draw);
      const first = yield* signedPair(f.project, "a-1", name, f.other);
      const next = yield* signedPair(f.project, "a-2", name, f.device);
      const entered = yield* Deferred.make<void>();
      const go = yield* Deferred.make<void>();
      desk.hooks.before = Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(go));
      const ask = { _tag: "summonAgent", ...first, ...settings } as const;
      const running = yield* Effect.forkChild(host.exchange(mine.binding, ask));
      yield* Deferred.await(entered);
      const waiting = yield* Effect.forkChild(
        host.exchange(theirs.binding, { _tag: "summonAgent", ...next, ...settings }),
      );
      yield* TestClock.adjust("1 millis");
      yield* Fiber.interrupt(running);
      yield* Fiber.interrupt(waiting);
      yield* Deferred.succeed(go, undefined);
      // Nobody asks again yet: the work that was running ends by itself.
      const joins = Effect.map(kinds, (all) => all.filter((kind) => kind === "joined").length);
      yield* Effect.repeat(Effect.andThen(TestClock.adjust("1 millis"), joins), {
        until: (count) => count === 1,
        times: 500,
      });
      expect(yield* joins).toBe(1);
      expect(yield* host.exchange(mine.binding, ask)).toEqual(runs);
      expect(yield* joins).toBe(1);
      expect(desk.calls.map(({ ask }) => ask.id)).toEqual([first.id, first.id]);
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

// Main can bring each of these about: only the project's own key makes a folder there, and a person may take their own right away.
const places = [
  "free",
  "nobody owns the folder",
  "nobody owns the room",
  "gave up the right",
] as const;
it.effect.prop(
  "S14 a person who may not run in the room their agent would get is refused before it joins, and nothing is saved",
  { draw: Arbitrary.all(draws), name: part, place: Arbitrary.schema(Schema.Literals(places)) },
  ({ draw, name, place }) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const host = yield* projectHost(
        f.ledger,
        { project: f.project, place: f.computer },
        id(),
        [],
      );
      const desk = standIn();
      yield* host.installAgents(desk.desk);
      const { home } = yield* laptop(f.member);
      const binding = yield* host.register(yield* home.prepare(f.project, f.member, f.other));
      const room = agentRooms(f.ledger, { project: f.project, sender: f.host });
      /** An earlier agent of this name, which left its room behind. */
      const earlier = Effect.gen(function* () {
        const agent = { id: AgentId.make("earlier"), name: AgentName.make(name) };
        yield* f.submit(Change.Joined.make({ project: f.project, agent }), f.other);
        const own = yield* room(agent.id);
        yield* f.submit(Change.Left.make({ project: f.project, agent: agent.id }), f.other);
        return own;
      });
      if (place === "nobody owns the folder") yield* f.add("users", "h", f.member, "own");
      if (place === "nobody owns the room") {
        yield* f.add("users", "h", f.member, "own");
        yield* f.grant("h", "owner", f.them, "First");
        yield* f.add("h", "all", "agents");
        yield* f.add("all", "one", name, "own");
      }
      if (place === "gave up the right") {
        const own = yield* earlier;
        for (const relation of ["reader", "writer", "user"])
          yield* f.grant(own, relation, f.them, "Delete", f.guest);
      }
      const rows = Effect.flatMap(Stream.runCollect(f.ledger.streams("")), (streams) =>
        Effect.forEach(streams, (stream) =>
          Stream.runCollect(f.ledger.read(stream, Revision.make(0))),
        ),
      );
      const before = yield* rows;
      const given = yield* signedPair(f.project, "a", name, f.other);
      const answer = yield* host.exchange(binding, { _tag: "summonAgent", ...given, ...settings });
      if (place === "free") {
        expect(answer).toEqual(runs);
        return;
      }
      expect(answer).toEqual(refused);
      expect(desk.calls).toEqual([]);
      expect(yield* rows).toEqual(before);
      // The room itself says the same to an agent that is in already, so a change between the two lets none in.
      yield* f.submit(
        Change.Joined.make({ project: f.project, agent: { id: given.id, name: given.name } }),
        f.other,
      );
      expect(yield* Effect.flip(room(given.id))).toMatchObject({ reason: "denied" });
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 16, full: 80 }) } },
);

/** A project whose processes' past a law writes itself, and a person's laptop in it. */
const past = Effect.fnUntraced(function* (draw: Parameters<typeof fixture>[0]) {
  const f = yield* fixture(draw);
  // The same project with no rule on its processes, so that a law can write their past.
  const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
  const streams = yield* Stream.runCollect(f.ledger.streams(""));
  const rows = yield* Effect.forEach(streams, (stream) =>
    Stream.runCollect(f.ledger.read(stream, Revision.make(0))),
  );
  for (const { stream, id, type, body, metadata } of rows
    .flat()
    .toSorted((a, b) => a.position - b.position))
    yield* ledger.append(stream, id, { type, body, metadata });
  const host = yield* projectHost(ledger, { project: f.project, place: f.computer }, id(), []);
  yield* host.installAgents(standIn().desk);
  const { home } = yield* laptop(f.member);
  const binding = yield* host.register(yield* home.prepare(f.project, f.member, f.other));
  const { read: pin } = yield* (yield* f.browser([binding.sender], ledger)).open("/public");
  const start = (process: typeof Process.Name.Type, start: typeof Process.Id.Type, room: string) =>
    ledger.append(ProcessLedger.streamOf(process), EntryId.make(start), {
      type: "starting",
      body: ProcessLedger.Starting.make({
        process,
        id: start,
        request: JSON.stringify(["app", start]),
        program: "p",
        place: f.computer,
        journal: process + "#" + start,
        shutdown: 0,
        room,
      }),
    });
  const look = (name: string, at?: typeof pin) =>
    host.exchange(binding, {
      _tag: "agent",
      name: AgentName.make(name),
      ...(at ? { pin: at } : {}),
    });
  return { f, ledger, binding, pin, start, look };
});
const roomAt = (at: string) => (at === "here" ? "public" : "other");
const inRoom = Arbitrary.schema(Schema.Literals(["here", "elsewhere"]));
it.effect.prop(
  "S9 a look knows a job of this room from every start of the room's flow, and gives no hint of another room's",
  {
    draw: Arbitrary.all(draws),
    name: part,
    /** Every start of a room's flow, oldest first, and whether it made a step of this name. */
    flows: Arbitrary.array(Arbitrary.all({ at: inRoom, step: Arbitrary.schema(Schema.Boolean) }), {
      minLength: 0,
      maxLength: 4,
    }),
    /** Where a process of exactly this name started. */
    own: Arbitrary.array(inRoom, { minLength: 0, maxLength: 2 }),
  },
  ({ draw, name, flows, own }) =>
    Effect.gen(function* () {
      const { pin, start, look } = yield* past(draw);
      for (const { at, step } of flows) {
        const flow = id();
        yield* start(roomName("public"), flow, roomAt(at));
        if (step) yield* start(stepName(flow, name), id(), "other");
      }
      for (const at of own) yield* start(Process.Name.make(name), id(), roomAt(at));
      const had = flows.some(({ at, step }) => step && at === "here") || own.includes("here");
      expect(yield* look(name, pin)).toEqual({ _tag: "agentFound", had });
      expect(yield* look(name)).toEqual({ _tag: "agentFound", had: false });
      expect(
        yield* look(name, { ...pin, room: RoomId.make("nowhere") }).pipe(Effect.result),
      ).toMatchObject({ _tag: "Success", success: { _tag: "failed", reason: "denied" } });
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 150, full: 500 }) } },
);

it.effect.prop(
  "S9 a look can't tell while the room's flow has an accepted line of this name that it has not started, and only then",
  {
    draw: Arbitrary.all(draws),
    name: part,
    /** What became of the room's flow. One that is `held` ran out of restarts, or is still starting, and may come back. */
    flow: Arbitrary.schema(Schema.Literals(["runs", "held", "over"])),
    lines: Arbitrary.array(
      Arbitrary.all({
        /** Who the line went to: this room's flow, the flow that this room had before, or another room's. */
        to: Arbitrary.schema(Schema.Literals(["now", "now", "now", "before", "other"])),
        job: Arbitrary.schema(Schema.Literals(["same", "same", "another", "unnamed", "no job"])),
        /** What is saved of it. A job that starts has its start and not yet the flow's own word on it. */
        saved: Arbitrary.schema(Schema.Literals(["line", "line", "refused", "denied", "starts"])),
      }),
      { minLength: 0, maxLength: 4 },
    ),
  },
  ({ draw, name, flow, lines }) =>
    Effect.gen(function* () {
      const { f, ledger, binding, pin, start, look } = yield* past(draw);
      const flows = {
        before: { name: roomName("public"), id: id(), room: "public" },
        now: { name: roomName("public"), id: id(), room: "public" },
        other: { name: roomName("other"), id: id(), room: "other" },
      };
      const fact = (to: typeof flows.now, type: string, body: Schema.JsonObject = {}) =>
        ledger.append(ProcessLedger.streamOf(to.name), EntryId.make(id()), {
          type,
          body: { _tag: type, process: to.name, id: to.id, ...body },
        });
      const over = (to: typeof flows.now) =>
        Effect.andThen(fact(to, "closing"), fact(to, "released"));
      yield* start(flows.before.name, flows.before.id, "public");
      const write = Effect.fnUntraced(function* ({ to, job, saved }: (typeof lines)[number]) {
        const { [to]: at } = flows;
        const alias = { same: name, another: name + "x", unnamed: undefined, "no job": undefined }[
          job
        ];
        const send = { issuer: id(), local: Program.DeliveryId.make(id()) };
        const entry = EntryId.make(send.local);
        const program = {
          name: "ci",
          version: "1",
          source: { room: "bin", registration: "/bin/ci" },
        };
        const body = {
          send,
          to: { ...at, computer: f.computer },
          senders: [Schema.encodeSync(Sender)(binding.sender)],
        };
        const message =
          job === "no job"
            ? { _tag: "look" }
            : {
                _tag: "start",
                ...(alias === undefined ? {} : { alias }),
                start: { program, args: {}, bindings: [] },
                selections: [],
              };
        yield* ledger.append(InboxLedger.streamOf(at.name), entry, {
          type: "addressed",
          body: { ...body, message },
        });
        const result = { _tag: "refused", reason: "invalid" };
        if (saved === "refused")
          yield* ledger.append("os/steps", keyOf(send), {
            type: "decision",
            body: { ...body, entry, result },
          });
        if (saved === "denied")
          yield* ledger.append("os/refusals", keyOf(send), {
            type: "refused",
            body: { ...body, entry, reason: "denied" },
          });
        if (saved === "starts" && alias !== undefined)
          yield* start(stepName(at.id, alias), id(), at.room);
      });
      for (const line of lines) if (line.to === "before") yield* write(line);
      yield* over(flows.before);
      for (const to of [flows.now, flows.other]) yield* start(to.name, to.id, to.room);
      if (flow === "runs")
        yield* fact(flows.now, "started", {
          pid: id(),
          program: "p",
          place: f.computer,
          journal: flows.now.name + "#" + flows.now.id,
        });
      for (const line of lines) if (line.to !== "before") yield* write(line);
      if (flow === "over") yield* over(flows.now);

      const named = lines.filter(({ job, to }) => job === "same" && to !== "other");
      const had = named.some(({ saved }) => saved === "starts");
      const open = named.some(({ to, saved }) => to === "now" && saved === "line");
      // The past that this law wrote is one that a project can have.
      for (const { name } of Object.values(flows))
        expect(
          yield* ledger.transaction((tx) => Result.succeed(ProcessLedger.registration(tx, name))),
        ).toMatchObject({ _tag: "Success" });
      expect(yield* Effect.result(look(name, pin))).toMatchObject(
        !had && open && flow !== "over"
          ? { _tag: "Success", success: { _tag: "failed", reason: "unavailable" } }
          : { _tag: "Success", success: { _tag: "agentFound", had } },
      );
      // A summon asks about the name alone, so no line of a room is in its way.
      expect(yield* look(name)).toEqual({ _tag: "agentFound", had: false });
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 150, full: 500 }) } },
);

it.effect.prop(
  "S2 a project is asked about a name only if a process may have it",
  { name: Arbitrary.schema(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u))) },
  ({ name }) =>
    Effect.sync(() => {
      const op = { _tag: "agent", name };
      expect(Schema.is(Operation)(op)).toBe(Schema.is(Process.Name)(name));
    }),
);
