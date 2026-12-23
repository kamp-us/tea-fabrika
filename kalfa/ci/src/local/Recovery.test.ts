// What becomes of a build whose host dies, whose container tool fails or whose result is lost (ticket 4207). The runner is in memory and counts how
// often each job starts. What is expected comes from the drawn case alone, by the table in `after`.
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Array as Arr,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
} from "effect";
import { TestClock } from "effect/testing";

import type { BuildId, JobName } from "../Build.ts";
import {
  asBuildId,
  between,
  buildText,
  commitsFrom,
  HEX,
  ID_CHARS,
  pick,
  text,
  toJob,
} from "../BuildHost.test-support.ts";
import { BuildHost } from "../BuildHost.ts";
import { Trouble } from "../Builds.ts";
import { Start } from "../Slots.ts";
import * as Local from "./index.ts";
import { client, connect, exited, poll, signal } from "./LocalBuildHost.test-support.ts";
import {
  ended,
  killable,
  memoryRunner,
  type Moment,
  nameOf,
  refusal,
} from "./MemoryRunner.test-support.ts";

const check = { arbitrary: { runs: runsFor({ fast: 10, full: 100 }) } };
const tick = TestClock.adjust(poll);
const RETRY = Duration.seconds(30);
const FILE = "file:recovery?mode=memory&cache=shared";
const killed: typeof signal = { _tag: "Signaled", signal: "SIGKILL" };
const status = pick([exited(0), exited(1), exited(137), signal, killed]);
const NAMES = ["check", "constructor", "LiNt", "test.3"].map(toJob);

const draw = {
  id: text(ID_CHARS, 1, 30),
  pool: text(HEX, 40, 100),
  endings: Arbitrary.array(status, { minLength: 1, maxLength: 4 }),
};
interface Drawn {
  readonly id: string;
  readonly pool: string;
  readonly endings: ReadonlyArray<ReturnType<typeof exited>>;
}

/** One project's file, with builds of these commits asked for by hand. */
const scene = Effect.fnUntraced(function* ({ id, pool, endings }: Drawn) {
  const db = yield* connect(FILE);
  const jobs = NAMES.slice(0, endings.length);
  if (!Arr.isReadonlyArrayNonEmpty(jobs)) return yield* Effect.die("a build has a job");
  const commits = commitsFrom(pool, 2);
  const commit = Arr.getUnsafe(commits, 0);
  const context = yield* Layer.build(client(db, new Set(commits)));
  const project = Context.get(context, BuildHost);
  const builds = Context.get(context, Local.Builds);
  const build = asBuildId(buildText(id));
  const saved = (of = build) =>
    Effect.map(builds.read(new Start({ build: of, commit, jobs })), Option.getOrThrow);
  const endingOf = (job: JobName) => Arr.getUnsafe(endings, jobs.indexOf(job));
  /** What the file still knows of a job's place. It has to be nothing once the build is over. */
  const launches = (of = build) =>
    db.run("SELECT job FROM launches WHERE build=?", [of]).map((row) => row["job"]);
  return {
    db,
    build,
    commit,
    other: Arr.getUnsafe(commits, 1),
    jobs,
    saved,
    endingOf,
    launches,
    ending: ({ job }: { readonly job: JobName }) => ended(endingOf(job), "printed by " + job),
    ask: (of: BuildId = build) => project.start(of, commit, jobs),
    cancel: Effect.flatMap(saved(), ({ state }) => project.cancel(state)),
    serve: (runner: Local.JobRunner["Service"], database = db, known = NAMES) =>
      killable(
        Local.serve({
          database,
          poll,
          commands: new Map(known.map((job) => [job, [job] as const])),
          logBytes: 1024,
          logWait: Duration.seconds(1),
          retry: RETRY,
        }).pipe(Effect.provideService(Local.JobRunner, runner)),
      ),
  };
});
type World = ReturnType<typeof memoryRunner>;
/** Long enough for four jobs, each of which ends as soon as it runs. */
const settle = (world: World, but?: JobName) =>
  Effect.repeat(
    Effect.andThen(
      Effect.sync(() => world.finish(but)),
      tick,
    ),
    { times: 12 },
  );

/** Where a host is killed at a job, and what of that job is so by then: its start is saved, it ran, its end is saved. */
const MOMENTS: ReadonlyArray<{
  readonly at: Moment;
  readonly sees?: "Running" | "Ended";
  readonly saved?: true;
  readonly ran?: true;
  readonly ended?: true;
}> = [
  { at: "before prepare" },
  { at: "after prepare" },
  { at: "before run", saved: true },
  { at: "after run", saved: true, ran: true },
  { at: "after look", sees: "Running", saved: true, ran: true },
  { at: "after look", sees: "Ended", saved: true, ran: true },
  { at: "before remove", saved: true, ran: true, ended: true },
  { at: "after remove", saved: true, ran: true, ended: true },
];
const FATES = ["kept", "restarted", "removed"] as const;
const CANCELS = ["never", "while no host runs", "at the end"] as const;
const CASES = FATES.flatMap((fate) => CANCELS.map((cancel) => ({ fate, cancel })));

