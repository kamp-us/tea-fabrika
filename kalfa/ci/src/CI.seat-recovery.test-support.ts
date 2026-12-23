// The scene of the laws of work that CI has to finish by itself (`CI.seat-recovery.test.ts` and `CI.resume.test.ts`): real CI layers over one memory ledger and
// one memory host, on a host with `lookup` and on one without. The faults, the held save and the host's odd answers sit in `scene`.
import {
  AdmissionRefused,
  type BadRow,
  Entry,
  EntryId,
  type Failure,
  Position,
  RemoteLedger,
  Revision,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import {
  Arbitrary,
  Array as Arr,
  Context,
  DateTime,
  Effect,
  Fiber,
  Option,
  Redacted,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { type BuildId, buildFor, RequestId } from "./Build.ts";
import {
  HEX,
  ID_CHARS,
  asBuildId,
  between,
  buildText,
  commitsFrom,
  pick,
  text,
  toJob,
} from "./BuildHost.test-support.ts";
import { BuildHost, HostBuild, HostEnded, HostRunning } from "./BuildHost.ts";
import { copyOf, quiet, sharedWorld } from "./CI.catchup.test-support.ts";
import { entriesIn, recording, Watched } from "./CI.test-support.ts";
import { STREAM, ask, request, withMicrotasks } from "./CI.world.test-support.ts";
import { HostError } from "./Errors.ts";
import { type Fact, Seated, toEntry } from "./Fact.ts";
import { MemoryBuildHost } from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import { requestFact } from "./Slots.test-support.ts";

export const texture = Arbitrary.all({
  ids: text(ID_CHARS, 8, 24),
  pool: text(HEX, 40, 40),
  failures: between(1, 5),
  conflicts: between(1, 3),
  others: between(1, 4),
  fault: pick(["Unreachable", "StorageFailed"]),
  again: pick([true, false]),
});

export type Drawn = typeof texture extends Arbitrary.Arbitrary<infer A> ? A : never;

export const cause = Redacted.make("test fault");
export const passed = { job: "passed" } as const;

const isRunning = HostBuild.guards.HostRunning;

/** What becomes of one start: the milliseconds until it reaches the host, and whether its answer comes back, or an error after 5 seconds, or nothing. */
export interface StartFate {
  readonly reaches: number | "never";
  readonly answers: "comes" | "fails" | "never";
}

/** A row of one of CI's own types that does not decode. */
const broken = Entry.make({
  id: EntryId.make("broken"),
  stream: STREAM,
  revision: Revision.make(1),
  position: Position.make(1),
  arrivedAt: 0,
  type: "Requested",
  body: { nothing: true },
  metadata: {},
});

export const scene = (drawn: Drawn, slots: number, lookup: boolean) =>
  Effect.gen(function* () {
    const commit = Arr.getUnsafe(commitsFrom(drawn.pool, 1), 0);
    const jobs = [{ name: "job", counts: true }];
    const values = yield* startedValues({
      slots,
      classes: ["high", "low"],
      jobs,
      conflicts: drawn.conflicts,
    });
    const shared = yield* sharedWorld(values, [commit]);
    const host = Context.get(shared, BuildHost);
    const controls = Context.get(shared, MemoryBuildHost);
    const watched = Context.get(shared, Watched);
    const ledger = Context.get(shared, RemoteLedger);
    const fault =
      drawn.fault === "Unreachable" ? new Unreachable({ cause }) : new StorageFailed({ cause });
    const id = (part: string) => `${drawn.ids}.${part}`;
    const build = (part: string) => asBuildId(buildText(id(part)));
    const starts: Array<BuildId> = [];
    /** Every save of a seat CI tried. */
    let tries = 0;
    /** Every save of an ending or a cancel CI tried. */
    let endingSaves = 0;
    /** What goes wrong from now on: this many saves of one type fail, each kept all the same when `lands`. */
    const plan = {
      type: "Seated",
      failures: 0,
      lands: false,
      refuse: false,
      /** From the second planned failure on, the Ledger refuses the save. */
      refuseNext: false,
      /** The next seat waits for this between CI's read and its save. */
      hold: Effect.void,
      /** How many saves of a seat `hold` holds. */
      holds: 1,
      /** A held save is on record already: only its answer waits. */
      kept: false,
      /** What becomes of the next starts, in turn. */
      nextStarts: [] as Array<StartFate>,
      /** This many follows of the record fail with this error, or give a row CI cannot read. */
      follows: { failures: 0, fault: undefined as Failure | undefined },
      /** The host never answers a start of this build. */
      silent: "",
      /** The host says of this build that it ended, though no change ever told so. */
      over: "",
      /** What a failed save answers, in place of the drawn fault. */
      error: undefined as Unreachable | StorageFailed | BadRow | undefined,
      /** A failed save reaches the Ledger all the same, this many milliseconds later. */
      late: 0,
      /** The host starts this build, and the answer to that one start is lost. */
      lostStart: "",
      /** After one read of a seat that works, this many fail. */
      looks: { work: 1, fail: 0 },
      /** How long each Ledger call takes, in turn, in milliseconds. */
      lag: [] as ReadonlyArray<number>,
      /** How long the answer to each of the next saves of a seat takes to come back, a failure too, in milliseconds. */
      replies: [] as Array<number>,
    };
    let call = 0;
    const slow = Effect.suspend(() => {
      const wait = plan.lag[call++ % Math.max(1, plan.lag.length)] ?? 0;

      return wait === 0 ? Effect.void : Effect.sleep(wait);
    });
    const looksFine = () => {
      if (plan.looks.fail === 0 || plan.looks.work > 0) {
        plan.looks.work -= plan.looks.fail === 0 ? 0 : 1;

        return true;
      }

      plan.looks.fail -= 1;

      return false;
    };

    const save: RemoteLedger["Service"]["append"] = (...args) =>
      Effect.gen(function* () {
        yield* slow;

        if (args[2].type === "Ended" || args[2].type === "Canceled") {
          endingSaves += 1;
        }

        if (args[2].type === "Seated") {
          tries += 1;
          const { hold, kept } = plan;
          plan.holds -= 1;

          if (plan.holds === 0) {
            Object.assign(plan, { hold: Effect.void, holds: 1, kept: false });
          }

          const saved = kept ? yield* ledger.append(...args) : undefined;
          yield* hold;

          if (saved !== undefined) {
            return saved;
          }
        }

        if (args[2].type !== plan.type || plan.failures === 0) {
          return yield* ledger.append(...args);
        }

        plan.failures -= 1;
        const { refuse } = plan;
        plan.refuse = refuse || plan.refuseNext;

        if (plan.lands && !refuse) {
          yield* ledger.append(...args);
        }

        if (plan.late > 0) {
          yield* Effect.forkDetach(Effect.delay(Effect.ignore(ledger.append(...args)), plan.late));
        }

        return yield* refuse
          ? new AdmissionRefused({ admission: "test", reason: "no" })
          : (plan.error ?? fault);
      });

    const append: typeof save = (...args) =>
      Effect.flatMap(Effect.exit(save(...args)), (answer) => {
        const late = args[2].type === "Seated" ? (plan.replies.shift() ?? 0) : 0;

        return late === 0 ? answer : Effect.delay(answer, late);
      });

    const world = shared.pipe(
      Context.add(
        RemoteLedger,
        RemoteLedger.of({
          ...ledger,
          append,
          read: (...args) => Stream.unwrap(Effect.as(slow, ledger.read(...args))),
          follow: (...args) =>
            Stream.suspend(() => {
              if (plan.follows.failures === 0) {
                return ledger.follow(...args);
              }

              plan.follows.failures -= 1;

              return plan.follows.fault === undefined
                ? Stream.concat(Stream.make(broken), Stream.never)
                : Stream.fail(plan.follows.fault);
            }),
        }),
      ),
      Context.add(
        BuildHost,
        BuildHost.of({
          ...host,
          start: (...args) =>
            Effect.suspend(() => {
              starts.push(args[0]);
              const fate = plan.nextStarts.shift();

              if (fate !== undefined) {
                // A start on its way reaches the host though its caller stopped.
                return Effect.forkDetach(
                  fate.reaches === "never"
                    ? Effect.never
                    : Effect.delay(host.start(...args), fate.reaches),
                ).pipe(
                  Effect.flatMap((sent) =>
                    fate.answers === "comes"
                      ? Fiber.join(sent)
                      : fate.answers === "fails"
                        ? Effect.delay(Effect.fail(new HostError({})), "5 seconds")
                        : Effect.never,
                  ),
                );
              }

              if (args[0] === plan.lostStart) {
                plan.lostStart = "";

                return Effect.andThen(host.start(...args), new HostError({}));
              }

              return args[0] === plan.silent ? Effect.never : host.start(...args);
            }),
          ...(lookup
            ? {
                lookup: (work) =>
                  Effect.suspend(() =>
                    looksFine() ? host.list(DateTime.makeUnsafe(0)) : new HostError({}),
                  ).pipe(
                    Effect.map((all) =>
                      Option.map(
                        Option.fromUndefinedOr(all.find((each) => each.build === work.build)),
                        (now) =>
                          now.build === plan.over
                            ? new HostEnded({ build: now.build, at: now.at, jobs: passed })
                            : now,
                      ),
                    ),
                  ),
              }
            : {}),
        }),
      ),
    );

    const logs = recording();
    const copy = (hears: (all: typeof host.changes) => typeof host.changes) =>
      copyOf(
        values,
        Context.add(world, BuildHost, {
          ...Context.get(world, BuildHost),
          changes: hears(host.changes),
        }),
      ).pipe(Effect.provide(logs.layer));

    return {
      plan,
      fault,
      build,
      starts,
      tries: () => tries,
      endingSaves: () => endingSaves,
      warnings: () => logs.lines.filter(({ level }) => level === "Warn").length,
      trouble: watched.trouble,
      changes: host.changes,
      open: copy((all) => all),
      /** A copy that hears the host's changes in its own way. */
      openHearing: copy,
      hostCalls: Effect.map(controls.calls, (all) => all.length),
      ask: (part: string, klass = "high") => request(ask(commit, klass), id(part)),
      /** Another writer keeps a fact on CI's stream. */
      keep: (fact: Fact) => {
        const kept = toEntry(fact);

        return Effect.orDie(watched.inner.append(STREAM, kept.id, kept.entry));
      },
      waiting: (part: string) => requestFact(id(part), commit, "high", jobs),
      end: (each: BuildId) => controls.end(each, passed),
      cancel: (each: BuildId) =>
        Effect.flatMap(DateTime.now, (at) => host.cancel(new HostRunning({ build: each, at }))),
      startOnHost: (each: BuildId) => host.start(each, commit, [toJob("job")]),
      failStarts: controls.fail("start", Option.some(new HostError({}))),
      restoreStarts: controls.fail("start", Option.none()),
      running: Effect.map(host.list(DateTime.makeUnsafe(0)), (all) =>
        all.filter(isRunning).map((each) => each.build),
      ),
      /** Every build on record. */
      asked: Effect.map(entriesIn(watched.inner, STREAM), (all) =>
        all
          .filter(({ type }) => type === "Requested")
          .map((entry) => buildFor(RequestId.make(entry.id))),
      ),
      seats: Effect.map(entriesIn(watched.inner, STREAM), (all) =>
        all.filter(({ type }) => type === "Seated").map((entry) => entry.id),
      ),
      endings: Effect.map(
        entriesIn(watched.inner, STREAM),
        (all) => all.filter(({ type }) => type === "Ended" || type === "Canceled").length,
      ),
    };
  });

export const seatOf = (build: BuildId) => toEntry(Seated.make({ build })).id;

/** The builds the host ran, each as often as it started, and the most it ran at once. */
export const ranIn = (changes: ReadonlyArray<HostBuild>) => {
  const live = new Set<BuildId>();
  const ran: Array<BuildId> = [];
  let most = 0;

  for (const change of changes) {
    if (isRunning(change)) {
      ran.push(change.build);
      live.add(change.build);
    } else {
      live.delete(change.build);
    }

    most = Math.max(most, live.size);
  }

  return { ran, most };
};

export const pass = (time: "999 millis" | "1 milli" | "1 second" | "2 seconds" | "30 seconds") =>
  Effect.andThen(TestClock.adjust(time), quiet());

/** Passes these minutes, half of one at a time. Two are more than the waits of five failed tries take together. */
export const minutes = (count: number) =>
  Effect.repeat(pass("30 seconds"), { times: count * 2 - 1 });

/** Runs one case on a host without `lookup` and on one with it. */
export const onBothHosts = <E, R>(play: (lookup: boolean) => Effect.Effect<void, E, R>) =>
  withMicrotasks(
    Effect.forEach([false, true], (lookup) => Effect.scoped(play(lookup)), { discard: true }),
  );

export type Scene = Effect.Success<ReturnType<typeof scene>>;
