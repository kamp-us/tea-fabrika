// From the repository root with the workspace installed and Node 26:
// node kalfa/ci/prototype/seat-resend.mjs
// Use the real CI layer with a memory host and memory Ledger. A test wrapper
// drops one saved seat's acknowledgment. Retry the exact append either while
// the seating round still waits for it or only after the round has returned.
// No production retry policy, lost process, reconnect, network or OS alarm.
import assert from "node:assert/strict";

import { Context, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { RemoteLedger } from "../../ledger/src/index.ts";
import { toCommit } from "../src/BuildHost.test-support.ts";
import { copyOf, quiet, sharedWorld } from "../src/CI.catchup.test-support.ts";
import { failures } from "../src/CI.test-support.ts";
import { ask, calls, get, said, stored, waitHeads } from "../src/CI.world.test-support.ts";
import { Build, CI } from "../src/index.ts";
import { MemoryBuildHost } from "../src/MemoryBuildHost.ts";
import { startedValues } from "../src/Settings.test-support.ts";

const values = await Effect.runPromise(
  startedValues({
    slots: 1,
    classes: ["normal"],
    jobs: [{ name: "test", counts: true }],
    conflicts: 10,
  }),
);
const make = (letter) => {
  const id = Build.RequestId.make(letter + ".1");
  const commit = toCommit(letter.repeat(40));
  return { commit, build: Build.buildFor(id), verdict: CI.verdict(ask(commit, "normal"), id) };
};
const a = make("a");
const b = make("b");
const unreachable = failures().find((x) => x._tag === "Unreachable");
assert.ok(unreachable);
const seen = (kind) =>
  Effect.map(calls, (all) => all.filter((c) => c.call === kind).map((c) => c.about));
const starts = seen("start");
const listening = (head, count = 1) =>
  Effect.map(waitHeads, (heads) => heads.filter((n) => n === head).length >= count);

const trial = (queued, inFlight) =>
  Effect.gen(function* () {
    const shared = yield* sharedWorld(values, [a.commit, b.commit]);
    const ledger = Context.get(shared, RemoteLedger);
    const controls = Context.get(shared, MemoryBuildHost);
    let dropped;
    const replay = Effect.gen(function* () {
      assert.ok(dropped);
      const { args, saved } = dropped;
      assert.equal(args[3].expectedRevision, saved.revision - 1);
      const again = yield* ledger.append(...args);
      assert.deepEqual(again, saved);
      return again;
    });
    const wrapped = Context.add(
      shared,
      RemoteLedger,
      RemoteLedger.of({
        ...ledger,
        append: (...args) =>
          Effect.gen(function* () {
            const saved = yield* ledger.append(...args);
            if (!dropped && args[2].type === "Seated" && args[2].body.build === b.build) {
              dropped = { args, saved };
              return yield* Effect.fail(unreachable);
            }
            return saved;
          }).pipe(
            Effect.catchTag("Unreachable", (error) =>
              inFlight && dropped?.args === args ? replay : Effect.fail(error),
            ),
          ),
      }),
    );
    const live = yield* copyOf(values, wrapped);
    yield* Effect.gen(function* () {
      let first;
      if (queued) {
        first = yield* Effect.forkChild(a.verdict);
        yield* quiet(listening(2));
        assert.ok(yield* listening(2));
      }
      const second = yield* Effect.forkChild(b.verdict);
      if (queued) {
        yield* quiet(listening(3, 2));
        assert.ok(yield* listening(3, 2));
        assert.equal((yield* get(b.build))._tag, "Waiting");
        yield* controls.end(a.build, { test: "passed" });
        assert.equal((yield* Fiber.join(first))._tag, "Passed");
      }
      yield* quiet();
      assert.ok(dropped);
      assert.equal((yield* get(b.build))._tag, "Running");
      if (!inFlight) {
        if (!queued)
          assert.equal(said(yield* Effect.exit(Fiber.join(second))), "CiUnavailable Unreachable");
        yield* replay;
      }
      yield* TestClock.adjust("5 minutes");
      yield* quiet();
      const expected = queued ? [a.build] : [];
      if (inFlight) expected.push(b.build);
      assert.deepEqual(yield* starts, expected);
      assert.deepEqual(yield* seen("list"), []);
      assert.equal((yield* seen("changes")).length, 1);
      assert.equal(
        (yield* stored).filter((x) => x.type === "Seated" && x.body.build === b.build).length,
        1,
      );
      if (inFlight) {
        yield* controls.end(b.build, { test: "failed" });
        assert.equal((yield* Fiber.join(second))._tag, "Failed");
      } else if (queued) {
        assert.equal(second.pollUnsafe(), undefined);
      }
      console.log({ queued, inFlight, starts: yield* starts, B: (yield* get(b.build))._tag });
    }).pipe(Effect.provide(live));
  });
for (const queued of [false, true]) {
  for (const inFlight of [false, true]) {
    await Effect.runPromise(
      Effect.scoped(trial(queued, inFlight)).pipe(
        Effect.provide(TestClock.layer()),
        Effect.timeout("10 seconds"),
      ),
    );
  }
}
