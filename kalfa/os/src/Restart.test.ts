import { expect, it } from "@effect/vitest";
import { EntryId, Ledger } from "@kalfa/ledger";
import { Process, Program, State } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Context, Effect, ErrorReporter, Exit, Schedule, Schema, Scope } from "effect";
import { TestClock } from "effect/testing";

import { guardFor } from "./Execution.ts";
import { status } from "./Fabsh.test-support.ts";
import { version } from "./Pack.test-support.ts";
import { decide, Input } from "./programs/Flow.ts";
import { decisions, setup } from "./RoomFlow.test-support.ts";
import { read } from "./Send.test-support.ts";
import { quiet, until } from "./StartActs.test-support.ts";
import { depth, draws } from "./Tree.test-support.ts";
import { stamped } from "./Writers.ts";

type Draw = Parameters<typeof setup>[0];
type Fields = { readonly [key: string]: string };
const build = (n: number) => "sha256-" + n;

const faults = ["its own", "the host's"] as const;
const big = State.make("big", { schema: Schema.String, defaultValue: () => "" });

/** A room whose flow dies on one line for as long as it is told to, with a job of an earlier line at work in the same room. */
const world = Effect.fnUntraced(function* (
  draw: Draw,
  loses = false,
  whose: (typeof faults)[number] | "its state's" = "its own",
) {
  const outer = yield* Effect.scope;
  const state = { broken: true, trips: 0, loses, lost: 0 };
  const flow = {
    version: version(7),
    program: Program.supervise(
      Program.make("/bin/flow").pipe(
        Program.inputs(Input, function* (input) {
          if (Input.guards.start(input) && input.alias === "trip") {
            state.trips++;
            const death = Effect.die("receiver failed");
            if (state.broken && whose === "its state's")
              return yield* big.set("x".repeat(3_000_000));
            if (state.broken)
              return yield* whose === "its own" ? death : ProcessLedger.hostWork(death);
          }
          yield* decide(input);
        }),
      ),
      { restart: Schedule.recurs(1) },
    ),
  };
  const f = yield* setup(draw, Effect.void, flow);
  /** While told to, never saves that the flow's policy gave it no more restarts. */
  const ledger = Ledger.of({
    ...f.ledger,
    append: (stream, key, row, options) =>
      Effect.suspend(() => {
        if (!state.loses || !stream.startsWith("processes/rooms/") || row.type !== "ended")
          return f.ledger.append(stream, key, row, options);
        state.lost++;
        return Effect.never;
      }),
  });
  const runnerOf = (version: string) =>
    Effect.map(
      stamped(Context.make(Ledger, f.ledger), f.chain, { registration: "/bin/runner", version }),
      ({ runner }) => runner,
    );
  /** Opens the project with one build of the runner. */
  const open = Effect.fnUntraced(function* (version: string) {
    const scope = yield* Scope.fork(outer);
    // What a real open writes: the command's own build, and the start file's.
    const runner = yield* runnerOf(version);
    for (const loaded of [version, "start-" + version])
      yield* runner.append("os/code", EntryId.make(crypto.randomUUID()), {
        type: "code.loaded",
        body: { _tag: "code.loaded", registration: "/bin/runner", version: loaded },
      });
    const host = yield* f.memory(undefined, ledger, undefined, version).pipe(Scope.provide(scope));
    return { ...host, close: Scope.close(scope, Exit.void) };
  });
  const host = yield* open(build(0));
  const q = yield* host.prompt();
  status(yield* q.line(f.first), "accepted");
  yield* decisions(f.ledger, 1);
  const [receipt] = yield* host.run(host.p.find());
  const name = receipt!.to.name;
  const id = receipt!.to.id!;
  status(yield* q.line(f.line(draw.word, "trip")), "accepted");
  const facts = read(f.ledger, ProcessLedger.streamOf(name));
  const pidsOf = (type: string) =>
    Effect.map(facts, (all) =>
      all.flatMap((row) => (row.type === type ? [(row.body as Fields)["pid"]!] : [])),
    );
  const rows = Effect.map(read(f.ledger, "os/restarts"), (all) =>
    all.map((row) => row.body as Fields),
  );
  const reaches = (type: string, count: number) =>
    until(Effect.map(pidsOf(type), (all) => all.length >= count));
  yield* loses ? until(Effect.sync(() => state.lost > 0)) : reaches("ended", 1);
  return { ...f, state, host, open, runnerOf, name, id, facts, pidsOf, rows, reaches, draw };
});

