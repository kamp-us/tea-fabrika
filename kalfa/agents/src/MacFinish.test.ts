// The laws of the end of a session home, over a stand-in for the container tool. `Mac.integration.test.ts` removes real
// containers, and `Homes.integration.test.ts` in the app asks real Git what is not published.
import { expect, it } from "@effect/vitest";
import { Refused } from "@kalfa/container";
import type { Ledger } from "@kalfa/ledger";
import { Deferred, Effect, Schema, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { TestClock } from "effect/testing";

import { newer } from "./Containers.test-support.ts";
import type { NoSession, SessionId } from "./index.ts";
import { normal } from "./Ledger.test-support.ts";
import { fixture, removals, said } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";
import { guard } from "./mac/guard.ts";
import { inputs, services } from "./Program.test-support.ts";
import { Turns } from "./program.ts";
import { all, reach } from "./ProgramTurn.test-support.ts";
import { rest } from "./ProgramTurnStart.test-support.ts";

type World = Effect.Success<ReturnType<typeof fixture>>;
type Host = Pick<World["host"], "finish" | "kept" | "home" | "reopen">;
type Finished = Effect.Success<ReturnType<Host["finish"]>>;

const few = { arbitrary: { runs: 4 } };
const removed: Finished = { _tag: "removed" };
const kept = (why: Extract<Finished, { why: unknown }>["why"]): Finished => ({ _tag: "kept", why });
const refused = (reason: Refused["reason"]) =>
  Effect.fail(new Refused({ reason, detail: "private-detail" }));

/** An effect that may never end, and what it has answered so far. */
const started = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.forkDetach(effect, { startImmediately: true }), (fiber) => ({
    exit: () => fiber.pollUnsafe(),
    answer: (what: string) =>
      Effect.gen(function* () {
        yield* reach(what, () => fiber.pollUnsafe() !== undefined);
        return yield* fiber.pollUnsafe()!;
      }),
  }));
const finishing = (f: World, origin: Mac.Origin = f.origin, host: Host = f.host) =>
  started(host.finish(origin));
/** `finish` from the call to its answer, with the minute it may wait for a late cost. */
const finish = (...args: Parameters<typeof finishing>) =>
  Effect.flatMap(finishing(...args), ({ answer }) => answer("the answer of finish"));
/** Long enough for a refused start to be tried again. */
const minute = Effect.gen(function* () {
  yield* TestClock.adjust("61 seconds");
  yield* rest;
  yield* TestClock.adjust("5 seconds");
  yield* rest;
});

const outcomes = (f: World, reference: string) =>
  f.replies.filter((r) => r.reference === reference).map((r) => r.outcome);
const answered = (f: World, reference: string) =>
  reach("the answer of the turn", () => outcomes(f, reference).length > 0);
const ended = Effect.fnUntraced(function* (f: World, work = f.work, text = f.prompt.text) {
  const reference = yield* f.send(work, text);
  yield* answered(f, reference);
  expect(outcomes(f, reference)).toEqual(["ended"]);
  return reference;
});
const prompts = (f: World, { p } = f.job) =>
  p.calls
    .filter((c) => c.method === "session/prompt")
    .map((c): string => Object(c.params).prompt[0].text);
const saved = (f: World, type: string) =>
  Effect.map(all(f.local), (rows) => rows.filter((row) => row.type === type));
const stop = (f: World) =>
  f.stop(f.work.agent).pipe(Effect.provideService(Turns, f.provider), Effect.orDie);
/** Nothing of this job is on the computer. */
const gone = (f: World, { name } = f.job.home) =>
  !f.box.names().includes(name) && f.box.files(name) === undefined;
/** Every way back into a removed home is closed, and none of them asks the container tool. */
const closed = Effect.fnUntraced(function* (f: World, reference: string, host: Host = f.host) {
  const calls = f.box.calls.length;
  const entered = f.entered.length;
  const noSession = { _tag: "NoSession" } satisfies Partial<NoSession>;
  expect(yield* Effect.flip(host.home(f.origin))).toMatchObject(noSession);
  expect(yield* Effect.flip(host.reopen(f.origin, reference))).toMatchObject(noSession);
  const late = yield* f.send(f.work, "too late");
  yield* answered(f, late);
  expect(outcomes(f, late)).toEqual(["refused"]);
  expect(yield* Effect.flip(host.reopen(f.origin, reference))).toMatchObject(noSession);
  expect(f.box.calls).toHaveLength(calls);
  expect(f.entered).toHaveLength(entered);
  expect(prompts(f)).not.toContain("too late");
});

