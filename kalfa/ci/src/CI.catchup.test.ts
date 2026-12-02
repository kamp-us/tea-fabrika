// C12, C14 and C15, the catch-up laws of the CI service over the memory host and a memory ledger: a new layer keeps what the host did while no layer ran,
// starts each seat the host never got, and reads the host again after its changes or its list failed. Each draws its whole class, the plan's (au) to (ay),
// (bb), (bc) and (bd), through the scenes of `CI.catchup.test-support.ts`. They run in memory on every pull request, on the test's own clock.
import { expect, it } from "@effect/vitest";
import { RemoteLedger, StorageFailed } from "@kalfa/ledger";
import { Array as Arr, Context, DateTime, Effect, Option, Redacted, Ref, Stream } from "effect";
import { TestClock } from "effect/testing";
import { asBuildId, buildText, commitsFrom, toCommit } from "./BuildHost.test-support.ts";
import { BuildHost } from "./BuildHost.ts";
import {
  catchUpSettings,
  catchUpTexture,
  copyOf,
  counted,
  downRun,
  downScenes,
  endingsIn,
  factsIn,
  failRun,
  failScenes,
  healRun,
  healScenes,
  jobsOf,
  quiet,
  reportOf,
  sharedWorld,
} from "./CI.catchup.test-support.ts";
import { answered, hold, startupScene, storageFailure, STUCK, stuckRun } from "./CI.startup.test-support.ts";
import { entriesIn, foldEntries, recording, Watched } from "./CI.test-support.ts";
import { ask, get, request, RUNS, STREAM } from "./CI.world.test-support.ts";
import { HostError } from "./Errors.ts";
import { Ended, Seated, toEntry } from "./Fact.ts";
import { MemoryBuildHost } from "./MemoryBuildHost.ts";
import { startedValues, type RawSettings } from "./Settings.test-support.ts";
import { requestFact } from "./Slots.test-support.ts";

// C12. Plant: (1) no catch-up, today's code: (au) red. (2) `since` is the newest `arrivedAt` on record: (ay) red. (3) `since` with no floor to the second:
// (ax) red. (4) keep a listed ending without the `Running` check: (aw) red. (5) list from the layer's start time: (au) red. (6) list even when nothing
// runs: the "no list" check red.
it.effect.prop(
  "C12 catch-up at start: after an old layer closes and the host ends, cancels or keeps running its builds, a new layer keeps each ending and cancel of a build it holds as running exactly once, keeps none for a build it does not hold as running, leaves a still-running build Running and keeps its later ending from changes, seats the next waiting builds, and endings(none) gives 1 to k with no gap; with nothing running it asks the host no list",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const reached = new Set<string>();

      for (const scene of downScenes(drawn)) {
        const values = yield* startedValues(scene.raw);
        const seen = yield* downRun(scene, values, commit, drawn.pool);
        const problems: Array<string> = [];
        const endedBefore = endingsIn(seen.before);
        const endedAfter = endingsIn(seen.after);
        const endedCaughtUp = endingsIn(seen.caughtUp);
        const said = (build: string) => endedAfter.filter((each) => each.build === build).map((each) => each.said);

        for (const [index, build] of seen.builds.entries()) {
          const fate = seen.fates.get(build);
          const report = JSON.stringify(reportOf(scene.raw, build));

          if (fate !== undefined) {
            reached.add(fate);
          }

          if (fate === "end" || fate === "late") {
            if (JSON.stringify(said(build)) !== JSON.stringify([report])) {
              problems.push(`${build} (${fate}): kept ${JSON.stringify(said(build))}, not its report once`);
            }
            if (fate === "end" && !endedCaughtUp.some((each) => each.build === build)) {
              problems.push(`${build} (end): not kept by the catch-up, before the host said it again`);
            }
          } else if (fate === "cancel") {
            if (!endedCaughtUp.some((each) => each.build === build)) {
              problems.push(`${build} (cancel): not kept by the catch-up, before the host said it again`);
            }

            if (JSON.stringify(said(build)) !== JSON.stringify(["canceled by person"])) {
              problems.push(`${build} (cancel): kept ${JSON.stringify(said(build))}, not one cancel by a person`);
            }
          } else if (fate === "run") {
            if (said(build).length > 0 || seen.settledTags[index] !== "Running") {
              problems.push(`${build} (run): ${seen.settledTags[index]} with ${said(build).length} endings kept`);
            }
          } else {
            // Not running at close: whatever the host says of it now, CI keeps nothing more.
            const before = endedBefore.filter((each) => each.build === build).length;

            if (said(build).length !== before) {
              problems.push(
                `${build} (${seen.atClose[index]} at close): ${said(build).length} endings, ${before} before`,
              );
            }
          }
        }

        for (const stranger of seen.strangers) {
          if (factsIn(seen.after).some(({ fact }) => "build" in fact && fact.build === stranger)) {
            problems.push(`${stranger}: a build CI never asked for is on record`);
          }
        }

        if (scene.extras && Option.isNone(seen.hostEndedWaiting)) {
          problems.push("(aw): no build waited at close");
        }

        const held = counted(foldEntries(seen.after, values));

        if (held.running !== Math.min(scene.raw.slots, held.running + held.waiting)) {
          problems.push(`a slot is free while ${held.waiting} wait (${held.running} running)`);
        }

        if (JSON.stringify(seen.numbers) !== JSON.stringify(endedAfter.map((_, index) => index + 1))) {
          problems.push(`endings(none) gives ${seen.numbers.join(",")} for ${endedAfter.length} endings`);
        }

        if (scene.endAll) {
          if (seen.fates.size > 0) {
            problems.push("nothing runs: a build still ran at close");
          }

          if (seen.calls.some((each) => each.call === "list")) {
            problems.push("nothing runs: the new layer asked the host to list");
          }
        }

        expect(problems.join("\n"), `${scene.label}`).toBe("");
      }

      expect([...reached].toSorted(), "every fate is reached").toEqual(["cancel", "end", "late", "run"]);
    }),
  RUNS,
);

