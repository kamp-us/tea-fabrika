// H4: the memory host. It runs the shared laws of `/test` on `@kalfa/ci/memory`, then checks its controls once each. It runs in memory on every pull
// request.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Cause, DateTime, Effect, Exit, Fiber, Option, Ref, Stream } from "effect";

import { asBuildId, buildText, commitsFrom, eventually, toJob } from "./BuildHost.test-support.ts";
import { BuildHost } from "./BuildHost.ts";
import * as BuildHostTest from "./BuildHostTest.ts";
import { HostError, type NoBranch } from "./Errors.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";

// H4, the suite. Plant: leave the suite call out of this file, so no H law runs and the tally below fails.
BuildHostTest.suite(
  "memory",
  {
    host: MemoryBuildHost.layer,
    hold: (commit) => MemoryBuildHost.MemoryBuildHost.use((controls) => controls.hold(commit)),
    end: (build, jobs) =>
      MemoryBuildHost.MemoryBuildHost.use((controls) => controls.end(build, jobs)),
  },
  { runs: 100, timeout: 60_000 },
);

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("H4 scenario: the suite ran every law it holds to its end on the memory host", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(
    BuildHostTest.lawsRun("memory"),
    "every law of the shared suite ran to its end on /memory",
  ).toEqual(BuildHostTest.LAWS);
});

const CALLS: ReadonlyArray<MemoryBuildHost.Call> = ["changes", "holds", "start", "cancel", "list"];

// H4, the controls. Plant: make `fail` ignore `changes`, so a reader that joined and a new one read on; let `fail` with none leave the call failing;
// drop a call from `calls`, or record it after it answers.
it.effect(
  "H4 scenario: fail makes each named call fail with the error given, a failing changes ends every reader with it, fail with none makes it answer again, and calls lists each call in order, with the jobs of each start",
  () =>
    // scenario: each control once; the calls are a fixed list of five, and each is made to fail and answer again by hand.
    Effect.gen(function* () {
      const commits = commitsFrom("0123456789abcdef".repeat(4), 2);
      const commit = Arr.getUnsafe(commits, 0);
      const other = Arr.getUnsafe(commits, 1);
      const build = asBuildId(buildText("h4.one"));
      const second = asBuildId(buildText("h4.two"));
      const jobs: Arr.NonEmptyReadonlyArray<ReturnType<typeof toJob>> = [
        toJob("check"),
        toJob("lint"),
      ];

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const controls = yield* MemoryBuildHost.MemoryBuildHost;

        // Before any failure: one of each call, so the order of `calls` is plain.
        yield* host.holds(commit);
        yield* host.start(build, commit, jobs);
        const running = Arr.getUnsafe(yield* host.list(DateTime.makeUnsafe(0)), 0);
        yield* host.cancel(running);
        const order = yield* controls.calls;

        // A reader that has joined: it keeps what it sees, and the law starts probes until it sees one.
        const reader = () =>
          Effect.gen(function* () {
            const seen = yield* Ref.make<ReadonlyArray<string>>([]);

            const fiber = yield* Effect.forkChild(
              Stream.runForEach(host.changes, (change) =>
                Ref.update(seen, (all) => [...all, change.build]),
              ),
            );

            let probes = 0;

            yield* eventually(
              Effect.gen(function* () {
                if ((yield* Ref.get(seen)).length > 0) {
                  return true;
                }

                yield* host.start(asBuildId(buildText(`h4.probe.${probes++}`)), commit, jobs);

                return false;
              }),
              "the reader has joined",
            );

            return { seen, fiber };
          });

        const early = yield* reader();

        const failed: Array<{
          readonly call: MemoryBuildHost.Call;
          readonly error: HostError;
          readonly exit: Exit.Exit<unknown, HostError | NoBranch>;
        }> = [];

        for (const call of CALLS) {
          const error = new HostError({});
          yield* controls.fail(call, Option.some(error));

          if (call === "changes") {
            // A new reader fails at once; while it has not, a probe is started for it to see, so a reader that reads on is seen at once too.
            const fresh = yield* Effect.forkChild(Stream.runCollect(Stream.take(host.changes, 1)));
            let probes = 0;
            yield* eventually(
              Effect.gen(function* () {
                if (fresh.pollUnsafe() !== undefined) {
                  return true;
                }

                yield* host.start(asBuildId(buildText(`h4.fresh.${probes++}`)), commit, jobs);

                return false;
              }),
              "a new reader of changes is done",
            );
            yield* eventually(
              Effect.sync(() => early.fiber.pollUnsafe() !== undefined),
              "the reader that had joined is done",
            );
            failed.push({ call, error, exit: yield* Fiber.await(fresh) });
            continue;
          }

          const asks: Readonly<
            Record<
              Exclude<MemoryBuildHost.Call, "changes">,
              Effect.Effect<unknown, HostError | NoBranch>
            >
          > = {
            holds: host.holds(commit),
            start: host.start(second, commit, jobs),
            cancel: host.cancel(running),
            list: host.list(DateTime.makeUnsafe(0)),
          };

          const exit = yield* Effect.exit(asks[call]);

          failed.push({ call, error, exit });
        }

        const earlyExit = yield* Fiber.await(early.fiber);

        const again: Array<Exit.Exit<unknown, HostError | NoBranch>> = [];

        for (const call of CALLS) {
          yield* controls.fail(call, Option.none());
        }

        const late = yield* reader();
        const before = (yield* Ref.get(late.seen)).length;
        again.push(yield* Effect.exit(host.holds(other)));
        again.push(yield* Effect.exit(host.start(second, commit, jobs)));
        again.push(yield* Effect.exit(host.list(DateTime.makeUnsafe(0))));
        again.push(yield* Effect.exit(host.cancel(running)));
        yield* eventually(
          Effect.map(Ref.get(late.seen), (all) => all.includes(second)),
          "the new reader sees the next change",
        );
        const read = (yield* Ref.get(late.seen)).slice(before);
        yield* Fiber.interrupt(late.fiber);

        return { order, failed, earlyExit, again, read };
      }).pipe(Effect.provide(MemoryBuildHost.layer([commit])));

      expect(
        seen.order.map((each) => `${each.call} ${each.about}`),
        "calls lists each call in order, with the commit or build it was about",
      ).toEqual([
        `holds ${commit}`,
        `start ${build}`,
        expect.stringMatching(/^list /u),
        `cancel ${build}`,
      ]);
      expect(
        seen.order.flatMap((each) => (each.call === "start" ? [each.jobs] : [])),
        "calls keeps the jobs each start was asked to run, all of them, in order",
      ).toEqual([jobs]);

      for (const { call, error, exit } of seen.failed) {
        expect(
          Exit.isFailure(exit) ? Option.getOrUndefined(Exit.findErrorOption(exit)) : "answered",
          `fail makes ${call} fail with the error given`,
        ).toBe(error);
      }

      const changesError = seen.failed.find((each) => each.call === "changes")?.error;
      expect(
        Exit.isFailure(seen.earlyExit)
          ? Option.getOrUndefined(Exit.findErrorOption(seen.earlyExit))
          : "read on",
        "a failing changes ends a reader that had joined, with the error given",
      ).toBe(changesError);
      expect(
        seen.again.map((exit) => Exit.isSuccess(exit)),
        "fail with none makes each call answer again",
      ).toEqual([true, true, true, true]);
      expect(seen.read, "and a new reader of changes sees the next change").toEqual([second]);
    }),
);