for (const at of removals)
  it.effect.prop(
    "session home S1 a process that ends " + at + " leaves a removal that goes on by itself",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const { name } = f.job.home;
        const old = yield* f.life(at);
        const reference = yield* ended(f);
        yield* finishing(f, f.origin, old.host);
        yield* reach("the end of the process " + at, old.gone);
        yield* rest;
        const opens = f.box.count("open");
        const now = yield* f.life();
        if (at === "in the judge") {
          yield* rest;
          expect(gone(f)).toBe(false);
          expect(yield* now.host.kept).toEqual([f.origin]);
          expect(yield* finish(f, f.origin, now.host)).toEqual(removed);
        } else {
          yield* rest;
          expect(gone(f)).toBe(true);
          expect(yield* saved(f, "removed")).toHaveLength(1);
          expect(f.box.count("open")).toBe(opens);
        }
        expect(gone(f)).toBe(true);
        expect(yield* now.host.kept).toEqual([]);
        const removals = f.box.count("remove");
        expect(yield* finish(f, f.origin, now.host)).toEqual(removed);
        expect(f.box.count("remove")).toBe(removals);
        expect(f.box.made).toEqual([name]);
        yield* closed(f, reference, now.host);
        expect(f.fills).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "session home S1 a removal that cannot go on holds no start of the project, and nobody is told",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw, undefined, 3);
      const old = yield* f.life("before remove");
      yield* ended(f);
      yield* finishing(f, f.origin, old.host);
      yield* reach("the end of the process", old.gone);
      const next = Effect.fnUntraced(function* (nth: 1 | 2) {
        const start = yield* started(f.life());
        const life = yield* start.answer("the start of the process");
        // Another job works as ever.
        yield* ended(f, f.jobs[nth]!.work, "other");
        return life;
      });
      f.parts.at = (moment) => (moment === "before remove" ? Effect.never : Effect.void);
      const slow = yield* next(1);
      expect(f.box.count("remove")).toBe(2);
      expect(gone(f)).toBe(false);
      expect(f.errors).toEqual([]);
      slow.end();
      f.parts.at = (moment) => (moment === "before remove" ? refused("missing") : Effect.void);
      const now = yield* next(2);
      expect(f.errors.flatMap((cause) => cause.reasons)).toMatchObject([
        { _tag: "Fail", error: { reason: "missing", detail: "private-detail" } },
      ]);
      expect(yield* now.host.kept).toContainEqual(f.origin);
      expect(yield* finish(f, f.origin, now.host)).toEqual(kept("missing"));
      f.parts.at = () => Effect.void;
      expect(yield* finish(f, f.origin, now.host)).toEqual(removed);
      expect(gone(f)).toBe(true);
      expect(f.refusals).toEqual([]);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 an open session with nothing to do is closed and its home removed, for good",
  { ...inputs, twice: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const reference = yield* ended(f);
      const other = f.jobs[1]!;
      yield* ended(f, other.work, "other");
      expect(yield* f.host.kept).toHaveLength(2);
      const asked = yield* Effect.forEach(draw.twice ? [1, 2] : [1], () => finishing(f));
      for (const { answer } of asked) expect(yield* answer("an answer")).toEqual(removed);
      expect(f.box.count("remove")).toBe(1);
      expect(gone(f)).toBe(true);
      expect(gone(f, other.home)).toBe(false);
      expect(yield* f.host.kept).toEqual([{ ...f.origin, work: other.work }]);
      yield* closed(f, reference);
      const now = yield* f.life();
      yield* rest;
      yield* closed(f, reference, now.host);
      expect(yield* finish(f, f.origin, now.host)).toEqual(removed);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a session with a running turn is kept, and that turn ends well",
  { ...inputs, restart: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      f.answers.prompt = () => {};
      const old = yield* f.life();
      const reference = yield* f.send();
      yield* reach("the prompt", () => f.job.wires.length > 0);
      let { host } = old;
      if (draw.restart) {
        // Nobody knows how that turn went, until its container was stopped.
        old.end();
        f.parts.at = (moment) => (moment === "before open" ? refused("rules") : Effect.void);
        const now = yield* f.life();
        yield* now.moved;
        yield* rest;
        ({ host } = now);
      }
      expect(yield* finish(f, f.origin, host)).toEqual(kept("open"));
      expect(gone(f)).toBe(false);
      expect(yield* host.kept).toEqual([f.origin]);
      f.parts.at = () => Effect.void;
      if (draw.restart) yield* minute;
      else {
        expect(f.box.running(f.job.home.name)).toBe(true);
        f.job.wires[0]!.respond(normal);
      }
      yield* answered(f, reference);
      expect(outcomes(f, reference)[0]).toBe(draw.restart ? "stuck" : "ended");
      expect(yield* finish(f, f.origin, host)).toEqual(removed);
      expect(gone(f)).toBe(true);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a prompt that waits for its start keeps the home, and gets its turn",
  { ...inputs, restart: Schema.Boolean, filled: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      let { host } = f;
      if (draw.filled) {
        // Its files are there, but the harness never ran.
        f.parts.signIn = () => refused("rules");
      } else f.parts.at = (moment) => (moment === "before open" ? refused("rules") : Effect.void);
      const old = yield* f.life();
      ({ host } = old);
      const reference = yield* f.send();
      yield* reach("a refusal", () => f.refusals.length > 0);
      if (draw.restart) {
        old.end();
        const now = yield* f.life();
        ({ host } = now);
        expect(yield* finish(f, f.origin, host)).toEqual(kept("open"));
        yield* now.moved;
      }
      const asked = yield* finishing(f, f.origin, host);
      yield* rest;
      // The answer needs no clock, and says nothing to anybody.
      expect(asked.exit()).toMatchObject({ value: kept("open") });
      f.parts.at = () => Effect.void;
      f.parts.signIn = () => Effect.void;
      yield* minute;
      expect(outcomes(f, reference)).toEqual(["ended"]);
      expect(prompts(f)).toEqual([f.prompt.text]);
      expect(yield* finish(f, f.origin, host)).toEqual(removed);
    }).pipe(Effect.provide(services)),
  few,
);

