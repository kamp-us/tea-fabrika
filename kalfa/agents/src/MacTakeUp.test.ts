// What an agents process does at its start, and once a minute, with the starts its book still holds.
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { normal } from "./Ledger.test-support.ts";
import { apart, minute } from "./MacApart.test-support.ts";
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