// C14. Plant: (1) no heal: (bb) red. (2) start every running build: the "never asked" check red. (3) heal after the keeps, from the fold after them: a
// build a keep's round seated is started twice, red. (4) heal by appending a new Seated in place of a start: red. (5) ignore a failed heal start, so no
// pass runs again: (bb) with start still failing red.
it.effect.prop(
  "C14 a seat with no build is started at restart: each build on record as running that the host does not have is asked start once by the new layer, with its jobs, and then runs on the host once; when start still fails then, the pass runs again after the wait and starts it once start answers; a running build list gave is never asked start; a waiting build is never started out of turn",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);

      for (const scene of healScenes(drawn)) {
        const values = yield* startedValues(scene.raw);
        const seen = yield* healRun(scene, values, commit);
        const problems: Array<string> = [];
        const starts = seen.calls.filter((each) => each.call === "start");
        const startsOf = (build: string) => starts.filter((each) => each.about === build);
        const jobs = JSON.stringify(jobsOf(scene.raw));
        const slots = foldEntries(seen.after, values);

        if (seen.missing.length !== scene.failed) {
          problems.push(`the scene holds ${seen.missing.length} seats with no host build, not ${scene.failed}`);
        }

        for (const build of seen.missing) {
          const asked = startsOf(build);
          const onHost = seen.hostAfter.filter((each) => each.build === build).map((each) => each._tag);

          if (asked.length !== 1 || asked.some((each) => "jobs" in each && JSON.stringify(each.jobs) !== jobs)) {
            problems.push(`${build}: asked start ${asked.length} times, not once with its jobs`);
          }

          if (JSON.stringify(onHost) !== JSON.stringify(["HostRunning"])) {
            problems.push(`${build}: the host holds it as ${onHost.join(",")}`);
          }
        }

        for (const build of [...seen.onHost, seen.stranger]) {
          if (seen.everyCall.some((each) => each.call === "start" && each.about === build)) {
            problems.push(`${build}: the host ran it, and the new layer asked start again`);
          }
        }

        if (startsOf(seen.behind).length !== 1) {
          problems.push(
            `${seen.behind}: seated after the missed ending, asked start ${startsOf(seen.behind).length} times`,
          );
        }

        for (const each of starts) {
          const now = slots.build(asBuildId(each.about));

          if (Option.isNone(now) || now.value._tag === "Waiting") {
            problems.push(`${each.about}: started while CI holds it ${Option.isNone(now) ? "nowhere" : "waiting"}`);
          }
        }

        if (!endingsIn(seen.after).some((each) => each.build === seen.missed)) {
          problems.push(`${seen.missed}: its ending, given while no layer ran, is not kept`);
        }

        expect(problems.join("\n"), scene.label).toBe("");
      }
    }),
  RUNS,
);

