import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import dns from "node:dns";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

import { NodeServices } from "@effect/platform-node";
import { beforeAll, expect, inject, it } from "@effect/vitest";
import { Build, BuildHost, Errors, Settings, Slots } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import { Local as Trial } from "@kalfa/ci/test";
import { CommitId } from "@kalfa/git/CommitId";
import { Repository } from "@kalfa/git/Repository";
import { HumanId, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import {
  AdmissionRefused,
  child,
  defaults,
  EntryId,
  EntryName,
  Ledger,
  LedgerMiddleware,
  Revision,
  StorageFailed,
} from "@kalfa/ledger";
import * as Sqlite from "@kalfa/ledger/sqlite";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { SendDoor, SendFailed, Tree } from "@kalfa/os";
import {
  Computer,
  open as openHost,
  prepare as preparePersonal,
  type ProjectHost,
  terminal,
} from "@kalfa/os/node";
import { ProgramVersion } from "@kalfa/os/version";
import * as Permissions from "@kalfa/permissions/ledger";
import { Process, Program } from "@kalfa/program";
import { InboxLedger, ProcessLedger } from "@kalfa/program/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import {
  type Cause,
  Context,
  Deferred,
  Duration,
  Equal,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Logger,
  Option,
  Predicate,
  Queue,
  Redacted,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
  Terminal,
} from "effect";
import { TerminalCapabilities } from "effect/cli";
import { Digest } from "effect/crypto";
import { ChildProcess } from "effect/process";
import { TestClock } from "effect/testing";
import { vi } from "vitest";

import type { Beside } from "./Runner.test-support.ts";

const load = createRequire(import.meta.url);
const { database, jobs, place, prepare, project, start }: typeof import("./CI.test-support.ts") =
  load("./CI.test-support.ts");
const { installCI }: typeof import("./CI.ts") = load("./CI.ts");
const ci: typeof import("@kalfa/fabrika/ci") = load("@kalfa/fabrika/ci");
const { assemble, buildProgram }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
const { probe }: typeof import("./Runner.test-support.ts") = load("./Runner.test-support.ts");
const { loadPack }: typeof import("@kalfa/os/build") = load("@kalfa/os/build");
/** What a build is read with: its id, and the commit and jobs its asker saved. */
const startOf = (build: Build.BuildId, commit: string) =>
  new Slots.Start({ build, commit: CommitId.make(commit), jobs });
let pack: Effect.Success<ReturnType<typeof loadPack>>;
beforeAll(async () => {
  pack = await Effect.runPromise(
    loadPack(inject("pack")).pipe(Effect.provide(Digest.layerWebCrypto)),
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
      const first = Local.Builds.use(({ read }) =>
        Effect.map(read(startOf(build, c1)), Option.getOrThrow),
      ).pipe(Effect.provide(client));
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

/** How the project host hands a check to the installer. */
type Handing = (typeof ci.Check)["Service"]["call"];
const scene = Effect.fnUntraced(function* (
  commit: CommitId,
  poll = Trial.poll,
  others: readonly CommitId[] = [],
  why?: number,
  from = pack,
  connects = false,
) {
  const fs = yield* FileSystem.FileSystem;
  // The project takes no private home behind an alias, as a Mac's temporary directory is.
  const dir = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
  const file = dir + "/project.db";
  const installation = yield* prepare(
    file,
    from,
    true,
    poll,
    false,
    why,
    connects ? dir + "/authorities" : undefined,
  );
  const db = fromNodeSqlite(yield* database(":memory:"));
  const commits = new Set([commit, ...others]);
  const as = (account?: string) =>
    Trial.client(db, commits, undefined, account ? { poll, account } : { poll });
  const host = as();
  const starts: Build.BuildId[] = [];
  const accepted = yield* Queue.unbounded<Build.BuildId>();
  const own = yield* Layer.build(host);
  /** The hosts the installer takes. They stay while runners come and go. */
  const kept = Context.add(own, BuildHost.BuildHost, {
    ...Context.get(own, BuildHost.BuildHost),
    start: (id, head, jobs) => {
      starts.push(id);
      return Context.get(own, BuildHost.BuildHost)
        .start(id, head, jobs)
        .pipe(Effect.tap(() => Queue.offer(accepted, id)));
    },
  });
  const open = Effect.fnUntraced(function* (
    different = false,
    uncounted: Build.JobName | false = false,
    hold = false,
    wrap?: (host: ProjectHost) => ProjectHost,
    asked?: (builds: Local.Builds["Service"]) => Local.Builds["Service"],
    messageBytes?: number,
    handing?: (call: Handing) => Handing,
    restarts?: readonly number[],
    beside?: Beside,
  ) {
    const install = uncounted ? yield* prepare(file, from, false, poll, uncounted) : installation;
    const ctx = yield* Layer.build(host);
    const local = Context.get(ctx, BuildHost.BuildHost);
    const builds = Context.get(ctx, Local.Builds);
    const hosts = asked ? Context.add(kept, Local.Builds, asked(builds)) : kept;
    const app = yield* install.open(
      hosts,
      different,
      hold,
      wrap,
      messageBytes,
      handing,
      restarts,
      beside,
    );
    const begin = (alias = "after") =>
      start(app, alias).pipe(Effect.provideService(SendDoor, installation.door));
    return { ...app, local, builds, begin };
  });
  return {
    db,
    file,
    dir,
    commits,
    starts,
    nextStart: Queue.take(accepted),
    ...installation,
    openProject: open,
    as,
  };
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
                expect(Option.isSome(yield* app.builds.read(startOf(build, commit)))).toBe(true);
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
            const next = yield* f.openProject(false, jobs[1]);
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

// "signal" is a job that a signal ends after a cancel was asked for, and "unasked" one that nobody asked to cancel. Plants: confirm a cancel at a signal
// nobody asked for; publish the cancel when it is asked for.
for (const mode of ["before", "stop", "prefix", "pass", "fail", "signal", "unasked"])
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
                        mode === "signal" || mode === "unasked"
                          ? Trial.signal
                          : Trial.exited(mode === "fail" ? code : 0),
                      ),
                      kill: () => Effect.asVoid(Deferred.succeed(killed, undefined)),
                    },
            });
            expect((yield* a.send("check", commit, "first"))._tag).toBe("accepted");
            yield* f.nextStart;
            yield* tick;
            const saved = app.builds
              .read(startOf(f.starts[0]!, commit))
              .pipe(Effect.map(Option.getOrThrow));
            const cancel = app.local.cancel((yield* saved).state);
            expect((yield* a.send("observe", commit, "watch"))._tag).toBe("accepted");
            yield* app.inputsAt(2);
            yield* tick;
            expect(yield* app.events(a.target)).toEqual([]);
            if (mode === "before") yield* cancel;
            yield* machine.serve(f.db, jobs);
            yield* tick;
            if (mode !== "before" && mode !== "unasked") yield* cancel;
            if (mode === "prefix" || mode === "stop") yield* tick;
            expect(yield* Deferred.isDone(killed)).toBe(mode === "prefix" || mode === "stop");
            // A cancel that was only asked for is not one yet.
            if (mode !== "before") expect((yield* saved).state._tag).toBe("HostRunning");
            const first = yield* app
              .published(a.target, 1)
              .pipe(Effect.andThen(saved), Effect.forkScoped({ startImmediately: true }));
            yield* Deferred.succeed(gate, undefined);
            yield* tick;
            expect(f.starts).toHaveLength(1);
            if (mode === "unasked") {
              yield* tick;
              expect(yield* saved).toMatchObject({
                outcomes: { [jobs[1]]: Trial.signal },
                state: { _tag: "HostRunning" },
              });
              expect(yield* app.results).toEqual([]);
              expect(yield* app.events(a.target)).toEqual([]);
              // An event of the signal alone would stand before these cancels.
              yield* cancel;
              yield* tick;
            }
            const events = yield* app.published(a.target, 2);
            expect(events).toHaveLength(2);
            const askers = (yield* app.inputsAt(2)).map((row) => result(row.body).token);
            expect(events.map((row) => row.turn).toSorted()).toEqual(askers.toSorted());
            expect((yield* Fiber.join(first)).state._tag, "at the first event").toBe(
              mode === "pass" || mode === "fail" ? "HostEnded" : "HostCanceled",
            );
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
        const app = yield* f.openProject(false, stage === "older list" && jobs[1], false, wrap);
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

for (const [bound, why, printed, least, messageBytes] of [
  ["its setting", 300, 5_000, 296, undefined],
  ["the Ledger's room", 10_000_000, 2_500_000, 600_000, 2_000_000],
  ["the project's message limit", 10_000_000, 2_500_000, 199_000, undefined],
  ["a lower message limit", 8_192, 50_000, 3_000, 4_000],
] as const)
  it.effect.prop(
    "O5 the room gets the end of a failed job's log, bounded by " + bound,
    inputs,
    ({ commit, code }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick, [], why);
        const watch = looks("check");
        const app = yield* f.openProject(false, false, false, watch.wrap, undefined, messageBytes);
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
        const head = "tests exit " + code + "\n\ntests:\n(cut, this is the end)\n";
        expect(text.startsWith(head)).toBe(true);
        expect(log.endsWith(text.slice(head.length))).toBe(true);
        const bytes = Buffer.byteLength(JSON.stringify(text));
        expect(bytes).toBeLessThanOrEqual(
          Math.min(why, defaults.limits.bytes, messageBytes ?? 200_000),
        );
        expect(bytes).toBeGreaterThanOrEqual(least);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    depth,
  );

const LOG = "x".repeat(6_000) + "\nthe last line";
/** One required job passes, and the other fails with a log longer than the lower limit below. */
const failsWith = (code: number) =>
  Trial.platform({
    host: { poll: quick, logBytes: 12_000 },
    job: (name) => ({
      status: Effect.succeed(Trial.exited(name === jobs[0] ? 0 : code)),
      stdout: Stream.make(Buffer.from(LOG)),
    }),
  });

// Plant: send a saved result as it is, and it is red: the project refuses it on every wake.
it.effect.prop(
  "O6 a failed result saved before the project's message limit was lowered is told with its jobs and the end of its log, and says it was cut",
  inputs,
  ({ commit, code }) =>
    Effect.gen(function* () {
      const f = yield* scene(commit, quick);
      const target = yield* Effect.scoped(
        Effect.gen(function* () {
          const app = yield* f.openProject(false, false, true);
          const after = yield* app.begin();
          expect((yield* after.send("check", commit, "saved"))._tag).toBe("accepted");
          yield* f.nextStart;
          yield* failsWith(code).serve(f.db, jobs);
          expect(JSON.stringify(yield* app.resultsAt(1)).length).toBeGreaterThan(6_000);
          return after.target;
        }),
      );
      const app = yield* f.openProject(false, false, false, undefined, undefined, 4_000);
      const [event] = yield* app.published(target, 1);
      expect(event?.event).toMatchObject({
        name: "failed",
        data: {
          why: expect.stringMatching(
            new RegExp(
              "^tests exit " + code + "\\n\\n\\(cut, this is the end\\)\\n.*the last line$",
              "s",
            ),
          ),
        },
      });
      expect(yield* app.results).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  depth,
);

// Plant: take a conflict for a failure, and it is red: the same answer is offered at every poll.
for (const [change, before, after] of [
  ["lowered", undefined, 4_000],
  ["raised", 4_000, undefined],
] as const)
  it.effect.prop(
    "O7 an answer taken before the limit was " +
      change +
      " is offered once more at most when its check is handed over again",
    inputs,
    ({ commit, code }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        // The result is saved whole, and nothing is answered yet.
        const target = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.openProject(false, false, true);
            const a = yield* app.begin();
            expect((yield* a.send("check", commit, "taken"))._tag).toBe("accepted");
            yield* f.nextStart;
            yield* failsWith(code).serve(f.db, jobs);
            yield* app.resultsAt(1);
            return a.target;
          }),
        );
        const input = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.openProject(false, false, false, undefined, undefined, before);
            yield* app.published(target, 1);
            return app.asked[0]!;
          }),
        );
        let offers = 0;
        const counted = (host: ProjectHost): ProjectHost => ({
          ...host,
          bind: (...args) =>
            Effect.map(host.bind(...args), (original) => ({
              ...original,
              answer: (key, body) =>
                Effect.suspend(() => {
                  offers++;
                  return original.answer(key, body);
                }),
            })),
        });
        const app = yield* f.openProject(false, false, false, counted, undefined, after);
        yield* app.hand(target.id, input);
        yield* Effect.sleep(quick).pipe(
          Effect.repeat({ until: () => offers > 0 }),
          Effect.timeoutOption("10 seconds"),
        );
        yield* Effect.sleep(Duration.times(quick, 20));
        expect(offers).toBe(1);
        expect(yield* app.events(target)).toHaveLength(1);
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
        const { state } = Option.getOrThrow(yield* app.builds.read(startOf(f.starts[0]!, commit)));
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

// EK1 to EK5: a request is answered from the message its asker sent, on the real project host. One draw starts a whole host, so a law that
// fails says so for its first draw and does not look for a smaller one.
const whole = { arbitrary: { ...depth.arbitrary, maxShrinks: 0 } };
const OPERATIONS = ["check", "observe"] as const;
type Operation = (typeof OPERATIONS)[number];
const otherOf = (operation: Operation): Operation => (operation === "check" ? "observe" : "check");
/** A key no request knows, and a value for it. */
const extra = {
  key: Schema.String.check(
    Schema.isPattern(/^[a-z]{1,8}$/),
    Schema.makeFilter((key) => key !== "commit" && key !== "data"),
  ),
  value: Schema.Int,
};
type Extra = { readonly [K in keyof typeof extra]: (typeof extra)[K]["Type"] };

/** (x) The stored forms of one request that hold a key it does not know. */
const extras = (operation: Operation, commit: string, { key, value }: Extra) => ({
  top: { _tag: operation, data: { commit }, [key]: value },
  beside: { _tag: operation, data: { commit, [key]: value } },
  nested: { _tag: operation, data: { [key]: { [key]: null, list: [value, null] }, commit } },
  both: { _tag: operation, data: { commit, [key]: value }, [key]: { commit: null } },
});
type Form = keyof ReturnType<typeof extras>;
const FORMS = ["top", "beside", "nested", "both"] as const satisfies readonly Form[];

/** (o) The stored forms that mislead a loose reader: `other` is a commit nobody asked about. */
const misleading = (operation: Operation, commit: string, other: string) => ({
  reordered: { data: { commit }, _tag: operation },
  "other commit at the top": { _tag: operation, commit: other, data: { commit } },
  "other operation inside": { _tag: operation, data: { _tag: otherOf(operation), commit } },
});

/** As many commits as asked, no two the same. */
const commitsFrom = (commit: CommitId, count: number) =>
  Array.from({ length: count }, (_, i) => CommitId.make(i.toString(16) + commit.slice(1)));

/** Counts what the installer asks of the host's door, and can say that a refusal goes on. */
const door = () => {
  const binds: string[] = [];
  const refused = Deferred.makeUnsafe<void>();
  let refusals = 0;
  const wrap = (host: ProjectHost): ProjectHost => ({
    ...host,
    bind: (name, version, id, message) =>
      Effect.sync(() => binds.push(id)).pipe(
        Effect.andThen(host.bind(name, version, id, message)),
        Effect.tapError(() =>
          Effect.suspend(() =>
            ++refusals < 3 ? Effect.void : Deferred.succeed(refused, undefined),
          ),
        ),
      ),
  });
  return { binds, refused: Deferred.await(refused), wrap };
};

type SceneApp = Effect.Success<ReturnType<Effect.Success<ReturnType<typeof scene>>["openProject"]>>;
type Asker = Effect.Success<ReturnType<SceneApp["begin"]>>;
/** A process that can be asked: a job a person started, or a service of the project. */
type Job = Effect.Success<ReturnType<SceneApp["serve"]>>;