// Plants: look only when the project opens; leave the flow for a member to bring back; or save it no end when the
// fault was the host's.
for (const whose of faults)
  it.effect.prop(
    `M13 a room's flow comes back by itself once its fault has cleared, with nobody at a prompt: the fault was ${whose}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw, false, whose);
        const lives = yield* f.pidsOf("started");
        status(yield* f.host.exec(f.line(draw.id, "later")), "pending");
        yield* until(Effect.map(f.rows, (all) => all.length === 1));
        f.state.broken = false;
        yield* TestClock.adjust("9999 millis");
        yield* quiet;
        expect(yield* f.pidsOf("started")).toEqual(lives);
        yield* TestClock.adjust("1 millis");
        yield* f.reaches("started", lives.length + 1);
        const [row] = yield* f.rows;
        expect(row).toMatchObject({ id: f.id, failed: lives.at(-1), version: version(7) });
        expect(yield* f.pidsOf("started")).toEqual([...lives, row!["next"]]);
        // The line that was cut runs once more, and the job it asked for starts.
        yield* decisions(f.ledger, 2);
        expect(f.state.trips).toBe(3);
        yield* TestClock.adjust("10 minutes");
        yield* quiet;
        expect(yield* f.rows).toHaveLength(1);
        expect(yield* f.pidsOf("started")).toHaveLength(lives.length + 1);
        status(yield* f.host.exec(f.line(draw.id, "later")), "accepted");
        yield* decisions(f.ledger, 3);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: drop the bound; count the lives from zero at every open; count them from zero at every life.
for (const whose of faults)
  it.effect.prop(
    `M13 a fault that stays costs three lives, then none until the runner's build changes, and the room's own jobs and other rooms go on: the fault was ${whose}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const f = yield* world(draw, false, whose);
        let host = f.host;
        const first = (yield* f.pidsOf("started")).length;
        const spend = Effect.fnUntraced(function* (before: number) {
          for (const [index, wait] of (
            ["10 seconds", "5 minutes", "5 minutes"] as const
          ).entries()) {
            yield* until(Effect.map(f.rows, (all) => all.length === before + index + 1));
            yield* TestClock.adjust(wait);
            yield* f.reaches("ended", before + index + 2);
          }
          yield* quiet;
          yield* TestClock.adjust("1 hour");
          yield* quiet;
          const rows = yield* f.rows;
          expect(rows).toHaveLength(before + 3);
          expect(new Set(rows.map((row) => row["failed"])).size).toBe(before + 3);
          expect((yield* f.pidsOf("started")).slice(first)).toEqual(rows.map((row) => row["next"]));
        });
        yield* spend(0);
        const input = "@after check --commit c1";
        status(yield* host.exec(input), "accepted");
        yield* f.received(1);
        yield* f.add("public", "elsewhere", "elsewhere");
        const other = yield* host.prompt("/public/elsewhere");
        status(yield* other.line("from /bin use ci"), "local");
        status(yield* other.line(f.line(draw.id)), "accepted");
        yield* decisions(f.ledger, 2);
        yield* host.close;
        host = yield* f.open(build(0));
        yield* TestClock.adjust("1 hour");
        yield* quiet;
        expect(yield* f.rows).toHaveLength(3);
        yield* host.close;
        host = yield* f.open(build(1));
        yield* spend(3);
      }).pipe(Effect.scoped),
    depth,
  );

