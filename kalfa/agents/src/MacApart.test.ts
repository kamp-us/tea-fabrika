// The laws of an agents process apart from its project. The two halves are in one test process here, with a door between them
// that a law can shut. The app has the same halves in two real processes.
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import { AgentId } from "@kalfa/identity";
import { Unreachable } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Effect, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { TestClock } from "effect/testing";

import { unavailable } from "./ledger/history.ts";
import { fixture, type Install } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { Turns } from "./program.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
/** Time for one more look at every turn that waits. */
const look = Effect.andThen(TestClock.adjust("5 seconds"), rest);
const minute = Effect.gen(function* () {
  yield* TestClock.adjust("56 seconds");
  yield* rest;
  yield* look;
  yield* look;
});
const shut = unavailable(new Unreachable({ cause: Redacted.make("the project is away") }));

/** The usual world, with the project behind a door. */
const apart = Effect.fnUntraced(function* (draw: Draw) {
  const door = {
    /** The questions whose answer does not arrive. */
    shut: [] as (keyof Mac.ProjectSide)[],
    /** While false, the agent's own process has not come back yet. */
    up: true,
    asks: [] as Mac.Ask[],
    /** What the question about rooms was asked about: a job's room, and the agent whose own room counts too. */
    rooms: [] as { readonly room: string; readonly agent: string }[],
    /** Each sentence as it arrived. */
    told: [] as { readonly reference: string; readonly why: string }[],
    /** How many of the next sentences do not arrive. */
    lose: 0,
    side: undefined as Omit<Mac.ProjectSide, "refuse"> | undefined,
  };
  const through = <A, E, R>(what: keyof Mac.ProjectSide, answer: Effect.Effect<A, E, R>) =>
    Effect.suspend((): Effect.Effect<A, E | typeof shut, R> =>
      door.shut.includes(what) ? shut : answer,
    );
  const install: Install = Effect.fnUntraced(function* (book, host, { current, mayUse, ...local }) {
    const side = yield* Mac.projectSide({
      current: ({ origin, action }) => current(origin, action),
      mayUse: (sender, origin) =>
        Effect.suspend(() => {
          door.rooms.push({ room: origin.work.room, agent: origin.work.agent });
          return mayUse(sender, origin);
        }),
    });
    door.side = side;
    return yield* Mac.makeApart(book, host, local, {
      allowed: (ask) =>
        through(
          "allowed",
          Effect.suspend(() => {
            door.asks.push(ask);
            return Effect.map(side.allowed(ask), (is) => ({ ...is, up: is.up && door.up }));
          }),
        ),
      summoned: (ask) => through("summoned", side.summoned(ask)),
      refuse: (told) =>
        through(
          "refuse",
          Effect.suspend(() => {
            if (door.lose > 0) {
              door.lose--;
              return shut;
            }
            return Effect.sync(() => void door.told.push(told));
          }),
        ),
    });
  });
  const f = yield* fixture(draw, undefined, 2, "window", undefined, install);
  const prompts = () => f.p.calls.filter((c) => c.method === "session/prompt").length;
  const answers = (reference: string) =>
    f.replies.filter((r) => r.reference === reference).map((r) => r.outcome);
  return { ...f, door, prompts, answers };
});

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
