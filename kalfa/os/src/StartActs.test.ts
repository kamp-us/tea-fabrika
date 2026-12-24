import { expect, it } from "@effect/vitest";
import { EntryId } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Arbitrary, Effect, Exit, Option, Schema, type Scope } from "effect";
import { TestClock } from "effect/testing";

import { guardFor } from "./Execution.ts";
import { version } from "./Pack.test-support.ts";
import { id } from "./Send.test-support.ts";
import {
  type Act,
  actor,
  type Job,
  lab,
  quiet,
  room,
  settled,
  until,
} from "./StartActs.test-support.ts";
import { underRoot } from "./StartOwner.test-support.ts";
import { key, name, stamp, stop } from "./Startup.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";

const fixed = { id: 1, word: 1, order: false };
const job = name("job");
type Lab = Effect.Success<ReturnType<typeof lab>>;
type Open = Effect.Success<Lab["open"]>;

// The rows and their answers are the ruling's: nobody stands behind a start-file line, and no line can allow a send or a child yet.
// The first timer is the one `init` set, so no row answers unless a timer set there fires.
const table: ReadonlyArray<{ act: Act; wanted: readonly string[] }> = [
  { act: "nothing", wanted: ["timer nothing: done"] },
  { act: "timer", wanted: ["timer timer: done", "timer timer: done"] },
  { act: "tool", wanted: ["timer tool: done"] },
  { act: "poll", wanted: ["timer poll: done"] },
  { act: "defer", wanted: ["handed off", "timer defer: done"] },
  { act: "emit", wanted: ["timer emit: done"] },
  { act: "send", wanted: ["timer send: refused"] },
  { act: "child", wanted: ["timer child: refused"] },
];
it.effect.each(table)("vector: a start-file process does $act in its own step", ({ act, wanted }) =>
  Effect.gen(function* () {
    const f = yield* lab(fixed);
    const p = yield* f.open;
    // The process a send names is there, so only the sender can be what is missing.
    yield* f.deploy(p, "first", { target: "nothing", job: act });
    // The other process's own timer fires beside it.
    const mine = () => f.log.filter((line) => act === "nothing" || line !== "timer nothing: done");
    for (let n = 1; n <= 2; n++) {
      yield* TestClock.adjust("1 second");
      yield* until(Effect.sync(() => mine().length >= Math.min(n, wanted.length)));
    }
    yield* quiet;
    expect(mine().slice(0, wanted.length)).toEqual(wanted);
    expect(yield* f.rows("inbox/target")).toEqual([]);
    expect(yield* f.rows(ProcessLedger.streamOf(name("kid")))).toEqual([]);
  }).pipe(Effect.scoped),
);

// Plants: give a timer's event the metadata of its own step, which is empty; or name whoever deployed the file.
it.effect(
  "scenario: an event on a timer that a start-file process set in its init names the project and no person, also after the host opens again",
  () =>
    Effect.gen(function* () {
      const f = yield* lab(fixed);
      const [program] = f.installation.programs;
      const events = Effect.fnUntraced(function* ({ id }: Job) {
        const source = { name: job, id, owner: f.root, program: program!, version: version(1) };
        const { read } = yield* f.ledger.transaction((tx) => ({
          read: ProcessLedger.publications(tx, source),
        }));
        return Option.getOrThrow(yield* read).events.map(({ event, metadata }) => [
          event,
          metadata.identity,
        ]);
      });
      const told = [[{ _tag: "event", name: "told", data: 1 }, stamp(f.project).identity]];
      const start = yield* Effect.scoped(
        Effect.gen(function* () {
          const one = (yield* f.deploy(yield* f.open, "first", { job: "emit" })).get(job)!;
          yield* TestClock.adjust("1 second");
          yield* f.logged(1);
          yield* quiet;
          expect(yield* events(one)).toEqual(told);
          return one;
        }),
      );
      yield* f.open;
      yield* TestClock.adjust("2 seconds");
      yield* quiet;
      expect(yield* events(start)).toEqual(told);
      expect(f.log).toEqual(["timer emit: done"]);
    }).pipe(Effect.scoped),
);

it.effect("scenario: a request a crash cut short is handed off again, with nobody behind it", () =>
  Effect.gen(function* () {
    const f = yield* lab(fixed);
    f.state.hold = Effect.never;
    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* f.deploy(yield* f.open, "first", { job: "defer" });
        yield* TestClock.adjust("1 second");
        yield* f.logged(1);
      }),
    );
    expect(f.log).toEqual(["handed off"]);
    f.state.hold = Effect.void;
    yield* f.open;
    yield* f.logged(3);
    expect(f.log).toEqual(["handed off", "handed off", "timer defer: done"]);
  }).pipe(Effect.scoped),
);