// Plants: save the start after the run; run a job again on `Gone`; leave claimed builds alone at the start; record an exit 0 on `Gone`; end every
// canceled build at once; never end one.
for (const { at, sees, saved: started = false, ran = false, ended: kept = false } of MOMENTS)
  it.effect.prop(
    `R1 R2 R3 R4 a host killed ${at}${sees ? ` that says ${sees}` : ""}: no job starts twice, a kept place gives its result, a lost one stays unknown, and a cancel ends the build`,
    { ...draw, which: between(0, 3) },
    ({ which, ...input }) =>
      Effect.forEach(
        CASES,
        ({ fate, cancel }) =>
          Effect.gen(function* () {
            const project = yield* scene(input);
            const { build, jobs, saved, endingOf, ending } = project;
            // A job ended by a signal is no verdict, so the build stops at it.
            const signaled = jobs.findIndex((job) => endingOf(job)._tag === "Signaled");
            const last = signaled < 0 ? jobs.length - 1 : signaled;
            const index = Math.min(which, last);
            const job = Arr.getUnsafe(jobs, index);
            let killed = false;
            const world: World = memoryRunner({
              ending,
              around: (now, key) =>
                Effect.suspend(() => {
                  if (killed || now !== at || !key || key.job !== job) return Effect.void;
                  if (sees && world.places.get(nameOf(key))?.state._tag !== sees)
                    return Effect.void;
                  killed = true;
                  return Effect.never;
                }),
            });
            yield* project.ask();
            const first = yield* project.serve(world.runner);
            yield* settle(world);
            expect(killed, "the case is reached").toBe(true);
            yield* first.kill;
            if (fate === "restarted") world.restart();
            if (fate === "removed") world.places.clear();
            const early = cancel === "while no host runs";
            if (early) yield* project.cancel;
            yield* project.serve(world.runner);
            yield* settle(world);

            const lost = started && !kept && fate !== "kept";
            // What ran before the cancel has its own end by the time the new host looks.
            const known = kept || (!lost && (ran || !early));
            const count = lost || early ? index + (known ? 1 : 0) : last + 1;
            const over = count === jobs.length && signaled < 0;
            const evidence = yield* saved();
            const seen = jobs.slice(0, count);
            expect(evidence.outcomes).toEqual(
              Object.fromEntries(seen.map((name) => [name, endingOf(name)])),
            );
            expect(evidence.logs ?? {}).toEqual(
              Object.fromEntries(seen.map((name) => [name, "printed by " + name])),
            );
            const state = over ? "HostEnded" : early ? "HostCanceled" : "HostRunning";
            expect(evidence.state._tag).toBe(state);
            const [stuck] = jobs.slice(last);
            const note = lost
              ? { _tag: "ResultLost", job }
              : signaled < 0
                ? undefined
                : { ...endingOf(jobs[last] ?? job), _tag: "Killed", job: stuck };
            expect(evidence.note).toEqual(state === "HostRunning" ? note : undefined);

            if (cancel === "at the end") yield* project.cancel;
            yield* settle(world);
            expect((yield* saved()).state._tag).toBe(
              state === "HostRunning" && cancel === "at the end" ? "HostCanceled" : state,
            );
            if (state !== "HostRunning" || cancel === "at the end") {
              expect(world.places.size, "no place is left").toBe(0);
              expect(project.launches(), "and the file knows of none").toEqual([]);
            }
            for (const [name, times] of world.starts) expect(times, name).toBe(1);
            expect(world.starts.has(nameOf({ build, job }))).toBe(ran || (!lost && !early));
          }).pipe(Effect.scoped),
        { discard: true },
      ),
    check,
  );

/** Where a host is killed while it cancels a build, and whether by then the file says that it asks the job to end, and how it ended. */
const STOPS: ReadonlyArray<{
  readonly at: Moment;
  readonly sees?: "Running" | "Ended";
  readonly asks?: true;
  readonly ended?: true;
}> = [
  { at: "after look", sees: "Running" },
  { at: "before stop", asks: true },
  { at: "after stop", asks: true },
  { at: "after look", sees: "Ended", asks: true },
  { at: "before remove", asks: true, ended: true },
  { at: "after remove", asks: true, ended: true },
];
const EITHER = [false, true];