/** The private book, with one answer to a read of a job's prompts held back once it was read. */
const holding = (book: Ledger["Service"]) => {
  const [reached, go] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()];
  let armed = false;
  return {
    arm: () => {
      armed = true;
    },
    reached: () => Deferred.isDoneUnsafe(reached),
    letGo: Deferred.succeed(go, undefined),
    book: {
      ...book,
      read: (...args: Parameters<typeof book.read>) => {
        const rows = book.read(...args);
        if (!armed || !args[0].startsWith("agents/queue/")) return rows;
        armed = false;
        return Stream.unwrap(
          Effect.gen(function* () {
            const read = yield* Stream.runCollect(rows);
            yield* Deferred.succeed(reached, undefined);
            yield* Deferred.await(go);
            return Stream.fromIterable(read);
          }),
        );
      },
    } as typeof book,
  };
};

for (const at of ["the look for a turn", "the wait for a late cost", "the judge"] as const)
  it.effect.prop(
    "session home S7 a prompt that comes during " + at + " never starts in a home that goes away",
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const slow = holding(f.local);
        const { host } = yield* f.life(undefined, {}, slow.book);
        yield* ended(f);
        let judged = false;
        const go = Deferred.makeUnsafe<void>();
        f.parts.unpublished = () =>
          Effect.suspend(() => {
            judged = true;
            return at === "the judge" ? Effect.as(Deferred.await(go), undefined) : Effect.undefined;
          });
        if (at === "the look for a turn") slow.arm();
        const asked = yield* finishing(f, f.origin, host);
        yield* rest;
        if (at === "the look for a turn") yield* reach("the look", slow.reached);
        if (at === "the judge") yield* reach("the judge", () => judged);
        expect(asked.exit()).toBeUndefined();
        const late = yield* f.send(f.work, "late");
        yield* rest;
        yield* slow.letGo;
        yield* Deferred.succeed(go, undefined);
        yield* answered(f, late);
        expect(yield* asked.answer("the answer of finish")).toEqual(removed);
        expect(outcomes(f, late)).toEqual(["refused"]);
        expect(prompts(f)).toEqual([f.prompt.text]);
        expect(gone(f)).toBe(true);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "session home S7 a session that is opened again during the judge never starts in a home that goes away",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const reference = yield* ended(f);
      let judged = false;
      const go = Deferred.makeUnsafe<void>();
      f.parts.unpublished = () =>
        Effect.suspend(() => {
          judged = true;
          return Effect.as(Deferred.await(go), undefined);
        });
      // The files are still there after this, so nothing but the saved removal keeps a start out.
      f.parts.at = (moment) => (moment === "before remove" ? refused("missing") : Effect.void);
      const asked = yield* finishing(f);
      yield* reach("the judge", () => judged);
      const again = yield* started(f.host.reopen(f.origin, reference));
      yield* rest;
      expect(again.exit()).toBeUndefined();
      const opens = f.box.count("open");
      yield* Deferred.succeed(go, undefined);
      expect(yield* asked.answer("the answer of finish")).toEqual(kept("missing"));
      yield* minute;
      expect(again.exit()).toMatchObject({ _tag: "Failure" });
      expect(f.box.count("open")).toBe(opens);
      f.parts.at = () => Effect.void;
      expect(yield* finish(f)).toEqual(removed);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a job that is opened again and prompted during the look, after a restart, keeps its home and its turn",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const old = yield* f.life();
      const reference = yield* ended(f);
      old.end();
      const slow = holding(f.local);
      const { host } = yield* f.life(undefined, {}, slow.book);
      yield* rest;
      f.answers.prompt = () => {};
      slow.arm();
      const asked = yield* finishing(f, f.origin, host);
      yield* reach("the look", slow.reached);
      yield* host.reopen(f.origin, reference);
      const sent = f.job.wires.length;
      const late = yield* f.send(f.work, "late");
      yield* reach("the prompt", () => f.job.wires.length > sent);
      yield* slow.letGo;
      expect(yield* asked.answer("the answer of finish")).toEqual(kept("open"));
      expect(gone(f)).toBe(false);
      f.job.wires.at(-1)!.respond(normal);
      yield* answered(f, late);
      expect(outcomes(f, late)).toEqual(["ended"]);
      expect(yield* finish(f, f.origin, host)).toEqual(removed);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a running turn of another job of the same agent holds nothing up",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      yield* ended(f);
      f.answers.prompt = () => {};
      const other = f.jobs[1]!;
      const reference = yield* f.send(other.work, "other");
      yield* reach("the other prompt", () => other.wires.length > 0);
      yield* minute;
      const asked = yield* finishing(f);
      yield* rest;
      expect(asked.exit()).toMatchObject({ value: removed });
      expect(gone(f)).toBe(true);
      other.wires[0]!.respond(normal);
      yield* answered(f, reference);
      expect(outcomes(f, reference)).toEqual(["ended"]);
      expect(prompts(f, other)).toEqual(["other"]);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 two jobs of one agent finish at once, and neither waits for the other's late cost",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const other = f.jobs[1]!;
      yield* ended(f, other.work, "other");
      yield* minute;
      yield* ended(f);
      const slow = yield* finishing(f);
      yield* rest;
      const fast = yield* finishing(f, { ...f.origin, work: other.work });
      yield* rest;
      expect(fast.exit()).toMatchObject({ value: removed });
      expect(gone(f, other.home)).toBe(true);
      expect(slow.exit()).toBeUndefined();
      expect(yield* slow.answer("the answer of the other")).toEqual(removed);
      expect(f.box.names()).toEqual([]);
    }).pipe(Effect.provide(services)),
  few,
);

