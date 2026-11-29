// H4: the memory host. It runs the shared laws of `/test` on `@kalfa/ci/memory`, then checks its controls once each. It runs in memory on every pull
// request.
import { expect, it } from "@effect/vitest";
import { Array as Arr, DateTime, Effect, Exit, Fiber, Option, Ref, Stream } from "effect";
import { BuildHost } from "./BuildHost.ts";
import * as BuildHostTest from "./BuildHostTest.ts";
import { asBuildId, buildText, commitsFrom, eventually, toJob } from "./CI.test-support.ts";
import { HostError } from "./Errors.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";

// H4, the suite. Plant: leave the suite call out of this file, so no H law runs and the tally below fails.
BuildHostTest.suite(
  "memory",
  {
    host: MemoryBuildHost.layer,
    hold: (commit) => MemoryBuildHost.MemoryBuildHost.use((controls) => controls.hold(commit)),
    end: (build, jobs) => MemoryBuildHost.MemoryBuildHost.use((controls) => controls.end(build, jobs)),
  },
  { runs: 100, timeout: 60_000 },
);

// Vitest runs the tests of a file in order, so this one runs after every law the suite call above made.
it("H4 scenario: the suite ran every law it holds to its end on the memory host", () => {
  // scenario: the suite's own tally; no generated input says which laws a suite names.
  expect(BuildHostTest.lawsRun("memory"), "every law of the shared suite ran to its end on /memory").toEqual(
    BuildHostTest.LAWS,
  );
});

const CALLS: ReadonlyArray<MemoryBuildHost.Call> = ["changes", "holds", "start", "cancel", "list"];

// H4, the controls. Plant: make `fail` ignore `changes`, so a reader that joined and a new one read on; let `fail` with none leave the call failing;
// drop a call from `calls`, or record it after it answers.
it.effect(
  "H4 scenario: fail makes each named call fail with the error given, a failing changes ends every reader with it, fail with none makes it answer again, and calls lists each call in order",
  () =>
    // scenario: each control once; the calls are a fixed list of five, and each is made to fail and answer again by hand.
    Effect.gen(function* () {
      const commits = commitsFrom("0123456789abcdef".repeat(4), 2);
      const commit = Arr.getUnsafe(commits, 0);
      const other = Arr.getUnsafe(commits, 1);
      const build = asBuildId(buildText("h4.one"));
      const second = asBuildId(buildText("h4.two"));
      const jobs: Arr.NonEmptyReadonlyArray<ReturnType<typeof toJob>> = [toJob("check")];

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
              Stream.runForEach(host.changes, (change) => Ref.update(seen, (all) => [...all, change.build])),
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
          readonly exit: Exit.Exit<unknown, HostError>;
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

          const asks: Readonly<Record<Exclude<MemoryBuildHost.Call, "changes">, Effect.Effect<unknown, HostError>>> = {
            holds: host.holds(commit),
            start: host.start(second, commit, jobs),
            cancel: host.cancel(running),
            list: host.list(DateTime.makeUnsafe(0)),
          };

          const exit = yield* Effect.exit(asks[call]);

          failed.push({ call, error, exit });
        }

        const earlyExit = yield* Fiber.await(early.fiber);

        const again: Array<Exit.Exit<unknown, HostError>> = [];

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
      ).toEqual([`holds ${commit}`, `start ${build}`, expect.stringMatching(/^list /u), `cancel ${build}`]);

      for (const { call, error, exit } of seen.failed) {
        expect(
          Exit.isFailure(exit) ? Option.getOrUndefined(Exit.findErrorOption(exit)) : "answered",
          `fail makes ${call} fail with the error given`,
        ).toBe(error);
      }

      const changesError = seen.failed.find((each) => each.call === "changes")?.error;
      expect(
        Exit.isFailure(seen.earlyExit) ? Option.getOrUndefined(Exit.findErrorOption(seen.earlyExit)) : "read on",
        "a failing changes ends a reader that had joined, with the error given",
      ).toBe(changesError);
      expect(
        seen.again.map((exit) => Exit.isSuccess(exit)),
        "fail with none makes each call answer again",
      ).toEqual([true, true, true, true]);
      expect(seen.read, "and a new reader of changes sees the next change").toEqual([second]);
    }),
);