// C15. Plant: (1) today's stop on a changes failure: (bc) red. (2) join changes again without a list: (bc) with endings in the gap red. (3) retry with no
// wait: the count before the clock moves red. (4) give up after 2 retries: (bc) with failing steps red. (5) let a list failure stop the fiber: (bd) red.
it.effect.prop(
  "C15 a failed changes is read again: when changes fails, each failed pass logs one warning, no pass starts before the retry's wait has passed on the clock, a pass after the host answers again keeps each ending made while it failed exactly once, and endings after that come through changes; a failing list fails the pass the same way; request and get work throughout",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);

      for (const scene of failScenes(drawn)) {
        const values = yield* startedValues(scene.raw);
        const seen = yield* failRun(scene, values, commit);
        const problems: Array<string> = [];
        const ended = endingsIn(seen.after);
        const keptOf = (build: string) => ended.filter((each) => each.build === build).map((each) => each.said);

        if (seen.firstWarnings !== 1 || seen.firstChanges !== 1) {
          problems.push(
            `before the clock moved: ${seen.firstWarnings} warnings and ${seen.firstChanges} joins of changes, not 1 and 1`,
          );
        }

        if (seen.warnings !== seen.changes - 1) {
          problems.push(`${seen.warnings} warnings for ${seen.changes - 1} failed passes`);
        }

        if (scene.steps > 0 && seen.changes < 2 + scene.steps) {
          problems.push(`${seen.changes} joins of changes after ${scene.steps} failing steps`);
        }

        for (const build of [...seen.gapEnded, seen.lastEnded]) {
          if (JSON.stringify(keptOf(build)) !== JSON.stringify([JSON.stringify(reportOf(scene.raw, build))])) {
            problems.push(`${build}: kept ${JSON.stringify(keptOf(build))}, not its report once`);
          }
        }

        if (seen.gapEnded.length !== scene.gap) {
          problems.push(`${seen.gapEnded.length} endings in the gap, not ${scene.gap}`);
        }

        if (!seen.lastKept) {
          problems.push(`${seen.lastEnded}: the ending after the host answered again is not kept from changes`);
        }

        if (seen.askedMeanwhile !== "answered" || !["Running", "Waiting"].includes(seen.readMeanwhile)) {
          problems.push(`while it failed: request ${seen.askedMeanwhile}, get ${seen.readMeanwhile}`);
        }

        expect(problems.join("\n"), scene.label).toBe("");
      }
    }),
  RUNS,
);

// C16. Plant: (1) the layer waits for the first catch-up to end or fail: "list hangs" red. (2) the layer is not released when its first pass fails:
// "read fails" red.
it.effect.prop(
  "C16 a stuck first catch-up never blocks the layer: a new layer started over a running build while the host's list fails, while it never answers, or while the Ledger's read fails, is built, and once the Ledger reads again it answers a request with its build and a get of it",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const raw = { ...catchUpSettings(drawn), slots: Math.min(2, catchUpSettings(drawn).slots) };
      const values = yield* startedValues(raw);
      const problems: Array<string> = [];

      for (const [index, stuck] of STUCK.entries()) {
        const seen = yield* stuckRun(stuck, raw, values, commit, `${drawn.pool.slice(0, 12)}.stuck${index}`);

        if (!seen.built || seen.requested !== seen.asked || !["Running", "Waiting"].includes(seen.read)) {
          problems.push(`${stuck}: built ${seen.built}, request answered ${seen.requested}, get ${seen.read}`);
        }

        if (!seen.reached || seen.warned !== (stuck === "list hangs" ? 0 : 1) || seen.passes !== 1) {
          problems.push(
            `${stuck}: reached ${seen.reached}, ${seen.warned} warnings, ${seen.passes} passes before retry`,
          );
        }
      }

      expect(problems.join("\n")).toBe("");
    }),
  RUNS,
);

const startupSettings: RawSettings = {
  classes: ["urgent", "ordinary"],
  slots: 2,
  jobs: [
    { name: "test", counts: true },
    { name: "lint", counts: false },
  ],
  conflicts: 1,
};
const startupCommit = toCommit("a".repeat(40));
const waitingFact = (id: string) => requestFact(id, startupCommit, "ordinary", startupSettings.jobs);
const seed = (watched: Watched["Service"], id: string) => {
  const kept = toEntry(waitingFact(id));

  return Effect.orDie(watched.inner.append(STREAM, kept.id, kept.entry));
};