/** Sends one message as it is, and gives its inbox id. */
const submit = (
  f: Effect.Success<ReturnType<typeof scene>>,
  app: SceneApp,
  asker: Job,
  id: string,
  message: Schema.Json,
) =>
  app.runner.submit(asker.to, Program.DeliveryId.make(id), message).pipe(
    Effect.provideService(SendDoor, f.door),
    Effect.flatMap((sent) =>
      sent._tag === "accepted"
        ? Effect.succeed(Program.DeliveryId.make(sent.entry))
        : Effect.die(sent),
    ),
  );

const settled = Effect.sleep(Duration.times(quick, 8));
const Answer = Schema.Struct({
  event: Schema.Struct({ name: Schema.String, data: Schema.Json }),
  metadata: Schema.Struct({
    identity: Schema.Struct({ senders: Schema.NonEmptyArray(Sender) }),
  }),
});
/** Every event an asker got: once there are `count`, or none more can come, and time for one too many has passed. */
const answersOf = (
  app: SceneApp,
  { target }: Job,
  count: number,
  stuck: Effect.Effect<void> = Effect.never,
) =>
  app.published(target, count).pipe(
    Effect.raceFirst(stuck),
    Effect.timeoutOption("15 seconds"),
    Effect.andThen(settled),
    Effect.andThen(app.events(target)),
    Effect.map((rows) =>
      rows.map((row) => {
        const { event, metadata } = Schema.decodeUnknownSync(Answer)(row);
        return { name: event.name, data: event.data, senders: metadata.identity.senders };
      }),
    ),
  );

/** The answers that name this commit. */
const about = (answers: Effect.Success<ReturnType<typeof answersOf>>, commit: string) =>
  answers.filter(({ data }) => Schema.is(Schema.Struct({ commit: Schema.Literal(commit) }))(data));

