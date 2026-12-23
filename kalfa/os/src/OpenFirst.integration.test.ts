// OF1 to OF5 of ticket 4493 on a real project file: a project opens while a step that was cut still waits for its host.
import { join } from "node:path";

import { NodeServices } from "@effect/platform-node";
import { expect, it } from "@effect/vitest";
import { Door } from "@kalfa/kernel";
import type { Ledger } from "@kalfa/ledger";
import { Process, Program, Tool } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Context, Effect, Option, Schedule, Schema, Stream } from "effect";

import { status } from "./Fabsh.test-support.ts";
import { SendDoor } from "./index.ts";
import { dispatch, host as project, personalDoor, receiver, start } from "./MiniReceiver.ts";
import {
  allowed,
  copy,
  delivery,
  disk,
  fileOf,
  installation,
  isolated,
  scratch,
  seed,
  started,
  waitFor,
} from "./node.test-support.ts";
import { Computer, openWith, prepare } from "./node.ts";
import { remember } from "./programs/Root.ts";
import { lab } from "./ProjectStart.test-support.ts";
import { Owner } from "./RoutingLedger.ts";
import { read } from "./Send.test-support.ts";
import { draws, fixture } from "./Tree.test-support.ts";

type Said = { readonly _tag: "ok" } | { readonly _tag: "unavailable" };
const busy = (said: Said): said is { readonly _tag: "unavailable" } => said._tag === "unavailable";
/** Far more than an open takes, and far less than any wait here. */
const SOON = "5 seconds";
const few = { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) }, timeout: 60_000 };
const word = {
  n: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 99 }))),
};

/** A host that does not answer, or that says it is away, until `up`. */
const hostOf = (how: "silent" | "unavailable") => {
  const state = { up: false, asked: 0, answered: 0 };
  const call = Effect.gen(function* () {
    state.asked += 1;
    if (!state.up && how === "unavailable") return { _tag: "unavailable" } as Said;
    while (!state.up) yield* Effect.sleep(5);
    state.answered += 1;
    return { _tag: "ok" } as Said;
  });
  return { state, call };
};

// OF1. Plant: wait in `restore` until the process is ready.
for (const by of ["ask", "retryWhile", "deferred"] as const)
  for (const how of ["silent", "unavailable"] as const)
    it.live.prop(
      `OF1 property: a project opens at once while a step waits by ${by} for a host that is ${how}, and the step goes on once when the host answers`,
      word,
      ({ n }) =>
        Effect.gen(function* () {
          const file = yield* fileOf;
          const host = hostOf(how);
          const done: number[] = [];
          const tokens = new Set<string>();
          const later = Tool.deferred("later", {
            parameters: Schema.Int,
            success: Schema.Int,
            error: Schema.String,
            execute: (_value, _key, token) =>
              Effect.gen(function* () {
                // It says nothing back, so a host that is away is asked again until it takes the request.
                while ((yield* host.call)._tag === "unavailable") yield* Effect.sleep(20);
                tokens.add(token.id);
              }),
          });
          const program = Program.make("waits").pipe(
            Program.inputs(Schema.Union([Schema.Int, later.answer]), function* (input) {
              if (typeof input !== "number") return;
              if (by === "deferred") yield* later(input);
              else if (by === "ask") yield* Program.ask(() => host.call);
              else yield* Program.retryWhile(() => host.call, busy);
              done.push(input);
            }),
          );
          const open = openWith(
            { ...installation(file, () => Effect.void), programs: [program] },
            () => Effect.succeed(Context.empty()),
          );
          const name = Process.Name.make("checks/a");
          const at = { room: "room", name, id: delivery("start") };
          const to = yield* Effect.gen(function* () {
            const runner = yield* open;
            const { id } = started(yield* runner.start(at, { name, program }));
            yield* runner.send({ name, id }, delivery("one"), n);
            yield* waitFor(() => host.state.asked > 0);
            return { name, id };
          }).pipe(Effect.scoped);
          expect(done).toEqual([]);
          yield* Effect.gen(function* () {
            const runner = yield* open.pipe(Effect.timeoutOption(SOON));
            if (Option.isNone(runner))
              return yield* Effect.die(new Error("the project is still closed"));
            expect(done).toEqual([]);
            yield* runner.value.send(to, delivery("two"), n + 1);
            host.state.up = true;
            yield* waitFor(() => done.length === 2);
            expect(done).toEqual([n, n + 1]);
            if (by === "deferred") expect(tokens.size).toBe(2);
            expect(Option.getOrThrow(yield* runner.value.whereis(name)).id).toBe(to.id);
          }).pipe(Effect.scoped);
        }).pipe(
          Effect.scoped,
          Effect.provide(NodeServices.layer),
          Effect.provideService(SendDoor, isolated),
          Effect.provideService(Door, allowed),
        ),
      few,
    );