it.effect(
  "scenario: a start-file process that crashed in a step does the step again by itself",
  () =>
    Effect.gen(function* () {
      const f = yield* lab(fixed, [0]);
      yield* f.deploy(yield* f.open, "first", { job: "again" });
      yield* TestClock.adjust("1 second");
      yield* f.logged(1);
      expect(f.log).toEqual(["timer again: done"]);
      const lives = yield* f.rows(ProcessLedger.streamOf(job));
      expect(lives.filter((e) => e.type === "started")).toHaveLength(2);
    }).pipe(Effect.scoped),
);

it.effect("scenario: a process already works while its start is not confirmed yet", () =>
  Effect.gen(function* () {
    const f = yield* lab(fixed);
    f.state.cut = "confirmed";
    const p = yield* f.open;
    expect(Exit.isFailure(yield* Effect.exit(f.deploy(p, "first", { job: "tool" })))).toBe(true);
    yield* TestClock.adjust("1 second");
    yield* f.logged(1);
    expect(f.log).toEqual(["timer tool: done"]);
    expect((yield* f.rows("os/startup")).map((e) => e.type)).toEqual(["activated", "requested"]);
  }).pipe(Effect.scoped),
);

it.effect("scenario: a person's message and its answer are taken in as that person", () =>
  Effect.gen(function* () {
    const f = yield* lab(fixed);
    const start = (yield* f.deploy(yield* f.open, "first", { job: "nothing" })).get(job)!;
    expect(yield* f.guest.send(start, "ask", { _tag: "go", data: "defer" })).toMatchObject({
      _tag: "accepted",
    });
    yield* f.logged(3);
    expect(f.log).toEqual(["handed off", "message defer: done", "answered"]);
    const [admitted, ...more] = yield* f.rows("os/handoffs");
    expect(more).toEqual([]);
    expect(admitted?.body).toMatchObject({
      job: { name: job, id: start.id },
      tool: "later",
      source: { identity: { _tag: "stamped", senders: [f.guest.who] } },
    });
  }).pipe(Effect.scoped),
);

it.effect(
  "scenario: mail from somebody who lost access is refused once, and the next is handled",
  () =>
    Effect.gen(function* () {
      const f = yield* lab(fixed);
      const start = (yield* Effect.scoped(
        Effect.flatMap(f.open, (p) => f.deploy(p, "first", { job: "nothing" })),
      )).get(job)!;
      // Both messages arrive while the project is closed, and the first one's sender is out when it opens.
      yield* f.guest.send(start, "out", { _tag: "go", data: "tool" });
      yield* f.owner.send(start, "in", { _tag: "go", data: "emit" });
      yield* f.revoke;
      for (let life = 0; life < 2; life++) {
        yield* Effect.scoped(Effect.andThen(f.open, Effect.andThen(f.logged(1), quiet)));
        expect(f.log).toEqual(["message emit: done"]);
        expect((yield* f.rows("os/refusals")).map((e) => e.body)).toMatchObject([
          { to: { name: job, id: start.id }, reason: "denied" },
        ]);
      }
    }).pipe(Effect.scoped),
);

/** Each thing the guard decides for a process, asked once, and whether it let the process go on. */
const asks = ["timer", "handoff", "retry", "child"] as const;
type Ask = (typeof asks)[number];
const ask = Effect.fnUntraced(function* (
  f: Lab,
  guard: ProcessLedger.InstallationGuard,
  owner: Job,
  metadata: Program.Metadata,
  what: Ask,
  patience?: number,
) {
  const own = guard.forJob(owner, Effect.void);
  const message = { id: Program.DeliveryId.make("timer:" + id()), message: {} };
  if (what === "timer") return yield* settled(own.input({ ...message, metadata }), patience);
  if (what === "retry") return yield* settled(own.retry(metadata), patience);
  if (what === "handoff")
    return yield* settled(
      own.handoff({ id: message.id, key: id(), tool: "quick", use: 1, params: {} }, metadata),
      patience,
    );
  const kid = name("kid" + id());
  const child = id();
  const stream = ProcessLedger.streamOf(kid);
  const body = {
    _tag: "starting",
    process: kid,
    id: child,
    request: JSON.stringify([owner.id, "kid"]),
    program: "kid",
    version: version(2),
    room: "etc",
    place: f.computer.place,
    journal: kid + "#" + child,
    parent: { process: owner.name, id: owner.id, pid: id() },
    shutdown: 1,
  };
  const entry = { type: "starting", body };
  const { revision } = yield* f.ledger.transaction((tx) => tx.head(stream));
  const answer = yield* settled(
    Effect.exit(
      guard.claim(owner, stream, EntryId.make("starting:" + child), entry, revision, metadata),
    ),
    patience,
  );
  return Option.map(
    answer,
    (exit) => Exit.isSuccess(exit) && typeof exit.value !== "string" && !("_tag" in exit.value),
  );
});
const passed = (answer: Option.Option<unknown>) => Option.getOrUndefined(answer) === true;