// Plants: ask the job to end and save nothing; save it after; take each end after a cancel for a stopped one; stop at a mark and ask no more.
for (const { at, sees, asks = false, ended: kept = false } of STOPS)
  it.effect.prop(
    `R1 R3 R4 a host killed ${at}${sees ? ` that says ${sees}` : ""} while it cancels a build: a job it asked to end is no verdict, however it ended`,
    {
      ...draw,
      before: between(0, 2),
      more: between(0, 1),
      own: status,
      stop: status,
    },
    ({ before, more, own, stop, ...input }) =>
      Effect.forEach(
        FATES.flatMap((fate) => EITHER.map((alone) => ({ fate, alone }))),
        ({ fate, alone }) =>
          Effect.gen(function* () {
            const rest = Array.from({ length: before + more }, () => exited(0));
            const project = yield* scene({ ...input, endings: rest.toSpliced(before, 0, own) });
            const { jobs, saved, endingOf } = project;
            const job = Arr.getUnsafe(jobs, before);
            let armed = false;
            const world: World = memoryRunner({
              ending: project.ending,
              stopping: ended(stop, "cut short"),
              around: (now, key) =>
                Effect.suspend(() => {
                  if (!armed || now !== at || !key || key.job !== job) return Effect.void;
                  if (sees && world.places.get(nameOf(key))?.state._tag !== sees)
                    return Effect.void;
                  armed = false;
                  return Effect.never;
                }),
            });
            yield* project.ask();
            const first = yield* project.serve(world.runner);
            yield* settle(world, job);
            armed = true;
            yield* project.cancel;
            yield* tick;
            yield* tick;
            expect(armed, "the case is reached").toBe(false);
            yield* first.kill;
            const ran = [...world.places.values()].some(({ state }) => state._tag === "Running");
            // The job may end by itself while no host runs.
            if (alone) world.finish();
            if (fate === "restarted") world.restart();
            if (fate === "removed") world.places.clear();
            yield* project.serve(world.runner);
            yield* tick;
            yield* TestClock.adjust(RETRY);

            const evidence = yield* saved();
            const known = kept || fate === "kept";
            // Nobody had asked it to end, so this end is its own.
            const free = !asks && alone && fate === "kept";
            const mine = ran && alone;
            expect(evidence.outcomes).toEqual({
              ...Object.fromEntries(jobs.slice(0, before).map((name) => [name, endingOf(name)])),
              ...(known && { [job]: mine ? own : stop }),
            });
            expect(new Map(Object.entries(evidence.logs ?? {})).get(job)).toBe(
              known ? (mine ? "printed by " + job : "cut short") : undefined,
            );
            const verdict = free && own._tag === "Exited" && job === jobs.at(-1);
            expect(evidence.state._tag).toBe(verdict ? "HostEnded" : "HostCanceled");
            for (const [name, times] of world.starts) expect(times, name).toBe(1);
            expect(world.places.size).toBe(0);
            expect(project.launches()).toEqual([]);
          }).pipe(Effect.scoped),
        { discard: true },
      ),
    check,
  );

const kills = Arbitrary.array(
  Arbitrary.all({
    at: pick([...MOMENTS, ...STOPS].map((moment) => moment.at)),
    /** How many such moments pass before it. */
    after: between(0, 5),
    fate: pick(["kept", "kept", ...FATES]),
    /** Whether the jobs that run end by themselves before the next host. */
    alone: pick([true, false]),
  }),
  { minLength: 2, maxLength: 3 },
);

// Plants: the ones above, and: forget the mark when the next host begins; begin a job again when the place of its saved start says `Idle`.
it.effect.prop(
  "R1 R2 R3 R4 a build whose hosts are killed two or three times starts no job twice, makes up no result, and ends",
  { ...draw, kills, cancelAt: between(0, 4), stop: status },
  ({ kills: drawn, cancelAt, stop, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      const { build, jobs, saved, endingOf } = project;
      let next: { readonly at: Moment; left: number } | undefined;
      const world: World = memoryRunner({
        ending: project.ending,
        stopping: ended(stop, "cut short"),
        around: (moment, key) =>
          Effect.suspend(() => {
            if (!key || moment !== next?.at || next.left-- > 0) return Effect.void;
            next = undefined;
            return Effect.never;
          }),
      });
      yield* project.ask();
      const cancel = Effect.flatMap(saved(), ({ state }) =>
        state._tag === "HostRunning" ? project.cancel : Effect.void,
      );
      for (const [i, { at, after, fate, alone }] of drawn.entries()) {
        next = { at, left: after };
        const host = yield* project.serve(world.runner);
        yield* tick;
        if (cancelAt === i) yield* cancel;
        yield* settle(world);
        yield* host.kill;
        if (alone) world.finish();
        if (fate === "restarted") world.restart();
        if (fate === "removed") world.places.clear();
      }
      next = undefined;
      yield* project.serve(world.runner);
      yield* settle(world);
      const left = yield* saved();
      if (left.state._tag === "HostRunning")
        expect(["ResultLost", "Killed"], "it says why it waits").toContain(left.note?._tag);
      yield* cancel;
      yield* settle(world);
      yield* TestClock.adjust(RETRY);

      const { state, outcomes, logs = {} } = yield* saved();
      const names = Object.keys(outcomes);
      expect(names).toEqual(jobs.slice(0, names.length));
      const cut = jobs.filter((job) => logs[job] === "cut short");
      for (const job of jobs.slice(0, names.length)) {
        expect(outcomes[job]).toEqual(cut.includes(job) ? stop : endingOf(job));
        expect(world.starts.get(nameOf({ build, job })), "it ran").toBe(1);
      }
      for (const [name, times] of world.starts) expect(times, name).toBe(1);
      const done = names.length === jobs.length;
      const verdict = done && jobs.every((job) => endingOf(job)._tag === "Exited");
      if (state._tag === "HostEnded") expect([verdict, cut]).toEqual([true, []]);
      else expect(state._tag).toBe("HostCanceled");
      expect(world.places.size).toBe(0);
      expect(project.launches()).toEqual([]);
    }),
  check,
);

