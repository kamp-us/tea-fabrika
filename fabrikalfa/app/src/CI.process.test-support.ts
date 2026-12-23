// Real Node processes, each with a fresh module graph and independent SQLite connections.
import assert from "node:assert/strict";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { NodeServices } from "@effect/platform-node";
import { Agents, SessionId } from "@kalfa/agents";
import { Build, BuildHost, Slots } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import { processRunner } from "@kalfa/ci/test/local";
import { CommitId } from "@kalfa/git/CommitId";
import * as Git from "@kalfa/git/process";
import { fromNodeSqlite } from "@kalfa/ledger/sqlite";
import { SendDoor } from "@kalfa/os";
import { assemble } from "@kalfa/os/build";
import { ProgramVersion } from "@kalfa/os/version";
import { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import {
  Clock,
  Context,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { Digest } from "effect/crypto";

import { database, jobs, prepare, start, Target } from "./CI.test-support.ts";

const [mode = "", root = "", commit = ""] = process.argv.slice(2);
const file = (key: string) => root + "/" + key;
const wait = async (key: string) => {
  while (!existsSync(file(key))) await setTimeout(10);
};
const recorder = (name: string) =>
  Layer.mock(Agents, {
    turn: () => {
      appendFileSync(file(name), "turn\n");
      return Stream.die("unexpected turn");
    },
    prompt: () => {
      appendFileSync(file(name), "prompt\n");
      return Effect.die("unexpected prompt");
    },
  });
const poll = Duration.millis(25);
const gitDirectory = file("repo/.git");
const target = Schema.fromJsonString(
  Schema.Struct({
    target: Target,
    send: ProcessLedger.Addressed.fields.send,
    receipt: Schema.Json,
  }),
);
const project = Effect.gen(function* () {
  const db = yield* database(file("host.db"));
  const databaseHost = fromNodeSqlite(db);
  const options = { database: databaseHost, poll };
  if (mode === "host") {
    const clock = yield* Clock.Clock;
    const millis = () => clock.currentTimeMillisUnsafe() - 86400000;
    const behind: Clock.Clock = {
      ...clock,
      currentTimeMillis: Effect.sync(millis),
      currentTimeMillisUnsafe: millis,
      sleep: (duration) => clock.sleep(duration),
      monotonicTimeNanosUnsafe: () => clock.monotonicTimeNanosUnsafe(),
      currentTimeNanosUnsafe: () => BigInt(millis()) * 1000000n,
      currentTimeNanos: Effect.sync(() => BigInt(millis()) * 1000000n),
    };
    return yield* Local.serve({
      ...options,
      logBytes: 1024,
      logWait: Duration.seconds(1),
      retry: Duration.seconds(30),
      commands: new Map(
        jobs.map((name) => [
          name,
          [process.execPath, import.meta.dirname + "/CI.job.test-support.ts", name, root] as const,
        ]),
      ),
    }).pipe(
      Effect.provide(processRunner(gitDirectory)),
      Effect.provideService(Clock.Clock, behind),
      Effect.raceFirst(Effect.promise(() => wait("stop"))),
    );
  }
  const lost = mode === "lost";
  if (lost)
    yield* Agents.use((agents) =>
      Effect.gen(function* () {
        const id = SessionId.make("probe");
        yield* Effect.exit(agents.prompt(id, { text: "" }));
        yield* Effect.exit(Stream.runDrain(agents.turn(id, { text: "" })));
      }),
    ).pipe(Effect.provide(recorder("probe")));
  const host = yield* BuildHost.BuildHost;
  const builds = yield* Local.Builds;
  // Reopen the reviewed native entry under the version the test installed. This process
  // gets no journal, cached executable, live registration or provider from its predecessor.
  const version = ProgramVersion.make(readFileSync(file("version"), "utf8"));
  const pack = yield* assemble("fabrika", [
    {
      path: "ci.fab.ts",
      version,
      load: Effect.promise(() => import(pathToFileURL(file("ci.mjs")).href)),
    },
  ]);
  const installed = yield* prepare(file("project.db"), pack, false, poll);
  const calls = () => db.prepare("SELECT id FROM builds").all().length;
  if (lost) {
    assert.equal(calls(), 0);
    assert.equal(existsSync(file("jobs")), false);
    assert.equal(existsSync(file("turns")), false);
  }
  const hosts = Context.make(Local.Builds, builds).pipe(
    Context.add(BuildHost.BuildHost, {
      ...host,
      start: (id, head, names) =>
        Effect.gen(function* () {
          appendFileSync(file("starts"), id + "\n");
          yield* host.start(id, head, names);
          if (lost) {
            writeFileSync(file("held"), id);
            return yield* Effect.never;
          }
        }),
    }),
  );
  const app = yield* installed.open(hosts, mode === "recover");
  yield* Effect.gen(function* () {
    if (lost) {
      const after = yield* start(app);
      const receipt = yield* after.send("check", commit, "first");
      assert.equal(receipt._tag, "accepted");
      assert.deepEqual(yield* after.send("check", commit, "first"), receipt);
      const send = (yield* app.runner.find()).find((row) => row.send.local === receipt.entry)!.send;
      yield* Effect.promise(() => wait("held"));
      assert.equal(calls(), 1);
      assert.equal((yield* app.events(after.target)).length, 0);
      writeFileSync(
        file("receipt"),
        Schema.encodeSync(target)({ target: after.target, send, receipt }),
      );
      // The host has accepted the build. No scope finalizer or dispatch reply runs.
      process.exit(71);
    }
    const saved = Schema.decodeUnknownSync(target)(readFileSync(file("receipt"), "utf8"));
    const events = app.events(saved.target);
    const until = (n: number) =>
      Effect.repeat(events, { until: (rows) => rows.length >= n, schedule: Schedule.spaced(poll) });
    if (mode !== "recover") assert.deepEqual(yield* app.runner.lookup(saved.send), saved.receipt);
    yield* until(1);
    if (mode === "fresh") {
      const prompt = yield* app.prompt;
      assert.equal((yield* prompt.line("@after observe --commit " + commit))._tag, "accepted");
      yield* until(2);
      assert.equal(calls(), 1);
      assert.equal(
        (yield* prompt.line("@after check --commit " + commit, Program.DeliveryId.make("first")))
          ._tag,
        "accepted",
      );
      yield* until(3);
    }
    const seen = yield* events;
    const count = mode === "fresh" ? 2 : 1;
    assert.equal(calls(), count);
    assert.equal(seen.length, mode === "fresh" ? 3 : 1);
    for (const item of seen) {
      assert.deepEqual(item.event, { _tag: "event", name: "passed", data: { commit } });
      assert.deepEqual(item.metadata.identity, { _tag: "stamped", senders: [installed.caller] });
    }
    const rows = yield* app.results;
    const facts = yield* app.facts;
    const seats = facts.filter((e) => e.type === "Seated");
    assert.equal(seats.length, count);
    assert.equal(rows.length, seen.length);
    const requests = [];
    for (const row of rows) {
      const record = Schema.decodeUnknownSync(
        Schema.Struct({
          input: Schema.String,
          request: Schema.String,
          build: Build.BuildId,
          operation: Schema.String,
        }),
      )(row.body);
      if (record.operation !== "check") continue;
      if (!requests.length) assert.equal(record.input, saved.send.local);
      const data = Option.getOrThrow(
        yield* builds.read(
          new Slots.Start({ build: record.build, commit: CommitId.make(commit), jobs }),
        ),
      );
      assert.equal(data.actual, commit);
      assert.equal(data.request.commit, commit);
      assert.equal(data.state._tag, "HostEnded");
      assert.deepEqual(data.request.jobs, jobs);
      assert.ok(DateTime.toEpochMillis(data.state.at) < seats[requests.length]!.arrivedAt);
      requests.push(record);
    }
    assert.equal(new Set(requests.map((item) => item.request)).size, count);
    assert.equal(new Set(requests.map((item) => item.build)).size, count);
    const proof = {
      mode,
      commit,
      requests,
      builds: calls(),
      events: seen.length,
      turns: existsSync(file("turns")) ? 1 : 0,
    };
    writeFileSync(file(mode), JSON.stringify(proof));
    process.stdout.write(JSON.stringify(proof) + "\n");
  }).pipe(Effect.provideService(SendDoor, installed.door));
});
if (import.meta.main) {
  const git = Git.layer({
    path: gitDirectory,
    settings: {
      limits: {
        commits: 10,
        refs: 10,
        bytes: 4096,
        files: 10,
        diff: 4096,
        blob: 4096,
        time: "10 seconds",
        remote: "10 seconds",
        kill: "1 second",
        stale: "1 day",
      },
      committer: { name: "test", email: "test@example.invalid" },
    },
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const options = { database: fromNodeSqlite(yield* database(file("host.db"))), poll };
        yield* project.pipe(Effect.provide(Local.layer(options).pipe(Layer.provide(git))));
      }),
    ).pipe(
      Effect.provide(Layer.mergeAll(NodeServices.layer, Digest.layerWebCrypto, recorder("turns"))),
    ),
  );
}