const caller = { name: "root", pid: Process.Pid.make("caller") };
/** A process in the registry that no start line asked for, under the project's own stamp. */
const plant = Effect.fnUntraced(function* (f: Lab, p: Open, as: Job["name"]) {
  const child: ProcessLedger.ChildSpec<Program.Any> = {
    name: as,
    program: f.installation.programs[0]!,
    room,
    version: version(1),
    role: "root",
  };
  const answer = yield* settled(
    p.registry.start(Object.assign(child, { args: { act: "tool" } }), {
      id: "planted",
      root: f.root,
      caller,
    }),
  );
  const started = Option.getOrThrow(answer);
  if (started._tag !== "started" || !started.id) return yield* Effect.die(new Error("not planted"));
  return { name: as, id: started.id };
});

/** Starts one line on a host that stops before it saves the start as confirmed. The process itself runs. */
const unconfirmed = Effect.fnUntraced(function* (f: Lab, p: Open, act: Act) {
  f.state.cut = "confirmed";
  expect(Exit.isFailure(yield* Effect.exit(f.deploy(p, "first", { job: act })))).toBe(true);
  delete f.state.cut;
  expect((yield* f.rows("os/startup")).map((e) => e.type)).toEqual(["activated", "requested"]);
  return { name: job, id: Option.getOrThrow(yield* p.registry.whereis(job)).id! };
});

// Each case takes one part of the proof away, and names the exact process that is left to ask for.
const missing: ReadonlyArray<{
  readonly part: string;
  readonly take: (f: Lab, p: Open) => Effect.Effect<Job, unknown, Scope.Scope>;
}> = [
  { part: "no start line named it", take: (f, p) => plant(f, p, name("planted")) },
  {
    part: "its name's start line started another id",
    take: (f, p) => Effect.as(f.deploy(p, "first", { job: "nothing" }), { name: job, id: id() }),
  },
  {
    part: "its name's start line was only reserved",
    take: Effect.fnUntraced(function* (f, p) {
      f.state.cut = "starting";
      expect(Exit.isFailure(yield* Effect.exit(f.deploy(p, "first", { job: "nothing" })))).toBe(
        true,
      );
      delete f.state.cut;
      expect((yield* f.rows("os/startup")).map((e) => e.type)).toEqual(["activated", "requested"]);
      return yield* plant(f, p, job);
    }),
  },
  {
    part: "its start line replaced it",
    take: Effect.fnUntraced(function* (f, p) {
      const first = (yield* f.deploy(p, "first", { job: "nothing" })).get(job)!;
      yield* stop(p, f.root, first);
      const next = Option.getOrThrow(yield* settled(p.use(key("again"), [job])));
      if (next._tag !== "ready") return yield* Effect.die(new Error("not replaced"));
      const [start] = next.starts;
      expect(start!.id).not.toBe(first.id);
      expect(passed(yield* ask(f, p.guard, start!, stamp(f.project), "timer"))).toBe(true);
      return first;
    }),
  },
  {
    part: "it was stopped",
    take: Effect.fnUntraced(function* (f, p) {
      const first = (yield* f.deploy(p, "first", { job: "nothing" })).get(job)!;
      yield* stop(p, f.root, first);
      return first;
    }),
  },
  {
    part: "it took the name after the line's process was stopped",
    take: Effect.fnUntraced(function* (f, p) {
      yield* stop(p, f.root, (yield* f.deploy(p, "first", { job: "nothing" })).get(job)!);
      return yield* plant(f, p, job);
    }),
  },
  {
    part: "it took the name after the line's process was stopped before its start was confirmed",
    take: Effect.fnUntraced(function* (f, p) {
      yield* stop(p, f.root, yield* unconfirmed(f, p, "nothing"));
      return yield* plant(f, p, job);
    }),
  },
  {
    part: "it ended, out of restarts",
    take: Effect.fnUntraced(function* (f, p) {
      const first = (yield* f.deploy(p, "first", { job: "crash" })).get(job)!;
      yield* TestClock.adjust("1 second");
      const types = Effect.map(f.rows(ProcessLedger.streamOf(job)), (rows) =>
        rows.map((e) => e.type),
      );
      yield* until(Effect.map(types, (all) => all.includes("ended")));
      expect(yield* types).toContain("ended");
      expect(yield* types).not.toContain("released");
      return first;
    }),
  },
];
for (const { part, take } of missing)
  it.effect.prop(
    "S-P a process with the project's stamp does no guarded act when " + part,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* lab(draw);
        const p = yield* f.open;
        const owner = yield* take(f, p);
        for (const what of asks)
          expect(passed(yield* ask(f, p.guard, owner, stamp(f.project), what, 100)), what).toBe(
            false,
          );
        // Its own timer, the one its init set, does not run a step either.
        const before = f.log.length;
        yield* TestClock.adjust("2 seconds");
        yield* quiet;
        expect(f.log.slice(before).filter((line) => line !== "timer nothing: done")).toEqual([]);
        expect(yield* f.rows("os/handoffs")).toEqual([]);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "S-P a start-file process passes with the project's exact stamp and with no other",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const p = yield* f.open;
      const start = (yield* f.deploy(p, "first", { job: "nothing" })).get(job)!;
      const own = stamp(f.project);
      for (const what of asks)
        expect(passed(yield* ask(f, p.guard, start, own, what)), what).toBe(what !== "child");
      const { identity } = own;
      for (const other of [
        {},
        { identity },
        { writer: own.writer },
        { ...own, writer: { _tag: "client" } },
        { ...own, writer: { ...own.writer, more: 1 } },
        { ...own, identity: { ...identity, project: "other" } },
        { ...own, identity: { ...identity, program: job } },
        { ...own, identity: { ...identity, more: 1 } },
        { ...own, identity: { ...identity, _tag: "stamped" } },
      ])
        for (const what of asks)
          expect(
            passed(yield* ask(f, p.guard, start, other, what, 100)),
            what + " with " + JSON.stringify(other),
          ).toBe(false);
    }).pipe(Effect.scoped),
  depth,
);

