// One order says which build of a commit is the newest, for the queue process and for `ci` (ticket 4314). The `CI` layer, its Ledger, the
// build host's file and the code host are real. The test is the build host's hand: it ends the builds. Which check is the newest comes from
// the list of asks in the order they reached the build host, never from `select` or the queue process.
import { expect, it } from "@effect/vitest";
import { Build, BuildHost, CI, Errors, Read, Settings, Slots } from "@kalfa/ci";
import * as Local from "@kalfa/ci/local";
import { Repository } from "@kalfa/git/Repository";
import { RemoteLedger, Unreachable } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { runsFor } from "@kalfa/quality/vitest";
import {
  Arbitrary,
  Clock,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Result,
  Schema,
  Scope,
} from "effect";
import { TestClock } from "effect/testing";

import { between, commands, lint, pick, tests, world } from "./QueueProcess.test-support.ts";
import { judge, select } from "./Verdict.ts";

const [high, normal] = [Build.PriorityClass.make("high"), Build.PriorityClass.make("normal")];
const today = [
  { name: lint, counts: true },
  { name: tests, counts: true },
] as const;
const repository = Build.Repository.make("local/try");

/** What goes wrong with the next call of its kind: it never lands, or it lands and its reply is lost. */
type Fault = "none" | "down" | "lost";
interface Faults {
  readonly tell: Fault;
  readonly save: Fault;
  readonly start: Fault;
}
const well: Faults = { tell: "none", save: "none", start: "none" };

