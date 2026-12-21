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
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { SendDoor } from "@kalfa/os";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Context,
  Deferred,
  Duration,
  Effect,
  FileSystem,
  Layer,
  Option,
  Queue,
  Schema,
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

const scene = Effect.fnUntraced(function* (commit: CommitId) {
  const dir = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
  const file = dir + "/project.db";
  const installation = yield* prepare(file, pack, true, Trial.poll);
  const db = fromNodeSqlite(yield* database(":memory:"));
  const host = Trial.client(db, new Set([commit]));
  const starts: Build.BuildId[] = [];
  const accepted = yield* Queue.unbounded<Build.BuildId>();
  const open = Effect.fnUntraced(function* (different = false, optional = false, hold = false) {
    const install = optional ? yield* prepare(file, pack, false, Trial.poll, true) : installation;
    const ctx = yield* Layer.build(host);
    const local = Context.get(ctx, BuildHost.BuildHost);
    const builds = Context.get(ctx, Local.Builds);
    const app = yield* install.open(different, hold).pipe(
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
  return { db, starts, nextStart: Queue.take(accepted), ...installation, openProject: open };
});
const tick = TestClock.adjust("2 seconds");
const until = Effect.fnUntraced(function* <A, E>(
  read: Effect.Effect<readonly A[], E>,
  count: number,
) {
  // Drive the virtual host poll while the native receipt digest runs on
  // the real event loop. Only the observed ledger row completes the wait.
  return yield* TestClock.testClockWith((clock) =>
    clock.withLive(
      Effect.gen(function* () {
        for (;;) {
          const rows = yield* read;
          if (rows.length >= count) return rows;
          yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          yield* clock.adjust("250 millis");
        }
      }).pipe(Effect.timeout("2 seconds")),
    ),
  );
});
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
      expect((yield* until(app.events(a.target), 1))[0]?.event).toMatchObject({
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
      const checks = (yield* until(app.inputs, 4)).slice(1).map((row) => result(row.body));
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
      yield* tick;
      expect(f.starts).toHaveLength(3);
      expect(yield* app.events(a.target)).toHaveLength(1);
      const machine = Trial.platform({ job: () => ({ status: Effect.succeed(Trial.exited(0)) }) });
      yield* machine.serve(f.db, jobs);
      yield* tick;
      expect(yield* until(app.events(a.target), 3)).toHaveLength(3);
      expect(yield* until(app.events(b.target), 1)).toHaveLength(1);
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
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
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
          yield* tick;
          expect(yield* until(app.results, 1)).toHaveLength(1);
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
            const events = yield* until(app.events(target), 1);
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
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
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
            const machine = Trial.platform({
              job: (name) => ({
                status:
                  damage === "verified" || name === jobs[1]
                    ? Effect.never
                    : Effect.succeed(Trial.exited(code)),
              }),
            });
            const { target, build, queued } = yield* Effect.scoped(
              Effect.gen(function* () {
                const app = yield* f.openProject();
                const a = yield* app.begin();
                expect((yield* a.send("check", commit, "first"))._tag).toBe("accepted");
                yield* f.nextStart;
                yield* tick;
                const build = f.starts[0]!;
                expect(Option.isSome(yield* app.builds.read(build))).toBe(true);
                if (damage === "verified" || damage === "exit") {
                  yield* Effect.scoped(machine.serve(db, jobs).pipe(Effect.andThen(tick)));
                  expect(machine.calls).toHaveLength(damage === "verified" ? 1 : 2);
                }
                const queued = yield* app.begin("queued");
                expect((yield* queued.send("check", commit, "queued"))._tag).toBe("accepted");
                yield* f.nextStart;
                yield* tick;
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
            yield* tick;
            const clean = Trial.platform({
              job: (name) => ({
                status: Effect.succeed(Trial.exited(name === jobs[0] ? 0 : code)),
              }),
            });
            yield* clean.serve(db, jobs);
            yield* tick;
            // Once both successes or failures are durable, the only remaining
            // progress is receipt admission and publication by the recipient.
            const results = (count: number) =>
              until(next.results, count).pipe(
                Effect.catchTag("TimeoutError", () => Effect.die("missing result " + count)),
              );
            const published = (target: typeof queued, count: number) =>
              TestClock.testClockWith((clock) =>
                clock.withLive(
                  next.published(target, count).pipe(
                    // A result is durable before the checked send finishes. The
                    // inbox worker may still need a virtual retry or recheck.
                    Effect.raceFirst(
                      Effect.forever(
                        Effect.promise(
                          () => new Promise<void>((resolve) => setImmediate(resolve)),
                        ).pipe(Effect.andThen(clock.adjust("250 millis"))),
                      ),
                    ),
                    Effect.timeout("2 seconds"),
                    Effect.catchTag("TimeoutError", () =>
                      Effect.gen(function* () {
                        const receipts = (yield* next.runner
                          .find()
                          .pipe(Effect.provideService(SendDoor, f.door)))
                          .filter((row) => row.to.id === target.id)
                          .map((row) => [row.send.issuer === target.id, row.decision._tag]);
                        const saved = (yield* next.results).map((row) => row.id);
                        return yield* Effect.die(
                          new Error(
                            JSON.stringify({
                              target: target.id,
                              count,
                              receipts,
                              saved,
                              events: (yield* next.events(target)).length,
                            }),
                          ),
                        );
                      }),
                    ),
                  ),
                ),
              );
            yield* results(2);
            expect((yield* published(b.target, 1))[0]?.event).toMatchObject({
              name: "passed",
            });
            expect((yield* b.send("check", commit, "later"))._tag).toBe("accepted");
            yield* f.nextStart;
            yield* tick;
            yield* results(3);
            expect(yield* published(b.target, 2)).toHaveLength(2);
            expect(yield* next.events(target)).toEqual([]);
            expect((yield* published(queued, 1))[0]?.event).toMatchObject({
              name: "failed",
              data: { why: "tests exit " + code },
            });
            expect(clean.calls).toHaveLength(6);
            expect(f.starts.filter((id) => id === build)).toHaveLength(1);
          }),
        );
      }).pipe(Effect.provide(NodeServices.layer)),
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
            yield* until(app.inputs, 2);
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
            const events = yield* until(app.events(a.target), 2);
            expect(events).toHaveLength(2);
            const expected =
              mode === "fail"
                ? { name: "failed", data: { why: "tests exit " + code } }
                : mode === "pass"
                  ? { name: "passed", data: { commit } }
                  : { name: "canceled", data: { account: "unknown" } };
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
