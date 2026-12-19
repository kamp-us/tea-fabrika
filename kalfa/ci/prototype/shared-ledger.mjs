// From the repository root with Node 26.13.0 and the workspace installed, run
// node kalfa/ci/prototype/shared-ledger.mjs
//
// Both hosts are in memory. No GitHub calls, fabsh, or listener. Deliberately give
// two different backends one logical CI (same repository and Ledger) in the second
// case. Only the trial gets a request. Does opening the audit CI start trial work?
import assert from "node:assert/strict";

import { Context, Effect, Layer } from "effect";

import { toCommit } from "../src/BuildHost.test-support.ts";
import { copyOf, quiet, sharedWorld } from "../src/CI.catchup.test-support.ts";
import { ask, calls, get, request } from "../src/CI.world.test-support.ts";
import * as MemoryBuildHost from "../src/MemoryBuildHost.ts";
import { startedValues } from "../src/Settings.test-support.ts";

const commit = toCommit("a".repeat(40));
const values = await Effect.runPromise(
  startedValues({
    slots: 4,
    classes: ["normal"],
    jobs: [{ name: "test", counts: true }],
    conflicts: 2,
  }),
);
const starts = Effect.map(calls, (all) =>
  all.filter((item) => item.call === "start").map((item) => item.about),
);

for (const shared of [false, true]) {
  const scene = Effect.gen(function* () {
    const first = yield* sharedWorld(values, [commit]);
    const trial = yield* copyOf(values, first);
    const build = yield* request(ask(commit, "normal"), "trial.41").pipe(Effect.provide(trial));
    assert.equal(build, "build:trial.41");

    const second = shared
      ? Context.merge(first, yield* Layer.build(MemoryBuildHost.layer([commit])))
      : yield* sharedWorld(values, [commit]);
    const host = Context.get(second, MemoryBuildHost.MemoryBuildHost);
    assert.notEqual(host, Context.get(first, MemoryBuildHost.MemoryBuildHost));
    assert.deepEqual(yield* starts.pipe(Effect.provide(second)), []);

    // This is the trigger. CI startup rechecks every running build in ci/<repository>
    // and starts any that its own host does not list (CI.ts, catchUp).
    const audit = yield* copyOf(values, second);
    yield* quiet();
    const auditStarts = yield* starts.pipe(Effect.provide(audit));
    assert.deepEqual(auditStarts, shared ? [build] : []);
    assert.deepEqual(yield* starts.pipe(Effect.provide(trial)), [build]);
    assert.equal((yield* get(build).pipe(Effect.provide(trial)))._tag, "Running");

    // Report a pass on the second host alone, if it started the trial build.
    if (auditStarts.length) yield* host.end(build, { test: "passed" });
    yield* quiet();
    const trialView = (yield* get(build).pipe(Effect.provide(trial)))._tag;
    assert.equal(trialView, shared ? "Passed" : "Running");
    console.log({
      ledger: shared ? "shared" : "separate",
      auditRequests: 0,
      auditStarts,
      trialView,
    });
  });
  await Effect.runPromise(Effect.scoped(scene));
}