for (const how of ["just after a turn", "in a turn", "before a restart"] as const)
  it.effect.prop(
    "session home S7 a stopped agent's session closes first, and then its home goes: stopped " +
      how,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const old = yield* f.life();
        let { host } = old;
        if (how === "just after a turn") yield* ended(f);
        else {
          // It answers neither the prompt nor the cancel.
          f.answers.prompt = () => {};
          yield* f.send();
          yield* reach("the prompt", () => f.job.wires.length > 0);
        }
        yield* stop(f);
        if (how === "in a turn") {
          const asked = yield* finishing(f, f.origin, host);
          yield* rest;
          expect(asked.exit()).toMatchObject({ value: kept("open") });
          yield* minute;
          expect(f.box.running(f.job.home.name)).toBe(false);
        }
        if (how === "before a restart") {
          old.end();
          ({ host } = yield* f.life());
        }
        // Its prompt never gets a reply, and holds nothing.
        expect(yield* finish(f, f.origin, host)).toEqual(removed);
        expect(gone(f)).toBe(true);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "session home S7 a cost that comes late is still heard before the session closes, also when the agent is stopped meanwhile",
  { ...inputs, stopped: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const reference = yield* ended(f);
      const asked = yield* finishing(f);
      yield* rest;
      if (draw.stopped) yield* stop(f);
      yield* TestClock.adjust("20 seconds");
      f.job.wires[0]!.notify({
        sessionUpdate: "usage_update",
        used: 1,
        size: 2,
        cost: { amount: draw.n, currency: "USD" },
      });
      yield* reach("the late cost", () => f.paid.shown(reference).cost?.amount === draw.n);
      expect(asked.exit()).toBeUndefined();
      expect(yield* asked.answer("the answer of finish")).toEqual(removed);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a kill during the wait for a late cost closes the session at once",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { name } = f.job.home;
      yield* ended(f);
      const asked = yield* finishing(f);
      yield* rest;
      expect(f.box.running(name)).toBe(true);
      yield* f.provider.retire(f.origin.start, "kill");
      yield* rest;
      expect(f.box.running(name)).toBe(false);
      expect(yield* asked.answer("the answer of finish")).toEqual(removed);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a judge that crashes lets no home go, and the next look works",
  { ...inputs, thrown: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      yield* ended(f);
      const crash = new Error("private-crash");
      f.parts.unpublished = () => {
        if (draw.thrown) throw crash;
        return Effect.die(crash);
      };
      const asked = yield* finishing(f);
      yield* reach("the end of finish", () => asked.exit() !== undefined);
      expect(asked.exit()).toMatchObject({
        _tag: "Failure",
        cause: { reasons: [{ _tag: "Die", defect: crash }] },
      });
      expect(gone(f)).toBe(false);
      expect(yield* saved(f, "removing")).toEqual([]);
      expect(f.box.running(f.job.home.name)).toBe(false);
      expect(yield* f.host.kept).toEqual([f.origin]);
      f.parts.unpublished = () => Effect.succeed("commits");
      expect(yield* finish(f)).toEqual(kept("commits"));
      f.parts.unpublished = () => Effect.undefined;
      expect(yield* finish(f)).toEqual(removed);
      expect(gone(f)).toBe(true);
    }).pipe(Effect.provide(services)),
  few,
);

