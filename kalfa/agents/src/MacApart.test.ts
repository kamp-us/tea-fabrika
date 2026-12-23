// The laws of an agents process apart from its project. The two halves are in one test process here, with a door between them
// that a law can shut. The app has the same halves in two real processes.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { AgentId } from "@kalfa/identity";
import { Process } from "@kalfa/program";
import { Effect, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import * as Mac from "./mac.ts";
import { apart, minute } from "./MacApart.test-support.ts";
import { peer } from "./Peer.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { Turns } from "./program.ts";
import { reach } from "./ProgramTurn.test-support.ts";

it.effect.prop(
  "A2 a turn goes through the two halves: one session, one prompt, one answer",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const reference = yield* f.send();
      yield* minute;
      expect(f.answers(reference)).toEqual(["ended"]);
      expect(f.prompts()).toBe(1);
      expect(f.p.started).toEqual([f.job.home.folder]);
      expect(f.signIns).toEqual([{ origin: f.origin, owner: f.human }]);
      // Before the request had a name nothing could be asked under it. After that everything is.
      const [first, ...later] = f.door.asks;
      expect(first).toEqual({ origin: f.origin, reference: null, action: "accept" });
      expect(later.length).toBeGreaterThan(0);
      for (const ask of later) expect(ask).toMatchObject({ origin: f.origin, reference });
      expect(f.door.told).toEqual([]);
      expect(f.errors).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A3 while the project is away a prompt waits and nothing starts, and it runs once when the project is back",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const reference = yield* f.issue();
      const before = f.box.calls.length;
      f.door.shut = ["allowed", "summoned", "refuse"];
      yield* f.deliver(reference);
      yield* minute;
      // It comes back and goes away again between two questions.
      f.door.shut = ["allowed"];
      yield* minute;
      expect(f.prompts()).toBe(0);
      expect(f.box.calls).toHaveLength(before);
      // Away is not a no, so nobody was told one.
      expect(f.answers(reference)).toEqual([]);
      f.door.shut = [];
      yield* minute;
      expect(f.answers(reference)).toEqual(["ended"]);
      expect(f.prompts()).toBe(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A4 a prompt whose agent is not up yet is kept and not refused, and starts once the agent is up",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const reference = yield* f.issue();
      f.door.up = false;
      yield* f.deliver(reference);
      yield* minute;
      expect(f.prompts()).toBe(0);
      expect(f.p.started).toEqual([]);
      expect(f.answers(reference)).toEqual([]);
      f.door.up = true;
      yield* minute;
      expect(f.answers(reference)).toEqual(["ended"]);
      expect(f.prompts()).toBe(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A5 the project hears once why no container started, by the request's reference, and again only if that was lost",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      f.door.lose = 1;
      f.parts.at = () => new Refused({ reason: "missing", detail: "private-detail" });
      const reference = yield* f.send();
      yield* minute;
      yield* minute;
      yield* minute;
      expect(f.door.told).toEqual([
        {
          reference,
          why: "The agent did not start: this computer cannot run the container tool that keeps agents apart. It tries again by itself.",
        },
      ]);
      expect(inspect(f.door.told)).not.toContain("private-detail");
      expect(f.prompts()).toBe(0);
      expect(f.answers(reference)).toEqual([]);
      f.parts.at = () => Effect.void;
      yield* minute;
      yield* minute;
      expect(f.answers(reference)).toEqual(["ended"]);
      expect(f.door.told).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A6 each turn asks again about the job's room and the agent, and a no is not sent back to the project",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      f.contributors.push(f.senders[0]!);
      const first = yield* f.send();
      yield* minute;
      expect(f.answers(first)).toEqual(["ended"]);
      const next = yield* f.issue();
      f.door.rooms.length = 0;
      f.grants.room = false;
      yield* f.deliver(next);
      yield* minute;
      expect(f.door.rooms).toContainEqual({ room: f.work.room, agent: draw.id });
      expect(f.answers(next)).toEqual(["refused"]);
      expect(f.prompts()).toBe(1);
      expect(f.door.told).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A7 a summoned agent is up, down for now, or over for good",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const { summoned } = f.door.side!;
      const life = Effect.map(
        summoned({ agent: draw.id }),
        Option.map((one) => one.life),
      );
      expect(yield* summoned({ agent: AgentId.make("nobody" + draw.n) })).toEqual(Option.none());
      expect(Option.getOrThrow(yield* summoned({ agent: draw.id }))).toMatchObject({
        request: { agent: draw.id, human: f.human },
        started: { id: f.origin.start },
        life: "up",
      });
      /** The same rows, with other processes running than now. */
      const lifeWith = (whereis: Process["Service"]["whereis"]) =>
        Mac.projectSide({
          current: () => Effect.die("not asked"),
          mayUse: () => Effect.succeed(true),
        }).pipe(
          Effect.flatMap((side) => side.summoned({ agent: draw.id })),
          Effect.map((one) => Option.getOrThrow(one).life),
          Effect.provideService(Process, { ...f.process, whereis }),
        );
      // A project that has just opened runs none yet.
      expect(yield* lifeWith(() => Effect.succeedNone)).toBe("down");
      const id = Process.Id.make(SecureRandom.uuidV4Unsafe());
      const other = (name: typeof Process.Name.Type) =>
        Effect.map(
          f.process.whereis(name),
          Option.map((live) => ({ ...live, id })),
        );
      expect(yield* lifeWith(other)).toBe("over");
      yield* f.stop(draw.id).pipe(Effect.provideService(Turns, f.provider));
      expect(yield* life).toEqual(Option.some("over"));
      // Its name works for another one now, which changes nothing for the first.
      yield* f.summon(AgentId.make("next" + draw.n));
      expect(yield* life).toEqual(Option.some("over"));
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A11 a tool call is checked for the people behind the turn that runs now, not behind the session's first one",
  { ...inputs, gone: Schema.Literals(["the first", "the second"]) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const [person, starter] = [f.senders[0]!, f.senders[1]!];
      const first = yield* f.issue();
      const second = yield* f.issue();
      // One of the two prompts has a second person behind it, who loses the right to use the agent.
      const theirs = draw.gone === "the first" ? first : second;
      f.door.people = ({ reference }, usual) => ({
        ...usual,
        senders: reference === theirs ? [person, starter] : [starter],
      });
      yield* f.deliver(first);
      yield* minute;
      expect(f.answers(first)).toEqual(["ended"]);
      f.harness.prompt = () => {};
      yield* f.deliver(second);
      yield* reach("the second prompt", () => f.job.wires.length > 1);
      f.grants.room = false;
      f.door.asks.length = 0;
      const { structuredContent } = yield* f.clients[0]!.callTool({
        name: "note",
        arguments: { data: { line: draw.text } },
      });
      const under = f.door.asks.map((ask) => [
        ask.reference === second ? "the second" : "another",
        ask.action,
      ]);
      expect(under).toEqual([["the second", "session"]]);
      expect(structuredContent).toMatchObject({
        _tag: draw.gone === "the first" ? "taken" : "refused",
      });
      expect(f.messages).toHaveLength(draw.gone === "the first" ? 1 : 0);
      expect(f.p.started).toHaveLength(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A14 a session is not opened again when its agent goes down right after the project said yes",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const reference = yield* f.send();
      yield* minute;
      expect(f.answers(reference)).toEqual(["ended"]);
      yield* f.provider.retire(f.origin.start, "kill");
      const next = peer(draw.n, [
        { protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {} } } },
        {},
      ]);
      const cold = yield* f.connect(f.local, { harnesses: { first: { harness: next.row } } });
      // It is down for this one question alone, so no other check can say the no.
      let yes = false;
      let down = 0;
      f.door.lost = ({ what, action }) => {
        f.door.up = !(yes && what === "summoned");
        if (!f.door.up) down++;
        yes = action === "reopen";
        return undefined;
      };
      expect(yield* Effect.flip(cold.reopen(f.origin, reference))).toMatchObject({
        _tag: "NoSession",
      });
      expect(down).toBe(1);
      expect(next.started).toEqual([]);
      f.door.lost = undefined;
      f.door.up = true;
      yield* cold.reopen(f.origin, reference);
      expect(next.started).toEqual([f.job.home.folder]);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A15 a program of another kind under the agent's name does not make the agent up",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const lifeUnder = (program: string) =>
        Mac.projectSide({
          current: () => Effect.die("not asked"),
          mayUse: () => Effect.succeed(true),
        }).pipe(
          Effect.flatMap((side) => side.summoned({ agent: draw.id })),
          Effect.map((one) => Option.getOrThrow(one).life),
          Effect.provideService(Process, {
            ...f.process,
            whereis: (name) =>
              Effect.map(
                f.process.whereis(name),
                Option.map((live) => ({ ...live, program })),
              ),
          }),
        );
      expect(yield* lifeUnder("agent")).toBe("up");
      expect(yield* lifeUnder("agent" + draw.n)).toBe("down");
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A18 the host's own check of a tool call is asked under the turn that runs, whatever another turn's step does meanwhile",
  { ...inputs, again: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const under: string[] = [];
      yield* f.life(undefined, {
        open: (origin) => {
          const input = f.callbacks.open(origin);
          const check = () => Effect.sync(() => under.push(origin.reference!) > 0);
          return { ...input, caller: { ...input.caller, check } };
        },
      });
      const first = yield* f.send();
      yield* minute;
      const before = f.job.wires.length;
      f.harness.prompt = () => {};
      const second = yield* f.send();
      yield* reach("the second prompt", () => f.job.wires.length > before);
      // The first turn's step takes its answer once more, as after a restart.
      const taken = f.calls.find((call) => call.reference === first && call._tag === "consume")!;
      if (draw.again) yield* f.provider.call(taken);
      yield* f.clients.at(-1)!.callTool({ name: "note", arguments: { data: { line: draw.text } } });
      expect(under.map((one) => (one === second ? "the second" : "another"))).toEqual([
        "the second",
      ]);
    }).pipe(Effect.provide(services)),
  runs,
);