const troubles = Arbitrary.array(
  Arbitrary.all({
    step: pick(["prepare", "before run", "after run"]),
    reason: pick(Trouble.literals),
  }),
  { minLength: 1, maxLength: 3 },
);

// Plants: take a trouble for a lost result; keep the note once the job runs; run or prepare again without a look; tell a noted state as a new one.
it.effect.prop(
  "R1 R5 trouble before a job starts leaves a note, is tried again after a while, and the job runs once when it passes",
  { ...draw, troubles },
  ({ troubles: drawn, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene({ ...input, endings: [exited(3)] });
      const { build, jobs, saved } = project;
      const [job] = jobs;
      // A trouble of `run` comes only once the place is made, and a run that did start takes no other.
      const inOrder = [
        ...drawn.filter(({ step }) => step === "prepare"),
        ...drawn.filter(({ step }) => step === "before run"),
        ...drawn.filter(({ step }) => step === "after run").slice(0, 1),
      ];
      const left = [...inOrder];
      const world: World = memoryRunner({
        ending: project.ending,
        around: (moment) =>
          Effect.suspend(() => {
            const next = left[0];
            const at = next?.step === "prepare" ? "before prepare" : next?.step;
            if (!next || moment !== at) return Effect.void;
            left.shift();
            return refusal(next.reason);
          }),
      });
      yield* project.ask();
      yield* project.serve(world.runner);
      yield* tick;
      for (const { step, reason } of inOrder) {
        const began = step === "after run";
        const evidence = yield* saved();
        expect(evidence.state._tag).toBe("HostRunning");
        expect(evidence.note).toEqual(began ? undefined : { _tag: "NotStarted", job, reason });
        expect(world.starts.size, "nothing ran yet").toBe(began ? 1 : 0);
        yield* TestClock.adjust(RETRY);
      }
      const running = yield* saved();
      expect(running.note, "it runs, so the trouble is over").toBeUndefined();
      expect(running.state._tag).toBe("HostRunning");
      yield* settle(world);
      const evidence = yield* saved();
      expect(evidence.outcomes).toEqual({ [job]: exited(3) });
      expect([...world.starts]).toEqual([[nameOf({ build, job }), 1]]);
      const { after } = yield* Local.history({ database: yield* connect(FILE) });
      expect(
        (yield* after(0)).map(({ state }) => state._tag),
        "a note is no new state",
      ).toEqual(["HostRunning", "HostEnded"]);
    }),
  check,
);

// Plants: take a look that is refused for `Gone`; give a note for it.
it.effect.prop(
  "R2 R3 a container tool that cannot answer about a started job is asked again, and the result stays",
  { ...draw, reason: pick(Trouble.literals), times: between(1, 5) },
  ({ reason, times, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      let left = 0;
      const world: World = memoryRunner({
        ending: project.ending,
        around: (moment) =>
          Effect.suspend(() => {
            if (moment !== "before look" || left === 0) return Effect.void;
            left--;
            return refusal(reason);
          }),
      });
      yield* project.ask();
      yield* project.serve(world.runner);
      yield* tick;
      left = times;
      world.finish();
      for (let i = 0; i < times; i++) {
        yield* tick;
        const evidence = yield* project.saved();
        expect(evidence.outcomes, `answer ${i}`).toEqual({});
        expect(evidence.note).toBeUndefined();
      }
      yield* tick;
      const [job] = project.jobs;
      expect((yield* project.saved()).outcomes).toMatchObject({ [job]: project.endingOf(job) });
      expect(world.starts.get(nameOf({ build: project.build, job }))).toBe(1);
    }),
  check,
);