/** `ci` and the queue process over the same build host file, with the faults and the restarts in the test's hand. */
const both = Effect.fnUntraced(function* (slots: number) {
  const w = yield* world;
  w.serves(commands);
  const queue = yield* w.start();
  const inner = Context.get(yield* Layer.build(Memory.layer()), RemoteLedger);
  let faults = well;
  /** Meets the planned fault of a call once. */
  const meet = <A, E, F>(call: keyof Faults, effect: Effect.Effect<A, E>, lost: F) =>
    Effect.gen(function* () {
      const fault = faults[call];
      faults = { ...faults, [call]: "none" };
      if (fault === "down") return yield* Effect.fail(lost);
      const answer = yield* effect;
      return fault === "lost" ? yield* Effect.fail(lost) : answer;
    });
  const noHost = new Errors.HostError();
  /** The builds in the order the build host first heard of each. */
  const heard: Build.BuildId[] = [];
  const hear = (build: Build.BuildId) =>
    Effect.sync(() => {
      if (!heard.includes(build)) heard.push(build);
    });
  const file = yield* Layer.build(
    Local.layer({ database: w.builds, poll: Duration.seconds(1) }).pipe(
      Layer.provide(Layer.succeed(Repository, w.git)),
    ),
  );
  const real = Context.get(file, BuildHost.BuildHost);
  // A jittered wait leaves the test clock between two milliseconds, where a real clock never is.
  const clock = yield* Clock.Clock;
  const whole = Effect.provideService(Clock.Clock, {
    ...clock,
    currentTimeMillisUnsafe: () => Math.floor(clock.currentTimeMillisUnsafe()),
    currentTimeMillis: Effect.map(clock.currentTimeMillis, Math.floor),
  });
  const { ask } = real;
  const ledger = Layer.succeed(RemoteLedger, {
    ...inner,
    append: (stream, id, entry, options) => {
      const append = inner.append(stream, id, entry, options);
      return entry.type === "Requested"
        ? meet(
            "save",
            ask ? append : Effect.tap(append, () => hear(Build.buildFor(id))),
            new Unreachable({ cause: Redacted.make("cut") }),
          )
        : append;
    },
  });
  const host = Layer.succeed(BuildHost.BuildHost, {
    ...real,
    ...(ask
      ? {
          ask: (work) =>
            meet(
              "tell",
              Effect.tap(whole(ask(work)), () => hear(work.build)),
              noHost,
            ),
        }
      : {}),
    start: (...args) => meet("start", whole(real.start(...args)), noHost),
  });
  const values: Settings.Values = {
    classes: [high, normal],
    slots: Settings.SlotCount.make(slots),
    jobs: today,
    conflicts: Settings.ConflictLimit.make(5),
  };
  const open = Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Effect.addFinalizer(() => Scope.close(scope, Exit.void));
    const context = yield* Layer.build(
      CI.layer(values, repository).pipe(Layer.provide([ledger, host])),
    ).pipe(Scope.provide(scope));
    return { ci: Context.get(context, CI.CI), scope };
  });
  let now = yield* open;

  /** The asks that `ci` did not accept yet. Their asker asks again under the same id. */
  let owed: { readonly id: number; readonly ask: Build.BuildRequest }[] = [];
  const send = Effect.fnUntraced(function* (each: (typeof owed)[number]) {
    const done = yield* Effect.exit(
      now.ci.request(each.ask, Build.RequestId.make("ask" + each.id)),
    );
    if (Exit.isFailure(done)) owed.push(each);
  });
  const askAgain = Effect.gen(function* () {
    const again = owed;
    owed = [];
    for (const each of again) yield* send(each);
  });
  let count = 0;
  const readBuilds = Context.get(file, Local.Builds);
  /** Ends the oldest build that the build host holds as running, as the host saves it. */
  const end = (red: boolean, canceled: boolean) =>
    Effect.sync(() => {
      const row = w.builds.run(
        "SELECT evidence FROM builds WHERE json_extract(evidence,'$.state._tag')='HostRunning' ORDER BY rowid LIMIT 1",
        [],
      )[0];
      if (!row) return;
      const { request } = Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.toCodecJson(Local.Evidence)),
      )(row["evidence"]);
      const code = (job: string) => (red && job === "tests" ? 1 : 0);
      const at = "2026-12-22T00:00:00.000Z";
      const of = <A>(value: (job: string) => A) =>
        Object.fromEntries(request.jobs.map((job) => [job, value(job)]));
      const evidence = JSON.stringify({
        request,
        ...(canceled ? {} : { actual: request.commit }),
        outcomes: canceled ? {} : of((job) => ({ _tag: "Exited", code: code(job) })),
        state: canceled
          ? { _tag: "HostCanceled", build: request.build, at }
          : {
              _tag: "HostEnded",
              build: request.build,
              at,
              jobs: of((job) => (code(job) === 0 ? "passed" : "failed")),
            },
      });
      w.builds.run("UPDATE builds SET evidence=?, claimed=1 WHERE id=?", [evidence, request.build]);
      w.builds.run("INSERT INTO changes(id,evidence) VALUES(?,?)", [request.build, evidence]);
    });

  return {
    ...w,
    queue,
    heard,
    owed: () => owed.length,
    ask: (commit: number, klass: "high" | "normal", next: Faults = well) =>
      Effect.suspend(() => {
        faults = next;
        return send({
          id: count++,
          ask: new Build.BuildRequest({
            commit: w.commits[commit]!,
            class: Build.PriorityClass.make(klass),
          }),
        });
      }),
    askAgain: Effect.suspend(() => {
      faults = well;
      return askAgain;
    }),
    end,
    /** Commit 0 passed once and waits in the queue. The queue process has not looked since. */
    queued: Effect.gen(function* () {
      yield* send({
        id: count++,
        ask: new Build.BuildRequest({ commit: w.commits[0], class: normal }),
      });
      yield* end(false, false);
      yield* queue.step;
      yield* w.enqueue(0);
    }),
    restart: Effect.gen(function* () {
      yield* Scope.close(now.scope, Exit.void);
      now = yield* open;
    }),
    /** Long enough for `ci` to try a failed step again and to read what the build host says. */
    settle: Effect.gen(function* () {
      for (let second = 0; second < 4; second++) yield* TestClock.adjust("1 second");
    }),
    /** What `ci` answers for a commit, and by which build. */
    says: Effect.fnUntraced(function* (commit: number) {
      const slots = yield* now.ci.get(Read.Read.slots);
      const found = Option.getOrUndefined(select(slots, w.commits[commit]!, today));
      if (!found) return { build: undefined, word: "unchecked", proof: undefined };
      const { build } = found;
      const evidence = yield* Effect.result(
        readBuilds.read(new Slots.Start({ build, commit: found.commit, jobs: [lint, tests] })),
      );
      // `ci` hears of an ending a little after the build host wrote it.
      const state = Option.getOrUndefined(Option.flatten(Result.getSuccess(evidence)))?.state;
      const judged = judge({
        build: Option.getOrThrow(slots.build(build)),
        evidence,
        jobs: found.jobs,
        bytes: 1000,
      });
      return {
        build,
        word: judged._tag === "Settled" ? judged.outcome._tag : judged._tag,
        proof: state?._tag === "HostEnded" ? state.jobs : undefined,
      };
    }),
    /** What the checks of a commit say, in the same words. */
    checks: Effect.fnUntraced(function* (commit: number) {
      const words = Object.values((yield* w.all)[commit]!);
      if (words.length === 0) return "unchecked";
      if (words.includes("Pending")) return "Pending";
      if (words.includes("None")) return "canceled";
      return words.includes("Failed") ? "failed" : "passed";
    }),
  };
});