// Plants: end the flow, or give it a restart, before it is ready; keep the open waiting for it; or report nothing.
it.effect.prop(
  "M13 a flow whose state is too large to save keeps its room's jobs over an open that reports it, and goes on at one where it fits",
  draws,
  (draw) => {
    const heard: string[] = [];
    const reporter = ErrorReporter.make(({ error }) => void heard.push(error.name));
    return Effect.gen(function* () {
      const f = yield* world(draw, false, "its state's");
      const [job] = (yield* read(f.ledger, "os/lives")).flatMap(({ body }) => {
        const { name } = (body as { readonly job: { readonly name: string } }).job;
        return name.startsWith("steps/") ? [Process.Name.make(name)] : [];
      });
      const jobs = Effect.map(read(f.ledger, ProcessLedger.streamOf(job!)), (all) =>
        all.map(({ type }) => type),
      );
      yield* f.host.close;
      for (const trips of [3, 4]) {
        heard.length = 0;
        const host = yield* f.open(build(0));
        yield* TestClock.adjust("1 hour");
        yield* quiet;
        expect(f.state.trips).toBe(trips);
        expect(heard).toEqual(["TooBig"]);
        expect((yield* f.facts).at(-1)?.type).toBe("ended");
        expect(yield* jobs).not.toContain("closing");
        yield* host.close;
      }
      f.state.broken = false;
      const host = yield* f.open(build(0));
      yield* f.reaches("started", 2);
      status(yield* (yield* host.prompt()).line(f.line(draw.id, "later")), "accepted");
      yield* decisions(f.ledger, 3);
      expect(yield* jobs).not.toContain("closing");
    }).pipe(Effect.scoped, Effect.provide(ErrorReporter.layer([reporter])));
  },
  depth,
);

// Plants: count an approval for the build that saved it alone; give a build that comes back no lives.
it.effect.prop(
  "M13 a life that one build approved and the next one began is the first of the next one's three",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const lives = (yield* f.pidsOf("started")).length;
      yield* until(Effect.map(f.rows, (all) => all.length === 1));
      yield* f.host.close;
      const [row] = yield* f.rows;
      const failed = row!["failed"]!;
      // The first build stops between the approval and the life.
      yield* (yield* f.runnerOf(build(0))).append(
        ProcessLedger.streamOf(f.name),
        EntryId.make("owed:" + failed),
        {
          type: "owed",
          body: {
            _tag: "owed",
            pid: failed,
            approval: { id: f.id, request: "row", next: row!["next"]! },
          },
        },
      );
      let given = 0;
      // The last build is the first one again.
      for (const n of [1, 0]) {
        const host = yield* f.open(build(n));
        for (let left = 4; left > 0; left--) {
          yield* TestClock.adjust("5 minutes");
          yield* quiet;
          yield* quiet;
        }
        given += 3;
        expect(yield* f.pidsOf("started")).toHaveLength(lives + given);
        yield* host.close;
      }
    }).pipe(Effect.scoped),
  depth,
);

// Plant: leave the answer that was lost unsaved at the open.
it.effect.prop(
  "M13 a flow whose death was saved, and not that its restarts ran out, comes back after an open",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw, true);
      expect(f.state.lost).toBe(1);
      expect(yield* f.pidsOf("ended")).toEqual([]);
      const lives = yield* f.pidsOf("started");
      yield* f.host.close;
      f.state.loses = false;
      f.state.broken = false;
      yield* f.open(build(0));
      yield* until(Effect.map(f.rows, (all) => all.length === 1));
      const [row] = yield* f.rows;
      expect(row).toMatchObject({ id: f.id, failed: lives.at(-1) });
      expect(yield* f.pidsOf("ended")).toEqual([lives.at(-1)]);
      yield* TestClock.adjust("10 seconds");
      yield* f.reaches("started", lives.length + 1);
      yield* TestClock.adjust("1 hour");
      yield* quiet;
      expect(yield* f.pidsOf("started")).toEqual([...lives, row!["next"]]);
      expect(yield* f.rows).toHaveLength(1);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: count the lives from before the last finished step too.
