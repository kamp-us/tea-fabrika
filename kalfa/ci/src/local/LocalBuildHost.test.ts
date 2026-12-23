import { expect, expectTypeOf, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import type { Repository } from "@kalfa/git/Repository";
import type { Database } from "@kalfa/ledger/sqlite";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Array as Arr,
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Exit,
  Layer,
  Logger,
  Option,
  Schema,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { type BuildId, JobName, Report } from "../Build.ts";
import {
  asBuildId,
  between,
  pick,
  buildText,
  commitsFrom,
  eventually,
  HEX,
  ID_CHARS,
  text,
  toJob,
} from "../BuildHost.test-support.ts";
import { BuildHost, HostEnded } from "../BuildHost.ts";
import * as Suite from "../BuildHostTest.ts";
import { watching } from "../CI.test-support.ts";
import type { HostError, NoBranch } from "../Errors.ts";
import { Start } from "../Slots.ts";
import * as Local from "./index.ts";
import {
  client,
  connect,
  exited,
  platform,
  platformFailure,
  poll,
  signal,
} from "./LocalBuildHost.test-support.ts";
import * as Store from "./Store.ts";

// Plant: give `serve` a runner of its own.
it("P1 R9 type: the client needs the repository, and the independent host needs a runner for its jobs and gives none", () => {
  expectTypeOf<ReturnType<typeof Local.layer>>().toEqualTypeOf<
    Layer.Layer<BuildHost | Local.Builds, HostError, Repository>
  >();
  expectTypeOf<ReturnType<typeof Local.serve>>().toEqualTypeOf<
    Effect.Effect<never, HostError, Local.JobRunner>
  >();
});

const runs = runsFor({ fast: 8, full: 100 });
const check = { arbitrary: { runs } };
const tick = TestClock.adjust(poll);
const rejected = <A>(call: Effect.Effect<A, HostError | NoBranch>) =>
  Effect.map(Effect.exit(call), (exit) =>
    Option.map(Exit.findErrorOption(exit), (error) => error._tag).pipe(Option.getOrUndefined),
  );

// Drive the host side of the database by hand in the shared scenes. Only the test clock advances.
class Control extends Context.Service<Control, { held: Set<CommitId>; store: Store.Store }>()(
  "local/Control",
) {}
const suiteHost = (initial: ReadonlyArray<CommitId>) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const held = new Set(initial);
      const database = yield* connect(":memory:");
      const store = yield* Store.open(database).pipe(Effect.orDie);
      const subject = Layer.effect(
        BuildHost,
        BuildHost.use((inner) =>
          Effect.succeed(
            BuildHost.of({
              ...inner,
              start: (...args) => Effect.andThen(inner.start(...args), tick),
            }),
          ),
        ),
      ).pipe(Layer.provide(client(database, held)), Layer.orDie);
      return Layer.merge(subject, Layer.succeed(Control)({ held, store }));
    }),
  );

const progress = (build: BuildId) =>
  Control.use(({ store }) =>
    Effect.gen(function* () {
      const request = (yield* store.read(build)).pipe(Option.getOrThrow).request;
      yield* store.claim(build);
      yield* store.verified(request, request.commit);
      return request;
    }),
  ).pipe(Effect.orDie);

Suite.suite(
  "local",
  {
    host: suiteHost,
    hold: (id) =>
      Control.use(({ held }) =>
        Effect.sync(() => {
          held.add(id);
        }),
      ),
    progress: (build) => Effect.asVoid(progress(build)),
    end: (build, jobs) =>
      Effect.gen(function* () {
        const request = yield* progress(build);
        const { store } = yield* Control;
        for (const job of request.jobs) {
          yield* store
            .record(request, job, exited(jobs[job] === "passed" ? 0 : 1))
            .pipe(Effect.orDie);
        }
      }),
  },
  { runs, timeout: 60_000 },
);

it("scenario: every shared host law finished on the local host", () =>
  expect(Suite.lawsRun("local")).toEqual(Suite.LAWS));

const draw = {
  id: text(ID_CHARS, 1, 36),
  pool: text(HEX, 40, 100),
  selection: Arbitrary.array(pick(["constructor", "check", "LiNt", "test.3", "toString"]), {
    minLength: 1,
    maxLength: 9,
  }).pipe(Arbitrary.map((names) => [...new Set(names)])),
  codes: Arbitrary.array(between(-254, 255).pipe(Arbitrary.map((n) => Math.max(0, n))), {
    minLength: 5,
    maxLength: 5,
  }),
};
const scene = Effect.fnUntraced(function* ({
  id,
  pool,
  selection,
  codes,
}: {
  id: string;
  pool: string;
  selection: readonly string[];
  codes: readonly number[];
}) {
  const build = asBuildId(buildText(id));
  const next = asBuildId(buildText(id + ".again"));
  const commits = commitsFrom(pool, 2);
  const commit = Arr.getUnsafe(commits, 0);
  const other = Arr.getUnsafe(commits, 1);
  const jobs = Schema.decodeUnknownSync(Schema.NonEmptyArray(JobName))(selection);
  const code = (job: JobName) => Arr.getUnsafe(codes, jobs.indexOf(job));
  const file = "file:local?mode=memory&cache=shared";
  const db = yield* connect(file);
  const reopen = Effect.gen(function* () {
    const connection = yield* connect(file);
    const context = yield* Layer.build(client(connection, new Set([commit]), other));
    const { read, ofCommit } = Context.get(context, Local.Builds);
    return {
      connection,
      host: Context.get(context, BuildHost),
      read: (id: BuildId) => read(new Start({ build: id, commit, jobs })),
      ofCommit,
    };
  });
  const { host, read, ofCommit } = yield* reopen;
  const saved = (id: BuildId = build) => Effect.map(read(id), Option.getOrThrow);
  return { build, next, commit, other, jobs, code, db, reopen, host, read, ofCommit, saved };
});