it.effect.prop(
  "S-P a person who writes the project's stamp on a message is saved and refused as themselves",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      yield* f.deploy(yield* f.open, "first", { job: "nothing" });
      yield* f.revoke;
      const paths = draw.order
        ? [f.guest.client, f.guest.runner]
        : [f.guest.runner, f.guest.client];
      for (const [n, path] of paths.entries()) {
        const forged = key("forged" + n);
        yield* path.append("inbox/" + job, forged, {
          type: "message",
          body: { _tag: "go", data: "tool" },
          metadata: stamp(f.project),
        });
        yield* quiet;
        const row = (yield* f.rows("inbox/" + job)).find((e) => e.id === forged);
        expect(row?.metadata.identity).toEqual({ _tag: "stamped", senders: [f.guest.who] });
      }
      expect(f.log).toEqual([]);
      expect(yield* f.rows("os/handoffs")).toEqual([]);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: answer for the start line alone, and its process may ask a provider in any room.
it.effect(
  "scenario: a start-file process may use the room its start line put it in, and no other, whatever its line allows",
  () =>
    Effect.gen(function* () {
      const f = yield* lab(fixed);
      const start = (yield* f.deploy(yield* f.open, "first", { job: "nothing" })).get(job)!;
      for (const line of [true, false]) {
        const { allowed } = guardFor(
          f.owner.runner,
          f.computer,
          f.root,
          undefined,
          undefined,
          undefined,
          {
            acts: () => (line ? "may" : "no"),
            script: () => undefined,
            begins: () => "no",
            line: () => undefined,
          },
        );
        const answers = yield* f.owner.runner.transaction((tx) =>
          [undefined, start.room, "public", "nowhere"].map((at) =>
            allowed(tx, start, stamp(f.project), at),
          ),
        );
        expect(answers).toEqual([line, line, false, false]);
      }
    }).pipe(Effect.scoped),
);

it.effect(
  "scenario: a guard that does not know the start file waits, and refuses only a child",
  () =>
    Effect.gen(function* () {
      const f = yield* lab(fixed);
      const p = yield* f.open;
      const start = (yield* f.deploy(p, "first", { job: "nothing" })).get(job)!;
      const guard = guardFor(f.owner.runner, f.computer, f.root);
      const answers: Array<readonly [string, Option.Option<unknown>]> = [];
      for (const what of asks)
        answers.push([what, yield* ask(f, guard, start, stamp(f.project), what, 100)]);
      expect(answers).toEqual([
        ["timer", Option.none()],
        ["handoff", Option.none()],
        ["retry", Option.none()],
        ["child", Option.some(false)],
      ]);
    }).pipe(Effect.scoped),
);

it.effect.prop(
  "S-P a process that keeps its older version or room goes on after a deploy installs another, and stops only when no version is left",
  { ...draws, moved: Arbitrary.schema(Schema.Literals(["version", "room", "both"])) },
  ({ moved, ...draw }) =>
    Effect.gen(function* () {
      const f = yield* lab(draw);
      const kept = f.installation.versions;
      const start = (yield* Effect.scoped(
        Effect.flatMap(f.open, (p) => f.deploy(p, "first", { job: "timer" })),
      )).get(job)!;
      const next = yield* f.prepare({
        version: version(moved === "room" ? 1 : 3),
        room: moved === "version" ? start.room : "moved",
      });
      // The registry takes one program for each name and version.
      const beside = moved === "room" ? new Map() : kept;
      for (const life of [1, 2]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const p = yield* f.openOn(next, beside);
            const report = yield* f.deploy(p, "life" + life, { job: "timer" });
            expect(report.get(job)).toEqual(start);
            for (const n of [1, 2]) {
              yield* TestClock.adjust("1 second");
              yield* f.logged((life - 1) * 2 + n);
            }
            expect(f.log).toEqual(Array(life * 2).fill("timer timer: done"));
            for (const what of asks)
              expect(passed(yield* ask(f, p.guard, start, stamp(f.project), what)), what).toBe(
                what !== "child",
              );
          }),
        );
      }
      const p = yield* f.openOn(yield* f.prepare(), kept);
      yield* TestClock.adjust("2 seconds");
      yield* quiet;
      expect(f.log).toHaveLength(4);
      for (const what of asks)
        expect(passed(yield* ask(f, p.guard, start, stamp(f.project), what)), what).toBe(false);
    }).pipe(Effect.scoped),
  depth,
);