it.effect.prop(
  "M13 a step that is done gives the flow all its lives again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      /** Passes the wait of one life that dies again. */
      const die = Effect.fnUntraced(function* (count: number) {
        yield* until(Effect.map(f.rows, (all) => all.length === count));
        expect(yield* f.rows).toHaveLength(count);
        const ended = (yield* f.pidsOf("ended")).length;
        yield* TestClock.adjust("5 minutes");
        yield* f.reaches("ended", ended + 1);
        expect(yield* f.pidsOf("ended")).toHaveLength(ended + 1);
      });
      yield* die(1);
      yield* until(Effect.map(f.rows, (all) => all.length === 2));
      f.state.broken = false;
      yield* TestClock.adjust("5 minutes");
      yield* decisions(f.ledger, 2);
      f.state.broken = true;
      const q = yield* f.host.prompt();
      status(yield* q.line(f.line(draw.word + 1, "trip")), "accepted");
      for (const count of [3, 4, 5]) yield* die(count);
      yield* quiet;
      yield* TestClock.adjust("1 hour");
      yield* quiet;
      expect(yield* f.rows).toHaveLength(5);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: count the wait again at each open. That a stopped job takes no approval at all is F17.
it.effect.prop(
  "M13 an open keeps the saved deadline, and an end saved before it gives the flow no life",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      const lives = yield* f.pidsOf("started");
      yield* until(Effect.map(f.rows, (all) => all.length === 1));
      const past = 1 + (draw.id % 9998);
      yield* TestClock.adjust(past);
      if (draw.order) {
        yield* f.host.close;
        yield* f.open(build(draw.word % 2));
      } else
        yield* f.host.registry.terminateChild(
          { name: f.name, id: f.id },
          { root: f.root, id: "stop", caller: { name: "root", pid: Process.Pid.make("root") } },
        );
      yield* quiet;
      yield* TestClock.adjust(9999 - past);
      yield* quiet;
      expect(yield* f.pidsOf("started")).toEqual(lives);
      yield* TestClock.adjust(1);
      if (draw.order) yield* f.reaches("started", lives.length + 1);
      expect(yield* f.pidsOf("started")).toHaveLength(lives.length + (draw.order ? 1 : 0));
      yield* TestClock.adjust("1 hour");
      yield* quiet;
      if (!draw.order) {
        expect(yield* f.pidsOf("started")).toEqual(lives);
        // The one restart of its own, and none that the project gave.
        expect(yield* f.pidsOf("owed")).toHaveLength(1);
      }
      const [row] = yield* f.rows;
      expect((yield* f.pidsOf("started")).includes(row!["next"]!)).toBe(draw.order);
    }).pipe(Effect.scoped),
  depth,
);

// Plant: leave the hold out of the check where a life begins.
it.effect.prop(
  "M10 the one door for lives refuses a held job every pid but the approved one",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* world(draw);
      yield* f.host.close;
      const guard = guardFor(
        f.host.runner,
        { project: f.project, place: f.computer },
        f.root,
      ).forJob({ name: Process.Name.make(f.name), id: f.id }, Effect.void);
      const lives = Effect.map(read(f.ledger, "os/lives"), (all) => all.length);
      const before = yield* lives;
      const [stray, next] = [Process.Pid.make("stray"), Process.Pid.make("next")];
      for (const pid of [stray, next]) expect(yield* guard.begin(pid, false)).toBe(false);
      const failed = (yield* f.pidsOf("started")).at(-1)!;
      yield* f.host.runner.append(ProcessLedger.streamOf(f.name), EntryId.make("owed:" + failed), {
        type: "owed",
        body: { _tag: "owed", pid: failed, approval: { id: f.id, request: "row", next } },
      });
      expect(yield* guard.begin(stray, false)).toBe(false);
      expect(yield* lives).toBe(before);
      // An open between the admission and the start asks again.
      for (const _ of [1, 2]) expect(yield* guard.begin(next, false)).toBe(true);
      expect(yield* lives).toBe(before + 1);
    }).pipe(Effect.scoped),
  depth,
);
