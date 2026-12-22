import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, it } from "@effect/vitest";
import { Build, BuildHost } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import { Local as Trial } from "@kalfa/ci/test";
import { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import { defaults } from "@kalfa/ledger";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { SendDoor } from "@kalfa/os";
import type { ProjectHost } from "@kalfa/os/node";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Logger,
  Option,
  Predicate,
  Queue,
  Schema,
  Stream,
} from "effect";
import { Digest } from "effect/crypto";
import { ChildProcess } from "effect/process";
import { TestClock } from "effect/testing";

const load = createRequire(import.meta.url);
const { database, jobs, prepare, start }: typeof import("./CI.test-support.ts") =
  load("./CI.test-support.ts");
const { buildProgram }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
const { buildPacks }: typeof import("./Packs.ts") = load("./Packs.ts");
let pack: Effect.Success<ReturnType<typeof buildPacks>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    buildPacks("es2022").pipe(
      Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
    ),
  );
});

it.live(
  "L7 scenario: lose a real dispatch reply, restart without a prompt, replay and request c1 again",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      const repo = root + "/repo";
      mkdirSync(repo);
      const git = (...args: string[]) =>
        execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
      git("init", "--quiet");
      const commit = (value: string) => {
        writeFileSync(repo + "/file", value);
        git("add", "file");
        git(
          "-c",
          "user.name=test",
          "-c",
          "user.email=test@example.invalid",
          "commit",
          "--quiet",
          "-m",
          value,
        );
        return git("rev-parse", "HEAD");
      };
      const c1 = commit("first");
      const child = (mode: string) =>
        ChildProcess.make(
          process.execPath,
          [import.meta.dirname + "/CI.process.test-support.ts", mode, root, c1],
          { stdin: "ignore", stdout: "inherit", stderr: "inherit" },
        );
      const read = (name: string) => readFileSync(root + "/" + name, "utf8");
      const installed = yield* prepare(root + "/project.db", pack, true, Duration.millis(25));
      // Persist the actual native wrapper. Its relative import points back to
      // the same reviewed checkout, so Node shares the provider identities.
      const entry = load.resolve("@kalfa/fabrika/ci");
      const artifact = yield* buildProgram({ entry, target: "es2022" }).pipe(
        Effect.provide(Digest.layerWebCrypto),
      );
      expect(artifact.version).toBe(installed.version);
      writeFileSync(root + "/ci.mjs", artifact.source);
      symlinkSync(entry, root + "/ci.fab.ts");
      writeFileSync(root + "/version", installed.version);
      const host = yield* child("host");
      expect(yield* (yield* child("lost")).exitCode).toBe(71);
      expect(read("probe")).toBe("prompt\nturn\n");
      expect(existsSync(root + "/turns")).toBe(false);
      expect(commit("next")).not.toBe(c1);
      writeFileSync(root + "/release", "");
      const client = Local.layer({
        database: fromNodeSqlite(yield* database(root + "/host.db")),
        poll: Duration.millis(25),
      }).pipe(Layer.provide(Layer.mock(Repository, {})));
      const build = Build.BuildId.make(read("held"));
      const first = Local.Builds.use(({ read }) => Effect.map(read(build), Option.getOrThrow)).pipe(
        Effect.provide(client),
      );
      while (BuildHost.HostBuild.guards.HostRunning((yield* first).state)) {
        expect(yield* host.isRunning).toBe(true);
        yield* Effect.sleep("25 millis");
      }
      expect(yield* first).toMatchObject({
        actual: c1,
        state: { _tag: "HostEnded", jobs: { lint: "passed", tests: "passed" } },
      });
      const proof = Schema.fromJsonString(
        Schema.Struct({
          mode: Schema.String,
          commit: Schema.String,
          builds: Schema.Int,
          events: Schema.Int,
          turns: Schema.Int,
          requests: Schema.Array(
            Schema.Struct({ input: Schema.String, request: Schema.String, build: Schema.String }),
          ),
        }),
      );
      for (const mode of ["recover", "replay", "fresh"]) {
        expect(yield* (yield* child(mode)).exitCode).toBe(0);
        const observed = Schema.decodeUnknownSync(proof)(read(mode));
        const n = mode === "fresh" ? 2 : 1;
        expect(observed).toMatchObject({
          mode,
          commit: c1,
          builds: n,
          events: n === 1 ? 1 : 3,
          turns: 0,
        });
        expect(observed.requests[0]).toMatchObject({ build });
        expect(observed.requests.map((row) => row.build)).toEqual(
          read("starts").trim().split("\n"),
        );
        expect(read("jobs")).toBe(
          jobs
            .map((job) => job + " " + c1 + "\n")
            .join("")
            .repeat(n),
        );
        expect(existsSync(root + "/turns")).toBe(false);
      }
      writeFileSync(root + "/stop", "");
      expect(yield* host.exitCode).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

const scene = Effect.fnUntraced(function* (
  commit: CommitId,
  poll = Trial.poll,
  others: readonly CommitId[] = [],
  why?: number,
) {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const file = dir + "/project.db";
  const installation = yield* prepare(file, pack, true, poll, false, why);
  const db = fromNodeSqlite(yield* database(":memory:"));
  const as = (account?: string) =>
    Trial.client(
      db,
      new Set([commit, ...others]),
      undefined,
      account ? { poll, account } : { poll },
    );
  const host = as();
  const starts: Build.BuildId[] = [];
  const accepted = yield* Queue.unbounded<Build.BuildId>();
  const open = Effect.fnUntraced(function* (
    different = false,
    optional = false,
    hold = false,
    wrap?: (host: ProjectHost) => ProjectHost,
  ) {
    const install = optional ? yield* prepare(file, pack, false, poll, true) : installation;
    const ctx = yield* Layer.build(host);
    const local = Context.get(ctx, BuildHost.BuildHost);
    const builds = Context.get(ctx, Local.Builds);
    const app = yield* install.open(different, hold, wrap).pipe(
      Effect.provideContext(
        ctx.pipe(
          Context.add(BuildHost.BuildHost, {
            ...local,
            start: (id, head, jobs) => {
              starts.push(id);
              return local.start(id, head, jobs).pipe(Effect.tap(() => Queue.offer(accepted, id)));
            },
          }),
        ),
      ),
    );
    const begin = (alias = "after") =>
      start(app, alias).pipe(Effect.provideService(SendDoor, installation.door));
    return { ...app, local, builds, begin };
  });
  return { db, starts, nextStart: Queue.take(accepted), ...installation, openProject: open, as };
});
const tick = TestClock.adjust("2 seconds");
const depth = { arbitrary: { runs: runsFor({ fast: 3, full: 4 }) } };
const inputs = {
  commit: CommitId,
  code: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
};
const ResultRow = Schema.Struct({
  request: Build.RequestId,
  token: Schema.String,
  input: Program.DeliveryId,
});
const result = Schema.decodeUnknownSync(ResultRow);

it.effect.prop(
  "L2 preserve checked deliveries and reject copied answers while another check waits",
  inputs,
  ({ commit, code }) =>
    Effect.gen(function* () {
      const f = yield* scene(commit);
      const app = yield* f.openProject();
      const a = yield* app.begin();
      const b = yield* app.begin("second");
      const run = <A, E>(call: Effect.Effect<A, E, SendDoor>) =>
        call.pipe(Effect.provideService(SendDoor, f.door));
      const submit = (to: typeof a.to, id: string, message: Schema.Json) =>
        run(app.runner.submit(to, Program.DeliveryId.make(id), message));
      expect(app.runner).not.toHaveProperty("ledger");
      expect(app.runner).not.toHaveProperty("bind");
      expect((yield* a.send("observe", commit, "none"))._tag).toBe("accepted");
      expect((yield* app.published(a.target, 1))[0]?.event).toMatchObject({
        name: "unchecked",
        data: { commit },
      });
      expect(f.starts).toEqual([]);
      const message = { _tag: "check", data: { commit } };
      const id = String(code).padEnd(255, "a");
      const receipt = yield* submit(a.to, id, message);
      expect(receipt._tag).toBe("accepted");
      expect(yield* submit(a.to, id, message)).toEqual(receipt);
      expect(
        (yield* Effect.flip(submit(a.to, id, { ...message, data: { commit: "b" + commit } })))
          .reason,
      ).toBe("conflict");
      const next = yield* a.send("check", commit, "next");
      if (next._tag !== "accepted") return yield* Effect.die("second check refused");
      expect((yield* submit(b.to, next.entry, message))._tag).toBe("accepted");
      const checks = (yield* app.inputsAt(4)).slice(1).map((row) => result(row.body));
      expect(new Set(checks.map((r) => r.request)).size).toBe(3);
      expect(checks.filter((row) => row.input === next.entry)).toHaveLength(2);
      const token = checks[0]!.token;
      for (const [index, to] of [a.to, b.to, a.to, a.to].entries()) {
        const answer = {
          _tag: "@checked",
          data: {
            _tag: "tool_answer",
            token: {
              tool: index === 2 ? "ci.observe" : "ci.check",
              id: index === 3 ? crypto.randomUUID() : token,
            },
            result: { _tag: "success", value: { _tag: "passed", commit } },
          },
        };
        expect((yield* submit(to, "copy" + index, answer))._tag).toBe("refused");
      }
      expect((yield* submit({ ...a.to, id: b.to.id }, "stale", message))._tag).toBe("refused");
      for (let i = 0; i < 3; i++) yield* f.nextStart;
      expect(f.starts).toHaveLength(3);
      expect(yield* app.events(a.target)).toHaveLength(1);
      const machine = Trial.platform({ job: () => ({ status: Effect.succeed(Trial.exited(0)) }) });
      yield* machine.serve(f.db, jobs);
      expect(yield* app.published(a.target, 3)).toHaveLength(3);
      expect(yield* app.published(b.target, 1)).toHaveLength(1);
      expect(yield* submit(a.to, id, message)).toEqual(receipt);
      const outcomes = (yield* app.results).slice(1);
      expect(outcomes).toHaveLength(3);
      for (const row of outcomes)
        expect(row.body).toMatchObject({
          actual: commit,
          version: f.version,
          senders: [f.caller],
          outcome: { _tag: "passed", commit },
        });
      expect(machine.calls).toHaveLength(6);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  depth,
);

it.effect.prop(
  "L2 a saved result survives interruption before publication and two empty wakes",
  inputs,
  ({ commit }) =>
    Effect.gen(function* () {
      const f = yield* scene(commit);
      const machine = Trial.platform({ job: () => ({ status: Effect.succeed(Trial.exited(0)) }) });
      const { target, send, receipt } = yield* Effect.scoped(
        Effect.gen(function* () {
          const app = yield* f.openProject(false, false, true);
          const after = yield* app.begin();
          const receipt = yield* after.send("check", commit, "saved");
          if (receipt._tag !== "accepted") return yield* Effect.die(receipt);
          yield* f.nextStart;
          yield* machine.serve(f.db, jobs);
          expect(yield* app.resultsAt(1)).toHaveLength(1);
          expect(yield* app.events(after.target)).toEqual([]);
          const rows = yield* app.runner.find().pipe(Effect.provideService(SendDoor, f.door));
          const send = rows.find((row) => row.send.local === receipt.entry)!.send;
          return { target: after.target, send, receipt };
        }),
      );
      for (const different of [true, false])
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.openProject(different);
            const events = yield* app.published(target, 1);
            expect(events).toHaveLength(1);
            expect(events[0]?.event).toMatchObject({ name: "passed", data: { commit } });
            expect(events[0]?.metadata.identity).toMatchObject({ senders: [f.caller] });
            expect(yield* app.results).toHaveLength(1);
            if (!different)
              expect(
                yield* app.runner.lookup(send).pipe(Effect.provideService(SendDoor, f.door)),
              ).toEqual(receipt);
          }),
        );
      expect(f.starts).toHaveLength(1);
      expect(machine.calls).toHaveLength(2);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  depth,
);

for (const damage of ["drop", "missing", "verified", "exit", "invalid", "id", "order", "commit"])
  it.effect.prop(
    "L5 damaged evidence stays pending through reopen while independent checks complete (" +
      damage +
      ")",
    inputs,
    ({ commit, code }) =>
      Effect.gen(function* () {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const f = yield* scene(commit);
            const { db } = f;
            const reached = yield* Deferred.make<void>();
            const machine = Trial.platform({
              job: (name) => ({
                status:
                  damage === "verified" || name === jobs[1]
                    ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never))
                    : Effect.succeed(Trial.exited(code)),
              }),
            });
            const { target, build, queued } = yield* Effect.scoped(
              Effect.gen(function* () {
                const app = yield* f.openProject();
                const a = yield* app.begin();
                expect((yield* a.send("check", commit, "first"))._tag).toBe("accepted");
                yield* f.nextStart;
                const build = f.starts[0]!;
                expect(Option.isSome(yield* app.builds.read(build))).toBe(true);
                if (damage === "verified" || damage === "exit") {
                  yield* Effect.scoped(
                    machine.serve(db, jobs).pipe(Effect.andThen(Deferred.await(reached))),
                  );
                  expect(machine.calls).toHaveLength(damage === "verified" ? 1 : 2);
                }
                const queued = yield* app.begin("queued");
                expect((yield* queued.send("check", commit, "queued"))._tag).toBe("accepted");
                yield* f.nextStart;
                return { target: a.target, build, queued: queued.target };
              }),
            );
            if (damage === "drop") {
              db.run("DROP TABLE builds", []);
              expect((yield* Effect.flip(f.openProject()))._tag).toBe("HostError");
              expect(db.run("SELECT name FROM sqlite_schema WHERE name='builds'", [])).toEqual([]);
              return;
            }
            if (damage === "missing") db.run("DELETE FROM builds WHERE id=?", [build]);
            else if (damage === "invalid")
              db.run("UPDATE builds SET evidence='{' WHERE id=?", [build]);
            else if (damage === "id")
              db.run("UPDATE builds SET id='invalid id' WHERE id=?", [build]);
            else if (damage === "order")
              db.run(
                "UPDATE builds SET evidence=json_set(evidence,'$.request.jobs',json(?)),claimed=1 WHERE id=?",
                [JSON.stringify(jobs.toReversed()), build],
              );
            else if (damage === "commit")
              db.run(
                "UPDATE builds SET evidence=json_set(evidence,'$.request.commit',?),claimed=1 WHERE id=?",
                [(commit[0] === "a" ? "b" : "a") + commit.slice(1), build],
              );
            else db.run("UPDATE builds SET claimed=0 WHERE id=?", [build]);
            const next = yield* f.openProject(false, true);
            const b = yield* next.begin("other");
            expect((yield* b.send("check", commit, "healthy"))._tag).toBe("accepted");
            yield* f.nextStart;
            const clean = Trial.platform({
              job: (name) => ({
                status: Effect.succeed(Trial.exited(name === jobs[0] ? 0 : code)),
              }),
            });
            yield* clean.serve(db, jobs);
            // Keep the workers on the same live clock as the native receipt
            // digest. Observe the recipient journals only as they advance.
            expect((yield* next.published(b.target, 1))[0]?.event).toMatchObject({
              name: "passed",
            });
            expect((yield* next.published(queued, 1))[0]?.event).toMatchObject({
              name: "failed",
              data: { why: "tests exit " + code },
            });
            expect(yield* next.results).toHaveLength(2);
            expect((yield* b.send("check", commit, "later"))._tag).toBe("accepted");
            yield* f.nextStart;
            expect(yield* next.published(b.target, 2)).toHaveLength(2);
            expect(yield* next.events(target)).toEqual([]);
            expect(yield* next.results).toHaveLength(3);
            const receipts = yield* next.runner
              .find()
              .pipe(Effect.provideService(SendDoor, f.door));
            const answers = receipts.filter(
              (row) => row.send.issuer === row.to.id && row.decision._tag === "accepted",
            );
            expect(answers.filter((row) => row.to.id === b.target.id)).toHaveLength(2);
            expect(answers.filter((row) => row.to.id === queued.id)).toHaveLength(1);
            expect(answers.filter((row) => row.to.id === target.id)).toEqual([]);
            expect(clean.calls).toHaveLength(6);
            expect(f.starts.filter((id) => id === build)).toHaveLength(1);
          }),
        );
      }).pipe(Effect.provide(NodeServices.layer), TestClock.withLive),
    depth,
  );

