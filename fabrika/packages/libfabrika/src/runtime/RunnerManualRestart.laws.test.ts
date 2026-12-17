import { assert, expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Effect, Layer } from "effect";
import * as fc from "fast-check";

import { ProcessStore } from "../coordination/index.ts";
import { A, B, events, read } from "../processes/Process.test-support.ts";
import { ProcessManager } from "../processes/ProcessManager.ts";
import { Supervision } from "./internal/supervisor.ts";
import { recoveryStore } from "./RecoveryStore.ts";
import { ProgramRunner } from "./Runner.ts";
import { BUILD, memoryWorld, NAME, Tag } from "./RunnerSupervision.test-support.ts";

const inbox = read(`${NAME}/inbox`);
const restarts = events(NAME).pipe(
  Effect.map((rows) => rows.filter((row) => row._tag === "restarted")),
);
const afterCheckpoint = "after_checkpoint";

const seed = 3046;

for (const retryOn of ["same runner", "rebuilt runner"]) {
  it.effect(
    `T3046 L1: resuming manual checkpointing of an already indexed letter sends no old-process checkpoint or index writes and completes the replacement (${retryOn})`,
    () =>
      Effect.gen(function* () {
        const run = Effect.runPromiseWith(yield* Effect.context<never>());
        const law = Effect.fnUntraced(function* (id: string, restartId: string, n: number) {
          const w = yield* memoryWorld(true);
          yield* w.boot;
          const original = yield* Layer.build(w.layer());
          const build = `build-restart-${restartId}`;
          const request = { id: `restart-${restartId}`, build };
          const letter = w.input(id, { ...Tag.cases.add.make({}), n });
          const journal = recoveryStore(w.stateSql, {
            name: NAME,
            capacity: 1024 ** 3,
            schema: Supervision,
          }).load;
          const trail = w.controls.trail;
          const oldWritesThroughHandoff = () => {
            const seam = trail.indexOf(afterCheckpoint);
            expect(
              seam,
              "the manual handoff reached after_checkpoint in this window",
            ).toBeGreaterThanOrEqual(0);

            return trail
              .slice(0, seam + 1)
              .filter((entry) => typeof entry !== "string" && entry.process === A);
          };

          const { before, placement, started } = yield* Effect.gen(function* () {
            const runner = yield* ProgramRunner;
            const store = yield* ProcessStore;
            const old = yield* store.select(A);
            w.controls.crashAdd = 2;
            expect(yield* Effect.flip(runner.msg(letter))).toMatchObject({
              _tag: "ProgramDown",
              reason: "saved_letter",
            });
            const checkpoint = yield* old.load;
            assert(checkpoint !== null, "the failed fold left a checkpoint");
            expect(checkpoint).toMatchObject({
              saved: { build: BUILD, model: { count: 0, replies: 0 } },
              turn: { _tag: "prepared", id },
            });
            expect(yield* old.placedByAny(id)).toBeNull();
            const before = yield* inbox;
            expect(before).toMatchObject([{ id }]);
            const [accepted] = before;
            assert(accepted !== undefined);
            expect(accepted.rev).toBeGreaterThan(checkpoint.saved.after);
            expect(yield* journal).toMatchObject({
              journal: {
                _tag: "waiting_start",
                request: { after: A },
                origin: { _tag: "crash" },
                timing: { _tag: "scheduled" },
              },
            });

            trail.length = 0;
            w.controls.cut = afterCheckpoint;
            expect(yield* Effect.flip(runner.restart(request))).toMatchObject({
              _tag: "LedgerError",
              reason: "unreachable",
            });
            expect(w.controls.hits).toEqual([afterCheckpoint]);
            expect(oldWritesThroughHandoff()).toContainEqual({
              table: "process_letters",
              process: A,
              secondBind: id,
            });
            const placement = { id, rev: accepted.rev, pos: accepted.pos };
            expect(yield* old.placed(id)).toEqual(placement);
            expect(yield* old.load).toEqual(checkpoint);
            expect(yield* journal).toMatchObject({
              journal: {
                _tag: "checkpointing",
                after: A,
                process: B,
                origin: { _tag: "manual", request },
              },
              requests: [],
            });
            const started = yield* restarts;
            expect(started).toMatchObject([
              { body: { after: A, process: B, name: NAME, reason: "restart", build } },
            ]);

            return { before, placement, started };
          }).pipe(Effect.provideContext(original));

          trail.length = 0;
          const resumed = retryOn === "same runner" ? original : yield* Layer.build(w.layer());
          yield* Effect.gen(function* () {
            const runner = yield* ProgramRunner;
            yield* runner.restart(request);
            expect(
              oldWritesThroughHandoff(),
              "second handoff old-process checkpoint and index DML attempts",
            ).toEqual([]);

            expect(yield* journal).toMatchObject({
              journal: { _tag: "idle", process: B },
              build,
              requests: [{ ...request, process: B }],
            });
            const status = yield* ProcessManager.use((p) => p.status(NAME));
            expect(status.state).toMatchObject({ _tag: "live", process: B, code: { hash: build } });
            expect((yield* runner.open("restarted")).view).toEqual({ count: n, replies: 0 });
            expect(yield* restarts).toEqual(started);
            expect(yield* inbox).toEqual(before);
            const store = yield* ProcessStore;
            const old = yield* store.select(A);
            expect(yield* old.placed(id)).toEqual(placement);
          }).pipe(Effect.provideContext(resumed));
        });

        yield* Effect.promise((signal) =>
          fc.assert(
            fc.asyncProperty(
              fc.uuid(),
              fc.uuid(),
              fc.integer({ min: 1, max: 1000 }),
              (id, restartId, n) => run(Effect.scoped(law(id, restartId, n)), { signal }),
            ),
            { seed, numRuns: runsFor({ fast: 3, full: 12 }) },
          ),
        );
      }),
  );
}