// Plants: leave the note out of the line; write the line at each look; keep the last note once it is gone.
it.effect.prop(
  "O2 the line of a waiting answer says why its build does not go on, in the build host's words, and once for each change",
  inputs,
  ({ commit }) => {
    const lines: unknown[] = [];
    const logger = Logger.make(({ message }) => {
      if (!Array.isArray(message) || message[0] !== "CI answer waits") return;
      const { state, say } = message[1] as Record<string, unknown>;
      lines.push([state, say]);
    });
    return Effect.gen(function* () {
      const f = yield* scene(commit, quick);
      const app = yield* f.openProject();
      const a = yield* app.begin();
      expect((yield* a.send("check", commit, "check"))._tag).toBe("accepted");
      const build = yield* f.nextStart;
      const [job] = jobs;
      const refused = (reason: string) => ({ _tag: "NotStarted", job, reason });
      const pending = { _tag: "Pending" };
      const expected: unknown[] = [];
      for (const [note, say] of [
        [undefined, undefined],
        [
          refused("missing"),
          `${job} has not started. The container tool did not start. Check that it is installed. It is tried again by itself.`,
        ],
        [
          refused("image"),
          `${job} has not started. The image in ci.local.image is not in the container service. If you built it before, the service may run over another data folder: check that first, as the README says. Else build it. It is tried again by itself.`,
        ],
        [undefined, undefined],
        [
          { _tag: "ResultLost", job },
          `The result of ${job} is lost: its container stopped before the result was read. It is not run again. To get a result, close this check and ask for it again. To close it, run: kalfa project cancel build ${build}`,
        ],
      ] as const) {
        f.db.run(
          "UPDATE builds SET evidence=CASE WHEN ?1 IS NULL THEN json_remove(evidence, '$.note') ELSE json_set(evidence, '$.note', json(?1)) END WHERE id=?2",
          [note ? JSON.stringify(note) : null, build],
        );
        expected.push([pending, say]);
        yield* Effect.sleep(quick).pipe(
          Effect.repeat({ until: () => lines.length >= expected.length }),
          Effect.timeoutOption("10 seconds"),
        );
        yield* Effect.sleep(Duration.times(quick, 8));
        expect(lines).toEqual(expected);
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

const passing = Trial.platform({
  host: { poll: quick },
  job: () => ({ status: Effect.succeed(Trial.exited(0)) }),
});

for (const operation of OPERATIONS)
  it.effect.prop(
    "EK1 each stored form of a request is answered once, as the plain form is (" + operation + ")",
    { commit: CommitId, ...extra },
    ({ commit, ...drawn }) =>
      Effect.gen(function* () {
        // Each form asks about a commit of its own, so an answer names the form it is for.
        const [unasked, ...commits] = commitsFrom(commit, 9);
        const f = yield* scene(unasked!, quick, commits);
        const watch = door();
        const app = yield* f.openProject(false, false, false, watch.wrap);
        yield* passing.serve(f.db, jobs);
        const asker = yield* app.begin();
        const names = [
          "plain",
          ...FORMS,
          "reordered",
          "other commit at the top",
          "other operation inside",
        ] as const;
        const asked = new Map(names.map((name, i) => [name, commits[i]!]));
        for (const [name, of] of asked) {
          const message: Schema.Json = {
            plain: { _tag: operation, data: { commit: of } },
            ...extras(operation, of, drawn),
            ...misleading(operation, of, unasked!),
          }[name];
          yield* submit(f, app, asker, name.replaceAll(" ", "-"), message);
          if (name === "plain") yield* app.published(asker.target, 1);
        }
        const answers = yield* answersOf(app, asker, asked.size, watch.refused);
        const name = operation === "check" ? "passed" : "unchecked";
        for (const [form, of] of asked)
          expect(about(answers, of), form).toEqual([
            { name, data: { commit: of }, senders: [f.caller] },
          ]);
        expect(answers.length, "no answer more").toBe(asked.size);
        expect(new Set(f.starts).size, "builds").toBe(operation === "check" ? asked.size : 0);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    whole,
  );

it.effect.prop(
  "EK1 a plain observe gets the result of a commit's only check, which has an extra key",
  { commit: CommitId, ...extra },
  ({ commit, ...drawn }) =>
    Effect.gen(function* () {
      const commits = commitsFrom(commit, FORMS.length);
      const f = yield* scene(commit, quick, commits);
      const watch = door();
      const app = yield* f.openProject(false, false, false, watch.wrap);
      yield* passing.serve(f.db, jobs);
      const asker = yield* app.begin();
      const reader = yield* app.begin("reader");
      const asked = FORMS.map((form, i) => [form, commits[i]!] as const);
      for (const [form, of] of asked) {
        yield* submit(f, app, asker, form, extras("check", of, drawn)[form]);
        yield* submit(f, app, reader, "read-" + form, { _tag: "observe", data: { commit: of } });
      }
      const answers = yield* answersOf(app, reader, asked.length, watch.refused);
      for (const [form, of] of asked)
        expect(about(answers, of), form).toEqual([
          { name: "passed", data: { commit: of }, senders: [f.caller] },
        ]);
      expect(answers.length, "no answer more").toBe(asked.length);
      expect(new Set(f.starts).size, "builds").toBe(asked.length);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  whole,
);

for (const point of ["before its result is saved", "after its result is saved"] as const)
  it.effect.prop(
    "EK2 a check with an extra key, held while the project closes, is answered once after it opens (" +
      point +
      ")",
    { commit: CommitId, form: Schema.Literals(FORMS), ...extra },
    ({ commit, form, ...drawn }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const held = yield* Deferred.make<void>();
        const hold = Deferred.succeed(held, undefined).pipe(Effect.andThen(Effect.never));
        const wrap = (host: ProjectHost): ProjectHost => ({
          bind: (...args) =>
            Effect.map(host.bind(...args), (original) => ({ ...original, answer: () => hold })),
          ledger: {
            ...host.ledger,
            append: (stream, ...rest) =>
              point === "before its result is saved" && stream.startsWith("ci-results/")
                ? hold
                : host.ledger.append(stream, ...rest),
          },
        });
        yield* passing.serve(f.db, jobs);
        const asker = yield* Effect.scoped(
          Effect.gen(function* () {
            const early = door();
            const app = yield* f.openProject(false, false, false, (host) => early.wrap(wrap(host)));
            const asker = yield* app.begin();
            yield* submit(f, app, asker, "held", extras("check", commit, drawn)[form]);
            yield* Deferred.await(held).pipe(
              Effect.raceFirst(early.refused),
              Effect.timeoutOption("15 seconds"),
            );
            expect(yield* Deferred.isDone(held), form + " is held at its answer").toBe(true);
            expect(yield* app.events(asker.target), form).toEqual([]);
            return asker;
          }),
        );
        const watch = door();
        const app = yield* f.openProject(false, false, false, watch.wrap);
        expect(yield* answersOf(app, asker, 1, watch.refused), form).toEqual([
          { name: "passed", data: { commit }, senders: [f.caller] },
        ]);
        expect((yield* app.results).length, "results").toBe(1);
        expect(new Set(f.starts).size, "builds").toBe(1);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    whole,
  );

type Ledgered = Ledger["Service"];
type Got = ReturnType<Parameters<Parameters<Ledgered["transaction"]>[0]>[0]["get"]>;
/** The same Ledger, with what a transaction gets from some streams put through `change`. */
const reading = (ledger: Ledgered, prefix: string, change: (got: Got) => Got): Ledgered => ({
  ...ledger,
  transaction: (step) =>
    ledger.transaction((tx) =>
      step({
        ...tx,
        get: (stream, id) =>
          stream.startsWith(prefix) ? change(tx.get(stream, id)) : tx.get(stream, id),
      }),
    ),
});
const inboxed = (ledger: Ledgered, change: (got: Got) => Got) => reading(ledger, "inbox/", change);

/**
 * The CI provider alone, over a host a law holds, so the law can hand it a request itself. With `other`, it holds another program's name or
 * version. It is installed before the project opens, since an open project keeps its file to itself.
 */
const provider = Effect.fnUntraced(function* (
  f: Effect.Success<ReturnType<typeof scene>>,
  other?: "name" | "version",
) {
  const resolve: typeof pack.resolve = Effect.fnUntraced(function* (selection) {
    const loaded = yield* pack.resolve(selection);
    if (other === undefined) return loaded;
    const { name, version } = yield* pack.inspect("/packs/fabrika", "listener");
    return { ...loaded, ...(other === "name" ? { name } : { version }) };
  });
  const tree = Tree.layer({ project, computer: place, senders: [f.caller] });
  const hosts = yield* Layer.build(f.as());
  const installed = yield* Effect.scoped(
    Effect.gen(function* () {
      const db = fromNodeSqlite(yield* database(f.file));
      return yield* installCI(
        { ...pack, resolve },
        Build.Repository.make("sample"),
        {
          classes: [Build.PriorityClass.make("normal")],
          slots: Settings.SlotCount.make(4),
          jobs: [
            { name: jobs[0], counts: true },
            { name: jobs[1], counts: true },
          ],
          conflicts: Settings.ConflictLimit.make(3),
        },
        quick,
        8192,
      ).pipe(
        Effect.provideContext(hosts),
        Effect.provide(tree.pipe(Layer.provide(Sqlite.layer(db)))),
      );
    }),
  );
  return Effect.fnUntraced(function* (host: ProjectHost) {
    const services = yield* installed.services(host);
    /** Hands one request over, as the project host does on a wake. The same token is the same request. */
    return (
      to: typeof Process.Id.Type,
      operation: Operation,
      input: { readonly commit: string; readonly id: Program.DeliveryId; readonly token: string },
    ) => {
      const token = { tool: "ci." + operation, id: input.token };
      return (
        operation === "check"
          ? Context.get(services, ci.Check).call(
              Schema.decodeUnknownSync(ci.check.input)({ ...input, token }),
            )
          : Context.get(services, ci.Observe).call(
              Schema.decodeUnknownSync(ci.observe.input)({ ...input, token }),
            )
      ).pipe(Effect.provideService(ProcessLedger.Recipient, to));
    };
  });
});

/** An open project whose host the law keeps, with one plain request whose choice is saved. */
const asked = Effect.fnUntraced(function* (
  f: Effect.Success<ReturnType<typeof scene>>,
  operation: Operation,
  commit: CommitId,
) {
  let host: ProjectHost | undefined;
  const app = yield* f.openProject(false, false, false, (opened) => (host = opened));
  const asker = yield* app.begin();
  const id = yield* submit(f, app, asker, "sent", { _tag: operation, data: { commit } });
  yield* app.inputsAt(1);
  if (!host) return yield* Effect.die("installer missing");
  return { app, asker, id, host };
});

for (const mismatch of [
  "operation",
  "commit",
  "delivery",
  "process",
  "entry type",
  "entry field",
] as const)
  it.effect.prop(
    "EK3 a request that is not what its delivery holds is never bound, and its work ends (" +
      mismatch +
      ")",
    { commit: CommitId, operation: Schema.Literals(OPERATIONS), ...extra },
    ({ commit: drawn, operation, key, value }) => {
      let warnings = 0;
      const logger = Logger.make(({ logLevel }) => {
        if (logLevel === "Warn") warnings++;
      });
      return Effect.gen(function* () {
        const [commit, other] = commitsFrom(drawn, 2);
        const f = yield* scene(commit!, quick);
        const alone = yield* provider(f);
        const { app, asker, id, host } = yield* asked(f, operation, commit!);
        const watch = door();
        const ledger = inboxed(host.ledger, (got) =>
          Option.map(got, (entry) => {
            if (mismatch === "entry type") return { ...entry, type: "note" };
            if (mismatch !== "process" && mismatch !== "entry field") return entry;
            const mail = Schema.decodeUnknownSync(ProcessLedger.Addressed)(entry.body);
            // (beside the right message, under a name no field of the entry has)
            if (mismatch === "entry field")
              return { ...entry, body: { ...mail, ["x" + key]: value } };
            return { ...entry, body: { ...mail, to: { ...mail.to, id: crypto.randomUUID() } } };
          }),
        );
        const hand = yield* alone(watch.wrap({ ...host, ledger }));
        const input = {
          commit: mismatch === "commit" ? other! : commit!,
          id: mismatch === "delivery" ? Program.DeliveryId.make("no-" + id) : id,
          token: crypto.randomUUID(),
        };
        // The same token is taken again only once the work before it has ended.
        for (const count of [1, 2]) {
          yield* hand(
            asker.target.id,
            mismatch === "operation" ? otherOf(operation) : operation,
            input,
          );
          yield* Effect.sleep(quick).pipe(
            Effect.repeat({ until: () => warnings >= count || watch.binds.length > 0 }),
            Effect.timeoutOption("10 seconds"),
          );
          yield* settled;
          expect(watch.binds, "nothing is asked of the host's door").toEqual([]);
          expect(warnings, "one warning a hand-over").toBe(count);
        }
        const saved = yield* Stream.runCollect(
          app.ledger.read("ci-inputs/sample", Revision.make(0)),
        );
        expect(saved.length, "no choice is saved").toBe(1);
      }).pipe(
        Effect.scoped,
        Effect.provide([NodeServices.layer, Logger.layer([logger])]),
        TestClock.withLive,
      );
    },
    whole,
  );

/** Appends one fact of the process's life, as the project host's own runner does. */
const fact = Effect.fnUntraced(function* (
  f: Effect.Success<ReturnType<typeof scene>>,
  app: SceneApp,
  { target: { name } }: Job,
  body: Schema.Json & { readonly _tag: string },
) {
  const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
    Effect.provide(Identity.stamp),
    Effect.provideService(Identity.Senders, Effect.succeed([f.caller])),
  );
  yield* app.ledger.append(
    ProcessLedger.streamOf(name),
    EntryId.make("law:" + body._tag),
    stamp({ type: body._tag, body, metadata: { writer: { _tag: "runner" } } }),
  );
});

/** Ends an asker's life on record: `released` follows `closing`, and `exited` is a program that is over with neither written yet. */
const endLife = Effect.fnUntraced(function* (
  f: Effect.Success<ReturnType<typeof scene>>,
  app: SceneApp,
  asker: Job,
  end: "closing" | "released" | "exited",
) {
  const { name, id } = asker.target;
  if (end === "exited") {
    const started = (yield* Stream.runCollect(
      app.ledger.read(ProcessLedger.streamOf(name), Revision.make(0)),
    ))
      .map((row) => row.body)
      .find(Schema.is(ProcessLedger.Started));
    if (!started) return yield* Effect.die("missing start");
    return yield* fact(f, app, asker, {
      _tag: "exited",
      pid: started.pid,
      reason: { _tag: "normal" },
    });
  }
  yield* fact(f, app, asker, { _tag: "closing", process: name, id });
  // (nobody holds the name then)
  if (end === "released") yield* fact(f, app, asker, { _tag: "released", process: name, id });
});

for (const end of ["closing", "released", "gone"] as const)
  it.effect.prop(
    "EK4 the work for a process that ended stops (" + end + ")",
    { commit: CommitId },
    ({ commit }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const watch = door();
        const app = yield* f.openProject(false, false, false, watch.wrap);
        const asker = yield* app.begin();
        yield* submit(f, app, asker, "sent", { _tag: "check", data: { commit } });
        yield* f.nextStart;
        yield* endLife(f, app, asker, end === "gone" ? "exited" : end);
        // The build ends after the process, so its answer is refused.
        yield* passing.serve(f.db, jobs);
        yield* app.resultsAt(1);
        yield* settled;
        const { length } = watch.binds;
        expect(length, "it was bound while it ran").toBeGreaterThan(0);
        yield* settled;
        expect(watch.binds.length, "asks of the host's door").toBe(length);
        // (the end itself may be one of its events)
        expect((yield* app.events(asker.target)).filter(Schema.is(Answer))).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    whole,
  );

for (const other of ["name", "version"] as const)
  it.effect.prop(
    "EK4 the work for a process that another program's " + other + " now holds stops",
    { commit: CommitId, operation: Schema.Literals(OPERATIONS) },
    ({ commit, operation }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const alone = yield* provider(f);
        const another = yield* provider(f, other);
        const { asker, id, host } = yield* asked(f, operation, commit);
        const bound = Effect.fnUntraced(function* (made: typeof alone) {
          const watch = door();
          const hand = yield* made(watch.wrap(host));
          yield* hand(asker.target.id, operation, { commit, id, token: crypto.randomUUID() });
          yield* settled;
          return watch.binds.length;
        });
        expect(yield* bound(alone), "the program that holds it asks the host's door").toBe(1);
        expect(yield* bound(another), "another one does not").toBe(0);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    whole,
  );

for (const read of ["process", "inbox"] as const)
  for (const how of ["fails", "dies"] as const)
    it.effect.prop(
      "EK5 a request is answered once the lookup's read works again (the " +
        read +
        " read " +
        how +
        ")",
      {
        commit: CommitId,
        operation: Schema.Literals(OPERATIONS),
        times: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
      },
      ({ commit, operation, times }) =>
        Effect.gen(function* () {
          let failing = false;
          let faults = 0;
          const fault = Effect.suspend(() => {
            faults++;
            const cause = Redacted.make(new Error("planned"));
            return how === "fails" ? Effect.fail(new StorageFailed({ cause })) : Effect.die(cause);
          });
          const f = yield* scene(commit, quick);
          const wrap = (host: ProjectHost): ProjectHost => ({
            ...host,
            ledger: {
              ...host.ledger,
              transaction: (step) =>
                Effect.suspend(() => {
                  let looked = false;
                  const look = <A>(got: A) => {
                    looked = true;
                    return got;
                  };
                  const ledger = read === "inbox" ? inboxed(host.ledger, look) : host.ledger;
                  return ledger
                    .transaction((tx) =>
                      step({
                        ...tx,
                        head: (stream) =>
                          read === "process" && stream.startsWith("processes/")
                            ? look(tx.head(stream))
                            : tx.head(stream),
                      }),
                    )
                    .pipe(
                      Effect.flatMap((value) =>
                        failing && looked ? fault : Effect.succeed(value),
                      ),
                    );
                }),
            },
          });
          const app = yield* f.openProject(false, false, false, wrap);
          yield* passing.serve(f.db, jobs);
          const asker = yield* app.begin();
          failing = true;
          yield* submit(f, app, asker, "sent", { _tag: operation, data: { commit } });
          yield* Effect.sleep(quick).pipe(
            Effect.repeat({ until: () => faults >= times }),
            Effect.timeoutOption("5 seconds"),
          );
          expect(faults, "the work goes on").toBeGreaterThanOrEqual(times);
          expect(yield* app.events(asker.target), "no answer yet").toEqual([]);
          failing = false;
          expect(yield* answersOf(app, asker, 1)).toEqual([
            {
              name: operation === "check" ? "passed" : "unchecked",
              data: { commit },
              senders: [f.caller],
            },
          ]);
        }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
      whole,
    );

// GG1 to GG9: an observe answers once a saved check is gone for good, and never says unchecked over a build that is there or still coming.
type Scene = Effect.Success<ReturnType<typeof scene>>;

const ofCheck = Schema.is(Schema.Struct({ operation: Schema.Literal("check") }));
/** Holds each append of one type of entry until the law releases it, or fails it. Of the saved choices, only a check's is held. */
const holding = (type: "selected" | "Requested" | "Seated") => {
  const held = Deferred.makeUnsafe<void>();
  const gate = Deferred.makeUnsafe<void, StorageFailed>();
  let tries = 0;
  const wrap = (host: ProjectHost): ProjectHost => ({
    ...host,
    ledger: {
      ...host.ledger,
      append: (stream, id, entry, options) =>
        entry.type === type && (type !== "selected" || ofCheck(entry.body))
          ? Effect.suspend(() => {
              tries++;
              return Deferred.succeed(held, undefined);
            }).pipe(
              Effect.andThen(Deferred.await(gate)),
              Effect.andThen(host.ledger.append(stream, id, entry, options)),
            )
          : host.ledger.append(stream, id, entry, options),
    },
  });
  return {
    wrap,
    held: Deferred.await(held),
    release: Deferred.succeed(gate, undefined),
    fail: Deferred.fail(gate, new StorageFailed({ cause: Redacted.make(new Error("planned")) })),
    tries: () => tries,
  };
};

const ask = (f: Scene, app: SceneApp, asker: Job, operation: Operation, commit: CommitId) =>
  submit(f, app, asker, operation + "-" + asker.target.id, { _tag: operation, data: { commit } });

/** The one answer an asker of this commit gets. */
const only = (f: Scene, name: "passed" | "unchecked", commit: CommitId) => [
  { name, data: { commit }, senders: [f.caller] },
];

/** An observe from a new process, once it has looked, looked again, and still has no answer. */
const waits = Effect.fnUntraced(function* (
  f: Scene,
  app: SceneApp,
  watch: ReturnType<typeof looks>,
  commit: CommitId,
  begin: Effect.Effect<Job, unknown, Scope.Scope> = app.begin("watcher"),
) {
  const watcher = yield* Effect.orDie(begin);
  const id = yield* ask(f, app, watcher, "observe", commit);
  yield* Effect.raceFirst(watch.once(id), app.published(watcher.target, 1));
  yield* settled;
  expect(yield* app.events(watcher.target), "no answer yet").toEqual([]);
  return watcher;
});

for (const end of ["closing", "released", "exited"] as const)
  it.effect.prop(
    "GG1 an observe answers once the only saved check is gone for good without a request (" +
      end +
      ")",
    { commit: CommitId, observers: Schema.Literals([1, 2]) },
    ({ commit, observers }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const request = holding("Requested");
            const app = yield* f.openProject(false, false, false, request.wrap);
            const asker = yield* app.begin();
            yield* ask(f, app, asker, "check", commit);
            yield* request.held;
            yield* endLife(f, app, asker, end);
          }),
        );
        const app = yield* f.openProject();
        const watchers = yield* Effect.forEach(Array.from({ length: observers }), (_, i) =>
          app.begin("watcher" + i),
        );
        for (const watcher of watchers) yield* ask(f, app, watcher, "observe", commit);
        const answers = yield* Effect.forEach(watchers, (watcher) => answersOf(app, watcher, 1), {
          concurrency: "unbounded",
        });
        expect(answers).toEqual(watchers.map(() => only(f, "unchecked", commit)));
        expect(f.starts, "an observe starts nothing").toEqual([]);
        expect((yield* app.facts).map((row) => row.type)).not.toContain("Requested");
        // The commit is as free as one nobody asked about.
        yield* passing.serve(f.db, jobs);
        const later = yield* app.begin("later");
        yield* ask(f, app, later, "check", commit);
        expect(yield* answersOf(app, later, 1)).toEqual(only(f, "passed", commit));
        const reader = yield* app.begin("reader");
        yield* ask(f, app, reader, "observe", commit);
        expect(yield* answersOf(app, reader, 1)).toEqual(only(f, "passed", commit));
        expect(f.starts, "the new check's build alone").toHaveLength(1);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    whole,
  );

/** The asker is gone for good, and its work goes on: it is held just before its request, which lands after the observe has looked. */
const lateRequest = Effect.fnUntraced(function* (commit: CommitId, end: "closing" | "released") {
  const f = yield* scene(commit, quick);
  const request = holding("Requested");
  const watch = looks("observe");
  const app = yield* f.openProject(false, false, false, (host) => watch.wrap(request.wrap(host)));
  const asker = yield* app.begin();
  yield* ask(f, app, asker, "check", commit);
  yield* request.held;
  yield* endLife(f, app, asker, end);
  const watcher = yield* waits(f, app, watch, commit);
  yield* request.release;
  yield* f.nextStart;
  yield* passing.serve(f.db, jobs);
  expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "passed", commit));
  expect(f.starts).toHaveLength(1);
});

for (const end of ["closing", "released"] as const)
  it.effect.prop(
    "GG2 an observe waits for a request that is still on its way after its process is gone for good (" +
      end +
      ")",
    { commit: CommitId },
    ({ commit }) =>
      lateRequest(commit, end).pipe(
        Effect.scoped,
        Effect.provide(NodeServices.layer),
        TestClock.withLive,
      ),
    whole,
  );

/** The asker's program is over but its process is not gone for good, and nothing works on its check any more. */
const exitedOnly = Effect.fnUntraced(function* (commit: CommitId) {
  const f = yield* scene(commit, quick);
  const request = holding("Requested");
  const watch = looks("observe");
  const app = yield* f.openProject(false, false, false, (host) => watch.wrap(request.wrap(host)));
  const asker = yield* app.begin();
  yield* ask(f, app, asker, "check", commit);
  yield* request.held;
  yield* endLife(f, app, asker, "exited");
  yield* request.fail;
  yield* settled;
  expect(request.tries(), "the check's work has stopped").toBe(1);
  const watcher = yield* waits(f, app, watch, commit);
  yield* endLife(f, app, asker, "released");
  expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
  expect(f.starts).toEqual([]);
});

it.effect.prop(
  "GG3 an observe waits for a saved check whose process has exited, until that process is gone for good",
  { commit: CommitId },
  ({ commit }) =>
    exitedOnly(commit).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  whole,
);

for (const gone of ["first", "last"] as const)
  it.effect.prop(
    "GG3 an observe waits while one of two saved checks can still ask (the " +
      gone +
      " one saved is gone for good)",
    { commit: CommitId },
    ({ commit }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const request = holding("Requested");
        const watch = looks("observe");
        const app = yield* f.openProject(false, false, false, (host) =>
          watch.wrap(request.wrap(host)),
        );
        const askers: Asker[] = [];
        // Each one saves its choice before the next is asked, so the choices are in this order.
        for (const alias of ["first", "last"]) {
          const asker = yield* app.begin(alias);
          askers.push(asker);
          yield* ask(f, app, asker, "check", commit);
          yield* Effect.sleep(quick).pipe(
            Effect.repeat({ until: () => request.tries() >= askers.length }),
            Effect.timeoutOption("5 seconds"),
          );
          expect(request.tries(), "each check is held at its request").toBe(askers.length);
        }
        const [ended, live] = gone === "first" ? askers : askers.toReversed();
        yield* endLife(f, app, ended!, "released");
        yield* request.fail;
        yield* settled;
        const watcher = yield* waits(f, app, watch, commit);
        yield* endLife(f, app, live!, "released");
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
        expect(f.starts).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    whole,
  );

/** The line of an observe that waits for these checks, in the order they were sent. */
const coming = (...checks: readonly (readonly [Job, "live" | "held" | "at work"])[]) => ({
  _tag: "Coming",
  checks: checks.map(([{ target }, state]) => ({ process: target.name, id: target.id, state })),
});

const times = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }));

for (const how of ["fails", "dies"] as const)
  it.effect.prop(
    "GG6 an observe answers only once it can read which checks were accepted, and says so in one line (the read " +
      how +
      ")",
    { commit: CommitId, times },
    ({ commit, times }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const request = holding("Requested");
          const watch = looks("observe");
          let down = false;
          let faults = 0;
          const cause = Redacted.make(new Error("planned"));
          // Only the installer's own reads fail: `bind` reads through the host.
          const faulty = (host: ProjectHost): ProjectHost => ({
            ...host,
            ledger: {
              ...host.ledger,
              transaction: (step) =>
                Effect.suspend(() => {
                  let hit = false;
                  return host.ledger
                    .transaction((tx) =>
                      step({
                        ...tx,
                        read: (stream, ...rest) => {
                          if (!down || stream !== "os/sends") return tx.read(stream, ...rest);
                          hit = true;
                          faults++;
                          throw new Error("planned");
                        },
                      }),
                    )
                    .pipe(
                      Effect.catchCause((met) =>
                        hit && how === "fails"
                          ? Effect.fail(new StorageFailed({ cause }))
                          : Effect.failCause(met),
                      ),
                    );
                }),
            },
          });
          const app = yield* f.openProject(false, false, false, (host) =>
            faulty(watch.wrap(request.wrap(host))),
          );
          const asker = yield* app.begin();
          yield* ask(f, app, asker, "check", commit);
          yield* request.held;
          yield* endLife(f, app, asker, "released");
          const watcher = yield* waits(f, app, watch, commit);
          down = true;
          yield* request.fail;
          yield* until(() => faults >= times);
          yield* settled;
          expect(faults, "it looks again").toBeGreaterThanOrEqual(times);
          expect(yield* app.events(watcher.target), "no answer yet").toEqual([]);
          down = false;
          expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
          expect(log.whys("observe")).toEqual([
            coming([asker, "at work"]),
            failing("SendFailed: unavailable"),
          ]);
        }),
      ),
    whole,
  );

it.effect.prop(
  "GG6 an observe answers only once it can ask the build host (the host fails)",
  { commit: CommitId, times },
  ({ commit, times }) =>
    Effect.gen(function* () {
      const f = yield* scene(commit, quick);
      let failing = true;
      let faults = 0;
      const app = yield* f.openProject(false, false, false, undefined, (builds) => ({
        ...builds,
        ofCommit: (of) =>
          Effect.suspend(() => {
            if (!failing) return builds.ofCommit(of);
            faults++;
            return Effect.fail(new Errors.HostError());
          }),
      }));
      const watcher = yield* app.begin("watcher");
      yield* ask(f, app, watcher, "observe", commit);
      yield* Effect.sleep(quick).pipe(
        Effect.repeat({ until: () => faults >= times }),
        Effect.timeoutOption("5 seconds"),
      );
      yield* settled;
      expect(faults, "it looks again").toBeGreaterThanOrEqual(times);
      expect(yield* app.events(watcher.target), "no answer yet").toEqual([]);
      failing = false;
      expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  whole,
);

/** A build no request on CI's record names. */
const unrecorded = Build.buildFor(Build.RequestId.make("unrecorded"));
const STANDINGS = ["running", "passed", "failed", "its row is lost"] as const;

/** The host holds a build of the commit that CI's record lacks, until a new check of the commit is asked and answered. */
const offTheRecord = Effect.fnUntraced(function* (
  commit: CommitId,
  standing: (typeof STANDINGS)[number],
) {
  const f = yield* scene(commit, quick);
  const watch = looks("observe");
  const app = yield* f.openProject(false, false, false, watch.wrap);
  yield* app.local.start(unrecorded, commit, jobs);
  const reached = yield* Deferred.make<void>();
  const early = Trial.platform({
    host: { poll: quick },
    job: () => ({
      status:
        standing === "running"
          ? Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.succeed(Trial.exited(standing === "failed" ? 1 : 0)),
    }),
  });
  yield* Effect.scoped(
    early.serve(f.db, jobs).pipe(
      Effect.andThen(
        standing === "running"
          ? Deferred.await(reached)
          : Effect.repeat(
              Effect.map(app.builds.read(startOf(unrecorded, commit)), Option.getOrThrow),
              {
                until: ({ state }) => BuildHost.HostBuild.guards.HostEnded(state),
                schedule: Schedule.spaced(quick),
              },
            ),
      ),
    ),
  );
  if (standing === "its row is lost") f.db.run("DELETE FROM builds WHERE id=?", [unrecorded]);
  const watcher = yield* waits(f, app, watch, commit);
  expect(f.starts, "an observe starts nothing").toEqual([]);
  // The new check ends the other way, so its verdict cannot be the other build's.
  const machine = Trial.platform({
    host: { poll: quick },
    job: () => ({ status: Effect.succeed(Trial.exited(standing === "failed" ? 0 : 1)) }),
  });
  yield* machine.serve(f.db, jobs);
  const asker = yield* app.begin();
  yield* ask(f, app, asker, "check", commit);
  const answers = yield* answersOf(app, asker, 1);
  expect(answers).toMatchObject([{ name: standing === "failed" ? "passed" : "failed" }]);
  expect(yield* answersOf(app, watcher, 1)).toEqual(answers);
  expect(f.starts, "the new check's build alone").toHaveLength(1);
});

for (const standing of STANDINGS)
  it.effect.prop(
    "GG4 an observe never says unchecked while the host holds a build that CI's record lacks (" +
      standing +
      ")",
    { commit: CommitId },
    ({ commit }) =>
      offTheRecord(commit, standing).pipe(
        Effect.scoped,
        Effect.provide(NodeServices.layer),
        TestClock.withLive,
      ),
    whole,
  );

it.effect.prop(
  "GG5 a build off CI's record says nothing of another commit",
  { commit: CommitId },
  ({ commit: drawn }) =>
    Effect.gen(function* () {
      const [commit, other] = commitsFrom(drawn, 2);
      const f = yield* scene(commit!, quick, [other!]);
      const app = yield* f.openProject();
      yield* app.local.start(unrecorded, other!, jobs);
      const watcher = yield* app.begin("watcher");
      yield* ask(f, app, watcher, "observe", commit!);
      expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit!));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  whole,
);

// Each leaves a row that cannot say its commit, so the host names the build for every commit.
for (const [damage, evidence] of [
  ["its row is not JSON", "'{'"],
  ["its row names another build", "json_set(evidence,'$.request.build','another')"],
  ["its commit is not a string", "json_set(evidence,'$.request.commit',5)"],
] as const)
  it.effect.prop(
    "GG5 a damaged build that CI's record names holds no observe of another commit (" +
      damage +
      ")",
    { commit: CommitId },
    ({ commit: drawn }) =>
      Effect.gen(function* () {
        const [commit, other] = commitsFrom(drawn, 2);
        const f = yield* scene(commit!, quick, [other!]);
        const watch = looks("observe");
        const app = yield* f.openProject(false, false, false, watch.wrap);
        yield* passing.serve(f.db, jobs);
        const asker = yield* app.begin();
        yield* ask(f, app, asker, "check", commit!);
        expect(yield* answersOf(app, asker, 1)).toEqual(only(f, "passed", commit!));
        const build = f.starts[0]!;
        f.db.run("UPDATE builds SET evidence=" + evidence + " WHERE id=?", [build]);
        expect(yield* app.builds.ofCommit(other!), "the host names it").toEqual([build]);
        const watcher = yield* app.begin("watcher");
        const id = yield* ask(f, app, watcher, "observe", other!);
        expect(yield* answersOf(app, watcher, 1, watch.once(id))).toEqual(
          only(f, "unchecked", other!),
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    whole,
  );

it.effect.prop(
  "GG7 an observe follows a request that lands while it asks the build host",
  { commit: CommitId },
  ({ commit }) =>
    Effect.gen(function* () {
      const f = yield* scene(commit, quick);
      const read = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const app = yield* f.openProject(false, false, false, undefined, (builds) => ({
        ...builds,
        // The host has said what it holds, and the answer is on its way back.
        ofCommit: (of) =>
          builds
            .ofCommit(of)
            .pipe(
              Effect.tap(() =>
                Effect.andThen(Deferred.succeed(read, undefined), Deferred.await(release)),
              ),
            ),
      }));
      const watcher = yield* app.begin("watcher");
      yield* ask(f, app, watcher, "observe", commit);
      yield* Deferred.await(read).pipe(Effect.timeoutOption("5 seconds"));
      expect(yield* Deferred.isDone(read), "it asks the host").toBe(true);
      const asker = yield* app.begin();
      yield* ask(f, app, asker, "check", commit);
      yield* f.nextStart;
      yield* Deferred.succeed(release, undefined);
      yield* settled;
      expect(yield* app.events(watcher.target), "no answer before the verdict").toEqual([]);
      yield* passing.serve(f.db, jobs);
      expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "passed", commit));
      expect(f.starts).toHaveLength(1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
  whole,
);

/** A check that saves its choice, and then asks, while an observe waits. */
const onItsWay = Effect.fnUntraced(function* (commit: CommitId) {
  const f = yield* scene(commit, quick);
  const choice = holding("selected");
  const request = holding("Requested");
  const watch = looks("observe");
  const app = yield* f.openProject(false, false, false, (host) =>
    watch.wrap(choice.wrap(request.wrap(host))),
  );
  const asker = yield* app.begin();
  yield* ask(f, app, asker, "check", commit);
  yield* choice.held;
  const watcher = yield* waits(f, app, watch, commit);
  yield* choice.release;
  yield* request.held;
  yield* settled;
  yield* request.release;
  yield* f.nextStart;
  yield* passing.serve(f.db, jobs);
  expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "passed", commit));
});

const WaitLine = Schema.Struct({
  commit: Schema.String,
  why: Schema.StructWithRest(Schema.Struct({ _tag: Schema.String }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
});
for (const [name, law, tags] of [
  ["a late request", (commit) => lateRequest(commit, "released"), ["Coming"]],
  ["an exited process", exitedOnly, ["Coming"]],
  ["a check on its way", onItsWay, ["Coming"]],
  ["a build off the record", (commit) => offTheRecord(commit, "running"), ["Unrecorded"]],
] satisfies readonly (readonly [
  string,
  (commit: CommitId) => ReturnType<typeof exitedOnly>,
  readonly string[],
])[])
  it.effect.prop(
    "GG8 each change of why an observe waits writes one line of its own (" + name + ")",
    { commit: CommitId },
    ({ commit }) => {
      const lines: (typeof WaitLine.Type)[] = [];
      const logger = Logger.make(({ message }) => {
        // (a check says why it waits too)
        if (!Array.isArray(message) || message[0] !== "CI observe waits") return;
        for (const part of message) if (Schema.is(WaitLine)(part)) lines.push(part);
      });
      return law(commit).pipe(
        Effect.andThen(
          Effect.sync(() => {
            expect(lines.map((line) => line.commit)).toEqual(lines.map(() => commit));
            const reasons = lines.map((line) => JSON.stringify(line.why));
            expect(
              reasons.filter((reason, i) => reason === reasons[i - 1]),
              "no reason twice in a row",
            ).toEqual([]);
            const seen = lines.map((line) => line.why._tag);
            // (the check that ends this wait may give reasons of its own on its way to a build)
            expect(tags.includes("Unrecorded") ? seen.slice(0, 1) : seen).toEqual(tags);
          }),
        ),
        Effect.scoped,
        Effect.provide([NodeServices.layer, Logger.layer([logger])]),
        TestClock.withLive,
      );
    },
    whole,
  );

for (const stop of ["its seat is held", "its build is started"] as const)
  it.effect.prop(
    "GG9 an observe follows the build of a check that ended after its request (" + stop + ")",
    { commit: CommitId },
    ({ commit }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const seat = holding("Seated");
        yield* Effect.scoped(
          Effect.gen(function* () {
            const held = stop === "its seat is held";
            const app = yield* f.openProject(false, false, false, held ? seat.wrap : undefined);
            const asker = yield* app.begin();
            yield* ask(f, app, asker, "check", commit);
            yield* held ? seat.held : f.nextStart;
            yield* endLife(f, app, asker, "released");
            expect(f.starts, "starts before the project closed").toHaveLength(held ? 0 : 1);
          }),
        );
        const app = yield* f.openProject();
        const watcher = yield* app.begin("watcher");
        yield* ask(f, app, watcher, "observe", commit);
        // (time for a look before the build can end)
        yield* settled;
        expect(yield* app.events(watcher.target), "no answer before the verdict").toEqual([]);
        yield* passing.serve(f.db, jobs);
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "passed", commit));
        expect(f.starts, "starts in all").toHaveLength(1);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    whole,
  );

// CA1 to CA11: a check or an observe gets its one answer, or a line says why it waits or stops.
/** Every line that says why a check or an observe waits, or that its work stops. */
const told = () => {
  const waited: { readonly operation: Operation; readonly why: Schema.Json }[] = [];
  const stopped: string[] = [];
  const answered: { readonly commit: string; readonly build: string }[] = [];
  const Answered = Schema.Struct({ commit: Schema.String, build: Schema.String });
  const Stop = Schema.Struct({ commit: Schema.String, why: Schema.NonEmptyString });
  const logger = Logger.make(({ message }) => {
    if (!Array.isArray(message)) return;
    const [title, line] = message;
    for (const operation of OPERATIONS)
      if (title === "CI " + operation + " waits")
        waited.push({ operation, why: Schema.decodeUnknownSync(WaitLine)(line).why });
    if (title === "CI observe answered") answered.push(Schema.decodeUnknownSync(Answered)(line));
    if (title === "CI request stops") stopped.push(Schema.decodeUnknownSync(Stop)(line).why);
  });
  return {
    layer: Logger.layer([logger]),
    stopped,
    answered,
    whys: (operation: Operation) =>
      waited.filter((line) => line.operation === operation).map((line) => line.why),
  };
};
/** Runs one law on a real project host and hands it the lines. */
const hosted = <E>(
  law: (
    log: ReturnType<typeof told>,
  ) => Effect.Effect<void, E, Scope.Scope | Layer.Success<typeof NodeServices.layer>>,
) =>
  Effect.suspend(() => {
    const log = told();
    return law(log).pipe(
      Effect.scoped,
      Effect.provide([NodeServices.layer, log.layer]),
      TestClock.withLive,
    );
  });
/** Waits until this holds, or until it plainly will not. */
const until = (done: () => boolean) =>
  Effect.sleep(quick).pipe(Effect.repeat({ until: done }), Effect.timeoutOption("10 seconds"));

const verdictOf = (commit: CommitId, operation: Operation) => ({
  name: operation === "check" ? "passed" : "unchecked",
  data: { commit },
});
/** What CI's record holds of builds. */
const typesOf = (app: SceneApp) => Effect.map(app.facts, (rows) => rows.map((row) => row.type));
const hostBuilds = (f: Scene) => f.db.run("SELECT id FROM builds", []).length;

/** A check that saved its choice and never asked: its project closed first, once `then` has run. */
const savedOnly = <E>(
  f: Scene,
  commit: CommitId,
  then: (
    app: SceneApp,
    asker: Asker,
    build: Build.BuildId,
  ) => Effect.Effect<void, E, Scope.Scope> = () => Effect.void,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const request = holding("Requested");
      const app = yield* f.openProject(false, false, false, request.wrap);
      const asker = yield* app.begin();
      yield* ask(f, app, asker, "check", commit);
      yield* request.held;
      const [row] = yield* app.inputsAt(1);
      yield* then(app, asker, Build.buildFor(result(row!.body).request));
      return asker;
    }),
  );

for (const standing of ["running", "passed", "failed", "canceled"] as const)
  it.effect.prop(
    "CA1 a check whose build the host holds and CI's record lost gets that build's verdict once (" +
      standing +
      ")",
    inputs,
    ({ commit, code }) =>
      hosted(() =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const outer = yield* Effect.scope;
          const gate = yield* Deferred.make<void>();
          const machine = Trial.platform({
            host: { poll: quick },
            job: (name) => ({
              status: (standing === "running" ? Deferred.await(gate) : Effect.void).pipe(
                Effect.as(Trial.exited(standing === "failed" && name === jobs[1] ? code : 0)),
              ),
            }),
          });
          const asker = yield* savedOnly(
            f,
            commit,
            Effect.fnUntraced(function* (app, _, build) {
              yield* app.local.start(build, commit, jobs);
              const held = Effect.map(app.builds.read(startOf(build, commit)), Option.getOrThrow);
              if (standing === "canceled") yield* app.local.cancel((yield* held).state);
              yield* machine.serve(f.db, jobs).pipe(Scope.provide(outer));
              yield* standing === "running"
                ? until(() => machine.calls.length > 0)
                : Effect.repeat(held, {
                    until: ({ state }) => !BuildHost.HostBuild.guards.HostRunning(state),
                    schedule: Schedule.spaced(quick),
                  });
              expect(yield* typesOf(app), "the record lacks the build").toEqual([]);
            }),
          );
          const verdict = {
            running: { name: "passed", data: { commit } },
            passed: { name: "passed", data: { commit } },
            failed: { name: "failed", data: { why: "tests exit " + code } },
            canceled: { name: "canceled", data: { account: null } },
          }[standing];
          const expected = [{ ...verdict, senders: [f.caller] }];
          for (const open of ["first", "second"])
            yield* Effect.scoped(
              Effect.gen(function* () {
                const app = yield* f.openProject();
                if (standing === "running" && open === "first") {
                  yield* settled;
                  expect(yield* app.events(asker.target), "no answer while it runs").toEqual([]);
                  yield* Deferred.succeed(gate, undefined);
                }
                expect(yield* answersOf(app, asker, 1), open + " open").toEqual(expected);
                const other = yield* app.begin("reader-" + open);
                yield* ask(f, app, other, "observe", commit);
                expect(yield* answersOf(app, other, 1), "another job").toEqual(expected);
                expect(yield* typesOf(app), "the ending is on CI's record").toEqual([
                  "Requested",
                  "Seated",
                  standing === "canceled" ? "Canceled" : "Ended",
                ]);
              }),
            );
          expect(hostBuilds(f), "builds the host holds").toBe(1);
          expect(machine.calls.map((call) => call.job)).toEqual(
            standing === "canceled" ? [] : [...jobs],
          );
        }),
      ),
    whole,
  );

it.effect.prop(
  "CA2 a check asks nothing over a build of another request that the host holds under its id",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const asker = yield* savedOnly(f, commit, (app, _, build) =>
          Effect.suspend(() => {
            // The host refuses another request under an id it was asked for, so this one must have come without the ask.
            f.db.run("DELETE FROM changes WHERE id=?", [build]);
            return app.local.start(build, commit, [jobs[0]]);
          }),
        );
        const app = yield* f.openProject();
        yield* passing.serve(f.db, jobs);
        yield* until(() => log.whys("check").length > 0);
        yield* settled;
        expect(log.whys("check")).toEqual([{ _tag: "Disagrees", record: "host" }]);
        expect(yield* app.events(asker.target), "no answer").toEqual([]);
        expect(yield* typesOf(app), "nothing is asked").toEqual([]);
        expect(f.starts).toEqual([]);
        expect(hostBuilds(f)).toBe(1);
      }),
    ),
  whole,
);

it.effect.prop(
  "CA3 a check whose commit the host lacks says so once, and is answered once the commit is there",
  { commit: CommitId, looked: Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 8 })) },
  ({ commit, looked }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        f.commits.delete(commit);
        const watch = door();
        const app = yield* f.openProject(false, false, false, watch.wrap);
        yield* passing.serve(f.db, jobs);
        const asker = yield* app.begin();
        const reader = yield* app.begin("reader");
        const ids = [
          yield* ask(f, app, asker, "check", commit),
          yield* ask(f, app, reader, "observe", commit),
        ];
        yield* until(() =>
          ids.every((id) => watch.binds.filter((bound) => bound === id).length >= looked),
        );
        expect(watch.binds.length, "both look again").toBeGreaterThanOrEqual(2 * looked);
        for (const each of [asker, reader])
          expect(yield* app.events(each.target), "no answer yet").toEqual([]);
        expect(log.whys("check")).toEqual([{ _tag: "Failing", error: "NoSuchCommit" }]);
        f.commits.add(commit);
        for (const each of [asker, reader])
          expect(yield* answersOf(app, each, 1)).toEqual(only(f, "passed", commit));
        expect(log.whys("check"), "no line more").toHaveLength(1);
        expect(f.starts).toHaveLength(1);
      }),
    ),
  whole,
);