it.effect.prop(
  "L1 one request survives simultaneous starts, competing claims and replay",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { build, next, commit, other, jobs, db, host, saved, reopen, code } =
        yield* scene(input);
      const second = yield* reopen;
      const repeat = second.host.start(build, commit, jobs);
      const gate = yield* Deferred.make<void>();
      const side = asBuildId(buildText(input.id + ".side"));
      const parallel = toJob("parallel");
      const configured = [...jobs, parallel];
      const machine = platform({
        job: (job) => ({
          status:
            job === parallel
              ? Effect.succeed(exited(0))
              : Effect.as(Deferred.await(gate), exited(code(job))),
        }),
      });
      yield* Effect.all([host.start(build, commit, jobs), repeat], { concurrency: "unbounded" });
      const initial = yield* saved();
      yield* machine.serve(db, configured);
      yield* machine.serve(second.connection, configured);
      yield* eventually(
        Effect.sync(() => machine.calls.length > 0),
        "the first job starts",
      );
      yield* repeat;
      yield* host.start(side, commit, [parallel]);
      yield* tick;
      expect((yield* saved(side)).state._tag).toBe("HostEnded");
      expect((yield* saved()).state).toEqual(initial.state);
      expect(yield* rejected(host.start(build, other, jobs))).toBe("HostError");
      expect(yield* rejected(host.start(build, commit, [...jobs, toJob("extra")]))).toBe(
        "HostError",
      );
      yield* Deferred.succeed(gate, undefined);
      yield* tick;
      const ended = yield* saved();
      expect(ended.request).toEqual({ build, commit, jobs });
      expect(ended.state._tag).toBe("HostEnded");
      yield* repeat;
      yield* host.cancel(initial.state);
      yield* host.start(next, commit, jobs);
      yield* tick;
      expect(yield* saved()).toEqual(ended);
      expect((yield* saved(next)).state._tag).toBe("HostEnded");
      expect(machine.calls.map((c) => c.job)).toEqual([
        jobs[0],
        parallel,
        ...jobs.slice(1),
        ...jobs,
      ]);
      expect(machine.checkouts).toEqual(machine.calls.map(() => commit));
    }),
  check,
);

// Plants: a new place for each ask; the place of the last row; take an ask for a start; let `ofCommit` give a build that is only asked for.
it.effect.prop(
  "A1 an ask keeps its place among all asks, whatever is asked again, started or reopened, and starts nothing by itself",
  {
    ...draw,
    moves: Arbitrary.array(
      Arbitrary.all({
        does: pick(["ask", "ask", "again", "start", "reopen"]),
        at: between(0, 9),
      }),
      { minLength: 2, maxLength: 12 },
    ),
  },
  ({ moves, ...input }) =>
    Effect.gen(function* () {
      const { commit, other, jobs, db, reopen } = yield* scene(input);
      const { after } = yield* Local.history({ database: db });
      const workOf = (n: number) =>
        new Start({ build: asBuildId(buildText(`${input.id}.${99 - n}`)), commit, jobs });
      let { host, read, ofCommit } = yield* reopen;
      const ask = (work: Start) => host.ask?.(work) ?? Effect.die("the local host takes an ask");
      const places: number[] = [];
      const started = new Set<number>();
      for (const { does, at } of moves) {
        const n = places.length === 0 ? 0 : at % places.length;
        if (does === "ask" || places.length === 0) {
          const place = yield* ask(workOf(places.length));
          expect(place, "a later ask has a later place").toBeGreaterThan(places.at(-1) ?? 0);
          places.push(place);
        } else if (does === "start") {
          yield* host.start(workOf(n).build, commit, jobs);
          started.add(n);
        } else if (does === "reopen") ({ host, read, ofCommit } = yield* reopen);
        else expect(yield* ask(workOf(n)), "a repeat").toBe(places[n]);
      }
      for (const [n, place] of places.entries()) {
        const work = workOf(n);
        expect(yield* ask(work)).toBe(place);
        expect(Option.isSome(yield* read(work.build)), "started").toBe(started.has(n));
        expect(Option.isSome(yield* host.lookup!(work))).toBe(started.has(n));
        expect(yield* rejected(ask(new Start({ ...work, commit: other })))).toBe("HostError");
        expect(yield* rejected(host.start(work.build, other, jobs))).toBe("HostError");
      }
      const running = places.flatMap((_place, n) => (started.has(n) ? [workOf(n).build] : []));
      expect(yield* ofCommit(commit)).toEqual(running.toSorted());
      expect(
        (yield* host.list(DateTime.makeUnsafe(0))).map(({ build }) => build).toSorted(),
      ).toEqual(running.toSorted());
      const rows = yield* after(0);
      expect(
        places.map((place) => rows.find(({ position }) => position === place)),
        "another process reads each ask in its place",
      ).toMatchObject(
        places.map((_place, n) => ({
          request: { build: workOf(n).build, commit, jobs },
          state: { _tag: "HostWaiting" },
        })),
      );
    }),
  check,
);

// Plants: take a waiting row with a result; read a row that cannot be read as an ask.
it.effect.prop(
  "A2 a damaged row is an error and never an ask: one that waits and holds a result, or one that is no JSON",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, db, host, read, ofCommit } = yield* scene(input);
      const { after } = yield* Local.history({ database: db });
      yield* host.ask?.(new Start({ build, commit, jobs })) ?? Effect.void;
      const [row] = db.run("SELECT evidence FROM changes", []);
      const asked = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))(
        row?.["evidence"],
      );
      const damage = (evidence: string) => db.run("UPDATE changes SET evidence=?", [evidence]);
      damage(JSON.stringify({ ...asked, actual: commit }));
      expect(yield* rejected(after(0))).toBe("HostError");
      damage("no json");
      expect(yield* rejected(after(0))).toBe("HostError");
      expect(yield* rejected(read(build))).toBe("HostError");
      expect(yield* ofCommit(commit)).toEqual([build]);
    }),
  check,
);