// Plants: give the note at the first refusal; never give it; keep it after an answer; call it `NotStarted`; write it at each look; take the end of a job
// for a stopped one because a look before it was refused; wait for an answer for ever once the build is canceled.
it.effect.prop(
  "R3 R4 R5 a tool that says nothing of a started job for a while leaves a note, which goes with its first answer, and a cancel still ends the build",
  {
    ...draw,
    own: status,
    begun: pick([true, false]),
    reasons: Arbitrary.array(pick(Trouble.literals), { minLength: 1, maxLength: 3 }),
    then: pick(["runs", "ended", "is lost", "canceled", "canceled and stuck"]),
    canceledFirst: pick([true, false]),
  },
  ({ own, begun, reasons, then, canceledFirst, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene({ ...input, endings: [own] });
      const { build, db, jobs, saved } = project;
      const [job] = jobs;
      let reason: Trouble | undefined;
      let stuck = then === "canceled and stuck";
      const world: World = memoryRunner({
        ending: project.ending,
        around: (moment) =>
          Effect.suspend(() => {
            if (!reason) return Effect.void;
            // The tool may still take a place away.
            const refused = ["before run", "before look"].includes(moment);
            return refused || (stuck && moment === "before remove") ? refusal(reason) : Effect.void;
          }),
      });
      if (!begun) reason = Arr.getUnsafe(reasons, 0);
      yield* project.ask();
      yield* project.serve(world.runner);
      yield* tick;
      reason = Arr.getUnsafe(reasons, 0);
      yield* TestClock.adjust(Duration.subtract(RETRY, Duration.times(poll, 2)));
      expect((yield* saved()).note, "it may be over in a moment").toBeUndefined();
      yield* TestClock.adjust(Duration.times(poll, 4));
      for (reason of reasons) {
        yield* tick;
        yield* tick;
        expect((yield* saved()).note).toEqual({ _tag: "NoAnswer", job, reason });
        db.run("UPDATE builds SET changed=7", []);
        yield* TestClock.adjust(RETRY);
        expect(db.run("SELECT changed FROM builds", []), "said once").toEqual([{ changed: 7 }]);
      }
      expect(world.starts.size).toBe(begun ? 1 : 0);

      if (then === "is lost") world.restart();
      if (then === "ended") world.finish();
      if (then.startsWith("canceled")) {
        yield* project.cancel;
        yield* tick;
        yield* tick;
        if (stuck) {
          const evidence = yield* saved();
          expect(evidence.state._tag, "it may still run").toBe("HostRunning");
          expect(evidence.note).toEqual({ _tag: "NoAnswer", job, reason });
          stuck = false;
          yield* TestClock.adjust(RETRY);
        }
        const evidence = yield* saved();
        expect(evidence.state._tag).toBe("HostCanceled");
        expect(evidence.outcomes).toEqual({});
        expect(world.places.size).toBe(0);
        return;
      }
      reason = undefined;
      yield* tick;
      // Its place never ran the job, so the first answer is what lets it.
      if (!begun && then !== "is lost") yield* TestClock.adjust(RETRY);
      if (then !== "ended" || !begun) {
        const { note, state } = yield* saved();
        expect(state._tag).toBe("HostRunning");
        expect(note).toEqual(then === "is lost" ? { _tag: "ResultLost", job } : undefined);
      }
      if (then === "is lost") return;
      // A short silence just before a cancel does not hide that the job ended by itself.
      reason = Arr.getUnsafe(reasons, 0);
      yield* tick;
      world.finish();
      if (canceledFirst && (yield* saved()).state._tag === "HostRunning") yield* project.cancel;
      yield* tick;
      reason = undefined;
      yield* settle(world);
      if (own._tag === "Signaled" && !canceledFirst) yield* project.cancel;
      yield* settle(world);
      const evidence = yield* saved();
      expect(evidence.outcomes).toEqual({ [job]: own });
      expect(evidence.logs).toEqual({ [job]: "printed by " + job });
      expect(evidence.state._tag).toBe(own._tag === "Exited" ? "HostEnded" : "HostCanceled");
      expect(world.starts.get(nameOf({ build, job }))).toBe(1);
    }),
  check,
);

// Plants: say nothing; look for the commands of the jobs that ended too; begin the jobs before the unknown one; keep the note once a host has it.
it.effect.prop(
  "R5 a job the settings do not name leaves a note and starts nothing, and a host whose settings name it goes on",
  { id: draw.id, pool: draw.pool, current: between(0, 3) },
  ({ current, ...input }) =>
    Effect.forEach(
      EITHER.flatMap((again) => NAMES.map((_, gone) => ({ again, gone }))),
      ({ again, gone }) =>
        Effect.gen(function* () {
          const project = yield* scene({ ...input, endings: NAMES.map(() => exited(0)) });
          const { build, jobs, saved } = project;
          const [begun, missing] = [Arr.getUnsafe(jobs, current), Arr.getUnsafe(jobs, gone)];
          const known = NAMES.filter((name) => name !== missing);
          let stops = again;
          const world: World = memoryRunner({
            ending: project.ending,
            around: (moment, key) =>
              Effect.suspend(() => {
                if (!stops || moment !== "before run" || key?.job !== begun) return Effect.void;
                stops = false;
                return Effect.never;
              }),
          });
          yield* project.ask();
          if (again) {
            // It has each command, and dies once the start of `begun` is saved.
            const first = yield* project.serve(world.runner);
            yield* settle(world);
            yield* first.kill;
          }
          const host = yield* project.serve(world.runner, project.db, known);
          yield* settle(world);
          const started = [...world.starts.keys()];
          const evidence = yield* saved();
          // A job whose start was saved goes on, and the unknown one after it is seen next.
          const ran = !again
            ? 0
            : gone < current
              ? jobs.length
              : gone === current
                ? gone
                : current + 1;
          expect(started).toEqual(jobs.slice(0, ran).map((job) => nameOf({ build, job })));
          expect(Object.keys(evidence.outcomes)).toEqual(jobs.slice(0, ran));
          const over = ran === jobs.length;
          expect(evidence.state._tag).toBe(over ? "HostEnded" : "HostRunning");
          expect(evidence.note).toEqual(over ? undefined : { _tag: "NoCommand", job: missing });
          yield* host.kill;
          yield* project.serve(world.runner);
          yield* settle(world);
          const after = yield* saved();
          expect(after.state._tag).toBe("HostEnded");
          expect(after.note).toBeUndefined();
          for (const job of jobs) expect(world.starts.get(nameOf({ build, job }))).toBe(1);
        }).pipe(Effect.scoped),
      { discard: true },
    ),
  check,
);