const fault = pick(["none", "none", "down", "lost"]);
const steps = Arbitrary.array(
  Arbitrary.all({
    does: pick(["ask", "ask", "ask", "end", "end", "end", "restart", "wait"]),
    commit: pick([0, 0, 1]),
    klass: pick(["high", "normal"]),
    faults: Arbitrary.all({ tell: fault, save: fault, start: fault }),
    red: pick([true, false]),
    canceled: pick([false, false, false, true]),
    settles: pick([true, false]),
  }),
  { minLength: 3, maxLength: 12 },
);

// Plants: order the queue by the start of a build; order `ci` by its record; tell the build host only of a start; tell it after the record.
it.effect.prop(
  "K2: over the real `ci`, the checks say what `ci` answers for a commit, by the build asked for last, whatever starts first, fails, is lost or restarts",
  {
    steps,
    slots: between(1, 2),
    first: Arbitrary.all({ tell: fault, save: fault, start: fault }),
  },
  ({ steps, slots, first }) =>
    Effect.gen(function* () {
      const w = yield* both(slots);
      yield* w.queued;
      let merged = false;
      const looks = Effect.gen(function* () {
        yield* w.queue.step;
        if (merged || (yield* w.head) === w.base) return;
        merged = true;
        const { build, proof } = yield* w.says(0);
        expect(build && proof, "the newest build by `ci`, as the change merges").toEqual({
          lint: "passed",
          tests: "passed",
        });
      });
      // An older pass is there from the start, so the first look must come after a newer check.
      yield* w.ask(0, "normal", first);
      yield* looks;
      for (const { does, commit, klass, faults, red, canceled, settles } of steps) {
        if (does === "ask") yield* w.ask(commit, klass, faults);
        if (does === "end") yield* w.end(red, canceled);
        if (does === "restart") yield* w.restart;
        // The build host may be ahead of `ci`'s record here, so only what must never merge is looked at.
        if (does === "ask") yield* looks;
        if (!settles) continue;
        yield* w.settle;
        yield* w.askAgain;
        yield* w.settle;
        yield* looks;
        expect(w.owed()).toBe(0);
        const slotsNow = [yield* w.says(0), yield* w.says(1)];
        for (const [at, { build, word }] of slotsNow.entries()) {
          expect(yield* w.checks(at), "the checks of commit " + at).toBe(word);
          const last = w.heard.findLast((id) =>
            JSON.stringify(
              w.builds.run("SELECT evidence FROM changes WHERE id=? LIMIT 1", [id]),
            ).includes(w.commits[at]!),
          );
          expect(build, "the newest build of commit " + at).toBe(last);
        }
      }
    }).pipe(Effect.scoped),
  { arbitrary: { runs: runsFor({ fast: 40, full: 400 }) }, timeout: 60_000 },
);

const failing = { ...well, start: "down" } as const;
// Plants: the same four.
it.effect(
  "K2 scenario: the older check's start failed, so it started last, and its pass does not hide that the newest failed",
  () =>
    Effect.gen(function* () {
      const w = yield* both(2);
      yield* w.queued;
      yield* w.ask(0, "normal", failing);
      yield* w.ask(0, "normal");
      yield* w.settle;
      const started = w.builds.run("SELECT id FROM builds ORDER BY rowid", []).slice(1);
      expect(started.map(({ id }) => id)).toEqual([w.heard[2], w.heard[1]]);
      yield* w.end(true, false);
      yield* w.end(false, false);
      yield* w.settle;
      yield* w.queue.step;
      expect(yield* w.says(0)).toMatchObject({ build: w.heard[2], word: "failed" });
      expect(yield* w.checks(0)).toBe("failed");
      expect(yield* w.head).toBe(w.base);
    }).pipe(Effect.scoped),
);

it.effect.each([
  { why: "waits for a slot", slots: 1, faults: well },
  { why: "failed to start and is not tried again yet", slots: 2, faults: failing },
] as const)(
  "K2 scenario: a change does not merge on an older pass while its newest check $why",
  ({ slots, faults }) =>
    Effect.gen(function* () {
      const w = yield* both(slots);
      yield* w.queued;
      if (slots === 1) yield* w.ask(1, "normal");
      yield* w.ask(0, "normal", faults);
      yield* w.queue.step;
      expect(yield* w.head).toBe(w.base);
      expect(yield* w.checks(0)).toBe("Pending");
      expect((yield* w.says(0)).build).toBe(w.heard.at(-1));
    }).pipe(Effect.scoped),
);