// H4, one host per repository. Plant: drop the commit check in `start`, so a build is found under another commit.
it.effect(
  "H4 scenario: a start of a build the host holds under another commit dies, naming the build and both commits, and a start of it under the same commit is still found",
  () =>
    // scenario: one build started under commit c1, then under c2, then under c1 again; the misuse is one fixed sequence, a host shared by two repositories.
    Effect.gen(function* () {
      const commits = commitsFrom("fedcba9876543210".repeat(4), 2);
      const first = Arr.getUnsafe(commits, 0);
      const other = Arr.getUnsafe(commits, 1);
      const build = asBuildId(buildText("h4.shared"));
      const jobs: Arr.NonEmptyReadonlyArray<ReturnType<typeof toJob>> = [toJob("check")];

      const seen = yield* Effect.gen(function* () {
        const host = yield* BuildHost;
        const started = yield* Effect.exit(host.start(build, first, jobs));
        const elsewhere = yield* Effect.exit(host.start(build, other, jobs));
        const again = yield* Effect.exit(host.start(build, first, jobs));
        const listed = yield* host.list(DateTime.makeUnsafe(0));

        return { started, elsewhere, again, listed };
      }).pipe(Effect.provide(MemoryBuildHost.layer(commits)));

      expect(Exit.isSuccess(seen.started), "the first start is taken").toBe(true);

      const died = Exit.isFailure(seen.elsewhere) ? Cause.squash(seen.elsewhere.cause) : undefined;
      const said = died instanceof Error ? died.message : String(died);

      expect(
        Exit.isFailure(seen.elsewhere) && Cause.hasDies(seen.elsewhere.cause),
        "a start under another commit dies",
      ).toBe(true);
      expect(
        [build, first, other].every((word) => said.includes(word)),
        "and names the build and both commits",
      ).toBe(true);
      expect(Exit.isSuccess(seen.again), "a start under the same commit is still found").toBe(true);
      expect(
        seen.listed.map((each) => `${each._tag} ${each.build}`),
        "and the host still holds the one build, running",
      ).toEqual([`HostRunning ${build}`]);
    }),
);