// Plants: end a canceled build once `stop` was asked; end it when `remove` was refused; never try `remove` again.
it.effect.prop(
  "R4 a canceled build ends only when nothing of its job can run: after its end, or after its place is gone",
  {
    ...draw,
    job: pick(["stops", "resists", "is lost"]),
    stopRefused: pick([true, false]),
    refusals: between(0, 3),
    reason: pick(Trouble.literals),
  },
  ({ job: kind, stopRefused, refusals, reason, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene({ ...input, endings: [exited(0)] });
      const { build, jobs, saved } = project;
      const [job] = jobs;
      let left = refusals;
      const world: World = memoryRunner({
        ending: project.ending,
        stubborn: kind === "resists",
        around: (moment) =>
          Effect.suspend(() => {
            if (moment === "before stop" && stopRefused) return refusal(reason);
            if (moment !== "before remove" || left === 0) return Effect.void;
            left--;
            return refusal(reason);
          }),
      });
      yield* project.ask();
      yield* project.serve(world.runner);
      yield* tick;
      // Only the keeper is gone, so nobody can say that the job is.
      if (kind === "is lost") world.restart();
      yield* tick;
      yield* project.cancel;
      yield* tick;
      const stops = kind === "stops" && !stopRefused;
      if (!stops)
        for (let i = 0; i < refusals; i++) {
          const evidence = yield* saved();
          expect(evidence.state._tag, `after refusal ${i}`).toBe("HostRunning");
          expect(evidence.note, "and says why").toEqual({ _tag: "NoAnswer", job, reason });
          expect(world.places.size).toBe(1);
          yield* TestClock.adjust(RETRY);
        }
      const evidence = yield* saved();
      expect(evidence.state._tag).toBe("HostCanceled");
      expect(evidence.note).toBeUndefined();
      expect(evidence.outcomes).toEqual(stops ? { [job]: signal } : {});
      yield* TestClock.adjust(Duration.times(RETRY, refusals + 1));
      expect(world.places.size, "and its place goes in the end").toBe(0);
      expect(world.starts.get(nameOf({ build, job }))).toBe(1);
    }),
  check,
);

// Plants: remove every place there is; keep the place of a build the file does not have; take a broken row for a build that is over; never try again.
it.effect.prop(
  "R6 cleaning takes away the places that no open job needs, tries again after a refusal, and leaves an open or unreadable build alone",
  { ...draw, refused: pick([true, false]), reason: pick(Trouble.literals) },
  ({ refused, reason, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      const { db, build, jobs } = project;
      const [job] = jobs;
      const other = (name: string) => asBuildId(buildText(`${input.id}.${name}`));
      const [over, broken, unknown] = [other("over"), other("broken"), other("unknown")];
      let left = refused ? 1 : 0;
      const world: World = memoryRunner({
        ending: project.ending,
        around: (moment, key) =>
          Effect.suspend(() => {
            if (moment !== "before remove" || key?.build !== over || left === 0) return Effect.void;
            left--;
            return refusal(reason);
          }),
      });
      for (const each of [build, over, broken]) yield* project.ask(each);
      const first = yield* project.serve(world.runner);
      yield* tick;
      yield* first.kill;
      expect(world.places.size).toBe(3);
      db.run(
        "UPDATE builds SET evidence=json_set(evidence,'$.state',json(?)), canceling=1 WHERE id=?",
        [
          JSON.stringify({ _tag: "HostCanceled", build: over, at: "2026-12-22T00:00:00.000Z" }),
          over,
        ],
      );
      db.run("UPDATE builds SET evidence='{}' WHERE id=?", [broken]);
      world.places.set(nameOf({ build: unknown, job }), {
        key: { build: unknown, job },
        state: { _tag: "Idle" },
      });
      yield* project.serve(world.runner);
      yield* tick;
      const open = [nameOf({ build, job }), nameOf({ build: broken, job })];
      expect([...world.places.keys()].toSorted()).toEqual(
        [...open, ...(refused ? [nameOf({ build: over, job })] : [])].toSorted(),
      );
      yield* TestClock.adjust(RETRY);
      expect([...world.places.keys()].toSorted()).toEqual(open.toSorted());
    }),
  check,
);

// Plant: save the commit that was asked for.
it.effect.prop(
  "R7 a place that says it has another commit runs nothing, and the build says why until one has the right commit",
  { ...draw, times: between(1, 3) },
  ({ times, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      const { commit, other, jobs, saved } = project;
      const [job] = jobs;
      let left = times;
      const world: World = memoryRunner({
        ending: project.ending,
        checkout: () => (left-- > 0 ? other : commit),
      });
      yield* project.ask();
      yield* project.serve(world.runner);
      yield* tick;
      for (let i = 0; i < times; i++) {
        const evidence = yield* saved();
        expect(evidence.note).toEqual({ _tag: "NotStarted", job, reason: "checkout" });
        expect(evidence.actual).toBeUndefined();
        expect(world.starts.size).toBe(0);
        yield* TestClock.adjust(RETRY);
      }
      const evidence = yield* saved();
      expect(evidence.actual).toBe(commit);
      expect(world.starts.size).toBe(1);
    }),
  check,
);