const SECRET = "text only the cause holds";
const secret = () => Redacted.make(new Error(SECRET));
/** Runs each planned fault in place of one call, in order. Every later call goes through. */
const instead = <A, E>(faults: readonly Effect.Effect<A, E>[]) => {
  let next = 0;
  return <A2, E2>(call: Effect.Effect<A2, E2>) =>
    Effect.suspend((): Effect.Effect<A | A2, E | E2> => faults[next++] ?? call);
};
type Refusal = StorageFailed | AdmissionRefused;
/** Puts the planned faults in place of the appends this accepts. */
const appending =
  (
    faults: readonly Effect.Effect<never, Refusal>[],
    of: (stream: string, type: string) => boolean,
  ) =>
  (host: ProjectHost): ProjectHost => {
    const planned = instead(faults);
    return {
      ...host,
      ledger: {
        ...host.ledger,
        append: (stream, id, entry, options) => {
          const call = host.ledger.append(stream, id, entry, options);
          return of(stream, entry.type) ? planned(call) : call;
        },
      },
    };
  };
const binding =
  (faults: readonly Effect.Effect<never, SendFailed>[]) =>
  (host: ProjectHost): ProjectHost => {
    const planned = instead(faults);
    return { ...host, bind: (...args) => planned(host.bind(...args)) };
  };