it.effect("C16 scenario: a kept startup seat opens reads, but requests wait for all startup rounds", () =>
  startupScene((drain) =>
    Effect.gen(function* () {
      const values = yield* startedValues(startupSettings);
      const shared = yield* sharedWorld(values, [startupCommit]);
      const watched = Context.get(shared, Watched);
      const controls = Context.get(shared, MemoryBuildHost);
      const ledger = Context.get(shared, RemoteLedger);
      const host = Context.get(shared, BuildHost);
      const first = asBuildId(buildText("first"));
      const second = asBuildId(buildText("second"));
      const late = buildText("late");
      const firstSeat = Seated.make({ build: first });
      const secondSeat = Seated.make({ build: second });
      const appendHold = yield* hold;
      const startFirst = yield* hold;
      const startSecond = yield* hold;
      const idleRead = yield* hold;
      const readsWhileHeld = yield* Ref.make<number | undefined>(undefined);
      const starts = yield* Ref.make<ReadonlyArray<Parameters<BuildHost["Service"]["start"]>>>([]);
      const facts = entriesIn(watched.inner, STREAM).pipe(Effect.map((rows) => factsIn(rows).map(({ fact }) => fact)));
      const withoutReader = Effect.map(controls.calls, (calls) => calls.filter((each) => each.call !== "changes"));

      yield* seed(watched, "first");
      yield* seed(watched, "second");

      const scene = shared.pipe(
        Context.add(
          RemoteLedger,
          RemoteLedger.of({
            ...ledger,
            append: (...args) =>
              (args[1] === toEntry(firstSeat).id ? appendHold.wait : Effect.void).pipe(
                Effect.andThen(ledger.append(...args)),
              ),
            read: (...args) =>
              Stream.unwrap(
                Effect.gen(function* () {
                  const count = yield* Ref.getAndUpdate(readsWhileHeld, (count) =>
                    count === undefined ? undefined : count + 1,
                  );
                  if (count !== undefined) {
                    yield* idleRead.wait;
                  }

                  return ledger.read(...args);
                }),
              ),
          }),
        ),
        Context.add(
          BuildHost,
          BuildHost.of({
            ...host,
            start: (...args) =>
              Ref.update(starts, (seen) => [...seen, args]).pipe(
                Effect.andThen(
                  args[0] === first ? startFirst.wait : args[0] === second ? startSecond.wait : Effect.void,
                ),
                Effect.andThen(host.start(...args)),
              ),
          }),
        ),
      );
      const building = yield* Effect.forkScoped(copyOf(values, scene));
      yield* drain;
      const requested = [waitingFact("first"), waitingFact("second")];
      const jobs = jobsOf(startupSettings);
      expect(yield* appendHold.entered).toBe(true);
      expect(building.pollUnsafe(), "layer before append success").toBeUndefined();
      expect(yield* facts).toEqual(requested);
      expect(yield* Ref.get(starts)).toEqual([]);
      expect(yield* withoutReader).toEqual([]);

      yield* appendHold.release;
      yield* drain;
      expect(yield* startFirst.entered).toBe(true);
      const ci = yield* answered(building, "layer while first start is held");
      const beforeRequest = yield* watched.log;
      const asking = yield* Effect.forkScoped(request(ask(startupCommit, "urgent"), "late").pipe(Effect.provide(ci)));
      yield* drain;
      expect(asking.pollUnsafe(), "request while first start is held").toBeUndefined();
      expect(yield* watched.log, "request has not touched the Ledger").toEqual(beforeRequest);
      expect(yield* facts, "only the first seat is kept while its start is held").toEqual([...requested, firstSeat]);
      expect(yield* Ref.get(starts)).toEqual([[first, startupCommit, jobs]]);
      expect(yield* withoutReader, "no host calls before the first start answers").toEqual([]);
      const reading = yield* Effect.forkScoped(Effect.all([get(first), get(second)]).pipe(Effect.provide(ci)));
      yield* drain;
      expect(yield* answered(reading, "reads while first start is held")).toMatchObject([
        { _tag: "Running", build: first, commit: startupCommit },
        { _tag: "Waiting", build: second, commit: startupCommit },
      ]);

      yield* startFirst.release;
      yield* drain;
      expect(yield* startSecond.entered).toBe(true);
      expect(asking.pollUnsafe(), "request while second start is held").toBeUndefined();
      expect(yield* facts).toEqual([...requested, firstSeat, secondSeat]);
      expect(yield* Ref.get(starts)).toEqual([
        [first, startupCommit, jobs],
        [second, startupCommit, jobs],
      ]);
      expect((yield* withoutReader).map((each) => each.call)).toEqual(["start"]);

      const beforeIdleRound = yield* watched.log;
      yield* Ref.set(readsWhileHeld, 0);
      yield* startSecond.release;
      yield* drain;
      expect(yield* idleRead.entered).toBe(true);
      expect(asking.pollUnsafe(), "request while the trailing startup fold is held").toBeUndefined();
      expect(yield* Ref.get(readsWhileHeld), "only the trailing startup fold entered the Ledger").toBe(1);
      expect(yield* watched.log).toEqual(beforeIdleRound);
      expect(yield* facts).toEqual([...requested, firstSeat, secondSeat]);
      expect((yield* withoutReader).map((each) => each.call)).toEqual(["start", "start"]);

      yield* Ref.set(readsWhileHeld, undefined);
      yield* idleRead.release;
      yield* drain;
      expect(yield* answered(asking, "request after the startup rounds")).toBe(late);
      const readingLate = yield* Effect.forkScoped(get(late).pipe(Effect.provide(ci)));
      yield* drain;
      expect(yield* answered(readingLate, "late build read")).toMatchObject({ _tag: "Waiting", build: late });
      expect(yield* facts).toEqual([
        ...requested,
        firstSeat,
        secondSeat,
        requestFact("late", startupCommit, "urgent", startupSettings.jobs),
      ]);
      expect((yield* watched.log).filter((call) => call.kind === "append" && call.type === "Seated")).toMatchObject([
        { id: toEntry(firstSeat).id, head: 2, expected: 2, outcome: "kept" },
        { id: toEntry(secondSeat).id, head: 3, expected: 3, outcome: "kept" },
      ]);
      expect(yield* Ref.get(starts)).toEqual([
        [first, startupCommit, jobs],
        [second, startupCommit, jobs],
      ]);
      expect((yield* withoutReader).map((each) => each.call)).toEqual(["start", "start", "holds"]);
    }),
  ),
);