const leftovers = ["commits", "changes", "branches", "unread"] as const;
for (const why of leftovers)
  it.effect.prop(
    "session home S7 a home with work that is not published stays, and its job can go on: " + why,
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const { home, work } = f.job;
        const reference = yield* ended(f);
        const asked: unknown[] = [];
        f.parts.unpublished = (origin, own) =>
          Effect.gen(function* () {
            // The files are there to look at.
            expect(yield* said(own, "get", own.folder + "/first")).toBe("files of " + work.job);
            expect(own).toMatchObject({ folder: home.folder, scratch: "/session/scratch" });
            asked.push(origin);
            return why;
          });
        expect(yield* finish(f)).toEqual(kept(why));
        expect(asked).toEqual([f.origin]);
        expect(f.box.running(home.name)).toBe(false);
        expect(f.box.count("remove")).toBe(0);
        expect(yield* f.host.kept).toEqual([f.origin]);
        const own = yield* f.host.home(f.origin);
        expect(yield* said(own, "get", home.folder + "/first")).toBe("files of " + work.job);
        yield* f.host.reopen(f.origin, reference);
        yield* ended(f, f.work, "next");
        expect(prompts(f)).toEqual([f.prompt.text, "next"]);
        f.parts.unpublished = () => Effect.undefined;
        expect(yield* finish(f)).toEqual(removed);
        expect(f.box.made).toEqual([home.name]);
        expect(f.refusals).toEqual([]);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "session home S7 a container that is refused keeps the home, says why, and is left alone for a minute",
  {
    ...inputs,
    reason: Schema.Literals(["missing", "image", "foreign", "rules", "failed"]),
    at: Schema.Literals(["open", "the judge", "remove"]),
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { reason, at } = draw;
      yield* ended(f);
      if (at === "the judge") f.parts.unpublished = () => refused(reason);
      else f.parts.at = (moment) => (moment === "before " + at ? refused(reason) : Effect.void);
      expect(yield* finish(f)).toEqual(kept(reason));
      expect(yield* f.host.kept).toEqual([f.origin]);
      expect(gone(f)).toBe(false);
      f.parts.at = () => Effect.void;
      f.parts.unpublished = () => Effect.undefined;
      if (at === "open") {
        const calls = f.box.calls.length;
        const again = yield* finishing(f);
        yield* rest;
        expect(again.exit()).toMatchObject({ value: kept(reason) });
        expect(f.box.calls).toHaveLength(calls);
        yield* minute;
      }
      expect(yield* finish(f)).toEqual(removed);
      expect(f.refusals).toEqual([]);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 8 } },
);

