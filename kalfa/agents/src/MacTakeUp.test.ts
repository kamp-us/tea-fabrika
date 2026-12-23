// What an agents process does at its start, and once a minute, with the starts its book still holds.
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Schema } from "effect";

import { normal } from "./Ledger.test-support.ts";
import { apart, look, minute } from "./MacApart.test-support.ts";
import { inputs, runs, services } from "./Program.test-support.ts";
import { Turns } from "./program.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type World = Effect.Success<ReturnType<typeof apart>>;
const few = { arbitrary: { runs: 4 } };
const count = (f: World, type: string) =>
  Effect.map(all(f.local), (rows) => rows.filter((row) => row.type === type).length);
const heard = (f: World) => f.calls.filter((call) => call._tag === "consume").length;

/** A turn whose end and answer are saved by a process that dies before the project hears the answer. */
const untold = Effect.fnUntraced(function* (f: World) {
  const old = yield* f.life();
  f.harness.prompt = () => {};
  const before = f.job.wires.length;
  const reference = yield* f.send();
  yield* reach("the prompt", () => f.job.wires.length > before);
  f.door.shut = ["allowed"];
  const replies = yield* count(f, "reply");
  f.job.wires.at(-1)!.respond(normal);
  yield* rest;
  expect(yield* count(f, "reply")).toBe(replies + 1);
  expect(f.answers(reference)).toEqual([]);
  old.end();
  f.door.shut = [];
  f.harness.prompt = (wire) => wire.respond(normal);
  return reference;
});

for (const at of ["before open", "after ready", "after dispatch", "after ended"] as const)
  it.effect.prop(
    "A12 a new process that takes up its book goes on with a prompt that has no answer: the old one ended " +
      at,
    { ...inputs, twice: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* apart(draw);
        const old = yield* f.life(at);
        const reference = yield* f.send();
        yield* reach("the end of the process " + at, old.gone);
        yield* rest;
        const { host } = yield* f.life();
        yield* host.takeUp;
        if (draw.twice) yield* host.takeUp;
        yield* rest;
        const cut = at === "after dispatch";
        // No clock moved, and nobody sent the prompt again.
        if (!cut) expect(f.answers(reference)).toEqual(["ended"]);
        yield* minute;
        if (draw.twice) yield* host.takeUp;
        yield* minute;
        expect(new Set(f.answers(reference))).toEqual(new Set([cut ? "stuck" : "ended"]));
        expect(heard(f)).toBe(1);
        expect(f.prompts()).toBe(cut ? 0 : 1);
        // The private log hears of the cut turn alone.
        expect(f.errors.length > 0).toBe(cut);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "A12 an answer that was saved and never told is told by the next process, and its step takes it once",
  { ...inputs, twice: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const reference = yield* untold(f);
      const { host } = yield* f.life();
      yield* host.takeUp;
      if (draw.twice) yield* host.takeUp;
      yield* rest;
      expect(f.answers(reference)[0]).toBe("ended");
      expect(heard(f)).toBe(1);
      const ids = f.replies.map(({ token }) => token.id);
      expect(new Set(ids).size).toBe(1);
      expect(f.prompts()).toBe(1);
    }).pipe(Effect.provide(services)),
  runs,
);

it.effect.prop(
  "A12 a stopped start is not taken up, and an answer that nobody takes any more is offered once",
  { ...inputs, stopped: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const reference = yield* untold(f);
      if (draw.stopped) {
        const last = yield* f.life();
        yield* last.host.provider.retire(f.origin.start, "stop");
        last.end();
      }
      f.grants.answer = false;
      const { host } = yield* f.life();
      yield* host.takeUp;
      yield* minute;
      yield* minute;
      expect(f.answers(reference)).toHaveLength(draw.stopped ? 0 : 1);
      expect(heard(f)).toBe(0);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const how of ["kill", "stop"] as const)
  it.effect.prop(
    "A24 a " +
      how +
      " whose caller goes away while the first container stops still ends the agent's other sessions, also one in a paid turn",
    { ...inputs, again: Schema.Literals(["the same call", "the sweep", "nobody"]) },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* apart(draw);
        const { containers } = f.sessions;
        const { open } = containers;
        let stopping = 0;
        let slow = true;
        // Each container takes ten seconds to stop.
        Object.assign(containers, {
          open: (spec: Parameters<typeof open>[0]) =>
            Effect.tap(open(spec), () =>
              Effect.addFinalizer(() =>
                Effect.suspend(() => {
                  stopping++;
                  return slow ? Effect.sleep("10 seconds") : Effect.void;
                }),
              ),
            ),
        });
        const [idle, busy] = [f.jobs[0]!, f.jobs[1]!];
        yield* f.send(idle.work);
        yield* minute;
        f.harness.prompt = () => {};
        yield* f.send(busy.work);
        yield* reach("the paid turn", () => busy.wires.length > 0);
        // Nobody moves the clock once the law is over.
        yield* Effect.addFinalizer(() => Effect.sync(() => (slow = false)));
        const running = () => [idle, busy].filter(({ home }) => f.box.running(home.name)).length;
        expect(running()).toBe(2);
        const { start } = f.origin;
        // The idle one of a stop closes by itself once its cost can come no more, so nobody waits for it.
        const caller = yield* Effect.forkChild(f.host.provider.retire(start, how));
        yield* reach("the first stop", () => stopping > 0 || caller.pollUnsafe() !== undefined);
        const gone = yield* Effect.forkChild(Fiber.interrupt(caller));
        yield* rest;
        if (draw.again === "the same call")
          yield* Effect.forkChild(f.host.provider.retire(start, how));
        if (draw.again === "the sweep") yield* Effect.forkChild(f.host.stopOver);
        for (let i = 0; i < 5; i++) yield* minute;
        expect(running()).toBe(0);
        expect(yield* count(f, "stopped")).toBe(1);
        yield* Fiber.join(gone);
      }).pipe(Effect.scoped, Effect.provide(services)),
    runs,
  );