// The tables as main made them before this ticket.
const OLD = [
  "CREATE TABLE builds(id TEXT PRIMARY KEY, evidence TEXT NOT NULL, changed INTEGER NOT NULL, claimed INTEGER NOT NULL DEFAULT 0, canceling INTEGER NOT NULL DEFAULT 0) STRICT",
  "CREATE TABLE changes(position INTEGER PRIMARY KEY, id TEXT NOT NULL, evidence TEXT NOT NULL) STRICT",
  "CREATE INDEX changes_by_build ON changes(id)",
  "CREATE TABLE host(id INTEGER PRIMARY KEY CHECK(id=1), commands TEXT NOT NULL) STRICT",
];

// Plants: make the table only in an empty file; take a claimed build without a row for one that never ran.
it.effect.prop(
  "R1 R3 R8 a file from the host before this one opens, a build it had begun is unknown and never runs again, and one it had not runs",
  { ...draw, prefix: between(0, 3) },
  ({ prefix, ...input }) =>
    Effect.gen(function* () {
      const file = yield* connect(FILE);
      for (const statement of OLD) file.run(statement, []);
      const endings = [exited(0), ...input.endings].slice(0, 4);
      const jobs = NAMES.slice(0, endings.length);
      const done = Math.min(prefix, jobs.length - 1);
      const outcomes = Object.fromEntries(jobs.slice(0, done).map((job) => [job, exited(0)]));
      const commit = Arr.getUnsafe(commitsFrom(input.pool, 2), 0);
      const build = asBuildId(buildText(input.id));
      const waiting = asBuildId(buildText(input.id + ".waiting"));
      for (const [id, claimed, proof] of [
        [build, 1, { actual: commit, outcomes }],
        [waiting, 0, { outcomes: {} }],
      ] as const) {
        const evidence = JSON.stringify({
          request: { build: id, commit, jobs },
          ...proof,
          state: { _tag: "HostRunning", build: id, at: "2026-12-22T00:00:00.000Z" },
        });
        file.run("INSERT INTO builds VALUES(?,?,?,?,0)", [id, evidence, 1, claimed]);
        file.run("INSERT INTO changes(id,evidence) VALUES(?,?)", [id, evidence]);
      }
      const project = yield* scene({ ...input, endings });
      const { saved } = project;
      const world: World = memoryRunner({ ending: project.ending });
      yield* project.serve(world.runner);
      yield* settle(world);
      const evidence = yield* saved();
      expect(evidence.outcomes).toEqual(outcomes);
      expect(evidence.state._tag).toBe("HostRunning");
      expect(evidence.note).toEqual({ _tag: "ResultLost", job: jobs[done] });
      expect([...world.starts.keys()].some((name) => name.startsWith(build + " "))).toBe(false);
      expect(world.starts.get(nameOf({ build: waiting, job: project.jobs[0] }))).toBe(1);
      yield* project.cancel;
      yield* settle(world);
      expect((yield* saved()).state._tag).toBe("HostCanceled");
    }),
  check,
);

// Plants: let a host that lost the file write on; take over without a new turn.
it.effect.prop(
  "R1 a second host takes the file over: the first one ends with an error and starts nothing more",
  { ...draw, at: pick(["before prepare", "before run", "after look"]) },
  ({ at, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      const { build, jobs, saved } = project;
      const gate = yield* Deferred.make<void>();
      let blocked = false;
      const world: World = memoryRunner({ ending: project.ending });
      const { runner } = world;
      const hold = (moment: Moment) =>
        Effect.suspend(() => {
          if (blocked || moment !== at) return Effect.void;
          blocked = true;
          return Deferred.await(gate);
        });
      const first = yield* project.serve({
        ...runner,
        prepare: (...args) => Effect.andThen(hold("before prepare"), runner.prepare(...args)),
        run: (...args) => Effect.andThen(hold("before run"), runner.run(...args)),
        look: (...args) => Effect.tap(runner.look(...args), () => hold("after look")),
      });
      yield* project.ask();
      yield* tick;
      yield* tick;
      expect(blocked).toBe(true);
      yield* project.serve(runner, yield* connect(FILE));
      yield* tick;
      yield* Deferred.succeed(gate, undefined);
      yield* settle(world);
      const end = first.fiber.pollUnsafe();
      expect(end && Exit.isFailure(end), "the first host ended").toBe(true);
      for (const [name, times] of world.starts) expect(times, name).toBe(1);
      const evidence = yield* saved();
      const signaled = jobs.findIndex((job) => project.endingOf(job)._tag === "Signaled");
      const count = signaled < 0 ? jobs.length : signaled + 1;
      expect(Object.keys(evidence.outcomes)).toHaveLength(count);
      expect(world.starts.has(nameOf({ build, job: jobs[0] }))).toBe(true);
    }),
  check,
);