it.effect.prop(
  "session home S7 a lost home stays on the list, and no empty one is made for it",
  { ...inputs, both: Schema.Boolean },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { name } = f.job.home;
      yield* ended(f);
      if (draw.both) f.box.clear(name);
      else f.box.lose(name);
      expect(yield* finish(f)).toEqual(kept("lost"));
      yield* minute;
      expect(yield* finish(f)).toEqual(kept("lost"));
      expect(f.box.made).toEqual([name]);
      expect(f.box.files(name)).toBeUndefined();
      expect(f.box.names().includes(name)).toBe(!draw.both);
      expect(f.box.count("remove")).toBe(0);
      expect(yield* f.host.kept).toEqual([f.origin]);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a home that never got its files has no work, so it goes without a look",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      f.parts.fill = () => refused("failed");
      f.parts.unpublished = () => Effect.die("nobody asks");
      yield* f.send();
      yield* reach("a refusal", () => f.refusals.length > 0);
      expect(yield* finish(f)).toEqual(kept("open"));
      yield* stop(f);
      const opens = f.box.count("open");
      expect(yield* finish(f)).toEqual(removed);
      expect(f.box.count("open")).toBe(opens);
      expect(gone(f)).toBe(true);
    }).pipe(Effect.provide(services)),
  few,
);

for (const cut of ["after making", "before make", "after make", "refused halfway"] as const)
  it.effect.prop(
    "R2 a very first start that got no further is on the list, and what it made is removed: " + cut,
    { ...inputs, twice: Schema.Boolean },
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const { name } = f.job.home;
        if (cut === "refused halfway") {
          f.parts.at = (moment) => (moment === "after make" ? refused("failed") : Effect.void);
          yield* f.send();
          yield* reach("a refusal", () => f.refusals.length > 0);
        } else {
          const old = yield* f.life(cut);
          yield* f.send();
          yield* reach("the end of the process " + cut, old.gone);
        }
        yield* rest;
        // The container is there, and no agent ever ran in it.
        expect(gone(f)).toBe(cut === "after making" || cut === "before make");
        f.parts.at = () => Effect.void;
        if (draw.twice) (yield* f.life()).end();
        const { host } = yield* f.life();
        yield* stop(f);
        expect(yield* host.kept).toEqual([f.origin]);
        expect(yield* finish(f, f.origin, host)).toEqual(removed);
        expect(gone(f)).toBe(true);
        expect(yield* host.kept).toEqual([]);
        expect(yield* saved(f, "removed")).toHaveLength(1);
        const calls = f.box.calls.length;
        expect(yield* finish(f, f.origin, host)).toEqual(removed);
        expect(f.box.calls).toHaveLength(calls);
        expect(f.box.count("open", name)).toBe(0);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "R2 what a very first start made is removed by the next process, when its removal was cut too",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const first = yield* f.life("after make");
      yield* f.send();
      yield* reach("the end of the first process", first.gone);
      const second = yield* f.life("before remove");
      yield* stop(f);
      yield* finishing(f, f.origin, second.host);
      yield* reach("the end of the second process", second.gone);
      expect(gone(f)).toBe(false);
      const { host } = yield* f.life();
      yield* rest;
      expect(gone(f)).toBe(true);
      expect(yield* host.kept).toEqual([]);
      expect(yield* saved(f, "removed")).toHaveLength(1);
      expect(f.errors).toEqual([]);
    }).pipe(Effect.provide(services)),
  few,
);