const answering =
  (faults: readonly Effect.Effect<boolean, SendFailed>[]) =>
  (host: ProjectHost): ProjectHost => {
    const planned = instead(faults);
    return {
      ...host,
      bind: (...args) =>
        Effect.map(host.bind(...args), (original) => ({
          ...original,
          answer: (token, message) => planned(original.answer(token, message)),
        })),
    };
  };
const failing = (error: string) => ({ _tag: "Failing", error });
const kept = () => Effect.fail(new StorageFailed({ cause: secret() }));
// An admission's reason is text its author wrote, so it is as private as a cause.
const barred = () => Effect.fail(new AdmissionRefused({ admission: "law", reason: SECRET }));
const unsent = (reason: "denied" | "unavailable") => () =>
  Effect.fail(new SendFailed({ reason, cause: secret() }));
/** Two faults at one step, in either order and any number, with the reason each one's line gives. */
const steps = {
  bind: {
    whys: [failing("SendFailed: denied"), failing("SendFailed: unavailable")],
    wrap: (order) => binding(order.map((i) => [unsent("denied"), unsent("unavailable")][i]!())),
  },
  choice: {
    whys: [failing("StorageFailed"), failing("AdmissionRefused")],
    wrap: (order) =>
      appending(
        order.map((i) => [kept, barred][i]!()),
        (stream) => stream.startsWith("ci-inputs/"),
      ),
  },
  request: {
    whys: [failing("CiUnavailable: StorageFailed"), failing("CiRefused: AdmissionRefused")],
    wrap: (order) =>
      appending(
        order.map((i) => [kept, barred][i]!()),
        (_, type) => type === "Requested",
      ),
  },
  answer: {
    whys: [{ _tag: "Refused" }, failing("SendFailed: unavailable")],
    wrap: (order) =>
      answering(order.map((i) => [() => Effect.succeed(false), unsent("unavailable")][i]!())),
  },
} satisfies Record<
  string,
  {
    readonly whys: readonly [Schema.Json, Schema.Json];
    readonly wrap: (order: readonly number[]) => (host: ProjectHost) => ProjectHost;
  }
>;
const often = Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 }));

for (const [operation, step] of [
  ["check", "bind"],
  ["observe", "bind"],
  ["observe", "choice"],
  ["check", "request"],
  ["check", "answer"],
  ["observe", "answer"],
] as const)
  it.effect.prop(
    "CA4 a step that keeps failing writes one line a reason, and nothing of what the error wraps (" +
      operation +
      ", " +
      step +
      ")",
    { commit: CommitId, m: often, n: often, first: Schema.Literals([0, 1]) },
    ({ commit, m, n, first }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const { whys, wrap } = steps[step];
          const order = [...Array(m).fill(first), ...Array(n).fill(1 - first)];
          const app = yield* f.openProject(false, false, false, wrap(order));
          yield* passing.serve(f.db, jobs);
          const asker = yield* app.begin();
          yield* ask(f, app, asker, operation, commit);
          expect(yield* answersOf(app, asker, 1)).toEqual([
            { ...verdictOf(commit, operation), senders: [f.caller] },
          ]);
          expect(log.whys(operation)).toEqual([whys[first], whys[1 - first]]);
          expect(JSON.stringify(log.whys(operation))).not.toContain(SECRET);
          expect(yield* app.results).toHaveLength(1);
        }),
      ),
    whole,
  );

for (const stream of ["ci-inputs/", "ci-results/"])
  it.effect.prop(
    "CA5 a step that dies is one line and a new look, never the end of the work (" + stream + ")",
    { commit: CommitId, operation: Schema.Literals(OPERATIONS), times },
    ({ commit, operation, times }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const dies = Array.from({ length: times }, () => Effect.die(new Error(SECRET)));
          const app = yield* f.openProject(
            false,
            false,
            false,
            appending(dies, (at) => at.startsWith(stream)),
          );
          yield* passing.serve(f.db, jobs);
          const asker = yield* app.begin();
          yield* ask(f, app, asker, operation, commit);
          expect(yield* answersOf(app, asker, 1)).toEqual([
            { ...verdictOf(commit, operation), senders: [f.caller] },
          ]);
          expect(log.whys(operation)).toEqual([failing("defect")]);
        }),
      ),
    whole,
  );

for (const operation of OPERATIONS)
  it.effect.prop(
    "CA6 an answer the project does not take is one line, and is given again (" + operation + ")",
    { commit: CommitId, times: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 })) },
    ({ commit, times }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const refusals = Array.from({ length: times }, () => Effect.succeed(false));
          const app = yield* f.openProject(false, false, false, answering(refusals));
          yield* passing.serve(f.db, jobs);
          const asker = yield* app.begin();
          yield* ask(f, app, asker, operation, commit);
          expect(yield* answersOf(app, asker, 1)).toEqual([
            { ...verdictOf(commit, operation), senders: [f.caller] },
          ]);
          expect(log.whys(operation)).toEqual([{ _tag: "Refused" }]);
          expect(yield* app.results).toHaveLength(1);
        }),
      ),
    whole,
  );

/** Appends what one member changes of the project's rooms, or of who may use them. */
const change = Effect.fnUntraced(function* (
  f: Scene,
  ledger: Ledgered,
  stream: string,
  type: string,
  body: Schema.Json,
) {
  const stamp = yield* LedgerMiddleware.stamp(Identity.Stamp).pipe(
    Effect.provide(Identity.stamp),
    Effect.provideService(Identity.Senders, Effect.succeed([f.caller])),
  );
  const metadata = { tree: { project, sentAt: 1 } };
  yield* ledger
    .append(stream, EntryId.make(crypto.randomUUID()), stamp({ type, body, metadata }))
    .pipe(Effect.orDie);
});

/** A room of its own, whose use a law can take from the caller and give back. */
const team = (f: Scene, ledger: Ledgered) => {
  const { actsFor } = Schema.decodeUnknownSync(Schema.Struct({ actsFor: Schema.String }))(f.caller);
  return {
    add: change(f, ledger, Tree.stream, "changed", {
      _tag: "added",
      parent: "public",
      entry: { name: "team", kind: "room", id: "team" },
      access: "inherited",
    }),
    begin: (app: SceneApp, alias?: string) =>
      start(
        {
          ...app,
          prompt: app.runner.fabsh({ packs: new Map([["fabrika", pack]]) }).prompt("/public/team"),
        },
        alias,
      ).pipe(Effect.provideService(SendDoor, f.door)),
    close: change(f, ledger, Tree.stream, "changed", { _tag: "restricted", room: "team" }),
    reopen: Effect.forEach(["reader", "user", "owner"], (relation) =>
      change(f, ledger, Permissions.STREAM, relation === "owner" ? "First" : "Write", {
        object: "room:team",
        relation,
        subject: "human:" + actsFor,
      }),
    ),
  };
};

for (const operation of OPERATIONS)
  it.effect.prop(
    "CA6 an answer refused because its sender lost the room is one line, and is given once the room is back (" +
      operation +
      ")",
    { commit: CommitId },
    ({ commit }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          let answers = 0;
          // The room is lost after `bind` has let the sender through, just before the answer.
          const app = yield* f.openProject(false, false, false, (host) => ({
            ...host,
            bind: (...args) =>
              Effect.map(host.bind(...args), (original) => ({
                ...original,
                answer: (token, message) =>
                  Effect.suspend(() =>
                    answers++ === 0 ? team(f, host.ledger).close : Effect.void,
                  ).pipe(Effect.andThen(original.answer(token, message))),
              })),
          }));
          const room = team(f, app.ledger);
          yield* room.add;
          yield* passing.serve(f.db, jobs);
          const asker = yield* room.begin(app);
          yield* ask(f, app, asker, operation, commit);
          yield* until(() => answers > 0);
          yield* settled;
          expect(answers, "the answer was tried").toBe(1);
          expect(yield* app.events(asker.target), "no answer yet").toEqual([]);
          yield* room.reopen;
          expect(yield* answersOf(app, asker, 1)).toEqual([
            { ...verdictOf(commit, operation), senders: [f.caller] },
          ]);
          expect(log.whys(operation)).toEqual([failing("SendFailed: denied")]);
          expect(yield* app.results).toHaveLength(1);
        }),
      ),
    whole,
  );

it.effect.prop(
  "CA7 a check saved under other jobs asks for nothing, says to send a new check, and holds back no other",
  { commit: CommitId, uncounted: Schema.Literals(jobs) },
  ({ commit, uncounted }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        yield* passing.serve(f.db, jobs);
        const asker = yield* savedOnly(f, commit);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.openProject(false, uncounted);
            yield* until(() => log.whys("check").length > 0);
            yield* settled;
            expect(yield* typesOf(app), "nothing is asked").toEqual([]);
            // The person does what the line says, and another job looks.
            const again = yield* app.begin("again");
            yield* ask(f, app, again, "check", commit);
            expect(yield* answersOf(app, again, 1), "a new check").toEqual(
              only(f, "passed", commit),
            );
            const reader = yield* app.begin("reader");
            yield* ask(f, app, reader, "observe", commit);
            expect(yield* answersOf(app, reader, 1), "an observe").toEqual(
              only(f, "passed", commit),
            );
            expect(yield* app.events(asker.target), "the old check still waits").toEqual([]);
            expect(f.starts, "the new check's build alone").toHaveLength(1);
            expect(log.whys("check")).toEqual([expect.objectContaining({ _tag: "OtherJobs" })]);
            expect(JSON.stringify(log.whys("check"))).toMatch(/send a new check/iu);
          }),
        );
        const app = yield* f.openProject();
        expect(yield* answersOf(app, asker, 1), "its own jobs are back").toEqual(
          only(f, "passed", commit),
        );
        expect(f.starts).toHaveLength(2);
      }),
    ),
  whole,
);

/** What a saved row says while it is damaged, and why its request waits then. */
const damages = (other: CommitId, build: Build.BuildId) => {
  const change = (fields: Schema.JsonObject) => (got: Got) =>
    Option.map(got, (entry) => ({
      ...entry,
      body: { ...Schema.decodeUnknownSync(Schema.JsonObject)(entry.body), ...fields },
    }));
  const disagrees = (record: string) => ({ _tag: "Disagrees", record });
  const of = { commit: other };
  return {
    "its choice": ["ci-inputs/", change(of), disagrees("choice")],
    "its choice names no request": ["ci-inputs/", change({ request: null }), disagrees("request")],
    "its request": ["ci/", change(of), disagrees("request")],
    "its request is hidden": ["ci/", () => Option.none(), { _tag: "Unrecorded", builds: [build] }],
    "its result": ["ci-results/", change(of), disagrees("result")],
    "its result says unchecked": [
      "ci-results/",
      change({ outcome: { _tag: "unchecked", commit: other } }),
      disagrees("result"),
    ],
  } satisfies Record<string, readonly [string, (got: Got) => Got, Schema.Json]>;
};

for (const [operation, damage] of [
  ["check", "its choice"],
  ["observe", "its choice"],
  ["check", "its choice names no request"],
  ["check", "its request"],
  ["observe", "its request"],
  ["observe", "its request is hidden"],
  ["check", "its result"],
  ["observe", "its result"],
  ["check", "its result says unchecked"],
] as const)
  it.effect.prop(
    "CA8 a saved row that contradicts its request gives no answer and one line, until it reads right (" +
      operation +
      ", " +
      damage +
      ")",
    { commit: CommitId },
    ({ commit: drawn }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const [commit, other] = commitsFrom(drawn, 2);
          const f = yield* scene(commit!, quick, [other!]);
          const late = damage.startsWith("its result");
          const asker = yield* Effect.scoped(
            Effect.gen(function* () {
              const app = yield* f.openProject(false, false, late);
              const checker = yield* app.begin();
              yield* ask(f, app, checker, "check", commit!);
              yield* f.nextStart;
              const reader = yield* app.begin("reader");
              if (operation === "observe") yield* ask(f, app, reader, "observe", commit!);
              const count = operation === "observe" ? 2 : 1;
              yield* app.inputsAt(count);
              if (late) {
                yield* passing.serve(f.db, jobs);
                yield* app.resultsAt(count);
              }
              return operation === "observe" ? reader : checker;
            }),
          );
          const [prefix, change, why] = damages(other!, f.starts[0]!)[damage];
          let damaged = true;
          const app = yield* f.openProject(false, false, false, (host) => ({
            ...host,
            ledger: reading(host.ledger, prefix, (got) => (damaged ? change(got) : got)),
          }));
          yield* passing.serve(f.db, jobs);
          yield* until(() => log.whys(operation).length > 0);
          yield* settled;
          expect(yield* app.events(asker.target), "no answer").toEqual([]);
          damaged = false;
          expect(yield* answersOf(app, asker, 1), "it reads right").toEqual(
            only(f, "passed", commit!),
          );
          expect(log.whys(operation)).toEqual([why]);
          expect(f.starts).toHaveLength(1);
        }),
      ),
    whole,
  );

const pause = (f: Scene, asker: Asker) =>
  asker.prompt.line("pause @after").pipe(
    Effect.provideService(SendDoor, f.door),
    Effect.map((sent) => expect(sent._tag).toBe("accepted")),
  );