it.effect.prop(
  "L2 validate every name and each detached checkout before running a command",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { build, next, commit, other, jobs, host, db, reopen, saved } = yield* scene(input);
      const missing = yield* Layer.build(client(db, new Set()));
      expect(yield* Context.get(missing, BuildHost).holds(commit)).toBe(false);
      expect(yield* rejected(host.holds(other))).toBe("HostError");
      expect(yield* rejected(host.start(build, commit, [...jobs, jobs[0]]))).toBe("HostError");
      const unknown = jobs.includes(toJob("constructor")) ? toJob("unknown") : toJob("constructor");
      yield* host.start(build, commit, [...jobs, unknown]);
      const good = asBuildId(buildText(input.id + ".good"));
      const wrong = asBuildId(buildText(input.id + ".wrong"));
      yield* host.start(next, other, jobs);
      yield* host.start(wrong, commit, jobs);
      let changed = false;
      const machine = platform({
        job: () => ({ status: Effect.succeed(exited(0)) }),
        checkout: (sha) => {
          if (sha === other) return undefined;
          if (changed) return sha;
          changed = true;
          return other;
        },
      });
      yield* machine.serve((yield* reopen).connection, jobs);
      yield* tick;
      expect(machine.calls).toEqual([]);
      expect(machine.removed).toHaveLength(1);
      for (const id of [build, next, wrong]) {
        expect(yield* saved(id)).toMatchObject({ state: { _tag: "HostRunning" }, outcomes: {} });
      }
      yield* host.start(good, commit, jobs);
      yield* tick;
      expect(machine.calls.map(({ job, args, head }) => ({ job, args, head }))).toEqual(
        jobs.map((job) => ({ job, args: ["one argument"], head: commit })),
      );
      const directories = machine.calls.map((c) => c.cwd);
      expect(new Set(directories).size).toBe(jobs.length);
      expect(machine.removed.slice(1)).toEqual(directories);
    }),
  check,
);

it.effect.prop(
  "L3 each exit decides only its own job, even after an earlier failure",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, code, db, host, saved } = yield* scene(input);
      const machine = platform({ job: (job) => ({ status: Effect.succeed(exited(code(job))) }) });
      yield* host.start(build, commit, jobs);
      yield* machine.serve(db, jobs);
      yield* tick;
      const evidence = yield* saved();
      expect(evidence.outcomes).toEqual(
        Object.fromEntries(jobs.map((job) => [job, exited(code(job))])),
      );
      expect(evidence.state).toMatchObject({
        _tag: "HostEnded",
        jobs: Object.fromEntries(jobs.map((job) => [job, code(job) === 0 ? "passed" : "failed"])),
      });
    }),
  check,
);

it.effect.prop(
  "L3 only confirmed cancellation ends interrupted work and a claim is never reissued",
  {
    ...draw,
    mode: pick(["before", "during", "stop", "signal", "spawn", "lost"]),
    at: between(0, 100),
  },
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, db, host, saved, reopen } = yield* scene(input);
      const gate = yield* Deferred.make<void>();
      const killed = yield* Deferred.make<void>();
      const at = input.at % jobs.length;
      const machine = platform({
        job: (job) => {
          if (job !== jobs[at]) return { status: Effect.succeed(exited(1)) };
          switch (input.mode) {
            case "signal":
              return { status: Effect.succeed(signal) };
            case "spawn":
              return undefined;
            case "lost":
              return { status: Effect.fail(platformFailure) };
            default:
              return {
                status: Effect.as(Deferred.await(gate), signal),
                kill: () => Effect.asVoid(Deferred.succeed(killed, undefined)),
              };
          }
        },
      });
      yield* host.start(build, commit, jobs);
      const cancel = host.cancel((yield* saved()).state);
      if (input.mode === "before") yield* cancel;
      const server = yield* machine.serve(db, jobs);
      yield* tick;
      if (input.mode === "during") {
        yield* cancel;
        yield* tick;
        expect(yield* Deferred.isDone(killed)).toBe(true);
        expect((yield* saved()).state._tag).toBe("HostRunning");
        yield* Deferred.succeed(gate, undefined);
        yield* tick;
      }
      yield* Fiber.interrupt(server);
      yield* machine.serve((yield* reopen).connection, jobs);
      yield* tick;
      const evidence = yield* saved();
      expect(evidence.state._tag).toBe(
        ["before", "during"].includes(input.mode) ? "HostCanceled" : "HostRunning",
      );
      const n = input.mode === "before" ? 0 : at;
      expect(evidence.outcomes).toEqual(
        Object.fromEntries([
          ...jobs.slice(0, n).map((job) => [job, exited(1)]),
          ...(["signal", "during"].includes(input.mode) ? [[jobs[at], signal]] : []),
        ]),
      );
      expect(machine.calls).toHaveLength(input.mode === "before" ? 0 : at + 1);
    }),
  check,
);