for (const mode of ["before", "stop", "prefix", "pass", "fail", "signal"])
  it.effect.prop(
    "L6 only confirmed cancellation wins over a recorded exit and observe never starts work (" +
      mode +
      ")",
    inputs,
    ({ commit, code }) =>
      Effect.gen(function* () {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const f = yield* scene(commit);
            const app = yield* f.openProject();
            const a = yield* app.begin();
            const gate = yield* Deferred.make<void>();
            const killed = yield* Deferred.make<void>();
            const machine = Trial.platform({
              job: (name) =>
                name === jobs[0] && mode !== "stop"
                  ? { status: Effect.succeed(Trial.exited(0)) }
                  : {
                      status: Effect.as(
                        Deferred.await(gate),
                        mode === "signal" ? Trial.signal : Trial.exited(mode === "fail" ? code : 0),
                      ),
                      kill: () => Effect.asVoid(Deferred.succeed(killed, undefined)),
                    },
            });
            expect((yield* a.send("check", commit, "first"))._tag).toBe("accepted");
            yield* f.nextStart;
            yield* tick;
            const saved = app.builds.read(f.starts[0]!).pipe(Effect.map(Option.getOrThrow));
            const cancel = app.local.cancel((yield* saved).state);
            expect((yield* a.send("observe", commit, "watch"))._tag).toBe("accepted");
            yield* app.inputsAt(2);
            yield* tick;
            expect(yield* app.events(a.target)).toEqual([]);
            if (mode === "before") yield* cancel;
            yield* machine.serve(f.db, jobs);
            yield* tick;
            if (mode !== "before") yield* cancel;
            if (mode === "prefix" || mode === "stop") yield* tick;
            expect(yield* Deferred.isDone(killed)).toBe(mode === "prefix" || mode === "stop");
            yield* Deferred.succeed(gate, undefined);
            yield* tick;
            expect(f.starts).toHaveLength(1);
            if (mode === "signal") {
              expect(yield* app.events(a.target)).toEqual([]);
              return;
            }
            const events = yield* app.published(a.target, 2);
            expect(events).toHaveLength(2);
            const expected =
              mode === "fail"
                ? { name: "failed", data: { why: "tests exit " + code } }
                : mode === "pass"
                  ? { name: "passed", data: { commit } }
                  : { name: "canceled", data: { account: null } };
            for (const row of events) {
              expect(row.event).toMatchObject(expected);
              expect(row.metadata.identity).toMatchObject({ senders: [f.caller] });
            }
            if (mode === "prefix")
              expect((yield* saved).outcomes[jobs[0]]).toEqual(Trial.exited(0));
            if (mode === "before") expect((yield* saved).actual).toBeUndefined();
          }),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
    depth,
  );