/** A real project whose first program does `work` with each message, with a room and a start file. */
const projectOf = Effect.fnUntraced(function* (
  draw: Parameters<typeof lab>[0],
  options: Omit<Parameters<typeof lab>[1], "names">,
) {
  const f = yield* lab(draw, { names: ["ci", "board"], ...options });
  const file = yield* fileOf;
  const { sendDoor } = yield* f.bind([f.guest]);
  let ledger: Ledger["Service"];
  /** With another build, the one before stays beside it, as what its own services still run. */
  const opened = (installed: typeof f.installation) =>
    openWith(
      {
        file,
        computer: { _tag: "project", project: f.project, place: f.computer },
        senders: [f.guest],
        programs: [],
        startup: {
          installation: installed,
          replacements: installed === f.installation ? [] : [...f.installation.entries.values()],
          grants: () => true,
        },
      },
      (host) => {
        ledger = host.ledger;
        return Effect.succeed(Context.empty());
      },
    );
  /** Opens it as a person does, who gives up after a while. */
  const open = Effect.fnUntraced(function* (installed = f.installation) {
    const p = yield* opened(installed).pipe(Effect.timeoutOption(SOON));
    if (Option.isNone(p)) return yield* Effect.die(new Error("the project is still closed"));
    const prompt = yield* p.value.fabsh({ packs: f.packs }).prompt("/public");
    const ask = (
      {
        name,
        id,
        room,
      }: { name: typeof Process.Name.Type; id: typeof Process.Id.Type; room: string },
      n: number,
    ) =>
      p.value.submit({ name, id, room, computer: f.computer }, delivery("ask" + n), {
        _tag: "work",
        data: { n },
      });
    /** What the job list says of this job. A list that changed while it was read is refused, so it is asked for again. */
    const listed = Effect.fnUntraced(function* (id: typeof Process.Id.Type) {
      const { inspect } = yield* prompt.display;
      const { jobs } = yield* Effect.retry(inspect!(), {
        times: 200,
        schedule: Schedule.spaced(5),
      });
      return jobs.find((job) => job.id === id);
    });
    return { p: p.value, prompt, ask, listed };
  });
  const allow = Effect.provideService(SendDoor, sendDoor);
  yield* Effect.scoped(opened(f.installation));
  yield* seed(file, f.members);
  /** Starts the first program as a job of the room. */
  const job = Effect.fnUntraced(function* ({ p, prompt }: Effect.Success<ReturnType<typeof open>>) {
    status(yield* prompt.line("from /packs/sample use ci"), "local");
    status(yield* prompt.line("ci as job", delivery("job")), "accepted");
    const sent = (yield* p.find()).at(-1)!;
    const step = yield* Effect.repeat(p.step(sent.send), { until: (value) => !!value });
    return step?.result._tag === "started" ? step.result.to : yield* Effect.die(step);
  });
  return { ...f, open, job, allow, rows: (stream: string) => read(ledger, stream) };
});
const eventually = <A, E, R>(look: Effect.Effect<A, E, R>, good: (value: A) => boolean) =>
  Effect.gen(function* () {
    let value = yield* look;
    for (let left = 600; left > 0 && !good(value); left--) {
      yield* Effect.sleep(5);
      value = yield* look;
    }
    return value;
  });