it.effect.prop(
  "L4 a fresh reader distinguishes missing, unfinished, complete and broken evidence",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { db, build, next, commit, other, jobs, host, reopen, saved, read } =
        yield* scene(input);
      expect(yield* read(build)).toEqual(Option.none());
      const machine = platform({ job: () => ({ status: Effect.succeed(exited(0)) }) });
      yield* host.start(build, commit, jobs);
      const pending = yield* saved();
      const watcher = yield* host.changes.pipe(
        Stream.take(1),
        Stream.runCollect,
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* machine.serve(db, jobs);
      yield* tick;
      const complete = yield* saved();
      expect(complete.actual).toBe(commit);
      expect(complete.state._tag).toBe("HostEnded");
      expect(yield* Fiber.join(watcher)).toEqual([complete.state]);
      yield* TestClock.adjust("1 minute");
      const fresh = yield* reopen;
      expect(yield* fresh.read(build)).toEqual(Option.some(complete));
      expect(yield* fresh.host.list(yield* DateTime.now)).toEqual([]);
      const json = Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(Local.Evidence)));
      const replace = (raw: string) =>
        db.run("UPDATE builds SET evidence=? WHERE id=?", [raw, build]);
      const one = jobs[0];
      replace(
        json({
          ...complete,
          request: { ...complete.request, build: next },
          state: new HostEnded({
            build: next,
            at: complete.state.at,
            jobs: Report.make(Object.fromEntries(jobs.map((job) => [job, "passed"]))),
          }),
        }),
      );
      expect(yield* rejected(fresh.read(build))).toBe("HostError");
      const noHead = db.run("SELECT json_remove(?, '$.actual') AS raw", [json(complete)])[0]?.[
        "raw"
      ];
      const changed = (path: string, value: string) =>
        db.run("UPDATE builds SET evidence=json_set(?, ?, json(?)) WHERE id=?", [
          json(complete),
          path,
          value,
          build,
        ]);
      for (const [path, value] of [
        ["$.request.build", JSON.stringify(next)],
        ["$.state.build", JSON.stringify(next)],
        ["$.actual", JSON.stringify(other)],
        ["$.state._tag", '"bad"'],
        ["$.outcomes", "{}"],
        ["$.outcomes.extra", JSON.stringify(exited(0))],
        ["$.state.jobs.extra", '"passed"'],
        [`$.state.jobs."${one}"`, '"failed"'],
        ["$.state.jobs", "{}"],
      ] as const) {
        changed(path, value);
        expect(yield* rejected(fresh.read(build)), path).toBe("HostError");
      }
      for (const raw of ["{", Schema.decodeUnknownSync(Schema.String)(noHead)]) {
        replace(raw);
        expect(yield* rejected(fresh.read(build))).toBe("HostError");
        expect(yield* rejected(host.start(build, commit, jobs))).toBe("HostError");
      }
      db.run("UPDATE builds SET evidence=json_set(?, '$.state._tag', 'HostWaiting') WHERE id=?", [
        json(pending),
        build,
      ]);
      expect(yield* rejected(fresh.read(build)), "a local job cannot wait at a host gate").toBe(
        "HostError",
      );
      replace(json(pending));
      expect(yield* fresh.read(build)).toEqual(Option.some(pending));
      db.run("DROP TABLE builds", []);
      expect(yield* rejected(fresh.read(build))).toBe("HostError");
      expect(machine.calls).toHaveLength(jobs.length);
    }),
  check,
);

it.effect.prop(
  "L4 reopening a damaged host database cannot turn saved work into a new request",
  { ...draw, drop: pick(["builds", "changes", "both"]) },
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, db, host, reopen } = yield* scene(input);
      yield* host.start(build, commit, jobs);
      if (input.drop !== "changes") db.run("DROP TABLE builds", []);
      if (input.drop !== "builds") db.run("DROP TABLE changes", []);
      expect(yield* Effect.isFailure(reopen)).toBe(true);
      expect(yield* rejected(host.start(build, commit, jobs))).toBe("HostError");
    }),
  check,
);

it.effect.prop(
  "L4 a missing build with surviving history stays unreadable on reconnect and replay",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, host, db, reopen } = yield* scene(input);
      yield* host.start(build, commit, jobs);
      db.run("DELETE FROM builds WHERE id=?", [build]);
      const fresh = yield* reopen;
      const lookup = yield* rejected(fresh.read(build));
      const replay = yield* rejected(fresh.host.start(build, commit, jobs));
      const machine = platform({ job: () => ({ status: Effect.succeed(exited(0)) }) });
      yield* machine.serve(db, jobs);
      yield* tick;
      expect([lookup, replay, machine.checkouts.length]).toEqual(["HostError", "HostError", 0]);
    }),
  check,
);

it.effect.prop(
  "L1 a cleared claim after checkout or a saved exit never runs another command",
  { ...draw, prefix: between(0, 5) },
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, db, host, reopen, saved } = yield* scene(input);
      const selection = [...jobs, toJob("last")] as const;
      const prefix = input.prefix % selection.length;
      const machine = platform({
        job: (name) => ({
          status: name === selection[prefix] ? Effect.never : Effect.succeed(exited(1)),
        }),
      });
      yield* host.start(build, commit, selection);
      const server = yield* machine.serve(db, selection);
      yield* tick;
      yield* Fiber.interrupt(server);
      expect(Object.keys((yield* saved()).outcomes)).toHaveLength(prefix);
      db.run("UPDATE builds SET claimed=0 WHERE id=?", [build]);
      const fresh = yield* reopen;
      const lookup = yield* rejected(fresh.read(build));
      const replay = yield* rejected(fresh.host.start(build, commit, selection));
      yield* machine.serve(fresh.connection, selection);
      yield* tick;
      expect(machine.checkouts).toHaveLength(prefix + 1);
      expect(machine.calls.map((call) => call.job)).toEqual(selection.slice(0, prefix + 1));
      expect([lookup, replay]).toEqual(["HostError", "HostError"]);
    }),
  check,
);

it.effect.prop(
  "L3 the final exit wins until the host acts on a cancellation",
  { ...draw, pollFirst: pick([true, false]) },
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, db, host, saved, code } = yield* scene(input);
      const gate = yield* Deferred.make<void>();
      const killed = yield* Deferred.make<void>();
      const last = Arr.lastNonEmpty(jobs);
      const machine = platform({
        job: (name) =>
          name === last
            ? {
                status: Effect.as(Deferred.await(gate), exited(code(name))),
                kill: () => Effect.asVoid(Deferred.succeed(killed, undefined)),
              }
            : { status: Effect.succeed(exited(code(name))) },
      });
      yield* host.start(build, commit, jobs);
      yield* machine.serve(db, jobs);
      yield* tick;
      expect(machine.calls.map((call) => call.job)).toEqual(jobs);
      yield* host.cancel((yield* saved()).state);
      if (input.pollFirst) yield* tick;
      expect(yield* Deferred.isDone(killed)).toBe(input.pollFirst);
      expect((yield* saved()).state._tag).toBe("HostRunning");
      yield* Deferred.succeed(gate, undefined);
      yield* tick;
      const evidence = yield* saved();
      expect(yield* Deferred.isDone(killed)).toBe(input.pollFirst);
      expect(evidence.outcomes).toEqual(
        Object.fromEntries(jobs.map((job) => [job, exited(code(job))])),
      );
      expect(evidence.state._tag).toBe(input.pollFirst ? "HostCanceled" : "HostEnded");
    }),
  check,
);

