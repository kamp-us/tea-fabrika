// From the repository root with the workspace installed and Node 26:
// node kalfa/ci/prototype/queued-seat.mjs
// Add --wake for a simulated timer instead of breaking the host changes stream.
// One CI layer on a memory Ledger and build host. Two original verdict calls.
// No land process, agents, network, real timer or OS wake.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

import { Context, DateTime, Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";

import { RemoteLedger } from "../../ledger/src/index.ts";
// Only in the timer experiment, expose the existing private catch-up in this
// Node process. Do not change its body, the files on disk or the normal trial.
const wake = process.argv.includes("--wake");
const target = new URL("../src/CI.ts", import.meta.url).href;
const hooks = wake
  ? registerHooks({
      load(url, context, next) {
        const result = next(url, context);
        if (url !== target) return result;
        const code = Buffer.from(result.source).toString();
        const original = "return CI.of({ request, get, watch, endings });";
        assert.equal(code.split(original).length, 2);
        return {
          ...result,
          source: code.replace(
            original,
            "return CI.of({ request, get, watch, endings, trialWake: catchUp });",
          ),
        };
      },
    })
  : undefined;
const { toCommit } = await import("../src/BuildHost.test-support.ts");
const { BuildHost } = await import("../src/BuildHost.ts");
const { copyOf, quiet, sharedWorld } = await import("../src/CI.catchup.test-support.ts");
const { failures } = await import("../src/CI.test-support.ts");
const { ask, calls, get, stored, waitHeads } = await import("../src/CI.world.test-support.ts");
const { HostError } = await import("../src/Errors.ts");
const { Build, CI } = await import("../src/index.ts");
const { MemoryBuildHost } = await import("../src/MemoryBuildHost.ts");
const { startedValues } = await import("../src/Settings.test-support.ts");

hooks?.deregister();

const values = await Effect.runPromise(
  startedValues({
    slots: 1,
    classes: ["normal"],
    jobs: [{ name: "test", counts: true }],
    conflicts: 10,
  }),
);
const run = (name, letter) => {
  const id = Build.RequestId.make(name + ".1");
  const commit = toCommit(letter.repeat(40));
  return { build: Build.buildFor(id), commit, verdict: CI.verdict(ask(commit, "normal"), id) };
};
const a = run("A", "a");
const b = run("B", "b");
const unreachable = failures().find((x) => x._tag === "Unreachable");
assert.ok(unreachable);
const seen = (kind) =>
  Effect.map(calls, (all) => all.filter((c) => c.call === kind).map((c) => c.about));
const starts = seen("start");
const facts = Effect.map(stored, (all) => all.map((r) => r.type));
const watching = (head, count = 1) =>
  Effect.map(waitHeads, (heads) => heads.filter((h) => h === head).length >= count);
const check = (run, value, tag) => {
  assert.deepEqual([value.build, value.commit, value._tag], [run.build, run.commit, tag]);
};

const trial = (loseStartReply) =>
  Effect.gen(function* () {
    const shared = yield* sharedWorld(values, [a.commit, b.commit]);
    const ledger = Context.get(shared, RemoteLedger);
    const host = Context.get(shared, BuildHost);
    const controls = Context.get(shared, MemoryBuildHost);
    let seatLost = false;
    let startLost = false;
    const wrapped = Context.add(
      shared,
      RemoteLedger,
      RemoteLedger.of({
        ...ledger,
        append: (...args) =>
          Effect.gen(function* () {
            const saved = yield* ledger.append(...args);
            const row = args[2];
            if (!seatLost && row.type === "Seated" && row.body.build === b.build) {
              seatLost = true;
              return yield* Effect.fail(unreachable);
            }
            return saved;
          }),
      }),
    ).pipe(
      Context.add(
        BuildHost,
        BuildHost.of({
          ...host,
          start: (...args) =>
            Effect.gen(function* () {
              const started = yield* host.start(...args);
              if (loseStartReply && !startLost && args[0] === b.build) {
                startLost = true;
                return yield* Effect.fail(new HostError({}));
              }
              return started;
            }),
        }),
      ),
    );
    const live = yield* copyOf(values, wrapped);
    const { trialWake } = Context.get(live, CI.CI);
    assert.equal(typeof trialWake, wake ? "function" : "undefined");
    yield* Effect.gen(function* () {
      const first = yield* Effect.forkChild(a.verdict);
      yield* quiet(watching(2));
      assert.ok(yield* watching(2));
      const second = yield* Effect.forkChild(b.verdict);
      yield* quiet(watching(3, 2));
      assert.ok(yield* watching(3, 2));
      assert.deepEqual(yield* starts, [a.build]);
      check(b, yield* get(b.build), "Waiting");
      assert.equal(second.pollUnsafe(), undefined);

      // Arrange two reminders before the lost reply, independently of errors.
      // Delays make the test clock deterministic. They are not policy.
      const reminders = wake
        ? yield* Effect.forkChild(
            Effect.gen(function* () {
              yield* Effect.sleep("6 minutes");
              const firstTry = yield* Effect.result(trialWake());
              assert.equal(firstTry._tag, loseStartReply ? "Failure" : "Success");
              if (loseStartReply) assert.equal(firstTry.failure.reason._tag, "HostError");
              yield* Effect.sleep("1 second");
              yield* trialWake();
            }),
          )
        : undefined;
      yield* quiet();

      // The reader seats B after A ends. The caller hears no error to retry.
      yield* controls.end(a.build, { test: "passed" });
      check(a, yield* Fiber.join(first), "Passed");
      yield* quiet(watching(5));
      assert.ok(yield* watching(5));
      assert.equal(seatLost, true);
      yield* TestClock.adjust("5 minutes");
      yield* quiet();
      assert.deepEqual(yield* facts, ["Requested", "Seated", "Requested", "Ended", "Seated"]);
      assert.deepEqual(yield* starts, [a.build]);
      assert.deepEqual(yield* seen("list"), []);
      assert.equal((yield* seen("changes")).length, 1);
      check(b, yield* get(b.build), "Running");
      assert.equal(second.pollUnsafe(), undefined);
      console.log("B after 5 simulated minutes: Running, no host start, original verdict pending");

      if (wake) {
        yield* TestClock.adjust("61 seconds");
        yield* Fiber.join(reminders);
        assert.equal((yield* seen("changes")).length, 1);
        assert.equal((yield* seen("list")).length, 2);
      } else {
        // An independent host stream failure makes the real CI retry its pass.
        yield* controls.fail("changes", Option.some(new HostError({})));
        yield* quiet();
        yield* controls.fail("changes", Option.none());
        yield* TestClock.adjust("30 seconds");
        yield* quiet();
        assert.equal((yield* seen("changes")).length, loseStartReply ? 3 : 2);
        assert.equal((yield* seen("list")).length, loseStartReply ? 2 : 1);
      }
      assert.equal(startLost, loseStartReply);
      assert.deepEqual(yield* starts, [a.build, b.build]);
      const snapshot = yield* host.list(DateTime.makeUnsafe(0));
      assert.deepEqual(
        snapshot.map((x) => [x.build, x._tag]),
        [
          [a.build, "HostEnded"],
          [b.build, "HostRunning"],
        ],
      );
      yield* controls.end(b.build, { test: "failed" });
      check(b, yield* Fiber.join(second), "Failed");
      assert.deepEqual(yield* starts, [a.build, b.build]);
      assert.deepEqual(yield* facts, [
        "Requested",
        "Seated",
        "Requested",
        "Ended",
        "Seated",
        "Ended",
      ]);
      assert.deepEqual(
        (yield* stored).filter((x) => x.type === "Ended").map((x) => x.body.build),
        [a.build, b.build],
      );
      console.log("Same CI caught up, original callers got A Passed and B Failed", {
        recovery: wake ? "simulated wake" : "changes stream recovery",
        loseStartReply,
        starts: yield* starts,
      });
    }).pipe(Effect.provide(live));
  });

for (const loseStartReply of [false, true]) {
  await Effect.runPromise(
    Effect.scoped(trial(loseStartReply)).pipe(
      Effect.provide(TestClock.layer()),
      Effect.timeout("10 seconds"),
    ),
  );
}