it.effect("C16 scenario: typed seating failure opens both gates without a pass retry", () =>
  startupScene((drain) =>
    Effect.gen(function* () {
      const values = yield* startedValues(startupSettings);
      const shared = yield* sharedWorld(values, [startupCommit]);
      const watched = Context.get(shared, Watched);
      const controls = Context.get(shared, MemoryBuildHost);
      const logs = recording();
      yield* seed(watched, "unseated");
      yield* watched.trouble({ append: { type: "Seated", error: storageFailure() } });

      const building = yield* Effect.forkScoped(copyOf(values, shared).pipe(Effect.provide(logs.layer)));
      yield* drain;
      expect((yield* watched.log).filter((call) => call.kind === "append")).toMatchObject([
        { type: "Seated", outcome: "StorageFailed" },
      ]);
      expect(logs.lines.filter((line) => line.level === "Warn")).toHaveLength(1);
      expect((yield* controls.calls).map((each) => each.call)).toEqual(["changes"]);
      const ci = yield* answered(building, "layer after seating failure");
      const reading = yield* Effect.forkScoped(get(buildText("unseated")).pipe(Effect.provide(ci)));
      yield* drain;
      expect(yield* answered(reading, "unseated build read")).toMatchObject({ _tag: "Waiting" });
      expect(factsIn(yield* entriesIn(watched.inner, STREAM)).map(({ fact }) => fact)).toEqual([
        waitingFact("unseated"),
      ]);

      yield* watched.trouble({});
      const asking = yield* Effect.forkScoped(
        request(ask(startupCommit, "ordinary"), "fresh").pipe(Effect.provide(ci)),
      );
      yield* drain;
      const fresh = yield* answered(asking, "request after clearing seating failure");
      expect(fresh).toBe(buildText("fresh"));
      expect((yield* controls.calls).filter((each) => each.call === "changes")).toHaveLength(1);

      const jobs = reportOf(startupSettings, fresh);
      yield* controls.end(fresh, jobs);
      yield* drain;
      const kept = factsIn(yield* entriesIn(watched.inner, STREAM)).map(({ fact }) => fact);
      expect(kept, "the original changes reader keeps an ending without a retry").toContainEqual(
        Ended.make({ build: fresh, jobs }),
      );
      expect((yield* controls.calls).filter((each) => each.call === "changes")).toHaveLength(1);
    }),
  ),
);