it.effect.prop(
  "L1 an unreadable queued id cannot block other builds now or later",
  { ...draw, bad: pick(["", "bad id", "?"]) },
  (input) =>
    Effect.gen(function* () {
      const { build, next, commit, jobs, db, host, saved } = yield* scene(input);
      const tracer = yield* watching;
      const later = asBuildId(buildText(input.id + ".later"));
      yield* host.start(build, commit, jobs);
      db.run("UPDATE builds SET id=? WHERE id=?", [input.bad, build]);
      yield* host.start(next, commit, jobs);
      const machine = platform({ job: () => ({ status: Effect.succeed(exited(0)) }) });
      yield* machine.serve(db, jobs).pipe(Effect.withTracer(tracer.tracer));
      yield* tick;
      expect((yield* saved(next)).state._tag).toBe("HostEnded");
      yield* host.start(later, commit, jobs);
      yield* tick;
      expect((yield* saved(later)).state._tag).toBe("HostEnded");
      expect(machine.calls.map((call) => call.job)).toEqual([...jobs, ...jobs]);
      expect(tracer.spans.map((span) => span.attributes.get("error.type"))).toContain(
        "InvalidBuildId",
      );
    }),
  check,
);

const pieces = {
  valid: ["a", "\n", "é", "漢", "🙂", "\uFFFD", "\u001B[31m", '"'].map((piece) =>
    Buffer.from(piece),
  ),
  // A lone start, a lone continuation, a byte no text holds, and a character cut short.
  invalid: [[0xc3], [0x80], [0xff], [0xf0, 0x9f, 0x98]].map((piece) => Buffer.from(piece)),
};
const printed = Arbitrary.array(between(0, 11), { minLength: 0, maxLength: 60 });

it.effect.prop(
  "O6 the saved log is the end of the output, and output that is late, endless or broken never costs the exit",
  {
    ...draw,
    printed,
    invalid: pick([false, true]),
    chunk: between(1, 7),
    logBytes: between(1, 40),
    wait: between(1, 4),
    ending: pick(["whole", "late", "never", "fails"]),
    at: between(0, 100),
  },
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, code, db, host, saved, read } = yield* scene(input);
      const { logBytes, chunk } = input;
      const from = input.invalid ? [...pieces.valid, ...pieces.invalid] : pieces.valid;
      const bytes = Buffer.concat(input.printed.map((n) => from[n % from.length]!));
      const chunks = (part: Buffer) =>
        Stream.fromIterable(
          Array.from({ length: Math.ceil(part.length / chunk) }, (_, i) =>
            part.subarray(i * chunk, (i + 1) * chunk),
          ),
        );
      const half = Math.floor(bytes.length / 2);
      const at = jobs[input.at % jobs.length]!;
      const machine = platform({
        host: { logBytes, logWait: Duration.seconds(input.wait) },
        job: (name) => {
          const first = Deferred.makeUnsafe<void>();
          const drained = Deferred.makeUnsafe<void>();
          const ending = name === at ? input.ending : "whole";
          const finish = Deferred.succeed(first, undefined);
          const late = ending === "late" ? Effect.sleep(input.wait * 500) : Effect.void;
          return {
            // A child whose other output is no longer read would block, and never exit.
            status: Effect.as(
              ending === "fails" ? Deferred.await(drained) : Effect.void,
              exited(code(name)),
            ),
            stdout: chunks(bytes.subarray(0, half)).pipe(
              Stream.concat(
                Stream.fromEffectDrain(
                  ending === "fails"
                    ? Effect.andThen(finish, Effect.fail(platformFailure))
                    : Effect.asVoid(finish),
                ),
              ),
            ),
            stderr: Stream.fromEffectDrain(Effect.andThen(Deferred.await(first), late)).pipe(
              Stream.concat(chunks(bytes.subarray(half))),
              Stream.concat(
                Stream.fromEffectDrain(
                  Effect.andThen(
                    Deferred.succeed(drained, undefined),
                    ending === "never" ? Effect.never : Effect.void,
                  ),
                ),
              ),
            ),
          };
        },
      });
      yield* host.start(build, commit, jobs);
      // A host that cannot bound a log takes no build.
      for (const limits of [
        { logBytes: 0 },
        { logBytes: -1 },
        { logBytes: 0.5 },
        { logBytes: NaN },
        { logWait: Duration.infinity },
      ]) {
        const refused = platform({ host: limits, job: () => undefined });
        const server = yield* refused.serve(db, jobs);
        yield* tick;
        expect(refused.checkouts).toEqual([]);
        expect(yield* rejected(Fiber.join(server))).toBe("HostError");
      }
      yield* machine.serve(db, jobs);
      yield* TestClock.adjust(Duration.seconds(input.wait));
      const evidence = yield* saved();
      expect(evidence.state._tag).toBe("HostEnded");
      expect(evidence.outcomes).toEqual(
        Object.fromEntries(jobs.map((job) => [job, exited(code(job))])),
      );
      const whole = bytes.toString("utf8");
      const logs = evidence.logs ?? {};
      expect(Object.keys(logs)).toEqual(
        jobs.filter((job) => job !== at || input.ending !== "fails"),
      );
      for (const log of Object.values(logs)) {
        if (bytes.length <= logBytes) expect(log).toBe(whole);
        else if (input.invalid) {
          // The bytes alone cannot say if a lone continuation at the cut began earlier.
          expect(whole.endsWith(log)).toBe(true);
          expect(
            [0, 1, 2, 3].map((n) => bytes.subarray(bytes.length - logBytes + n).toString("utf8")),
          ).toContain(log);
        } else {
          const points = [...whole];
          while (Buffer.byteLength(points.join("")) > logBytes) points.shift();
          expect(log).toBe(points.join(""));
        }
      }
      // A row saved before logs were kept still reads, and a log needs its own exit.
      const raw = Schema.decodeUnknownSync(Schema.String)(
        db.run("SELECT evidence FROM builds WHERE id=?", [build])[0]?.["evidence"],
      );
      db.run("UPDATE builds SET evidence=json_remove(evidence,'$.logs') WHERE id=?", [build]);
      const { logs: _, ...old } = evidence;
      expect(yield* saved()).toEqual(old);
      db.run("UPDATE builds SET evidence=json_set(?,'$.logs',json(?)) WHERE id=?", [
        raw,
        JSON.stringify({ unfinished: "" }),
        build,
      ]);
      expect(yield* rejected(read(build))).toBe("HostError");
    }),
  { arbitrary: { runs: runsFor({ fast: 40, full: 200 }) } },
);

