// From the repository root with the workspace installed and Node 26:
// node kalfa/ci/prototype/two-land-runs.mjs
// Actual CI.verdict over a memory Ledger and memory build host. The caller supplies
// synthetic run IDs, commits and job reports. No authentication, agents or network.
import assert from "node:assert/strict";

import { Context, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";

import { RemoteLedger } from "../../ledger/src/index.ts";
import { toCommit } from "../src/BuildHost.test-support.ts";
import { copyOf, quiet, sharedWorld } from "../src/CI.catchup.test-support.ts";
import { failures } from "../src/CI.test-support.ts";
import { ask, calls, get, said, stored, waitHeads, world } from "../src/CI.world.test-support.ts";
import { CI, Build } from "../src/index.ts";
import { MemoryBuildHost } from "../src/MemoryBuildHost.ts";
import { startedValues } from "../src/Settings.test-support.ts";

const config = (slots) =>
  Effect.runPromise(
    startedValues({
      slots,
      classes: ["normal"],
      jobs: [{ name: "test", counts: true }],
      conflicts: 10,
    }),
  );
const [many, one, defaults] = await Promise.all([config(4), config(1), config()]);
assert.equal(defaults.slots, 5);
const held = [..."abc"].map((c) => toCommit(c.repeat(40)));
const send = (issuer, commit, local = 1) => {
  const id = Build.RequestId.make(issuer ? issuer + "." + local : String(local));
  return { id, commit, build: Build.buildFor(id), verdict: CI.verdict(ask(commit, "normal"), id) };
};
const run = (scene) => Effect.runPromise(Effect.scoped(scene).pipe(Effect.timeout("10 seconds")));
const starts = Effect.map(calls, (all) =>
  all.filter((c) => c.call === "start").map((c) => c.about),
);
const end = (run, test) => MemoryBuildHost.use((host) => host.end(run.build, { test }));
const check = (run, value, tag) => {
  assert.deepEqual([value.build, value.commit, value._tag], [run.build, run.commit, tag]);
};
const [a, b, c] = held;

// Four synthetic run IDs across two callers. Every local sequence starts at 1.
// Control the order of admission. Leave all verdict calls open until all four builds run.
await run(
  Effect.gen(function* () {
    const runs = [send("A-run1", a), send("B-run1", b), send("A-run2", c), send("B-run2", c)];
    const pending = [];
    for (const r of runs) {
      pending.push(yield* Effect.forkChild(r.verdict));
      yield* quiet(Effect.map(starts, (ids) => ids.includes(r.build)));
      check(r, yield* get(r.build), "Running");
    }
    assert.deepEqual(
      yield* starts,
      runs.map((r) => r.build),
    );
    for (let i = runs.length - 1; i >= 0; --i) {
      for (const fiber of pending.slice(0, i + 1)) assert.equal(fiber.pollUnsafe(), undefined);
      const r = runs[i],
        expected = i % 2 ? "Failed" : "Passed";
      yield* end(r, expected.toLowerCase());
      const reply = Fiber.join(pending[i]);
      // Drop one completed answer at the caller, then resend the exact request.
      if (i === 3) yield* Effect.asVoid(reply);
      else check(r, yield* reply, expected);
      const before = [yield* calls, yield* stored];
      check(r, yield* r.verdict, expected);
      assert.deepEqual([yield* calls, yield* stored], before);
      console.log(r.build, expected, i === 3 ? "recovered dropped answer" : "replayed");
    }
    const rows = yield* stored;
    assert.equal(rows.length, 12);
    assert.deepEqual(
      rows.filter((x) => x.type === "Ended").map((x) => x.body.build),
      runs.map((r) => r.build).reverse(),
    );
    console.log(
      "4 starts, 4 request/seat/end triples, 4 retries with no extra host calls or facts",
    );
  }).pipe(Effect.provide(world(many, held))),
);

await run(
  Effect.gen(function* () {
    const first = send("", a),
      second = send("", b),
      sameAsk = send("", a);
    const waiting = yield* Effect.forkChild(first.verdict);
    yield* quiet(Effect.map(starts, (ids) => ids.length === 1));
    assert.equal(said(yield* Effect.exit(second.verdict)), "CiRefused IdReused");
    const other = yield* Effect.forkChild(sameAsk.verdict);
    yield* quiet(Effect.map(waitHeads, (heads) => heads.length >= 2));
    assert.ok((yield* waitHeads).length >= 2);
    yield* end(first, "passed");
    assert.deepEqual(yield* Fiber.join(waiting), yield* Fiber.join(other));
    assert.deepEqual(yield* starts, [first.build]);
    assert.equal((yield* stored).length, 3);
    console.log("bare 1, different commit gives CiRefused IdReused. Identical asks share build:1");
  }).pipe(Effect.provide(world(many, held))),
);

// A different lost reply. The Ledger commits Seated but CI receives Unreachable once.
for (const values of [one, defaults]) {
  await run(
    Effect.gen(function* () {
      const shared = yield* sharedWorld(values, held);
      const ledger = Context.get(shared, RemoteLedger);
      let dropped = false;
      const wrapped = Context.add(
        shared,
        RemoteLedger,
        RemoteLedger.of({
          ...ledger,
          append: (...args) =>
            Effect.gen(function* () {
              const placed = yield* ledger.append(...args);
              if (!dropped && args[2].type === "Seated") {
                dropped = true;
                return yield* Effect.fail(failures().find((x) => x._tag === "Unreachable"));
              }
              return placed;
            }),
        }),
      );
      const live = yield* copyOf(values, wrapped);
      yield* Effect.gen(function* () {
        const x = send("A-run1", a),
          y = send("B-run1", b);
        assert.equal(said(yield* Effect.exit(x.verdict)), "CiUnavailable Unreachable");
        const retry = yield* Effect.forkChild(x.verdict);
        const other = yield* Effect.forkChild(y.verdict);
        const full = values.slots === 1;
        const head = full ? 3 : 4;
        const watching = Effect.map(
          waitHeads,
          (heads) => heads.filter((h) => h === head).length >= 2,
        );
        yield* quiet(watching);
        assert.ok(yield* watching);
        if (!full) {
          assert.deepEqual(yield* starts, [y.build]);
          yield* end(y, "failed");
          check(y, yield* Fiber.join(other), "Failed");
        }
        yield* TestClock.adjust("5 minutes");
        const facts = ["Requested", "Seated", "Requested"];
        if (!full) facts.push("Seated", "Ended");
        assert.deepEqual(
          (yield* stored).map((r) => r.type),
          facts,
        );
        check(x, yield* get(x.build), "Running");
        check(y, yield* get(y.build), full ? "Waiting" : "Failed");
        assert.deepEqual(yield* starts, full ? [] : [y.build]);
        assert.equal(retry.pollUnsafe(), undefined);
        if (full) assert.equal(other.pollUnsafe(), undefined);
        console.log("Lost seat acknowledgment after 5 simulated minutes", {
          slots: values.slots,
          A: "Running",
          B: full ? "Waiting" : "Failed",
          starts: yield* starts,
        });

        // A fresh CI layer on the same host and Ledger runs startup catch-up.
        yield* copyOf(values, shared);
        yield* quiet(Effect.map(starts, (ids) => ids.includes(x.build)));
        assert.deepEqual(yield* starts, full ? [x.build] : [y.build, x.build]);
        yield* end(x, "passed");
        check(x, yield* Fiber.join(retry), "Passed");
        if (full) {
          yield* quiet(Effect.map(starts, (ids) => ids.includes(y.build)));
          yield* end(y, "failed");
          check(y, yield* Fiber.join(other), "Failed");
        }
        assert.deepEqual(yield* starts, full ? [x.build, y.build] : [y.build, x.build]);
        assert.equal((yield* stored).length, 6);
        console.log("After catch-up, A Passed and B Failed. Start order", yield* starts);
      }).pipe(Effect.provide(live));
    }).pipe(Effect.provide(TestClock.layer())),
  );
}