// OF2. Plant: wait in `restore` until the process is ready; or, for its own fault, save no end.
for (const then of ["the host answers", "the program's own code fails"] as const)
  it.live.prop(
    `OF2 property: the job list says a restored job still works while its step waits for the host, and what became of it once ${then}`,
    draws,
    (draw) =>
      Effect.gen(function* () {
        const host = hostOf("silent");
        const f = yield* projectOf(draw, {
          work: () =>
            Effect.andThen(
              host.call,
              then === "the host answers" ? Effect.void : Effect.die(new TypeError("boom")),
            ),
        });
        yield* Effect.gen(function* () {
          const to = yield* Effect.gen(function* () {
            const at = yield* f.open();
            const to = yield* f.job(at);
            expect(yield* at.ask(to, 1)).toMatchObject({ _tag: "accepted" });
            yield* waitFor(() => host.state.asked > 0);
            return to;
          }).pipe(Effect.scoped);
          yield* Effect.gen(function* () {
            const at = yield* f.open();
            expect(yield* at.listed(to.id)).toMatchObject({ state: "working", next: "wait" });
            host.state.up = true;
            const state = then === "the host answers" ? "idle" : "ended";
            const job = yield* eventually(at.listed(to.id), (found) => found?.state === state);
            expect(job).toMatchObject({ state });
          }).pipe(Effect.scoped);
        }).pipe(f.allow);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    few,
  );

// OF3. Plant: wait in `restore` until the process is ready; or have a deploy ask `whereis` for the line's process.
for (const how of ["silent", "unavailable"] as const)
  for (const version of ["the same version", "another version"] as const)
    it.live.prop(
      `OF3 property: a deploy after the open answers at once for a line whose service still waits for a host that is ${how}, with ${version} in the file`,
      draws,
      (draw) =>
        Effect.gen(function* () {
          const host = hostOf(how);
          const f = yield* projectOf(draw, {
            work: () => Program.retryWhile(() => host.call, busy),
          });
          const next = yield* f.newer(false);
          const { source } = f.file("open", ["summon ci as ci", "summon board as board"]);
          const deploy = (at: Effect.Success<ReturnType<typeof f.open>>) =>
            at.p
              .startup!.deploySource(source)
              .pipe(Effect.timeoutOption(SOON), Effect.map(Option.getOrUndefined));
          yield* Effect.gen(function* () {
            const [ci] = yield* Effect.gen(function* () {
              const at = yield* f.open();
              const reports = (yield* deploy(at))!;
              expect(reports.map((report) => report.status)).toEqual(["started", "started"]);
              const { actual } = reports[0]!;
              expect(yield* at.ask(actual!, 1)).toMatchObject({ _tag: "accepted" });
              yield* waitFor(() => host.state.asked > 0);
              return [actual!];
            }).pipe(Effect.scoped);
            yield* Effect.gen(function* () {
              const same = version === "the same version";
              const at = yield* f.open(same ? f.installation : next);
              const reports = yield* deploy(at);
              const now = same ? "running" : "changed";
              expect(reports?.map((report) => report.status)).toEqual([now, now]);
              expect(reports![0]!.actual!.id).toBe(ci!.id);
              expect(host.state.answered, "its step still waits").toBe(0);
              host.state.up = true;
              yield* waitFor(() => host.state.answered === 1);
              const found = yield* eventually(at.p.whereis(ci!.name), Option.isSome);
              expect(Option.getOrThrow(found).id).toBe(ci!.id);
            }).pipe(Effect.scoped);
          }).pipe(f.allow);
        }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
      few,
    );

// OF4. Plant: do not say the death of a restored life, and its row still shows a life here.
it.live.prop(
  "OF4 property: a restored job that dies of its host's trouble after the open shows no life here in the job list, as a job that dies of it while it runs does",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const seen = [];
      for (const restored of [false, true]) {
        const host = hostOf("silent");
        const f = yield* projectOf(draw, {
          work: () =>
            Effect.andThen(host.call, ProcessLedger.hostWork(Effect.die(new Error("trouble")))),
        });
        const row = yield* Effect.gen(function* () {
          const last = Effect.fnUntraced(function* (
            at: Effect.Success<ReturnType<typeof f.open>>,
            to: Effect.Success<ReturnType<typeof f.job>>,
          ) {
            host.state.up = true;
            const spent = yield* eventually(
              f.rows(ProcessLedger.streamOf(to.name)),
              (rows) => rows.filter(({ type }) => type === "exited").length === 3,
            );
            expect(spent.map(({ type }) => type)).not.toContain("released");
            const { state, next, pending, pid, last } = (yield* at.listed(to.id))!;
            expect(last).toBeDefined();
            return { state, next, pending, pid };
          });
          const before = yield* Effect.gen(function* () {
            const at = yield* f.open();
            const to = yield* f.job(at);
            yield* at.ask(to, 1);
            yield* waitFor(() => host.state.asked > 0);
            return { to, row: restored ? undefined : yield* last(at, to) };
          }).pipe(Effect.scoped);
          if (before.row) return before.row;
          return yield* Effect.scoped(Effect.flatMap(f.open(), (at) => last(at, before.to)));
        }).pipe(f.allow);
        seen.push(row);
      }
      const dead = { state: "restarting", next: "wait", pending: 1, pid: undefined };
      expect(seen).toEqual([dead, dead]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  few,
);

// OF5. Plant: ask `whereis` for the program, and a computer whose last step still runs again is refused.
it.live.prop(
  "OF5 property: a member's computer opens again wherever its receiver was cut, also while the receiver's last step still runs again",
  draws,
  (draw) =>
    Effect.gen(function* () {
      const f = yield* fixture(draw);
      const mini = yield* scratch;
      const laptop = yield* scratch;
      const computer = Computer.cases.project.make({ project: f.project, place: f.computer });
      yield* Effect.scoped(project(computer, f.host, mini));
      yield* seed(join(mini, "history.db"), f.ledger);
      const prepared = yield* prepare(f.project, f.member, f.other, laptop);
      const binding = yield* Effect.scoped(
        Effect.flatMap(project(computer, f.host, mini), ({ gateway }) =>
          gateway.register(prepared),
        ),
      );
      const file = join(laptop, "history.db");
      const self = yield* Effect.gen(function* () {
        const { calls, self } = yield* receiver(file, prepared, binding);
        yield* dispatch(
          calls,
          Owner.cases.personal.make(binding),
          self.to,
          delivery("m"),
          "name" + draw.word,
        ).pipe(Effect.provideService(SendDoor, calls.door));
        return self;
      }).pipe(Effect.scoped);
      const source = yield* disk(file);
      const rows = [];
      for (const stream of yield* Stream.runCollect(source.streams("")))
        rows.push(...(yield* read(source, stream)));
      const cuts = rows
        .filter(({ stream }) => /^(?:journal|inbox|processes)\//u.test(stream))
        .map(({ position }) => position);
      expect(cuts.length).toBeGreaterThan(3);
      const own = Computer.cases.personal.make({
        project: f.project,
        place: self.to.computer,
        owner: prepared.human,
      });
      for (const last of cuts) {
        const cut = join(laptop, "cut" + last + ".db");
        yield* Effect.scoped(Effect.flatMap(disk(cut), (ledger) => copy(source, ledger, last)));
        yield* Effect.gen(function* () {
          let ledger: Ledger["Service"] | undefined;
          const runner = yield* openWith(
            { computer: own, file: cut, senders: [binding.sender], programs: [remember] },
            (opened) => {
              ledger = opened.ledger;
              return Effect.succeed(Context.empty());
            },
          );
          for (const whereis of [runner.whereis, () => Effect.succeed(Option.none())])
            expect(
              yield* start({ ...runner, whereis }, ledger!).pipe(
                Effect.provideService(Door, personalDoor(ledger!, prepared, binding)),
              ),
              "cut at " + last,
            ).toEqual(self.to);
        }).pipe(Effect.scoped);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  few,
);