const account = pick([undefined, "noor", "unknown"]);
it.effect.prop(
  "O7 a confirmed cancel names the first asker's account, and an exit that wins names nobody",
  { ...draw, first: account, second: account, mode: pick(["before", "during", "final", "after"]) },
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, db, host, saved, read, code } = yield* scene(input);
      const last = jobs.at(-1);
      const as = (name: string | undefined) =>
        Layer.build(client(db, new Set([commit]), undefined, name ? { account: name } : {})).pipe(
          Effect.map((context) => Context.get(context, BuildHost)),
        );
      const first = yield* as(input.first);
      const second = yield* as(input.second);
      const gate = yield* Deferred.make<void>();
      const machine = platform({
        job: (name) => ({
          status: Effect.as(name === last ? Deferred.await(gate) : Effect.void, exited(code(name))),
          stdout: Stream.make(Buffer.from("printed by " + name)),
        }),
      });
      yield* host.start(build, commit, jobs);
      const { state } = yield* saved();
      const cancel = Effect.andThen(first.cancel(state), second.cancel(state));
      if (input.mode === "before") yield* cancel;
      yield* machine.serve(db, jobs);
      yield* tick;
      if (input.mode === "during") {
        yield* cancel;
        expect((yield* saved()).state).toEqual(state);
        yield* tick;
      }
      if (input.mode === "final") yield* cancel;
      yield* Deferred.succeed(gate, undefined);
      yield* tick;
      const evidence = yield* saved();
      if (input.mode === "after") {
        yield* cancel;
        expect(yield* saved()).toEqual(evidence);
      }
      // A canceled job keeps what it printed, as a job that ended does.
      expect(evidence.logs).toEqual(
        input.mode === "before"
          ? undefined
          : Object.fromEntries(jobs.map((job) => [job, "printed by " + job])),
      );
      if (input.mode === "final" || input.mode === "after") {
        expect(evidence.state._tag).toBe("HostEnded");
        expect(evidence.state).not.toHaveProperty("account");
        return;
      }
      expect(evidence.state._tag).toBe("HostCanceled");
      if (input.first) expect(evidence.state).toHaveProperty("account", input.first);
      else expect(evidence.state).not.toHaveProperty("account");
      expect(yield* first.list(state.at)).toEqual([evidence.state]);
      // The confirmed account must be the one saved with the ask.
      db.run("UPDATE builds SET evidence=json_set(evidence,'$.state.account','other') WHERE id=?", [
        build,
      ]);
      expect(yield* rejected(read(build))).toBe("HostError");
    }),
  check,
);

it.effect.prop(
  "LB1 the builds of a commit are exactly those started under it, however each one stands",
  {
    ...draw,
    builds: Arbitrary.array(
      Arbitrary.all({ at: between(0, 2), standing: pick(["running", "ended", "canceled"]) }),
      { minLength: 0, maxLength: 8 },
    ),
  },
  (input) =>
    Effect.gen(function* () {
      const { jobs, db, host, saved, ofCommit } = yield* scene(input);
      const commits = commitsFrom(input.pool, 3);
      const started = input.builds.map(({ at, standing }, i) => ({
        id: asBuildId(buildText(input.id + ".of" + i)),
        commit: Arr.getUnsafe(commits, at),
        standing,
      }));
      const start = (standing: string) =>
        Effect.forEach(
          started.filter((build) => build.standing === standing),
          ({ id, commit }) => Effect.as(host.start(id, commit, jobs), id),
        );
      for (const id of yield* start("canceled")) yield* host.cancel((yield* saved(id)).state);
      yield* start("ended");
      const machine = platform({ job: () => ({ status: Effect.succeed(exited(0)) }) });
      const server = yield* machine.serve(db, jobs);
      yield* tick;
      yield* Fiber.interrupt(server);
      yield* start("running");
      for (const { id, standing } of started)
        expect((yield* saved(id)).state._tag.toLowerCase()).toBe("host" + standing);
      for (const commit of commits)
        expect((yield* ofCommit(commit)).toSorted()).toEqual(
          started
            .filter((build) => build.commit === commit)
            .map((build) => build.id)
            .toSorted(),
        );
    }),
  check,
);

/** What a damaged build is of: its own commit, and also the one its damage names, or every commit. */
type Of = "its own" | "its own and the other" | "every one" | "unreadable";
const change = (table: "builds" | "changes", set: string) =>
  "UPDATE " + table + " SET " + set + " WHERE id=$build";
