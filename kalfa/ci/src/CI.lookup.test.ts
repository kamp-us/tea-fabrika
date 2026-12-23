import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { Ledger, RemoteLedger } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import { Context, DateTime, Effect, Layer, Option, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { REPOSITORY, STREAM, withMicrotasks } from "./CI.world.test-support.ts";
import { Build, BuildHost, CI, Errors, Fact, Read, Settings, type Slots } from "./index.ts";

const normal = Build.PriorityClass.make("normal");
const job = Build.JobName.make("job");
const values = {
  classes: [normal],
  slots: Settings.SlotCount.make(2),
  conflicts: Settings.ConflictLimit.make(3),
  jobs: [{ name: job, counts: true }],
} as const;

it.effect.prop(
  "L4 recover each seat by id before any retry, even beside an unreadable build",
  { commit: CommitId, id: Schema.Int },
  ({ commit, id }) =>
    withMicrotasks(
      Effect.gen(function* () {
        for (const cut of [
          "requested",
          "absent",
          "held",
          "running",
          "ended",
          "lost",
          "fault",
          "wrong",
          "live",
        ]) {
          const ledger = yield* Ledger.pipe(Effect.provide(Memory.layer()));
          const request = Build.RequestId.make("r" + id);
          const build = Build.buildFor(request);
          const other = Build.RequestId.make("healthy" + id);
          const ready = Build.buildFor(other);
          const waiting = Build.RequestId.make("waiting" + id);
          const save = (fact: Fact.Fact) => {
            const { id, entry } = Fact.toEntry(fact);
            return ledger.append(STREAM, id, entry);
          };
          const ask = (request: Build.RequestId) =>
            save(Fact.Requested.make({ request, commit, class: normal, jobs: values.jobs }));
          const seat = (build: Build.BuildId) => save(Fact.Seated.make({ build }));
          if (cut !== "lost") {
            yield* ask(request);
            if (cut !== "requested") yield* seat(build);
          }
          yield* ask(other);
          yield* seat(ready);
          if (cut === "held") yield* ask(waiting);
          const calls: string[] = [];
          let repaired = false;
          const ending = (build: Build.BuildId) =>
            new BuildHost.HostEnded({
              build,
              at: DateTime.makeUnsafe(id % 10000),
              jobs: { [job]: "passed" },
            });
          const lookup = Effect.fnUntraced(function* (work: Slots.Start) {
            expect(work.commit).toBe(commit);
            expect(work.jobs).toEqual([job]);
            if (work.build === ready) return Option.some(ending(ready));
            calls.push("read");
            if (!repaired) {
              if (cut === "fault" || cut === "live") return yield* new Errors.HostError();
              if (cut === "wrong") return Option.some(ending(ready));
              if (cut === "running")
                return Option.some(new BuildHost.HostRunning({ build, at: yield* DateTime.now }));
              if (cut === "held" || cut === "absent" || cut === "requested") return Option.none();
            }
            return Option.some(ending(build));
          });
          const host = BuildHost.BuildHost.of({
            lookup,
            holds: () => Effect.succeed(true),
            list: () => Effect.succeed([]),
            changes:
              cut === "live"
                ? Stream.concat(Stream.make(ending(build)), Stream.never)
                : Stream.never,
            cancel: () => Effect.die("cancel"),
            start: (id) =>
              Effect.gen(function* () {
                calls.push("start:" + id);
                if (cut === "held" && id === build) return yield* Effect.never;
                if (cut === "lost") return yield* new Errors.HostError();
              }),
          });
          yield* Effect.scoped(
            Effect.gen(function* () {
              const ci = Context.get(
                yield* Layer.build(
                  CI.layer(values, REPOSITORY).pipe(
                    Layer.provide(
                      Layer.merge(
                        Layer.succeed(RemoteLedger, ledger),
                        Layer.succeed(BuildHost.BuildHost, host),
                      ),
                    ),
                  ),
                ),
                CI.CI,
              );
              if (cut === "lost")
                yield* Effect.flip(
                  ci.request(new Build.BuildRequest({ commit, class: normal }), request),
                );
              yield* TestClock.adjust("3 seconds");
              expect((yield* ci.get(Read.Read.build(ready)))._tag, cut).toBe("Passed");
              const starts = calls.filter((x) => x.startsWith("start:"));
              expect(starts, cut).toEqual(
                cut === "held"
                  ? ["start:" + build, "start:" + Build.buildFor(waiting)]
                  : ["requested", "absent", "lost"].includes(cut)
                    ? ["start:" + build]
                    : [],
              );
              if (cut === "absent") expect(calls[0]).toBe("read");
              const pending = ["fault", "wrong", "live"].includes(cut);
              const read = ci.get(Read.Read.build(build));
              expect((yield* read)._tag, cut).toBe(
                ["lost", "ended"].includes(cut) ? "Passed" : "Running",
              );
              if (pending) {
                repaired = true;
                yield* TestClock.adjust("30 seconds");
                expect((yield* read)._tag, cut).toBe("Passed");
              }
            }),
          );
        }
      }),
    ),
  { arbitrary: { runs: runsFor({ fast: 3, full: 6 }) } },
);

it.effect.prop(
  "CI1 a request whose build the host already ended or canceled is on record as over without a reopen",
  {
    commit: CommitId,
    id: Schema.Int,
    ending: Schema.Literals(["passed", "failed", "canceled"]),
    faults: Schema.Literals([0, 1, 2]),
    /** The host's changes said that the build runs, before CI had it on record. */
    heard: Schema.Boolean,
  },
  ({ commit, id, ending, faults, heard }) =>
    withMicrotasks(
      Effect.gen(function* () {
        const request = Build.RequestId.make("r" + id);
        const build = Build.buildFor(request);
        const at = DateTime.makeUnsafe(id % 10000);
        const over =
          ending === "canceled"
            ? new BuildHost.HostCanceled({ build, at })
            : new BuildHost.HostEnded({ build, at, jobs: { [job]: ending } });
        const starts: Build.BuildId[] = [];
        let looks = 0;
        const host = BuildHost.BuildHost.of({
          // The host held this build before CI asked, so its start changes nothing and it sends no change of its ending.
          lookup: () =>
            Effect.suspend(() =>
              looks++ < faults ? Effect.fail(new Errors.HostError()) : Effect.succeedSome(over),
            ),
          holds: () => Effect.succeed(true),
          list: () => Effect.succeed([]),
          changes: heard
            ? Stream.concat(Stream.make(new BuildHost.HostRunning({ build, at })), Stream.never)
            : Stream.never,
          cancel: () => Effect.die("cancel"),
          start: (id) => Effect.sync(() => void starts.push(id)),
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            const ci = Context.get(
              yield* Layer.build(
                CI.layer(values, REPOSITORY).pipe(
                  Layer.provide(
                    Layer.merge(Memory.layer(), Layer.succeed(BuildHost.BuildHost, host)),
                  ),
                ),
              ),
              CI.CI,
            );
            yield* TestClock.adjust("1 second");
            // A failed look may fail the request. The build is on record all the same.
            yield* Effect.result(
              ci.request(new Build.BuildRequest({ commit, class: normal }), request),
            );
            yield* TestClock.adjust("30 seconds");
            expect((yield* ci.get(Read.Read.build(build)))._tag).toBe(
              { passed: "Passed", failed: "Failed", canceled: "Canceled" }[ending],
            );
            expect(starts).toEqual([build]);
          }),
        );
      }),
    ),
  { arbitrary: { runs: runsFor({ fast: 9, full: 18 }) } },
);