/** The private book as a version before `making` wrote it. That row goes where nobody looks. */
const older = (book: Ledger["Service"]): typeof book => ({
  ...book,
  append: (name, ...row) => book.append(name === "agents/homes/making" ? "nowhere" : name, ...row),
});

for (const cut of [undefined, "before remove"] as const)
  it.effect.prop(
    "R2 a home that an older version made is on the list and is removed: its removal was " +
      (cut ? "cut " + cut : "not begun"),
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const old = yield* f.life(cut, {}, older(f.local));
        yield* ended(f);
        if (cut) {
          yield* finishing(f, f.origin, old.host);
          yield* reach("the end of the old process", old.gone);
        } else old.end();
        expect((yield* all(f.local)).map(({ stream }) => stream)).not.toContain(
          "agents/homes/making",
        );
        // The list is read before the new process has gone on with anything.
        if (cut) f.parts.at = () => refused("missing");
        const now = yield* f.life();
        yield* rest;
        expect(yield* now.host.kept).toEqual([f.origin]);
        f.parts.at = () => Effect.void;
        let { host } = now;
        if (cut) {
          now.end();
          ({ host } = yield* f.life());
          yield* rest;
        } else expect(yield* finish(f, f.origin, host)).toEqual(removed);
        expect(gone(f)).toBe(true);
        expect(yield* host.kept).toEqual([]);
        expect(yield* saved(f, "removed")).toHaveLength(1);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "session home S7 a home that is not where the container service looks stays on the list, and goes once it is there again",
  {
    ...inputs,
    way: Schema.Literals(["a cut removal", "a home without files"]),
    tries: Schema.Literals([1, 2, 3]),
  },
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const { name } = f.job.home;
      if (draw.way === "a cut removal") {
        const old = yield* f.life("before remove");
        yield* ended(f);
        yield* finishing(f, f.origin, old.host);
        yield* reach("the end of the process", old.gone);
      } else {
        f.parts.fill = () => refused("failed");
        yield* f.send();
        yield* reach("a refusal", () => f.refusals.length > 0);
        yield* stop(f);
      }
      const { length } = f.errors;
      f.box.move(true);
      const there = yield* f.life();
      yield* rest;
      const stays = Effect.fnUntraced(function* () {
        expect(yield* there.host.kept).toEqual([f.origin]);
        expect(yield* saved(f, "removed")).toEqual([]);
        expect(gone(f)).toBe(false);
      });
      yield* stays();
      // The new process went on with the cut removal by itself, and its private log says why that did not end.
      expect(f.errors.slice(length).flatMap((cause) => cause.reasons)).toMatchObject(
        draw.way === "a cut removal" ? [{ _tag: "Fail", error: { reason: "image" } }] : [],
      );
      for (let nth = 1; nth <= draw.tries; nth++) {
        expect(yield* finish(f, f.origin, there.host), "try " + nth).toEqual(kept("image"));
        yield* stays();
      }
      there.end();
      f.box.move(false);
      const back = yield* f.life();
      yield* rest;
      expect(gone(f)).toBe(true);
      expect(yield* back.host.kept).toEqual([]);
      expect(yield* saved(f, "removed")).toHaveLength(1);
      const removals = f.box.count("remove");
      expect(yield* finish(f, f.origin, back.host)).toEqual(removed);
      expect(f.box.count("remove")).toBe(removals);
      expect(f.box.made).toEqual([name]);
    }).pipe(Effect.provide(services)),
  { arbitrary: { runs: 8 } },
);

for (const at of [undefined, "before remove", "after remove"] as const)
  it.effect.prop(
    "session home S7 a home made with an older image is removed once, also when the old image is gone: " +
      (at ? "cut " + at : "not finished before"),
    inputs,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* fixture(draw);
        const old = yield* f.life(at);
        yield* ended(f);
        if (at) {
          yield* finishing(f, f.origin, old.host);
          yield* reach("the end of the process", old.gone);
        } else old.end();
        const removals = f.box.count("remove");
        f.box.rebuild(newer);
        f.parts.image = newer;
        const now = yield* f.life();
        yield* rest;
        if (at) expect(yield* now.host.kept).toEqual([]);
        expect(yield* finish(f, f.origin, now.host)).toEqual(removed);
        expect(gone(f)).toBe(true);
        expect(yield* now.host.kept).toEqual([]);
        expect(yield* finish(f, f.origin, now.host)).toEqual(removed);
        expect(f.box.count("remove")).toBe(removals + 1);
        expect(yield* saved(f, "removed")).toHaveLength(1);
        expect(f.errors).toEqual([]);
      }).pipe(Effect.provide(services)),
    few,
  );