const drop = (table: "builds" | "changes") => "DELETE FROM " + table + " WHERE id=$build";
const moved = "evidence=json_set(evidence,'$.request.commit',$other)";
for (const [damage, of, ...statements] of [
  ["its row is lost", "its own", drop("builds")],
  ["its history is lost", "its own", drop("changes")],
  ["its row is not JSON", "every one", change("builds", "evidence='{'")],
  [
    "neither its row nor its history is JSON",
    "every one",
    change("builds", "evidence='{'"),
    change("changes", "evidence='{'"),
  ],
  [
    "its row names another build",
    "every one",
    change("builds", "evidence=json_set(evidence,'$.request.build','another')"),
  ],
  [
    "its commit is not a string",
    "every one",
    change("builds", "evidence=json_set(evidence,'$.request.commit',5)"),
  ],
  ["its row has another commit", "its own and the other", change("builds", moved)],
  [
    "its row and history have another commit",
    "its own and the other",
    change("builds", moved),
    change("changes", moved),
  ],
  [
    "its row has another commit and its history is lost",
    "its own and the other",
    change("builds", moved),
    drop("changes"),
  ],
  [
    "a job is gone from its row",
    "its own",
    change("builds", "evidence=json_remove(evidence,'$.request.jobs[0]')"),
  ],
  ["its row is unclaimed though it ended", "its own", change("builds", "claimed=0")],
  ["its id is no build id", "unreadable", change("builds", "id='no build id'")],
] as const satisfies readonly (readonly [string, Of, ...string[]])[])
  it.effect.prop(
    "LB2 a damaged build is named for every commit it may be of, and changes no other build's answer (" +
      damage +
      ")",
    draw,
    (input) =>
      Effect.gen(function* () {
        const { build, next, commit, other, jobs, db, host, reopen } = yield* scene(input);
        const third = Arr.getUnsafe(commitsFrom(input.pool, 3), 2);
        yield* host.start(build, commit, jobs);
        yield* host.start(next, other, jobs);
        const machine = platform({ job: () => ({ status: Effect.succeed(exited(0)) }) });
        yield* machine.serve(db, jobs);
        yield* tick;
        for (const statement of statements)
          db.run(
            statement.replaceAll(/\$(?:build|other)\b/g, "?"),
            [...statement.matchAll(/\$(?:build|other)\b/g)].map(([name]) =>
              name === "$build" ? build : other,
            ),
          );
        const fresh = yield* reopen;
        expect(yield* rejected(fresh.read(build)), "the damage shows").toBe("HostError");
        if (of === "unreadable") {
          for (const asked of [commit, other, third])
            expect(yield* rejected(fresh.ofCommit(asked))).toBe("HostError");
          return;
        }
        const named = (ids: readonly BuildId[]) => ids.toSorted();
        expect(named(yield* fresh.ofCommit(commit)), "its own commit").toEqual([build]);
        expect(named(yield* fresh.ofCommit(other)), "the other commit").toEqual(
          named(of === "its own" ? [next] : [build, next]),
        );
        expect(named(yield* fresh.ofCommit(third)), "a commit nothing names").toEqual(
          of === "every one" ? [build] : [],
        );
      }),
    check,
  );

it.effect.prop(
  "LB3 a host whose storage fails says so, and never that it holds no build of a commit",
  draw,
  (input) =>
    Effect.gen(function* () {
      const { commit, reopen } = yield* scene(input);
      const scope = yield* Scope.make();
      const { ofCommit } = yield* reopen.pipe(Scope.provide(scope));
      expect(yield* ofCommit(commit)).toEqual([]);
      yield* Scope.close(scope, Exit.void);
      expect(yield* rejected(ofCommit(commit))).toBe("HostError");
    }),
  check,
);

/** The host's connection, whose writes, and its `reads` too, meet the SQLite fault the law sets. Naming the file never does. */
const faulty = (database: Database, { reads = false } = {}) => {
  const fault = { errcode: 0, met: 0 };
  const meet = () => {
    if (fault.errcode === 0) return;
    fault.met++;
    throw Object.assign(new Error(), { errcode: fault.errcode, errstr: "planned" });
  };
  const connection: Database = {
    run: (sql, parameters) => {
      if (reads && sql !== "PRAGMA database_list") meet();
      return database.run(sql, parameters);
    },
    transaction: (body) => {
      meet();
      return database.transaction(body);
    },
  };
  return { fault, connection };
};
const ticks = Effect.andThen(tick, Effect.andThen(tick, tick));
/** What the host says of a held file. A memory database has no name to say. */
const HELD =
  "The build host waits: another process holds its file . It goes on by itself once the file is free.";

// Plants: claim in the forked run; drop a result whose save failed; say every try; try again only a busy file.
it.effect.prop(
  "W1 a file that takes reads and no writes is waited for by one claimer, and each job runs once and keeps its result",
  // SQLite's numbers for busy, locked, I/O, disk full, cannot open, protocol, and busy while it recovers.
  { ...draw, errcode: pick([5, 6, 10, 13, 14, 15, 261]) },
  (input) =>
    Effect.gen(function* () {
      const { build, commit, jobs, db, host, saved, code } = yield* scene(input);
      const gate = yield* Deferred.make<void>();
      // Only the last job waits, so its result is the build's ending.
      const last = jobs.at(-1);
      const machine = platform({
        job: (name) => ({
          status: Effect.as(name === last ? Deferred.await(gate) : Effect.void, exited(code(name))),
        }),
      });
      const { fault, connection } = faulty(db);
      const said: Array<string> = [];
      const server = yield* machine
        .serve(connection, jobs)
        .pipe(
          Effect.provide(Logger.layer([Logger.make(({ message }) => said.push(String(message)))])),
        );
      yield* tick;

      fault.errcode = input.errcode;
      yield* host.start(build, commit, jobs);
      yield* ticks;
      expect(machine.calls).toEqual([]);
      expect(fault.met, "one try for each look").toBeLessThanOrEqual(4);
      fault.errcode = 0;
      yield* ticks;
      expect(machine.calls.map((call) => call.job)).toEqual(jobs);

      fault.errcode = input.errcode;
      yield* Deferred.succeed(gate, undefined);
      yield* ticks;
      expect(Object.keys((yield* saved()).outcomes)).toEqual(jobs.slice(0, -1));
      expect(server.pollUnsafe(), "the host goes on").toBeUndefined();
      const freed = yield* DateTime.now;
      fault.errcode = 0;
      yield* ticks;

      expect((yield* saved()).outcomes).toEqual(
        Object.fromEntries(jobs.map((job) => [job, exited(code(job))])),
      );
      const { state } = yield* saved();
      expect(state._tag).toBe("HostEnded");
      expect(yield* host.list(freed), "listed by when it was saved").toEqual([state]);
      expect(machine.calls.map((call) => call.job)).toEqual(jobs);
      // A held file (busy) is said as that.
      const line = [5, 261].includes(input.errcode)
        ? HELD
        : "The build host hit an error and will try again: planned.";
      expect(said).toEqual([line, line]);
    }),
  check,
);

