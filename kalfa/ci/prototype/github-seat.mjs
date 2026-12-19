// Run node kalfa/ci/prototype/github-seat.mjs from the root with Node 26.
// The GitHub adapter is real. Its HTTP service and the Ledger are in memory.
import assert from "node:assert/strict";

import { layer as memory } from "@kalfa/ledger/memory";
import { Context, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";

import { RemoteLedger } from "../../ledger/src/index.ts";
import { toCommit } from "../src/BuildHost.test-support.ts";
import { BuildHost } from "../src/BuildHost.ts";
import { copyOf, quiet } from "../src/CI.catchup.test-support.ts";
import { failures } from "../src/CI.test-support.ts";
import { ask, get, said } from "../src/CI.world.test-support.ts";
import { HostError } from "../src/Errors.ts";
import { ciBranch, isPoll, StandIn, world } from "../src/github/GitHubBuildHost.test-support.ts";
import { Build, CI } from "../src/index.ts";
import { startedValues } from "../src/Settings.test-support.ts";

const commit = toCommit("a".repeat(40));
const id = Build.RequestId.make("landing.1");
const build = Build.buildFor(id);
const values = await Effect.runPromise(
  startedValues({ classes: ["normal"], jobs: [{ name: "test", counts: true }], conflicts: 10 }),
);

const unreachable = failures().find((e) => e._tag === "Unreachable");
assert.ok(unreachable);

const trial = (loss) =>
  Effect.gen(function* () {
    const onLedger = loss !== "HostStarted";
    const github = world({ held: [commit], startAs: "in_progress", jobs: ["test"] });
    const shared = yield* Layer.build(Layer.merge(github, memory()));
    const ledger = Context.get(shared, RemoteLedger);
    const host = Context.get(shared, BuildHost);
    const fake = Context.get(shared, StandIn);
    const starts = [];
    let dropped = false;
    const wrapped = shared.pipe(
      Context.add(RemoteLedger, {
        ...ledger,
        append: (...args) =>
          Effect.gen(function* () {
            const placed = yield* ledger.append(...args);
            if (onLedger && !dropped && args[2].type === loss) {
              dropped = true;
              return yield* Effect.fail(unreachable);
            }
            return placed;
          }),
      }),
      Context.add(BuildHost, {
        ...host,
        start: (...args) =>
          Effect.gen(function* () {
            starts.push(args);
            yield* host.start(...args);
            if (!onLedger && !dropped) {
              dropped = true;
              return yield* Effect.fail(new HostError({}));
            }
          }),
      }),
    );
    const live = yield* copyOf(values, wrapped);
    const verdict = CI.verdict(ask(commit, "normal"), id).pipe(Effect.provide(live));
    const error = said(yield* Effect.exit(verdict));
    assert.equal(error, onLedger ? "CiUnavailable Unreachable" : "CiUnavailable HostError");
    const retry = yield* Effect.forkChild(verdict);
    yield* TestClock.adjust("5 minutes");
    const status = (yield* Effect.provide(get(build), live))._tag;
    const polls = (yield* fake.sent).filter(isPoll).length;
    const runs = (yield* fake.runs).length;
    console.log(loss, {
      error,
      status,
      polls,
      starts: starts.length,
      runs,
    });
    assert.equal(dropped, true);
    assert.equal(status, loss === "Requested" ? "Waiting" : "Running");
    assert.equal(retry.pollUnsafe(), undefined);
    assert.ok(polls >= 30);
    assert.equal(runs, onLedger ? 0 : 1);
    assert.equal(starts.length, onLedger ? 0 : 2);

    if (onLedger) {
      yield* copyOf(values, wrapped);
      yield* quiet(Effect.map(fake.runs, (all) => all.length === 1));
    }
    assert.deepEqual(starts, Array(onLedger ? 1 : 2).fill([build, commit, ["test"]]));
    assert.deepEqual(
      (yield* fake.runs).map((run) => run.head_sha),
      [commit],
    );
    yield* fake.move(ciBranch(build), "completed", {
      conclusion: "success",
      jobs: [{ name: "test", conclusion: "success" }],
    });
    yield* TestClock.adjust("20 seconds");
    const answer = yield* Fiber.join(retry);
    assert.deepEqual([answer._tag, answer.build, answer.commit], ["Passed", build, commit]);
    const creates = (yield* fake.attempts).filter((call) => call.route.startsWith("POST ")).length;
    assert.equal(creates, 1);
    assert.equal((yield* fake.runs).length, 1);
    console.log("Passed", { starts: starts.length, creates, runs: 1 });
  });

for (const loss of ["Requested", "Seated", "HostStarted"]) {
  await Effect.runPromise(
    trial(loss).pipe(
      Effect.scoped,
      Effect.provide(TestClock.layer()),
      Effect.timeout("10 seconds"),
    ),
  );
}