it.effect.prop(
  "session home S7 another caller, and a job that has no home, finish nothing",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const reference = yield* ended(f);
      yield* f.issue({ ...f.work, job: "next" });
      const calls = f.box.calls.length;
      for (const stranger of [
        { ...f.origin, caller: "other" },
        { ...f.origin, work: { ...f.work, job: "next" } },
        { ...f.origin, work: { ...f.work, starter: f.human } },
      ]) {
        const asked = yield* finishing(f, stranger);
        yield* rest;
        expect(asked.exit()).toMatchObject({ _tag: "Failure" });
        expect(yield* Effect.flip(asked.answer("a refusal"))).toMatchObject({ _tag: "NoSession" });
      }
      expect(f.box.calls).toHaveLength(calls);
      expect(yield* f.host.state(reference)).toEqual({ _tag: "idle" });
      yield* ended(f, f.work, "next");
      expect(f.box.count("open")).toBe(1);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a read that was handed out before the removal makes no container after it",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      yield* ended(f);
      const home = yield* f.host.home(f.origin);
      expect(yield* finish(f)).toEqual(removed);
      const calls = f.box.calls.length;
      expect(yield* Effect.flip(said(home, "names"))).toMatchObject({ _tag: "NoSession" });
      expect(f.box.calls).toHaveLength(calls);
      expect(gone(f)).toBe(true);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S11 a session whose home is going away has exited, and no container is opened to see",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      yield* ended(f);
      f.parts.at = (moment) => (moment === "before remove" ? refused("failed") : Effect.void);
      expect(yield* finish(f)).toEqual(kept("failed"));
      const [row] = yield* saved(f, "attached");
      const id: SessionId = Object(row!.body).session;
      const { callbacks } = yield* guard(f.local, f.callbacks, f.sessions).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, f.box.tool),
      );
      const calls = f.box.calls.length;
      expect(yield* callbacks.exited!(id)).toBe(true);
      expect(f.box.calls).toHaveLength(calls);
    }).pipe(Effect.provide(services)),
  few,
);

it.effect.prop(
  "session home S7 a change of the settings that is under way gets its answer, and nothing starts in a home that goes",
  inputs,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const [reached, go] = [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()];
      f.parts.signIn = () =>
        Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(go));
      let going = 0;
      f.parts.harness = Effect.gen(function* () {
        going += (yield* saved(f, "removing")).length;
      }).pipe(Effect.orDie);
      const { reference } = yield* f.host.issue(f.origin, { _tag: "config", model: "any" });
      f.origins.set(reference, f.origin);
      yield* f.process.send(f.address, { _tag: "config", data: { reference } }, { id: reference });
      yield* reach("the start", () => Deferred.isDoneUnsafe(reached));
      const asked = yield* finishing(f);
      yield* rest;
      yield* Deferred.succeed(go, undefined);
      yield* answered(f, reference);
      const first = yield* asked.answer("the answer of finish");
      expect([kept("open"), removed]).toContainEqual(first);
      yield* rest;
      expect(yield* finish(f)).toEqual(removed);
      expect(outcomes(f, reference)).toHaveLength(1);
      expect(f.entered).toHaveLength(1);
      expect(going).toBe(0);
      expect(gone(f)).toBe(true);
    }).pipe(Effect.provide(services)),
  few,
);

it("vector: session home S7 a person reads why a home stays", () => {
  const unread = "Kept on this computer: its work could not be read.";
  expect(Mac.keptWords).toEqual({
    commits: "Kept on this computer: commits that are not published.",
    changes: "Kept on this computer: changes that are in no commit.",
    branches: "Kept on this computer: work on another branch, a tag or a stash.",
    unread,
    open: "Kept on this computer: its session is still open.",
    ...Object.fromEntries(Refused.fields.reason.literals.map((reason) => [reason, unread])),
    image:
      "Kept on this computer: the approved agent image is not in the container service, which may run over another data folder.",
  });
});