it.effect.prop(
  "CA9 a check first seen while its job is paused starts nothing until the job goes on",
  { commit: CommitId, opens: Schema.Literals([1, 2]) },
  ({ commit, opens }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        yield* passing.serve(f.db, jobs);
        const asker = yield* Effect.scoped(
          Effect.gen(function* () {
            const reached = yield* Deferred.make<void>();
            const app = yield* f.openProject(false, false, false, (host) => ({
              ...host,
              bind: () => Deferred.succeed(reached, undefined).pipe(Effect.andThen(Effect.never)),
            }));
            const asker = yield* app.begin();
            yield* ask(f, app, asker, "check", commit);
            yield* Deferred.await(reached);
            yield* pause(f, asker);
            return asker;
          }),
        );
        const paused = Effect.fnUntraced(function* (open: number) {
          const app = yield* f.openProject();
          yield* Effect.raceFirst(
            until(() => log.whys("check").length >= open),
            f.nextStart,
          );
          yield* settled;
          expect(f.starts, "no start in the pause").toEqual([]);
          expect(yield* typesOf(app), "nothing is asked in the pause").toEqual([]);
          expect(log.whys("check")).toEqual(Array(open).fill({ _tag: "Paused" }));
          return app;
        });
        if (opens === 2) yield* Effect.scoped(paused(1));
        const app = yield* paused(opens);
        const prompt = yield* app.prompt.pipe(Effect.provideService(SendDoor, f.door));
        const resumed = yield* prompt
          .line("resume @after")
          .pipe(Effect.provideService(SendDoor, f.door));
        expect(resumed._tag).toBe("accepted");
        expect(yield* answersOf(app, asker, 1)).toEqual(only(f, "passed", commit));
        expect(f.starts).toHaveLength(1);
      }),
    ),
  whole,
);

for (const standing of ["request on record", "started", "record lost"] as const)
  it.effect.prop(
    "CA9 a check asked for before its job was paused is answered in the pause (" + standing + ")",
    { commit: CommitId },
    ({ commit }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const asker =
            standing === "record lost"
              ? yield* savedOnly(f, commit, (app, asker, build) =>
                  Effect.andThen(app.local.start(build, commit, jobs), pause(f, asker)),
                )
              : yield* Effect.scoped(
                  Effect.gen(function* () {
                    const seat = holding("Seated");
                    const held = standing === "request on record";
                    const app = yield* f.openProject(
                      false,
                      false,
                      false,
                      held ? seat.wrap : undefined,
                    );
                    const asker = yield* app.begin();
                    yield* ask(f, app, asker, "check", commit);
                    yield* held ? seat.held : f.nextStart;
                    yield* pause(f, asker);
                    return asker;
                  }),
                );
          const app = yield* f.openProject();
          yield* passing.serve(f.db, jobs);
          expect(yield* answersOf(app, asker, 1)).toEqual(only(f, "passed", commit));
          expect(log.whys("check"), "it never waits on the pause").toEqual([]);
          expect(hostBuilds(f), "builds the host holds").toBe(1);
        }),
      ),
    whole,
  );

it.effect.prop(
  "CA9 a check still waiting for its commit starts nothing once an owner of its job is closing",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        f.commits.delete(commit);
        const app = yield* f.openProject();
        const asker = yield* app.begin();
        yield* ask(f, app, asker, "check", commit);
        yield* until(() => log.whys("check").length > 0);
        const { owner } = asker.target;
        const room = (yield* ProcessLedger.registrationsOn(app.ledger)).find(
          ({ holder }) => holder?.id === owner,
        )?.holder?.process;
        if (!room) return yield* Effect.die("missing owner");
        const closing = { ...asker, target: { ...asker.target, name: room, id: owner } };
        yield* endLife(f, app, closing, "closing");
        yield* settled;
        f.commits.add(commit);
        yield* settled;
        expect(f.starts, "nothing starts").toEqual([]);
        expect(yield* typesOf(app), "nothing is asked").toEqual([]);
        expect(yield* app.events(asker.target), "no answer").toEqual([]);
        expect(log.whys("check")).toEqual([failing("NoSuchCommit"), { _tag: "Closing" }]);
      }),
    ),
  whole,
);

for (const operation of OPERATIONS)
  it.effect.prop(
    "CA10 a request is accepted exactly when its commit is a full commit id (" + operation + ")",
    {
      commit: CommitId,
      at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 39 })),
      capital: Schema.Literals(["A", "B", "C", "D", "E", "F"]),
      past: Schema.String.check(Schema.isPattern(/^[g-z]$/u)),
    },
    ({ commit, at, capital, past }) =>
      hosted(() =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const app = yield* f.openProject();
          const asker = yield* app.begin();
          const put = (text: string, skip = 1) =>
            commit.slice(0, at) + text + commit.slice(at + skip);
          const typed = {
            "a digit cut": put(""),
            "a digit added": put("0", 0),
            "a capital": put(capital),
            "a letter past f": put(past),
          };
          const texts = {
            whole: commit as string,
            ...typed,
            "a space before": " " + commit,
            "a space after": commit + " ",
            "a line end": commit + "\n",
          };
          for (const [name, text] of Object.entries(texts)) {
            const sent = yield* app.runner
              .submit(asker.to, Program.DeliveryId.make(name.replaceAll(" ", "-")), {
                _tag: operation,
                data: { commit: text },
              })
              .pipe(Effect.provideService(SendDoor, f.door));
            expect(sent, name).toMatchObject(
              Schema.is(CommitId)(text)
                ? { _tag: "accepted" }
                : { _tag: "refused", reason: "invalid" },
            );
          }
          for (const [name, text] of Object.entries(typed)) {
            const line = "@after " + operation + " --commit " + text;
            const start = line.length - text.length;
            expect(
              yield* asker.send(operation, text, "typed-" + name.replaceAll(" ", "-")),
              name,
            ).toMatchObject({
              _tag: "refused",
              fault: { code: "value-type", range: { start, end: line.length } },
            });
          }
          yield* app.inputsAt(1);
          yield* settled;
          const Asked = Schema.Struct({
            message: Schema.Struct({
              _tag: Schema.Literal(operation),
              data: Schema.Struct({ commit: Schema.String }),
            }),
          });
          const inbox = yield* Stream.runCollect(
            app.ledger.read(InboxLedger.streamOf(asker.target.name), Revision.make(0)),
          );
          const saved = inbox.map((row) => row.body).filter(Schema.is(Asked));
          expect(saved.map((body) => body.message.data.commit)).toEqual([commit]);
          const choices = yield* Stream.runCollect(
            app.ledger.read("ci-inputs/sample", Revision.make(0)),
          );
          expect(choices.map((row) => row.body)).toMatchObject([{ commit }]);
        }),
      ),
    whole,
  );

for (const reason of ["another use has its choice", "its process ended"] as const)
  it.effect.prop(
    "CA11 work that stops without an answer says so (" + reason + ")",
    { commit: CommitId, operation: Schema.Literals(OPERATIONS) },
    ({ commit, operation }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const alone = yield* provider(f);
          const { app, asker, id, host } = yield* asked(f, operation, commit);
          // (an observe has its own answer first, so its own work is over)
          if (operation === "observe") yield* app.published(asker.target, 1);
          if (reason === "its process ended") yield* endLife(f, app, asker, "closing");
          const before = log.stopped.length;
          const hand = yield* alone(host);
          yield* hand(asker.target.id, operation, { commit, id, token: crypto.randomUUID() });
          yield* until(() => log.stopped.length > before);
          yield* settled;
          expect(log.stopped.length - before, "one line").toBe(1);
        }),
      ),
    whole,
  );

// The build has no other way to start: nobody asks again, nothing else runs, and the project stays open.
it.effect("CA12 scenario: a check whose build could not be seated once is still answered", () =>
  hosted(() =>
    Effect.gen(function* () {
      const commit = CommitId.make("1".repeat(40));
      let failed = 0;
      const f = yield* scene(commit, quick);
      const app = yield* f.openProject(false, false, false, (host) => ({
        ...host,
        ledger: {
          ...host.ledger,
          append: (stream, id, entry, options) =>
            entry.type === "Seated" && failed++ === 0
              ? Effect.fail(new StorageFailed({ cause: Redacted.make("planned") }))
              : host.ledger.append(stream, id, entry, options),
        },
      }));
      yield* passing.serve(f.db, jobs);
      const asker = yield* app.begin();
      yield* ask(f, app, asker, "check", commit);
      expect(yield* answersOf(app, asker, 1)).toEqual(only(f, "passed", commit));
      expect(f.starts, "one start").toHaveLength(1);
      expect(failed, "the save that failed, and the one that worked").toBe(2);
    }),
  ),
);

// Four builds fill the slots and a fifth waits. The first one ends, and the answer to that one save is lost. The other three do not end until the fifth has started.
it.effect(
  "CA13 scenario: the answer to a saved ending is lost, and the next build still starts",
  () =>
    hosted(() =>
      Effect.gen(function* () {
        const commits = Array.from({ length: 5 }, (_, i) =>
          CommitId.make(String(i + 1).repeat(40)),
        );
        let endings = 0;
        const one = yield* Deferred.make<void>();
        const rest = yield* Deferred.make<void>();
        const f = yield* scene(commits[0]!, quick, commits);
        const app = yield* f.openProject(false, false, false, (host) => ({
          ...host,
          ledger: {
            ...host.ledger,
            append: (stream, id, entry, options) => {
              const save = host.ledger.append(stream, id, entry, options);
              return entry.type === "Ended" && endings++ === 0
                ? Effect.andThen(
                    save,
                    Effect.fail(new StorageFailed({ cause: Redacted.make("planned") })),
                  )
                : save;
            },
          },
        }));
        // The builds run side by side, so a job's own checkout says which build it is of.
        const ofFirst = () => {
          const here = machine.calls.at(-1)?.cwd;
          return machine.calls.some(({ cwd, head }) => cwd === here && head === commits[0]);
        };
        const machine: ReturnType<typeof Trial.platform> = Trial.platform({
          host: { poll: quick },
          job: () => ({
            status: Effect.as(Deferred.await(ofFirst() ? one : rest), Trial.exited(0)),
          }),
        });
        yield* machine.serve(f.db, jobs);
        const asker = yield* app.begin();
        for (const [i, commit] of commits.entries())
          expect((yield* asker.send("check", commit, "check" + i))._tag).toBe("accepted");
        yield* until(() => f.starts.length === 4);
        yield* settled;
        expect(f.starts, "the slots are full").toHaveLength(4);
        yield* Deferred.succeed(one, undefined);
        yield* until(() => f.starts.length === 5);
        expect(f.starts, "the fifth starts").toHaveLength(5);
        expect(endings, "one save of one ending").toBe(1);
        yield* Deferred.succeed(rest, undefined);
        expect(yield* answersOf(app, asker, 5)).toHaveLength(5);
        expect(new Set(f.starts).size, "each build starts once").toBe(5);
        expect(f.starts).toHaveLength(5);
      }),
    ),
);

/** Both files a member can save of the project's room, as text, without the private receipts of their own inputs. */
const exported = (f: Effect.Success<ReturnType<typeof scene>>, app: SceneApp) =>
  Effect.gen(function* () {
    const posts = app.runner.posts!;
    const pin = yield* posts.open("/public");
    return yield* Effect.forEach(["jsonl", "text"] as const, (format) =>
      posts.exportRoom(pin, { format, includeMine: false }).pipe(Effect.map(({ body }) => body)),
    );
  }).pipe(Effect.provideService(SendDoor, f.door));

// Plant: remove the words from the program's `failed`, and the failed cases are red: the file has no row.
for (const [ending, result, said] of [
  ["both jobs fail", "failed", "failed lint, tests"],
  ["one job fails", "failed", "failed tests"],
  ["passed", "passed", "passed "],
  ["canceled", "canceled", "canceled by octocat"],
  ["canceled by nobody known", "canceled", "canceled. The code host does not say who did it."],
] as const)
  it.effect.prop(
    "W7 the room's files tell how a real check ended, also after a restart, and nothing of its log (" +
      ending +
      ")",
    inputs,
    ({ commit, code }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const log = "log-sentinel exit 1\n\nlog-sentinel exit 2, other exit 3";
        const machine = Trial.platform({
          host: { poll: quick },
          job: (name) => ({
            status: Effect.succeed(
              Trial.exited(
                ending === "both jobs fail" || (ending === "one job fails" && name === jobs[1])
                  ? code
                  : 0,
              ),
            ),
            stdout: Stream.make(Buffer.from(log)),
          }),
        });
        const files = yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.openProject();
            const { target, send } = yield* app.begin();
            expect((yield* send("check", commit, "check"))._tag).toBe("accepted");
            yield* f.nextStart;
            if (result === "canceled")
              yield* Layer.build(f.as(ending === "canceled" ? "octocat" : undefined)).pipe(
                Effect.flatMap((ctx) =>
                  Effect.gen(function* () {
                    const saved = yield* app.builds.read(startOf(f.starts[0]!, commit));
                    yield* Context.get(ctx, BuildHost.BuildHost).cancel(
                      Option.getOrThrow(saved).state,
                    );
                  }),
                ),
              );
            yield* machine.serve(f.db, jobs);
            const [event] = yield* app.published(target, 1);
            expect(event?.event).toMatchObject({ name: result });
            // Listeners still get the whole of it.
            if (result === "failed")
              expect(JSON.stringify(event?.event)).toContain("log-sentinel exit 1");
            return { target, bodies: yield* exported(f, app) };
          }),
        );
        const text = result === "passed" ? said + commit.slice(0, 7) : said;
        const [json, plain] = files.bodies;
        const rows = json!
          .split("\n")
          .slice(0, -1)
          .map((line) => Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject))(line));
        const from = { author: "after", job: files.target.id, starter: "member" };
        const saved = { at: expect.any(Number), occurrence: expect.any(String) };
        expect(rows).toEqual([
          { ...from, ...saved, _tag: "notice", text: "running" },
          { ...from, ...saved, _tag: "step", result, text },
        ]);
        expect(plain!.split("\n").slice(1)).toEqual([
          ...rows.map((row) =>
            [
              row.occurrence,
              row.at,
              row._tag,
              "after",
              files.target.id,
              "started by member: " + String(row.text),
            ].join(" · "),
          ),
          "",
        ]);
        for (const body of files.bodies) expect(body).not.toContain("sentinel");
        const again = yield* f.openProject();
        expect(yield* exported(f, again)).toEqual(files.bodies);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    depth,
  );

/** One frame at a time from the product's own Node terminal, given no update stream: what it shows comes from its own follow. */
const screen = Effect.fnUntraced(function* (
  shell: Parameters<typeof terminal>[0],
  door: SendDoor["Service"],
) {
  const keys = yield* Queue.unbounded<Terminal.UserInput, Cause.Done>();
  const sizes = yield* Queue.unbounded<Terminal.Size, Cause.Done>();
  const frames = yield* Queue.unbounded<string>();
  yield* Queue.offer(sizes, { columns: 160, rows: 24 });
  const shown: string[] = [];
  const fiber = yield* terminal(shell, "/public", Stream.empty).pipe(
    Effect.provideService(SendDoor, door),
    Effect.provideService(
      Terminal.Terminal,
      Terminal.make({
        rows: Effect.succeed(24),
        columns: Effect.succeed(160),
        size: Effect.succeed(sizes),
        readInput: Effect.succeed(keys),
        readLine: Effect.die("no line"),
        display: (frame) => Effect.asVoid(Queue.offer(frames, frame)),
      }),
    ),
    Effect.provideService(TerminalCapabilities.TerminalCapabilities, {
      canPrompt: true,
      canAnimate: true,
      canColor: false,
    }),
    Effect.forkScoped,
  );
  const see = (part: string) =>
    Effect.gen(function* () {
      while (!shown.join("").includes(part)) shown.push(yield* Queue.take(frames));
    }).pipe(
      Effect.raceFirst(Fiber.join(fiber).pipe(Effect.andThen(Effect.die("terminal closed")))),
      Effect.timeoutOrElse({
        duration: "25 seconds",
        orElse: () => Effect.die("never shown: " + part + "\n" + shown.join("")),
      }),
    );
  return { shown, see };
});