it.effect("C16 scenario: empty startup waits for the idle round before opening both gates", () =>
  startupScene((drain) =>
    Effect.gen(function* () {
      const values = yield* startedValues(startupSettings);
      const shared = yield* sharedWorld(values, [startupCommit]);
      const ledger = Context.get(shared, RemoteLedger);
      const idleRead = yield* hold;
      const reads = yield* Ref.make(0);
      const scene = Context.add(
        shared,
        RemoteLedger,
        RemoteLedger.of({
          ...ledger,
          read: (...args) =>
            Stream.unwrap(
              Effect.gen(function* () {
                if ((yield* Ref.updateAndGet(reads, (count) => count + 1)) === 2) {
                  yield* idleRead.wait;
                }

                return ledger.read(...args);
              }),
            ),
        }),
      );
      const building = yield* Effect.forkScoped(copyOf(values, scene));
      yield* drain;
      expect(yield* idleRead.entered).toBe(true);
      expect(building.pollUnsafe(), "layer while the idle round is reading").toBeUndefined();

      yield* idleRead.release;
      yield* drain;
      const ci = yield* answered(building, "layer after the idle round");
      const asking = yield* Effect.forkScoped(
        request(ask(startupCommit, "ordinary"), "first").pipe(Effect.provide(ci)),
      );
      yield* drain;
      expect(yield* answered(asking, "request after the idle round")).toBe(buildText("first"));
    }),
  ),
);

it.effect.prop(
  "C15 a failed list-origin ending append waits for the next pass instead of resending live",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
        const raw = { ...catchUpSettings(drawn), slots: 1 };
        const values = yield* startedValues(raw);
        const shared = yield* sharedWorld(values, [commit]);
        const controls = Context.get(shared, MemoryBuildHost);
        const watched = Context.get(shared, Watched);
        const logs = recording();
        const id = `${drawn.pool.slice(0, 12)}.missed`;
        const now = drawn.second * 1000 + drawn.millis;
        const since = DateTime.formatIso(DateTime.makeUnsafe(drawn.second * 1000));
        yield* TestClock.setTime(now);
        const ci = yield* copyOf(values, shared).pipe(Effect.provide(logs.layer));
        const build = yield* request(ask(commit, Arr.getUnsafe(raw.classes, 0)), id).pipe(Effect.provide(ci));
        const read = get(build).pipe(Effect.provide(ci));
        const calls = Effect.map(controls.calls, (all) => all.filter(({ call }) => call !== "holds"));
        const attempts = Effect.map(watched.log, (all) =>
          all.filter((each) => each.kind === "append" && each.id === `ended:${build}`).map((each) => each.outcome),
        );
        const warnings = () => logs.lines.filter(({ level }) => level === "Warn").length;

        yield* controls.fail("changes", Option.some(new HostError({})));
        yield* quiet(Effect.sync(() => warnings() === 1));
        yield* controls.end(build, reportOf(raw, build));
        yield* controls.fail("changes", Option.none());
        yield* watched.trouble({
          append: { type: "Ended", error: new StorageFailed({ cause: Redacted.make("test fault") }) },
        });
        yield* TestClock.adjust("1201 millis");
        yield* quiet(Effect.sync(() => warnings() >= 2));
        expect(warnings()).toBe(2);
        expect(yield* attempts).toEqual(["StorageFailed"]);
        expect((yield* read)._tag).toBe("Running");
        yield* watched.trouble({});
        yield* TestClock.adjust("250 millis");
        expect(yield* attempts).toEqual(["StorageFailed"]);
        expect(yield* calls).toEqual([
          { call: "changes", about: "" },
          { call: "start", about: build, jobs: jobsOf(raw) },
          { call: "changes", about: "" },
          { call: "list", about: since },
        ]);

        yield* TestClock.adjust("3 seconds");
        yield* quiet(Effect.map(read, (now) => now._tag !== "Running"));
        expect(yield* attempts).toEqual(["StorageFailed", "kept"]);
        expect(yield* entriesIn(watched.inner, STREAM).pipe(Effect.map(endingsIn))).toEqual([
          { build, said: JSON.stringify(reportOf(raw, build)) },
        ]);
        expect((yield* read)._tag).toMatch(/^(Passed|Failed)$/u);
        expect((yield* calls).slice(-2)).toEqual([
          { call: "changes", about: "" },
          { call: "list", about: since },
        ]);
        expect(yield* calls).toHaveLength(6);
        expect(warnings()).toBe(2);
      }),
    ),
  RUNS,
);