it.effect.prop(
  "A13 a start whose agent left while this process was away is stopped here, and no other one",
  { ...inputs, restart: Schema.Boolean, away: Schema.Literals(["down", "away"]) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      yield* f.send();
      yield* minute;
      const { host } = draw.restart ? yield* f.life() : f;
      // Up, down for now, or not known: each is a start that goes on.
      yield* host.stopOver;
      if (draw.away === "down") f.door.up = false;
      else f.door.shut = ["summoned"];
      yield* host.stopOver;
      f.door.up = true;
      f.door.shut = [];
      expect(yield* count(f, "stopped")).toBe(0);
      expect(f.box.running(f.job.home.name)).toBe(true);
      // The agent leaves, and the call that says so is lost.
      const lost = Turns.of({ ...f.provider, retire: () => Effect.void });
      yield* f.stop(draw.id).pipe(Effect.provideService(Turns, lost));
      expect(yield* count(f, "stopped")).toBe(0);
      f.door.shut = ["summoned"];
      yield* host.stopOver;
      expect(yield* count(f, "stopped")).toBe(0);
      f.door.shut = [];
      yield* host.stopOver;
      yield* host.stopOver;
      expect(yield* count(f, "stopped")).toBe(1);
      yield* minute;
      if (!draw.restart) expect(f.box.running(f.job.home.name)).toBe(false);
      expect(f.errors).toEqual([]);
    }).pipe(Effect.provide(services)),
  runs,
);

for (const gone of ["lost access", "the agent is down"] as const)
  it.effect.prop(
    "A17 an answer nobody may hear is asked about less and less, and is still told when that changes: " +
      gone,
    { ...inputs, more: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* apart(draw);
        const old = [yield* f.send()];
        yield* minute;
        if (draw.more) old.push(yield* f.send());
        yield* minute;
        const { host } = yield* f.life();
        if (gone === "lost access") f.door.people = (_, usual) => ({ ...usual, payer: f.other });
        else f.door.up = false;
        yield* host.takeUp;
        const hour = [];
        for (let i = 0; i < 60; i++) {
          f.door.asks.length = 0;
          yield* minute;
          hour.push(f.door.asks.length);
        }
        const all = hour.reduce((sum, n) => sum + n, 0);
        expect(all).toBeLessThanOrEqual(30 * old.length);
        // Each one is still asked about in every stretch of ten minutes.
        for (let i = 0; i < 60; i += 10)
          expect(hour.slice(i, i + 10).reduce((sum, n) => sum + n, 0)).toBeGreaterThanOrEqual(
            old.length,
          );
        f.replies.length = 0;
        f.door.people = undefined;
        f.door.up = true;
        for (let i = 0; i < 6; i++) yield* minute;
        for (const reference of old) expect(f.answers(reference)).toEqual(["ended"]);
        f.door.asks.length = 0;
        yield* minute;
        expect(f.door.asks).toEqual([]);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "A17 an answer that waited for a project that was away is told soon after it is back",
  { ...inputs, minutes: Schema.Literals([1, 10, 30]) },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* apart(draw);
      const reference = yield* untold(f);
      f.door.shut = ["allowed"];
      const { host } = yield* f.life();
      yield* host.takeUp;
      for (let i = 0; i < draw.minutes; i++) yield* minute;
      expect(f.answers(reference)).toEqual([]);
      f.door.shut = [];
      yield* look;
      yield* look;
      expect(f.answers(reference)).toEqual(["ended"]);
    }).pipe(Effect.provide(services)),
  few,
);