/** Counts the looks of one operation: each look at an input binds it again. */
const looks = (operation: string) => {
  const seen = new Map<string, Deferred.Deferred<void>[]>();
  const second = (id: string) => {
    const both = seen.get(id) ?? [Deferred.makeUnsafe<void>(), Deferred.makeUnsafe<void>()];
    seen.set(id, both);
    return both;
  };
  const wrap = (host: ProjectHost): ProjectHost => ({
    ...host,
    bind: (name, version, id, message) =>
      Effect.gen(function* () {
        if (Predicate.isTagged(message, operation))
          for (const look of second(id)) if (yield* Deferred.succeed(look, undefined)) break;
        return yield* host.bind(name, version, id, message);
      }),
  });
  // The first look is over once the second begins.
  return { wrap, once: (id: string) => Deferred.await(second(id)[1]!) };
};
const quick = Duration.millis(25);

for (const point of ["unsaved", "saved", "saved, restart", "asked", "asked, restart", "older list"])
  it.effect.prop(
    "O4 an observe never says unchecked while an accepted check is on its way to a build (" +
      point +
      ")",
    inputs,
    ({ commit, code }) =>
      Effect.gen(function* () {
        const other = CommitId.make((commit[0] === "1" ? "2" : "1") + commit.slice(1));
        const f = yield* scene(commit, quick, [other]);
        const stage = point.split(",")[0];
        const restart = point.endsWith("restart") || stage === "older list";
        const held = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const watch = looks("observe");
        // Hold one append of the check: its saved choice, its request on CI's record, or none.
        const wrap = (host: ProjectHost): ProjectHost =>
          watch.wrap({
            ...host,
            ledger: {
              ...host.ledger,
              append: (stream, id, entry, options) => {
                const stop =
                  stage === "unsaved"
                    ? stream.startsWith("ci-inputs/") &&
                      Schema.is(Schema.Struct({ operation: Schema.Literal("check") }))(entry.body)
                    : stage !== "asked" && entry.type === "Requested";
                return stop
                  ? Deferred.succeed(held, undefined).pipe(
                      Effect.andThen(Deferred.await(release)),
                      Effect.andThen(host.ledger.append(stream, id, entry, options)),
                    )
                  : host.ledger.append(stream, id, entry, options);
              },
            },
          });
        const begin = Effect.fnUntraced(function* (
          app: Effect.Success<ReturnType<typeof f.openProject>>,
        ) {
          const target = yield* app.begin();
          expect((yield* target.send("check", commit, "check"))._tag).toBe("accepted");
          if (stage === "asked") yield* f.nextStart;
          else yield* Deferred.await(held);
          return target;
        });
        // A closed project leaves the check where it was held.
        if (restart)
          yield* Effect.scoped(
            f.openProject(false, false, false, wrap).pipe(Effect.flatMap(begin)),
          );
        const app = yield* f.openProject(false, stage === "older list", false, wrap);
        const early = restart ? undefined : yield* begin(app);
        const watcher = yield* app.begin("watcher");
        const sent = yield* watcher.send("observe", commit, "observe");
        if (sent._tag !== "accepted") return yield* Effect.die(sent);
        if (stage === "older list") {
          expect((yield* app.published(watcher.target, 1))[0]?.event).toMatchObject({
            name: "unchecked",
            data: { commit },
          });
          expect(f.starts).toEqual([]);
          return;
        }
        // It has looked once: it looks again, or it chose a build to follow, or it spoke.
        yield* Effect.raceAllFirst([
          watch.once(sent.entry),
          app.inputsAt(stage === "unsaved" ? 1 : 2),
          app.published(watcher.target, 1),
        ]);
        expect(yield* app.events(watcher.target)).toEqual([]);
        // The held check says nothing of another commit, so its first look answers.
        const bystander = yield* app.begin("bystander");
        const apart = yield* bystander.send("observe", other, "apart");
        if (apart._tag !== "accepted") return yield* Effect.die(apart);
        yield* Effect.raceFirst(app.published(bystander.target, 1), watch.once(apart.entry));
        expect((yield* app.events(bystander.target))[0]?.event).toMatchObject({
          name: "unchecked",
          data: { commit: other },
        });
        yield* Deferred.succeed(release, undefined);
        if (stage !== "asked") yield* f.nextStart;
        const machine = Trial.platform({
          host: { poll: quick },
          job: (name) => ({ status: Effect.succeed(Trial.exited(name === jobs[0] ? 0 : code)) }),
        });
        yield* machine.serve(f.db, jobs);
        const events = [...(yield* app.published(watcher.target, 1))];
        if (early) events.push(...(yield* app.published(early.target, 1)));
        for (const row of events) {
          expect(row.event).toMatchObject({ name: "failed", data: { why: "tests exit " + code } });
          expect(row.metadata.identity).toMatchObject({ senders: [f.caller] });
        }
        yield* app.resultsAt(3);
        expect(new Set(f.starts).size).toBe(1);
        expect(machine.calls).toHaveLength(2);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    depth,
  );

for (const [bound, why, printed, least] of [
  ["its setting", 300, 5_000, 296],
  ["the Ledger's room", 10_000_000, 2_500_000, 600_000],
] as const)
  it.effect.prop(
    "O5 the room gets the end of a failed job's log, bounded by " + bound,
    inputs,
    ({ commit, code }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick, [], why);
        const watch = looks("check");
        const app = yield* f.openProject(false, false, false, watch.wrap);
        const a = yield* app.begin();
        const log = "start\n" + '"x'.repeat(printed / 2);
        const machine = Trial.platform({
          host: { poll: quick, logBytes: 2 * printed },
          job: (name) => ({
            status: Effect.succeed(Trial.exited(name === jobs[0] ? 0 : code)),
            stdout: Stream.make(Buffer.from(name === jobs[0] ? "a passed job" : log)),
          }),
        });
        yield* machine.serve(f.db, jobs);
        const sent = yield* a.send("check", commit, "check");
        if (sent._tag !== "accepted") return yield* Effect.die(sent);
        yield* Effect.raceFirst(app.published(a.target, 1), watch.once(sent.entry));
        const [row] = yield* app.events(a.target);
        const { data } = Schema.decodeUnknownSync(
          Schema.Struct({ data: Schema.Struct({ why: Schema.String }) }),
        )(row?.event);
        const text = data.why;
        const head = "tests exit " + code + "\n\ntests:\n";
        expect(text.startsWith(head)).toBe(true);
        expect(log.endsWith(text.slice(head.length))).toBe(true);
        const bytes = Buffer.byteLength(JSON.stringify(text));
        expect(bytes).toBeLessThanOrEqual(Math.min(why, defaults.limits.bytes));
        expect(bytes).toBeGreaterThanOrEqual(least);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    depth,
  );

it.effect.prop(
  "O2 each change of what a waiting answer lacks writes one line of its own",
  inputs,
  ({ commit }) => {
    const states: unknown[] = [];
    const Line = Schema.Struct({ build: Build.BuildId, state: Schema.Unknown });
    const logger = Logger.make(({ message }) => {
      for (const part of Array.isArray(message) ? message : [message])
        if (Schema.is(Line)(part)) states.push(part.state);
    });
    return Effect.gen(function* () {
      const f = yield* scene(commit, quick);
      const app = yield* f.openProject();
      const a = yield* app.begin();
      expect((yield* a.send("check", commit, "check"))._tag).toBe("accepted");
      const build = yield* f.nextStart;
      const saved = Schema.decodeUnknownSync(Schema.Struct({ evidence: Schema.String }))(
        f.db.run("SELECT evidence FROM builds WHERE id=?", [build])[0],
      );
      const evidence = (raw: string) =>
        f.db.run("UPDATE builds SET evidence=? WHERE id=?", [raw, build]);
      const pending = { _tag: "Pending" };
      const damaged = { _tag: "Unreadable", reason: "damaged" };
      const missing = { _tag: "Missing", jobs };
      const expected: unknown[] = [];
      for (const [state, change] of [
        [pending, () => {}],
        [damaged, () => evidence("{")],
        [pending, () => evidence(saved.evidence)],
        [
          missing,
          () => {
            f.db.run("DELETE FROM builds WHERE id=?", [build]);
            f.db.run("DELETE FROM changes WHERE id=?", [build]);
          },
        ],
      ] as const) {
        change();
        expected.push(state);
        yield* Effect.sleep(quick).pipe(
          Effect.repeat({ until: () => states.length >= expected.length }),
          Effect.timeoutOption("10 seconds"),
        );
        // More looks at the same state add nothing.
        yield* Effect.sleep(Duration.times(quick, 8));
        expect(states).toEqual(expected);
      }
      expect(yield* app.events(a.target)).toEqual([]);
    }).pipe(
      Effect.scoped,
      Effect.provide([NodeServices.layer, Logger.layer([logger])]),
      TestClock.withLive,
    );
  },
  depth,
);

for (const mode of ["before", "during", "final"])
  it.effect.prop(
    "O7 a canceled answer names the first account the host confirms, or null, and never the asker (" +
      mode +
      ")",
    {
      commit: CommitId,
      first: Schema.Literals(["none", "noor", "unknown"]),
      second: Schema.Literals(["none", "noor", "unknown"]),
    },
    ({ commit, first, second }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const app = yield* f.openProject();
        const a = yield* app.begin();
        const gate = yield* Deferred.make<void>();
        const killed = yield* Deferred.make<void>();
        const reached = yield* Deferred.make<void>();
        const machine = Trial.platform({
          host: { poll: quick },
          job: (name) =>
            name === jobs[0]
              ? { status: Effect.succeed(Trial.exited(0)) }
              : {
                  status: Deferred.succeed(reached, undefined).pipe(
                    Effect.andThen(Deferred.await(gate)),
                    Effect.as(mode === "final" ? Trial.exited(0) : Trial.signal),
                  ),
                  kill: () => Effect.asVoid(Deferred.succeed(killed, undefined)),
                },
        });
        expect((yield* a.send("check", commit, "check"))._tag).toBe("accepted");
        yield* f.nextStart;
        const { state } = Option.getOrThrow(yield* app.builds.read(f.starts[0]!));
        const cancel = Effect.forEach([first, second], (name) =>
          Layer.build(f.as(name === "none" ? undefined : name)).pipe(
            Effect.flatMap((context) => Context.get(context, BuildHost.BuildHost).cancel(state)),
          ),
        );
        if (mode === "before") yield* cancel;
        yield* machine.serve(f.db, jobs);
        if (mode !== "before") yield* Deferred.await(reached);
        // The exit and the ask are both there when the host next looks, and the exit wins.
        if (mode === "final") yield* Effect.andThen(Deferred.succeed(gate, undefined), cancel);
        if (mode === "during") {
          yield* cancel;
          yield* Deferred.await(killed);
          expect(yield* app.events(a.target)).toEqual([]);
          yield* Deferred.succeed(gate, undefined);
        }
        yield* app.published(a.target, 1);
        expect((yield* a.send("observe", commit, "observe"))._tag).toBe("accepted");
        for (const row of yield* app.published(a.target, 2)) {
          expect(row.event).toMatchObject(
            mode === "final"
              ? { name: "passed", data: { commit } }
              : { name: "canceled", data: { account: first === "none" ? null : first } },
          );
          expect(row.metadata.identity).toMatchObject({ senders: [f.caller] });
        }
        expect(f.starts).toHaveLength(1);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    depth,
  );

it.effect.prop(
  "O9 a hidden required job proves neither a pass nor absence, and no observe starts a build",
  {
    commits: Schema.Tuple([CommitId, CommitId, CommitId]).check(
      Schema.makeFilter((commits: readonly string[]) => new Set(commits).size === 3),
    ),
    hidden: Schema.Literals([0, 1]),
    paths: Schema.Literals(["state.jobs", "outcomes", "both"]),
  },
  ({ commits: [c1, c2, c3], hidden, paths }) =>
    Effect.gen(function* () {
      const f = yield* scene(c1, quick, [c2, c3]);
      const watch = looks("observe");
      const app = yield* f.openProject(false, false, false, watch.wrap);
      const a = yield* app.begin();
      const machine = Trial.platform({
        host: { poll: quick },
        job: () => ({ status: Effect.succeed(Trial.exited(0)) }),
      });
      yield* machine.serve(f.db, jobs);
      for (const [i, commit] of [c1, c2].entries()) {
        expect((yield* a.send("check", commit, "check" + i))._tag).toBe("accepted");
        yield* app.published(a.target, i + 1);
      }
      expect(f.starts).toHaveLength(2);
      for (const path of paths === "both" ? ["state.jobs", "outcomes"] : [paths])
        f.db.run("UPDATE builds SET evidence=json_remove(evidence,?) WHERE id=?", [
          "$." + path + '."' + jobs[hidden] + '"',
          f.starts[0]!,
        ]);
      const b = yield* app.begin("hidden");
      const partial = yield* b.send("observe", c1, "observe1");
      if (partial._tag !== "accepted") return yield* Effect.die(partial);
      const c = yield* app.begin("others");
      expect((yield* c.send("observe", c3, "observe3"))._tag).toBe("accepted");
      yield* app.published(c.target, 1);
      expect((yield* c.send("observe", c2, "observe2"))._tag).toBe("accepted");
      const events = yield* app.published(c.target, 2);
      expect(events.map((row) => row.event)).toMatchObject([
        { name: "unchecked", data: { commit: c3 } },
        { name: "passed", data: { commit: c2 } },
      ]);
      for (const row of events)
        expect(row.metadata.identity).toMatchObject({ senders: [f.caller] });
      yield* Effect.raceFirst(watch.once(partial.entry), app.published(b.target, 1));
      expect(yield* app.events(b.target)).toEqual([]);
      expect(yield* app.results).toHaveLength(4);
      expect(f.starts).toHaveLength(2);
      expect(machine.calls).toHaveLength(4);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  depth,
);