// The whole path of the file above, to a person's screen: the real program, the real build record, a project file, and a member's own computer
// over loopback TLS. An account of the code host can hold anything.
// Plants: let the prompt read only a publication's own words, and it says `failed`; print a row's text as it came.
for (const [ending, account, line] of [
  ["one job fails", undefined, "failed tests"],
  ["canceled", "octo\u202ecat\u001b[2J", "canceled by octo\\u202ecat\\u001b[2J"],
] as const)
  it.effect.prop(
    "W8 a joined prompt tells how a real check ended, in the words of its program, and nothing of its log (" +
      ending +
      ")",
    { commit: CommitId },
    ({ commit }) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick, [], undefined, undefined, true);
        const original = dns.lookup;
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            vi.spyOn(dns, "lookup").mockImplementation((host, ...args) => {
              if (host !== "mini.local" && host !== "127.0.0.1")
                throw new Error("unexpected network");
              Reflect.apply(original, dns, ["127.0.0.1", ...args]);
            }),
          ),
          (spy) => Effect.sync(() => spy.mockRestore()),
        );
        const app = yield* f.openProject();
        const { gateway } = app.runner;
        if (!gateway || !f.device) return yield* Effect.die("no way in for a member");
        const owner = HumanId.make("member");
        const home = f.dir + "/laptop";
        const binding = yield* gateway.register(
          yield* preparePersonal(project, owner, f.device, home),
        );
        const address = { hostname: "mini.local", bind: "127.0.0.1", port: 0 };
        const input = JSON.stringify(yield* gateway.setup({ name: "rows", ...address }));
        const laptop = yield* openHost({
          computer: Computer.cases.personal.make({
            project,
            place: Process.Place.make("personal"),
            owner,
          }),
          file: home + "/history.db",
          programs: [],
          senders: [binding.sender],
        });
        const { remote } = yield* (yield* laptop.attach(binding, [])).connect(input);
        const s = yield* screen(laptop.fabsh({ remote }), laptop.fileDoor!);
        yield* s.see("> ");
        const machine = Trial.platform({
          host: { poll: quick },
          job: (name) => ({
            status: Effect.succeed(Trial.exited(!account && name === jobs[1] ? 7 : 0)),
            stdout: Stream.make(Buffer.from("log-sentinel exit 1\n\nlog-sentinel exit 2")),
          }),
        });
        const { target, send } = yield* app.begin();
        expect((yield* send("check", commit, "check"))._tag).toBe("accepted");
        yield* f.nextStart;
        if (account) {
          const ctx = yield* Layer.build(f.as(account));
          const saved = yield* app.builds.read(startOf(f.starts[0]!, commit));
          yield* Context.get(ctx, BuildHost.BuildHost).cancel(Option.getOrThrow(saved).state);
        }
        yield* machine.serve(f.db, jobs);
        yield* app.published(target, 1);
        yield* s.see("  " + line + (account ? "" : "\r\n"));
        const all = s.shown.join("");
        expect(all).toContain("after    ·  running");
        expect(all).not.toContain("sentinel");
        expect(all).not.toContain("cat\u001b[2J");
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer), TestClock.withLive),
    // One run crosses a TLS connection and waits on a real clock. The draw is only the commit.
    { arbitrary: { runs: 1 } },
  );

// Plants: take the hosts when a runner opens; return them with the ports.
it.live(
  "L8 scenario: the installer takes its hosts when it is installed, so the services of the runner name none of them",
  () =>
    Effect.gen(function* () {
      const probed = probe([
        { service: ci.Check, contract: ci.check },
        { service: ci.Observe, contract: ci.observe },
      ]);
      const version = ProgramVersion.make("c".repeat(64));
      const both = yield* assemble("fabrika", [
        { path: "ci.fab.ts", version, load: Effect.succeed({ ...ci, version }) },
        probed.file,
      ]);
      const f = yield* scene(CommitId.make("a".repeat(40)), quick, [], undefined, both);
      const app = yield* f.openProject(
        false,
        false,
        false,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        yield* f.beside("probe"),
      );
      const prompt = yield* app.prompt.pipe(Effect.provideService(SendDoor, f.door));
      const type = (line: string) =>
        prompt.line(line).pipe(Effect.provideService(SendDoor, f.door));
      expect((yield* type("from /packs/fabrika use probe"))._tag).toBe("local");
      expect((yield* type("probe as p"))._tag).toBe("accepted");
      const [keys] = yield* probed.found(1);
      expect(app.ports).toEqual([ci.Check.key, ci.Observe.key]);
      expect(keys).toContain(ci.Check.key);
      expect(keys).not.toContain(Local.Builds.key);
      expect(keys).not.toContain(BuildHost.BuildHost.key);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto))),
);

// AC1 to AC11: an observe waits for every accepted check that can still bring a build, and for no other.
/** Holds each check just before the installer hears of it, until the law lets them through or its project closes. */
const handover = () => {
  const reached = Deferred.makeUnsafe<void>();
  const gate = Deferred.makeUnsafe<boolean>();
  const wrap =
    (call: Handing): Handing =>
    (input) =>
      Deferred.succeed(reached, undefined).pipe(
        Effect.andThen(Deferred.await(gate)),
        Effect.andThen((through) => (through ? call(input) : Effect.void)),
      );
  return {
    wrap,
    reached: Deferred.await(reached),
    release: Deferred.succeed(gate, true),
    /** A project does not close while a check is being handed over, so a law that closes one asks for this once it is open. */
    dropAtClose: Effect.addFinalizer(() => Deferred.succeed(gate, false)),
  };
};

it.effect.prop(
  "AC1 a check accepted before a restart is waited for until it is handed over, and its build answers",
  { commit: CommitId, opens: Schema.Literals([1, 2]) },
  ({ commit, opens }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const asker = yield* Effect.scoped(
          Effect.gen(function* () {
            const choice = holding("selected");
            const app = yield* f.openProject(false, false, false, choice.wrap);
            const asker = yield* app.begin();
            yield* ask(f, app, asker, "check", commit);
            yield* choice.held;
            return asker;
          }),
        );
        const open = Effect.fnUntraced(function* (nth: number) {
          const hand = handover();
          const watch = looks("observe");
          const app = yield* f.openProject(
            false,
            false,
            false,
            watch.wrap,
            undefined,
            undefined,
            hand.wrap,
          );
          yield* hand.dropAtClose;
          const watcher = yield* waits(f, app, watch, commit, app.begin("watcher" + nth));
          return { app, hand, watcher };
        });
        if (opens === 2) yield* Effect.scoped(open(1));
        const { app, hand, watcher } = yield* open(opens);
        const whys = log.whys("observe");
        expect(whys, "a line for each open of each observe").toHaveLength(opens === 1 ? 1 : 3);
        expect(whys).toEqual(whys.map(() => coming([asker, "live"])));
        expect(f.starts, "no build yet").toEqual([]);
        yield* hand.release;
        yield* passing.serve(f.db, jobs);
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "passed", commit));
        expect(yield* answersOf(app, asker, 1)).toEqual(only(f, "passed", commit));
        expect(f.starts).toHaveLength(1);
      }),
    ),
  whole,
);

it.effect.prop(
  "AC2 a check whose service used up its restarts is waited for, also after another open, and a new check answers",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        let handed = 0;
        const dies = (): Handing => () =>
          Effect.suspend(() => {
            handed++;
            return Effect.die(new Error("planned"));
          });
        const open = Effect.fnUntraced(function* (alias: string, handing?: typeof dies) {
          const watch = looks("observe");
          const app = yield* f.openProject(
            false,
            false,
            false,
            watch.wrap,
            undefined,
            undefined,
            handing,
            [1],
          );
          return { app, look: waits(f, app, watch, commit, app.serve(alias)) };
        });
        const keeper = yield* Effect.scoped(
          Effect.gen(function* () {
            const { app, look } = yield* open("first", dies);
            const keeper = yield* app.serve("keeper");
            yield* ask(f, app, keeper, "check", commit);
            const life = Stream.runCollect(
              app.ledger.read(ProcessLedger.streamOf(keeper.target.name), Revision.make(0)),
            ).pipe(Effect.map((rows) => rows.map((row) => row.type)));
            yield* Effect.repeat(life, {
              until: (types) => types.includes("ended"),
              schedule: Schedule.spaced(quick),
            }).pipe(Effect.timeoutOption("10 seconds"));
            expect(yield* life, "its restarts ran out, and it keeps its name").toEqual([
              "starting",
              "started",
              "exited",
              "owed",
              "started",
              "exited",
              "ended",
            ]);
            expect(handed).toBe(2);
            yield* look;
            expect(log.whys("observe")).toEqual([coming([keeper, "held"])]);
            return keeper;
          }),
        );
        const { app, look } = yield* open("second");
        const watcher = yield* look;
        const whys = log.whys("observe");
        expect(whys).toEqual(whys.map(() => coming([keeper, "held"])));
        expect(f.starts, "nothing was built").toEqual([]);
        yield* passing.serve(f.db, jobs);
        const later = yield* app.serve("later");
        yield* ask(f, app, later, "check", commit);
        expect(yield* answersOf(app, later, 1)).toEqual(only(f, "passed", commit));
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "passed", commit));
        expect(f.starts, "the new check's build alone").toHaveLength(1);
      }),
    ),
  whole,
);

/** The process of a check goes down with no restart left, by the facts its runner writes, and `rise` is its next life. */
const falling = Effect.fnUntraced(function* (f: Scene, app: SceneApp, asker: Asker) {
  const stream = ProcessLedger.streamOf(asker.target.name);
  const rows = yield* Stream.runCollect(app.ledger.read(stream, Revision.make(0)));
  const life = rows.map(({ body }) => body).find(Schema.is(ProcessLedger.Started));
  if (!life) return yield* Effect.die("missing start");
  const { pid } = life;
  const reason = { _tag: "defect", class: "Stop" };
  return {
    fall: Effect.andThen(
      fact(f, app, asker, { _tag: "exited", pid, down: true, reason }),
      fact(f, app, asker, { _tag: "ended", pid }),
    ),
    rise: fact(f, app, asker, {
      ...Schema.decodeUnknownSync(Schema.JsonObject)(life),
      _tag: "started",
      pid: crypto.randomUUID(),
    }),
  };
});
/** Counts how often the installer looks where a process stands. */
const standing = () => {
  const seen = new Map<string, number>();
  const wrap = (host: ProjectHost): ProjectHost => ({
    ...host,
    ledger: {
      ...host.ledger,
      transaction: (step) =>
        host.ledger.transaction((tx) =>
          step({
            ...tx,
            head: (stream) => {
              seen.set(stream, (seen.get(stream) ?? 0) + 1);
              return tx.head(stream);
            },
          }),
        ),
    },
  });
  return {
    wrap,
    of: ({ target: { name } }: Asker) => seen.get(ProcessLedger.streamOf(name)) ?? 0,
  };
};

// Plants: read held as gone, and the first one's work ends while it is down; look again each poll while it is held.
// Handed over again only while it is down, nothing repairs a work that ended, so that case is in each run.
it.effect.prop(
  "AC12 while one check's process is down another check is answered, the first is looked at no more as time goes by, and is answered once when it is back, though it is handed over again around the restart",
  { commit: CommitId, again: Schema.Literals(["while down", "once back", "both"]) },
  ({ commit: drawn, again: other }) =>
    Effect.forEach(new Set(["while down", other] as const), (again) =>
      hosted((log) =>
        Effect.gen(function* () {
          const [commit, theirs] = commitsFrom(drawn, 2);
          const f = yield* scene(commit!, quick, [theirs!]);
          const standings = standing();
          const app = yield* f.openProject(false, false, false, standings.wrap);
          const first = yield* app.begin("first");
          const second = yield* app.begin("second");
          const { fall, rise } = yield* falling(f, app, first);
          const mail = Effect.map(
            Stream.runCollect(
              app.ledger.read(InboxLedger.streamOf(first.target.name), Revision.make(0)),
            ),
            (rows) => rows.length,
          );
          yield* ask(f, app, first, "check", commit!);
          yield* f.nextStart;
          const saved = yield* mail;
          const resend = app.hand(first.target.id, app.asked[0]!);
          yield* fall;
          yield* passing.serve(f.db, jobs);
          yield* ask(f, app, second, "check", theirs!);
          expect(yield* answersOf(app, second, 1)).toEqual(only(f, "passed", theirs!));
          if (again !== "once back") yield* resend;
          const held = { _tag: "Held", process: first.target.name };
          yield* until(() => log.whys("check").some((why) => Equal.equals(why, held)));
          yield* settled;
          expect(log.whys("check"), "it says whom it waits for").toContainEqual(held);
          const looks = standings.of(first);
          expect(looks).toBeGreaterThan(0);
          yield* settled;
          yield* settled;
          expect(standings.of(first), "a longer hold costs no more looks").toBe(looks);
          expect(yield* mail, "nothing while it is down").toBe(saved);
          yield* rise;
          if (again !== "while down") yield* resend;
          yield* mail.pipe(
            Effect.repeat({
              until: (count) => count > saved,
              schedule: Schedule.spaced(quick),
            }),
            Effect.timeoutOption("10 seconds"),
          );
          yield* settled;
          expect(yield* mail, "one answer").toBe(saved + 1);
          expect(new Set(f.starts).size, "one build each").toBe(2);
        }),
      ),
    ),
  whole,
);

// Plant: wait for the next look alone, and the answer comes a minute late.
for (const end of ["closing", "released"] as const)
  it.effect.prop(
    "AC13 stopping the held process of a check ends an observe's wait at once, long before its next look (" +
      end +
      ")",
    { commit: CommitId },
    ({ commit }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, Duration.minutes(1));
          const hand = handover();
          const app = yield* f.openProject(
            false,
            false,
            false,
            undefined,
            undefined,
            undefined,
            hand.wrap,
          );
          yield* hand.dropAtClose;
          const asker = yield* app.begin();
          const { fall } = yield* falling(f, app, asker);
          yield* ask(f, app, asker, "check", commit);
          yield* hand.reached;
          yield* fall;
          const watcher = yield* app.begin("watcher");
          yield* ask(f, app, watcher, "observe", commit);
          yield* until(() => log.whys("observe").length > 0);
          yield* settled;
          expect(log.whys("observe")).toEqual([coming([asker, "held"])]);
          expect(yield* app.events(watcher.target), "no answer yet").toEqual([]);
          yield* endLife(f, app, asker, end);
          expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
          expect(f.starts).toEqual([]);
        }),
      ),
    whole,
  );

for (const end of ["its process is stopped", "its sender loses access"] as const)
  for (const stage of ["never handed over", "at work", "saved"] as const)
    it.effect.prop(
      "AC3 a check stops holding an observe once it can bring no build (" +
        stage +
        ", " +
        end +
        ")",
      { commit: CommitId },
      ({ commit }) =>
        hosted((log) =>
          Effect.gen(function* () {
            const f = yield* scene(commit, quick);
            const early = stage === "never handed over";
            const hand = handover();
            const work = holding(stage === "saved" ? "Requested" : "selected");
            const watch = looks("observe");
            const app = yield* f.openProject(
              false,
              false,
              false,
              (host) => watch.wrap(work.wrap(host)),
              undefined,
              undefined,
              early ? hand.wrap : undefined,
            );
            const room = team(f, app.ledger);
            yield* room.add;
            const asker = yield* room.begin(app);
            yield* ask(f, app, asker, "check", commit);
            yield* early ? hand.reached : work.held;
            yield* end === "its process is stopped"
              ? endLife(f, app, asker, "closing")
              : room.close;
            let watcher: Job;
            if (early) {
              watcher = yield* app.begin("watcher");
              yield* ask(f, app, watcher, "observe", commit);
            } else {
              // It is past the project's door, so its build can still come.
              watcher = yield* waits(f, app, watch, commit);
              yield* work.fail;
            }
            expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
            expect(log.whys("observe")).toEqual(early ? [] : [coming([asker, "at work"])]);
            yield* hand.release;
            yield* settled;
            expect(yield* typesOf(app), "nothing is asked").toEqual([]);
          }),
        ),
      whole,
    );