for (const confirmed of [true, false])
  it.effect.prop(
    "S-G a start-file program that loses a grant its start needs gets no more timers or tool calls, " +
      (confirmed ? "once its start is confirmed" : "also before its start is confirmed"),
    {
      ...draws,
      lost: Arbitrary.schema(Schema.Literals(["root", actor])),
      fired: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))),
    },
    ({ lost, fired, ...draw }) =>
      Effect.gen(function* () {
        const f = yield* lab(draw);
        const p = yield* f.open;
        const start = confirmed
          ? (yield* f.deploy(p, "first", { job: "timer" })).get(job)!
          : yield* unconfirmed(f, p, "timer");
        for (let n = 1; n <= fired; n++) {
          yield* TestClock.adjust("1 second");
          yield* f.logged(n);
        }
        expect(f.log).toEqual(Array(fired).fill("timer timer: done"));
        f.denied.add(lost);
        yield* TestClock.adjust("3 seconds");
        yield* quiet;
        expect(f.log).toHaveLength(fired);
        for (const what of asks)
          expect(passed(yield* ask(f, p.guard, start, stamp(f.project), what)), what).toBe(false);
      }).pipe(Effect.scoped),
    depth,
  );

it.effect.prop(
  "W4 every start of a start file is under the project's root: a line, its child, a crash, a start again after a stop, and a reopen",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* lab(draw, [0]);
      const owner = { place: f.computer.place, root: f.root };
      const last = yield* Effect.scoped(
        Effect.gen(function* () {
          const p = yield* f.open;
          const first = (yield* f.deploy(p, "first", { job: "again" })).get(job)!;
          yield* TestClock.adjust("1 second");
          yield* f.logged(1);
          yield* f.guest.send(first, "child", { _tag: "go", data: "child" });
          yield* f.logged(2);
          expect(f.log.at(-1)).toBe("message child: done");
          yield* stop(p, f.root, first);
          const next = Option.getOrThrow(yield* settled(p.use(key("again"), [job])));
          if (next._tag !== "ready") return yield* Effect.die(new Error("not started again"));
          return next.starts[0]!;
        }),
      );
      const starts = yield* underRoot(f.ledger, owner);
      expect(starts.map((start) => start.process)).toEqual([job, name("kid"), job]);
      const again = yield* f.open;
      expect(Option.getOrUndefined(yield* again.registry.whereis(job))?.id).toBe(last.id);
      expect(yield* underRoot(f.ledger, owner)).toEqual(starts);
    }).pipe(Effect.scoped),
  depth,
);
