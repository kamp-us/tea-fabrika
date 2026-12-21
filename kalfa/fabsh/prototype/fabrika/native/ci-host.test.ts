// Offline integration proof against the shipped Program and CI APIs. The new
// four-map API is still a model; this test only establishes request identity and recovery.
import assert from "node:assert/strict";
import { test } from "node:test";

import { Context, Effect, Schema, Stream } from "effect";

import { toCommit } from "../../../../ci/src/BuildHost.test-support.ts";
import { copyOf, sharedWorld } from "../../../../ci/src/CI.catchup.test-support.ts";
import { Build, CI, Read } from "../../../../ci/src/index.ts";
import { MemoryBuildHost } from "../../../../ci/src/MemoryBuildHost.ts";
import { startedValues } from "../../../../ci/src/Settings.test-support.ts";
import { Journal, Program, State } from "../../../../program/src/index.ts";

const Builds = State.make("builds", {
  schema: Schema.Array(Build.BuildId),
  defaultValue: () => [],
});

// The real step sees the inbox delivery id; no caller-supplied request id in the body.
const requestCheck = Program.make("ci-host-proof").pipe(
  Program.inputs(Build.BuildRequest, function* (ask) {
    const { id } = yield* Program.Step;
    const ci = yield* CI.CI;
    const request = Build.RequestId.make(id);
    const build = yield* ci.request(ask, request);
    yield* Builds.update((seen) => [...seen, build]);
  }),
  Program.outputs(Schema.Array(Build.BuildId), function* () {
    return yield* Builds;
  }),
);

const commit = toCommit("a".repeat(40));
const ask = new Build.BuildRequest({ commit, class: Build.PriorityClass.make("normal") });
const original = Program.DeliveryId.make("project.job7.ci.1");
const fresh = Program.DeliveryId.make("project.job7.ci.2");
const read = (id: Build.BuildId) => CI.CI.use((ci) => ci.get(Read.Read.build(id)));

// A fresh journal simulates the requester losing its local reply. CI and its host
// still keep their facts in the shared memory world.
const send = (id: Program.DeliveryId) =>
  requestCheck()(Stream.make(Program.deliver(ask, { id }))).pipe(
    Stream.runCollect,
    Effect.provide(Journal.layerMemory),
    Effect.map((out) => {
      const answer = out.at(-1)?.at(-1);
      assert.ok(answer, "step reported a build id");
      return answer;
    }),
  );

test("one saved delivery id finds one build across a new CI layer", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const values = yield* startedValues({
          classes: ["normal"],
          slots: 2,
          jobs: [{ name: "check", counts: true }],
          conflicts: 4,
        });
        const shared = yield* sharedWorld(values, [commit]);
        const first = yield* Effect.scoped(
          Effect.gen(function* () {
            const previous = yield* copyOf(values, shared);
            return yield* Effect.gen(function* () {
              const id = yield* send(original);
              assert.equal(id, Build.buildFor(Build.RequestId.make(original)));
              const before = yield* read(id);
              assert.equal(before.commit, commit);
              assert.equal(before._tag, "Running");
              const again = yield* send(original);
              assert.equal(again, id);
              return id;
            }).pipe(Effect.provide(previous));
          }),
        );

        yield* Effect.scoped(
          Effect.gen(function* () {
            const replacement = yield* copyOf(values, shared);
            yield* Effect.gen(function* () {
              assert.equal((yield* read(first)).commit, commit);
              assert.equal(yield* send(original), first);
              const second = yield* send(fresh);
              assert.notEqual(first, second);
              assert.equal((yield* read(second)).commit, commit);
              const host = Context.get(shared, MemoryBuildHost);
              const starts = (yield* host.calls).filter((call) => call.call === "start");
              assert.deepEqual(
                starts.map((call) => call.about),
                [first, second],
              );
              yield* host.end(first, Schema.decodeUnknownSync(Build.Report)({ check: "passed" }));
              const ci = yield* CI.CI;
              yield* ci.watch(Read.Read.build(first)).pipe(
                Stream.filter((build) => build._tag === "Passed"),
                Stream.take(1),
                Stream.runDrain,
              );
            }).pipe(Effect.provide(replacement));
          }),
        );

        // The terminal result is a saved CI fact, so a later layer can read it directly.
        const later = yield* copyOf(values, shared);
        const rebuilt = yield* read(first).pipe(Effect.provide(later));
        assert.equal(rebuilt.commit, commit);
        assert.equal(rebuilt._tag, "Passed");
      }),
    ),
  );
});