// Plants: take the builds up one after the other; look without waiting for the look before it; clean in the loop that takes new builds.
it.effect.prop(
  "R2 a container tool that hangs for one build, or for the cleaning, holds no other build and gathers no calls",
  { ...draw, step: pick(["prepare", "run", "look", "left"]) },
  ({ step, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene(input);
      const { build, jobs } = project;
      const next = asBuildId(buildText(input.id + ".next"));
      const world: World = memoryRunner({
        ending: project.ending,
        around: (moment, key) =>
          moment === `before ${step}` && (key === undefined || key.build === build)
            ? Effect.never
            : Effect.void,
      });
      yield* project.ask();
      yield* project.serve(world.runner);
      yield* tick;
      yield* project.ask(next);
      yield* settle(world);
      yield* TestClock.adjust(RETRY);
      const evidence = yield* project.saved(next);
      const signaled = jobs.some((job) => project.endingOf(job)._tag === "Signaled");
      expect(evidence.state._tag).toBe(signaled ? "HostRunning" : "HostEnded");
      expect(Object.keys(evidence.outcomes).length).toBeGreaterThan(0);
      const stuck = world.calls.filter(
        (call) => call.step === step && (call.key === undefined || call.key.build === build),
      );
      expect(stuck, "one call waits").toHaveLength(1);
    }),
  check,
);

/** Each kind of note, on a build that can have it. */
const NOTES = ["NotStarted", "ResultLost", "NoAnswer", "NoCommand", "Killed"] as const;
// Plants: leave the note out of the evidence; take one on a build that is over, or of another job than the build is at, or a signal no job ended by.
it.effect.prop(
  "R5 format: every reader takes a running build with a note and one without, and a note that cannot be is broken",
  {
    ...draw,
    kind: pick(["none", ...NOTES]),
    reason: pick(Trouble.literals),
  },
  ({ kind, reason, ...input }) =>
    Effect.gen(function* () {
      const project = yield* scene({ ...input, endings: [exited(0), exited(0)] });
      const { db, build, commit, jobs } = project;
      const [job] = jobs;
      const other = Arr.getUnsafe(jobs, 1);
      yield* project.ask();
      const noteOf = (_tag: (typeof NOTES)[number], of = job) => ({
        _tag,
        job: of,
        ...((_tag === "NotStarted" || _tag === "NoAnswer") && { reason }),
        ...(_tag === "Killed" && { signal: killed.signal }),
      });
      const set = (path: string, value: unknown) =>
        db.run("UPDATE builds SET evidence=json_set(evidence,?,json(?)) WHERE id=?", [
          path,
          JSON.stringify(value),
          build,
        ]);
      const put = (note: object, ofKilled: boolean) => {
        db.run("UPDATE builds SET claimed=1 WHERE id=?", [build]);
        set("$.actual", commit);
        set("$.outcomes", ofKilled ? { [job]: killed } : {});
        set("$.note", note);
      };
      const note = kind === "none" ? undefined : noteOf(kind);
      if (note) put(note, kind === "Killed");
      const context = yield* Layer.build(client(yield* connect(FILE), new Set([commit])));
      const builds = Context.get(context, Local.Builds);
      const host = Context.get(context, BuildHost);
      const evidence = yield* project.saved();
      expect(evidence.note).toEqual(note);
      expect(evidence.state._tag).toBe("HostRunning");
      expect(yield* builds.ofCommit(commit)).toEqual([build]);
      const listed = yield* host.list(evidence.state.at);
      expect(listed.map(({ _tag }) => _tag)).toEqual(["HostRunning"]);
      yield* host.start(build, commit, jobs);
      expect(yield* project.saved(), "asked for once more").toEqual(evidence);
      const { after } = yield* Local.history({ database: yield* connect(FILE) });
      expect((yield* after(0)).map(({ state }) => state._tag)).toEqual(["HostRunning"]);

      for (const bad of NOTES) {
        const good = noteOf(bad);
        const dead = bad === "Killed";
        const reads = (what: string) =>
          Effect.map(Effect.exit(project.saved()), (read) =>
            expect(Exit.isSuccess(read) && read.value.note, `${bad}: ${what}`),
          );
        put(good, dead);
        (yield* reads("as it is")).toEqual(good);
        // The job that has no command may be a later one than the build is at.
        put(noteOf(bad, other), dead);
        (yield* reads("another job")).toEqual(bad === "NoCommand" ? noteOf(bad, other) : false);
        put(noteOf(bad, toJob("unasked")), dead);
        (yield* reads("a job nobody asked for")).toBe(false);
        put({ ...good, ...(dead ? { signal: "SIGTERM" } : { reason: "tired" }) }, dead);
        (yield* reads("a value that cannot be")).toBe(false);
        put({ ...good, more: 1 }, dead);
        (yield* reads("a word more")).toBe(false);
        // What a killed job left is never the note of a build that goes on, nor the other way round.
        put(noteOf(bad, dead ? job : other), !dead);
        (yield* reads("the outcomes of another")).toBe(false);
        put(good, dead);
        const at = "2026-12-22T00:00:00.000Z";
        set("$.state", { _tag: "HostCanceled", build, at });
        (yield* reads("a build that is over")).toBe(false);
        db.run("UPDATE builds SET evidence=json_remove(evidence,'$.note') WHERE id=?", [build]);
        (yield* reads("the same without the note")).toBeUndefined();
        set("$.state", { _tag: "HostRunning", build, at });
      }
    }),
  check,
);