// Plants: forget only when nothing was waiting before; say every try; never forget; count a step that ended while it waited for good.
it.effect.prop(
  "W3 each hold of the file is said once, whichever steps begin to wait, go on or end in it, and each job runs once and keeps its result",
  {
    ...draw,
    // How many checkouts fail first. The wait for the next one can run out during a hold, and then ends a read that waits.
    refused: between(0, 3),
    // In ticks, 10 to a poll of the host, and 30 to its wait for the next checkout. A file free for less than a poll may still be the same hold to it.
    holds: Arbitrary.array(
      Arbitrary.all({
        gap: pick([10, 10, 11, 13, 19]),
        length: between(10, 30),
        steps: Arbitrary.array(
          Arbitrary.all({
            does: pick(["start", "start", "end", "cancel"]),
            of: between(0, 4),
            at: between(0, 29),
          }),
          { minLength: 3, maxLength: 8 },
        ),
      }),
      { minLength: 2, maxLength: 4 },
    ),
  },
  ({ holds, ...input }) =>
    Effect.gen(function* () {
      const { commit, jobs, db, host, read, saved, code } = yield* scene(input);
      // A build for each job, so that many steps wait side by side.
      const builds = yield* Effect.forEach(jobs, (job, n) =>
        Effect.map(Deferred.make<void>(), (gate) => ({
          id: asBuildId(buildText(`${input.id}.${n}`)),
          job,
          gate,
          canceled: false,
        })),
      );
      let { refused } = input;
      const machine = platform({
        job: (name) => {
          const build = builds.find(({ job }) => job === name);
          return build && { status: Effect.as(Deferred.await(build.gate), exited(code(name))) };
        },
        checkout: (asked) => (refused-- > 0 ? undefined : asked),
        host: { poll: Duration.times(poll, 10) },
      });
      const { fault, connection } = faulty(db, { reads: true });
      const said: Array<string> = [];
      const server = yield* machine
        .serve(connection, jobs)
        .pipe(
          Effect.provide(Logger.layer([Logger.make(({ message }) => said.push(String(message)))])),
        );
      yield* tick;

      for (const [n, { gap, length, steps }] of holds.entries()) {
        for (let now = 0; now < gap + length; now++) {
          if (now === gap) fault.errcode = 5;
          for (const { does, of } of steps.filter(({ at }) => at === now)) {
            const build = Arr.getUnsafe(builds, of % builds.length);
            if (does === "start") yield* host.start(build.id, commit, [build.job]);
            else if (does === "end") yield* Deferred.succeed(build.gate, undefined);
            else {
              const { state } = Option.getOrUndefined(yield* read(build.id)) ?? {};
              if (state?._tag !== "HostRunning") continue;
              yield* host.cancel(state);
              build.canceled = true;
            }
          }
          yield* tick;
        }
        expect(said, "one line for each hold so far").toEqual(Arr.makeBy(n + 1, () => HELD));
        fault.errcode = 0;
      }

      for (const { id, job, gate } of builds) {
        yield* host.start(id, commit, [job]);
        yield* Deferred.succeed(gate, undefined);
      }
      yield* TestClock.adjust("5 minutes");
      expect(server.pollUnsafe(), "the host goes on").toBeUndefined();
      expect(said, "nothing more once the file is free").toHaveLength(holds.length);
      for (const { id, job, canceled } of builds) {
        const runs = machine.calls.filter((call) => call.job === job).length;
        const { state, outcomes } = yield* saved(id);
        // An exit wins until the host acts on the cancel (L3), and a build canceled before its job began has none.
        if (!canceled) expect(state._tag).toBe("HostEnded");
        else expect(["HostEnded", "HostCanceled"]).toContain(state._tag);
        if (state._tag === "HostEnded") expect(runs).toBe(1);
        else expect(runs).toBeLessThanOrEqual(1);
        expect(outcomes, "the result").toEqual(runs === 0 ? {} : { [job]: exited(code(job)) });
      }
    }),
  check,
);

// Plants: try every failure again; take a file of another kind for one not yet free.
it.effect.prop(
  "W2 a fault that does not pass ends the host: a file of another kind, and SQLite's other errors",
  // Error, read-only, corrupt, constraint and not a database.
  { ...draw, errcode: pick([1, 8, 11, 19, 26]) },
  (input) =>
    Effect.gen(function* () {
      const { jobs, db } = yield* scene(input);
      const machine = platform({ job: () => undefined });
      const { fault, connection } = faulty(db);
      fault.errcode = input.errcode;
      const refused = yield* machine.serve(connection, jobs);
      yield* tick;
      expect(yield* rejected(Fiber.join(refused))).toBe("HostError");

      const other = yield* connect(":memory:");
      other.run("CREATE TABLE notes(text TEXT)", []);
      const foreign = yield* machine.serve(other, jobs);
      yield* tick;
      expect(yield* rejected(Fiber.join(foreign))).toBe("HostError");
    }),
  check,
);