it.effect.prop(
  "AC4 once its sender has access again, a check is waited for by the next observe, and builds",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const hand = handover();
        const watch = looks("observe");
        const app = yield* f.openProject(
          false,
          false,
          false,
          watch.wrap,
          undefined,
          undefined,
          hand.wrap,
        );
        const room = team(f, app.ledger);
        yield* room.add;
        const asker = yield* room.begin(app);
        yield* ask(f, app, asker, "check", commit);
        yield* hand.reached;
        yield* room.close;
        const early = yield* app.begin("early");
        yield* ask(f, app, early, "observe", commit);
        expect(yield* answersOf(app, early, 1)).toEqual(only(f, "unchecked", commit));
        yield* room.reopen;
        const watcher = yield* waits(f, app, watch, commit);
        expect(log.whys("observe")).toEqual([coming([asker, "live"])]);
        yield* hand.release;
        yield* passing.serve(f.db, jobs);
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "passed", commit));
        expect(yield* answersOf(app, asker, 1)).toEqual(only(f, "passed", commit));
        expect(f.starts).toHaveLength(1);
      }),
    ),
  whole,
);

it.effect.prop(
  "AC4 a check its job set aside is waited for by no observe, also with access back",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const app = yield* f.openProject();
        const asker = yield* app.begin();
        yield* pause(f, asker);
        const id = yield* ask(f, app, asker, "check", commit);
        const inbox = InboxLedger.streamOf(asker.target.name);
        const mail = yield* app.ledger
          .transaction((tx) => ({ row: tx.get(inbox, EntryId.make(id)) }))
          .pipe(Effect.map(({ row }) => Option.getOrThrow(row)));
        const { send, to } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(mail.body);
        // The row a job writes when it takes a message in and its sender has no access. The resume below shows the job honors it.
        yield* app.ledger.append(
          "os/refusals",
          child(EntryName.make(send.issuer), EntryId.make(send.local)),
          {
            type: "refused",
            body: { send, to, entry: id, revision: mail.revision, reason: "denied" },
            metadata: { ...mail.metadata, writer: { _tag: "runner" } },
          },
        );
        const watcher = yield* app.begin("watcher");
        yield* ask(f, app, watcher, "observe", commit);
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
        expect(log.whys("observe")).toEqual([]);
        yield* asker.prompt.line("resume @after").pipe(Effect.provideService(SendDoor, f.door));
        yield* settled;
        expect(app.asked, "the check is never handed over").toEqual([]);
      }),
    ),
  whole,
);

it.effect.prop(
  "AC5 a check of a paused job is waited for, and builds once after the job goes on",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const watch = looks("observe");
        const app = yield* f.openProject(false, false, false, watch.wrap);
        yield* passing.serve(f.db, jobs);
        const asker = yield* app.begin();
        yield* pause(f, asker);
        yield* ask(f, app, asker, "check", commit);
        const watcher = yield* waits(f, app, watch, commit);
        expect(app.asked, "the check is not handed over").toEqual([]);
        expect(log.whys("observe")).toEqual([coming([asker, "live"])]);
        const resumed = yield* asker.prompt
          .line("resume @after")
          .pipe(Effect.provideService(SendDoor, f.door));
        expect(resumed._tag).toBe("accepted");
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "passed", commit));
        expect(yield* answersOf(app, asker, 1)).toEqual(only(f, "passed", commit));
        expect(f.starts).toHaveLength(1);
      }),
    ),
  whole,
);

const STATES = ["live", "held", "out"] as const;
const orders = STATES.flatMap((a) =>
  STATES.flatMap((b) => STATES.map((c) => [a, b, c] as const)),
).filter((order) => new Set(order).size === 3);
it.effect.prop(
  "AC6 an observe waits while any of three checks can build, and its line names exactly those",
  {
    commit: CommitId,
    order: Schema.Literals([0, 1, 2, 3, 4, 5]),
    out: Schema.Literals(["lost", "stopped"]),
  },
  ({ commit, order, out }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const hand = handover();
        const watch = looks("observe");
        const app = yield* f.openProject(
          false,
          false,
          false,
          watch.wrap,
          undefined,
          undefined,
          hand.wrap,
        );
        const room = team(f, app.ledger);
        yield* room.add;
        const able: (readonly [Asker, "live" | "held"])[] = [];
        const ends: Effect.Effect<unknown, unknown>[] = [];
        for (const [i, state] of orders[order]!.entries()) {
          const alias = "check" + i;
          const asker = yield* state === "out" && out === "lost"
            ? room.begin(app, alias)
            : app.begin(alias);
          yield* ask(f, app, asker, "check", commit);
          if (state !== "out") able.push([asker, state]);
          if (state === "held") ends.push(endLife(f, app, asker, "exited"));
          if (state === "out")
            ends.push(out === "lost" ? room.close : endLife(f, app, asker, "closing"));
        }
        yield* Effect.forEach(ends, Effect.orDie);
        const watcher = yield* waits(f, app, watch, commit);
        yield* endLife(f, app, able[0]![0], "closing");
        yield* settled;
        expect(yield* app.events(watcher.target), "one can still build").toEqual([]);
        yield* endLife(f, app, able[1]![0], "closing");
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
        expect(log.whys("observe")).toEqual([coming(...able), coming(able[1]!)]);
        expect(f.starts).toEqual([]);
      }),
    ),
  whole,
);

/** The digest a receipt keeps of its request and message: over JSON whose keys are sorted at each level. */
const digestOf = (value: Schema.Json) => {
  const sorted = JSON.stringify(value, (_key, part: Schema.Json) =>
    Schema.is(Schema.JsonObject)(part)
      ? Object.fromEntries(Object.entries(part).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );
  return createHash("sha256").update(sorted).digest("hex");
};

it.effect.prop(
  "AC7 a check of another commit, or saved with a short commit id, holds no observe",
  { commit: CommitId, length: Schema.Int.check(Schema.isBetween({ minimum: 7, maximum: 39 })) },
  ({ commit: drawn, length }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const [commit, other] = commitsFrom(drawn, 2);
        const f = yield* scene(commit!, quick, [other!]);
        const open = Effect.fnUntraced(function* () {
          const hand = handover();
          const app = yield* f.openProject(
            false,
            false,
            false,
            undefined,
            undefined,
            undefined,
            hand.wrap,
          );
          yield* hand.dropAtClose;
          return { hand, app };
        });
        const { inbox, id } = yield* Effect.scoped(
          Effect.gen(function* () {
            const { app, hand } = yield* open();
            const asker = yield* app.begin();
            const id = yield* ask(f, app, asker, "check", other!);
            yield* hand.reached;
            return { inbox: InboxLedger.streamOf(asker.target.name), id };
          }),
        );
        // Today no short id can be sent. An older Ledger may hold one, so its rows are copied from the accepted check's.
        const placed = yield* Effect.scoped(
          Effect.gen(function* () {
            const db = fromNodeSqlite(yield* database(f.file));
            const ledger = Context.get(yield* Layer.build(Sqlite.layer(db)), Ledger);
            return yield* ledger.transaction((tx) => {
              const mail = Option.getOrThrow(tx.get(inbox, EntryId.make(id)));
              const { send } = Schema.decodeUnknownSync(ProcessLedger.Addressed)(mail.body);
              const receipt = (local: string) =>
                child(EntryName.make(send.issuer), EntryId.make(local));
              const saved = Option.getOrThrow(tx.get("os/sends", receipt(send.local)));
              const entry = EntryId.make("short");
              const copy = (row: typeof mail, changed: Schema.JsonObject) => ({
                type: row.type,
                metadata: row.metadata,
                body: {
                  ...Schema.decodeUnknownSync(Schema.JsonObject)(row.body),
                  send: { issuer: send.issuer, local: "short" },
                  ...changed,
                },
              });
              const message = { _tag: "check", data: { commit: commit!.slice(0, length) } };
              const { revision, position } = Result.getOrThrow(
                tx.append(inbox, entry, copy(mail, { message })),
              );
              const decision = { _tag: "accepted", stream: inbox, entry, revision, position };
              const row = copy(saved, { decision });
              // The digest is over the request alone: not what was decided, and not the digest itself.
              const request = Object.entries(row.body).filter(
                ([key]) => key !== "decision" && key !== "fingerprint",
              );
              const fingerprint = digestOf({ ...Object.fromEntries(request), message });
              return tx.append("os/sends", receipt("short"), {
                ...row,
                body: { ...row.body, fingerprint },
              });
            });
          }),
        );
        expect(placed._tag, "both rows are saved").toBe("Success");
        const { app } = yield* open();
        const watcher = yield* app.begin("watcher");
        yield* ask(f, app, watcher, "observe", commit!);
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit!));
        expect(log.whys("observe"), "it never waited").toEqual([]);
      }),
    ),
  whole,
);

it.effect.prop(
  "AC7 a check that has its result holds no observe, also when CI's record lost its build",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const app = yield* f.openProject();
            yield* passing.serve(f.db, jobs);
            const asker = yield* app.begin();
            yield* ask(f, app, asker, "check", commit);
            expect(yield* answersOf(app, asker, 1)).toEqual(only(f, "passed", commit));
          }),
        );
        const watch = looks("observe");
        const app = yield* f.openProject(false, false, false, (host) =>
          watch.wrap({
            ...host,
            ledger: {
              ...host.ledger,
              read: (stream, ...rest) =>
                stream === "ci/sample" ? Stream.empty : host.ledger.read(stream, ...rest),
            },
          }),
        );
        yield* waits(f, app, watch, commit);
        // The build host still holds the build, and that is the one reason to wait.
        expect(log.whys("observe")).toEqual([{ _tag: "Unrecorded", builds: [f.starts[0]] }]);
      }),
    ),
  whole,
);

it.effect.prop(
  "AC9 a check whose process ends while the project lets it in is waited for until that try is over",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const reached = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const watch = looks("observe");
        const app = yield* f.openProject(false, false, false, (host) =>
          watch.wrap({
            ...host,
            // The host has let it in, and its answer is on the way back.
            bind: (...args) =>
              Predicate.isTagged(args[3], "check")
                ? Effect.tap(host.bind(...args), () =>
                    Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(release)),
                  )
                : host.bind(...args),
          }),
        );
        const asker = yield* app.begin();
        yield* ask(f, app, asker, "check", commit);
        yield* Deferred.await(reached);
        yield* endLife(f, app, asker, "released");
        const watcher = yield* waits(f, app, watch, commit);
        expect(log.whys("observe")).toEqual([coming([asker, "at work"])]);
        yield* Deferred.succeed(release, undefined);
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
        expect(f.starts, "it came too late to build").toEqual([]);
      }),
    ),
  whole,
);

const Verdict = Schema.Struct({
  operation: Schema.Literals(OPERATIONS),
  build: Build.BuildId,
  outcome: Schema.StructWithRest(Schema.Struct({ _tag: Schema.String }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
});
for (const stage of ["not handed over", "not saved", "started"] as const)
  it.effect.prop(
    "AC10 an observe beside a second check of a built commit saves and logs the build whose verdict it gives (" +
      stage +
      ")",
    { commit: CommitId, code: Schema.Literals([0, 1]) },
    ({ commit, code }) =>
      hosted((log) =>
        Effect.gen(function* () {
          const f = yield* scene(commit, quick);
          const ending = (exit: number) =>
            Trial.platform({
              host: { poll: quick },
              job: () => ({ status: Effect.succeed(Trial.exited(exit)) }),
            }).serve(f.db, jobs);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const app = yield* f.openProject();
              yield* ending(code);
              const first = yield* app.begin("first");
              yield* ask(f, app, first, "check", commit);
              yield* answersOf(app, first, 1);
              yield* f.nextStart;
            }),
          );
          const hand = handover();
          const choice = holding("selected");
          const app = yield* f.openProject(
            false,
            false,
            false,
            stage === "not saved" ? choice.wrap : undefined,
            undefined,
            undefined,
            stage === "not handed over" ? hand.wrap : undefined,
          );
          const second = yield* app.begin("second");
          yield* ask(f, app, second, "check", commit);
          if (stage === "not saved") yield* choice.held;
          if (stage === "started") yield* f.nextStart;
          const watcher = yield* app.begin("watcher");
          yield* ask(f, app, watcher, "observe", commit);
          yield* settled;
          yield* hand.release;
          yield* choice.release;
          yield* ending(1 - code);
          for (const asker of [second, watcher])
            expect(yield* answersOf(app, asker, 1)).toHaveLength(1);
          const rows = (yield* app.results).map((row) =>
            Schema.decodeUnknownSync(Verdict)(row.body),
          );
          const checks = rows.filter((row) => row.operation === "check");
          expect(new Set(checks.map((row) => row.outcome._tag)), "the builds differ").toEqual(
            new Set(["passed", "failed"]),
          );
          const [observed, ...more] = rows.filter((row) => row.operation === "observe");
          expect(more).toEqual([]);
          expect(checks.find((row) => row.build === observed!.build)?.outcome).toEqual(
            observed!.outcome,
          );
          expect(log.answered).toEqual([{ commit, build: observed!.build }]);
        }),
      ),
    whole,
  );

it.effect.prop(
  "AC11 a check let in while an observe asks who can still ask is waited for",
  { commit: CommitId },
  ({ commit }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        const hand = handover();
        const work = holding("selected");
        const listed = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        let checks: string | undefined;
        const app = yield* f.openProject(
          false,
          false,
          false,
          (host) => {
            const inner = work.wrap(host);
            return {
              ...inner,
              ledger: {
                ...inner.ledger,
                // After the observe read the accepted check, before it asks where that check's process stands.
                transaction: (step) =>
                  Effect.suspend(() => {
                    let hit = false;
                    return inner.ledger
                      .transaction((tx) =>
                        step({
                          ...tx,
                          get: (stream, id) => {
                            if (stream === checks) {
                              hit = true;
                              checks = undefined;
                            }
                            return tx.get(stream, id);
                          },
                        }),
                      )
                      .pipe(
                        Effect.tap(() =>
                          hit
                            ? Effect.andThen(
                                Deferred.succeed(listed, undefined),
                                Deferred.await(go),
                              )
                            : Effect.void,
                        ),
                      );
                  }),
              },
            };
          },
          undefined,
          undefined,
          hand.wrap,
        );
        const asker = yield* app.begin();
        yield* ask(f, app, asker, "check", commit);
        yield* hand.reached;
        // The check is held before its own look, so the first to read its message is the observe.
        checks = InboxLedger.streamOf(asker.target.name);
        const watcher = yield* app.begin("watcher");
        yield* ask(f, app, watcher, "observe", commit);
        yield* Deferred.await(listed);
        yield* hand.release;
        yield* work.held;
        yield* endLife(f, app, asker, "released");
        yield* Deferred.succeed(go, undefined);
        yield* settled;
        expect(yield* app.events(watcher.target), "no answer yet").toEqual([]);
        expect(log.whys("observe")).toEqual([coming([asker, "at work"])]);
        yield* work.fail;
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
      }),
    ),
  whole,
);

it.effect.prop(
  "AC12 a check saved under other jobs holds no observe, however long it stands at the project's door",
  { commit: CommitId, uncounted: Schema.Literals(jobs) },
  ({ commit, uncounted }) =>
    hosted((log) =>
      Effect.gen(function* () {
        const f = yield* scene(commit, quick);
        yield* savedOnly(f, commit);
        const arrived = yield* Deferred.make<void>();
        // The check never leaves the door, so no look of the observe can fall between two of its tries.
        const app = yield* f.openProject(false, uncounted, false, (host) => ({
          ...host,
          bind: (name, version, id, message) =>
            Predicate.isTagged(message, "check")
              ? Effect.andThen(Deferred.succeed(arrived, undefined), Effect.never)
              : host.bind(name, version, id, message),
        }));
        yield* Deferred.await(arrived);
        const watcher = yield* app.begin("watcher");
        yield* ask(f, app, watcher, "observe", commit);
        expect(yield* answersOf(app, watcher, 1)).toEqual(only(f, "unchecked", commit));
        expect(log.whys("observe"), "it never waits").toEqual([]);
        expect(f.starts, "nothing is built").toEqual([]);
      }),
    ),
  whole,
);
