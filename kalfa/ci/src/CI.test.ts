// C1 to C11 and S1, the laws of the CI service over the memory host and a memory ledger. Each draws its whole class: every run makes one value of each
// class the law names, plays it through `CI.request`, `CI.get` and the host's controls, and reads what CI kept on its Ledger stream. A law that waits for
// CI's fiber reads again after `Effect.yieldNow`, at most 100 times; the clock is the test's own. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { AdmissionRefused, BadEntry, Ledger, LedgerMiddleware, TooBig } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Array as Arr, Cause, Context, Effect, Exit, Layer, Option, Predicate, Result, Schema } from "effect";
import { type Build, BuildRequest, JobName } from "./Build.ts";
import { asBuildId, buildText, toJob, toCommit, commitsFrom, SEED } from "./BuildHost.test-support.ts";
import { BuildHost } from "./BuildHost.ts";
import {
  toAsk,
  ciAttributes,
  entriesIn,
  expectedTag,
  failedTag,
  failures,
  foldEntries,
  ledgerSettings,
  ledgerTexture,
  placeTexture,
  type Played,
  playMissed,
  plays,
  recording,
  repeatSettings,
  repeatTexture,
  toRepository,
  resolved,
  streamFor,
  Nonce,
  nonceLayer,
  type Trouble,
  unlisted,
  waitingFact,
  Watched,
  watchedLedger,
  watching,
} from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import { HostError } from "./Errors.ts";
import { Ended, Seated, fromEntry, toEntry } from "./Fact.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { Read } from "./Read.ts";
import { settingsFrom, startedValues } from "./Settings.test-support.ts";
import type * as Settings from "./Settings.ts";
import {
  asks,
  askTexture,
  toClass,
  endings,
  endingSettings,
  endingTexture,
  historyTexture,
  requestFact,
  toRequest,
} from "./Slots.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

const REPOSITORY = toRepository("kamp-us/tea-fabrika");

const STREAM = streamFor(REPOSITORY);

const hostCalls = MemoryBuildHost.MemoryBuildHost.useSync((controls) =>
  Effect.map(controls.calls, (all) => all.length),
);

/** CI over the memory host holding these commits and a watched memory ledger: CI, the host and its controls, the Ledger and the wrapper. */
const world = (
  values: Settings.Values,
  held: ReadonlyArray<CommitId>,
  options: { readonly repository?: typeof REPOSITORY; readonly bytes?: number } = {},
) =>
  CI.layer(values, options.repository ?? REPOSITORY).pipe(
    Layer.provideMerge(
      watchedLedger(
        values,
        streamFor(options.repository ?? REPOSITORY),
        hostCalls,
        options.bytes === undefined ? undefined : { limits: { bytes: options.bytes } },
      ),
    ),
    Layer.provideMerge(MemoryBuildHost.layer(held)),
  );

const request = (ask: BuildRequest, id: string) => CI.CI.use((ci) => ci.request(ask, toRequest(id)));

const get = (build: string) => CI.CI.use((ci) => ci.get(Read.build(asBuildId(build))));

const stored = Watched.use((watched) => entriesIn(watched.inner, STREAM));

const calls = MemoryBuildHost.MemoryBuildHost.use((controls) => controls.calls);

const trouble = (next: Trouble) => Watched.use((watched) => watched.trouble(next));

const ask = (commit: CommitId, klass: string, jobs?: ReadonlyArray<string>): BuildRequest =>
  new BuildRequest({
    commit,
    class: toClass(klass),
    ...(jobs === undefined ? {} : { jobs: Schema.decodeUnknownSync(Schema.NonEmptyArray(JobName))(jobs) }),
  });

/** The error an exit failed with, or a word for how else it ended. */
const failure = <E>(exit: Exit.Exit<unknown, E>): E | "answered" | "died" | "interrupted" =>
  Exit.isSuccess(exit)
    ? "answered"
    : Option.getOrElse(Exit.findErrorOption(exit), () =>
        Cause.hasDies(exit.cause) ? ("died" as const) : ("interrupted" as const),
      );

/** The tag of an exit's error, and of its reason when it has one: `CiRefused IdReused`. */
const said = (exit: Exit.Exit<unknown, unknown>): string => {
  const error = failure(exit);

  if (!Predicate.hasProperty(error, "_tag")) {
    return String(error);
  }

  return Predicate.hasProperty(error, "reason") && Predicate.hasProperty(error.reason, "_tag")
    ? `${String(error._tag)} ${String(error.reason._tag)}`
    : String(error._tag);
};

/** The tag of each answer of `get`, or of its error. */
const tagSaid = (exit: Exit.Exit<Build, unknown>): string => (Exit.isSuccess(exit) ? exit.value._tag : said(exit));

/** Plays the calls of a play through CI, and checks after each that CI answers each build as the model does; an ending waits for the fiber. */
const play = (played: Played, problems: Array<string>) =>
  Effect.gen(function* () {
    for (const [index, { play: each, after }] of played.calls.entries()) {
      const observe = Effect.forEach(after, (row) => Effect.map(Effect.exit(get(row.build)), tagSaid), {
        concurrency: 1,
      });

      const want = after.map(expectedTag);

      if (each.kind === "request") {
        const answer = yield* Effect.exit(request(toAsk(each), each.id));

        if (!Exit.isSuccess(answer) || answer.value !== buildText(each.id)) {
          problems.push(`${played.name} ${index}: a request answers ${said(answer)}, not its build`);
        }
      } else {
        // The host ends only a build it runs: one CI did not seat is a problem of the law, and the play goes on without the ending.
        const now = tagSaid(yield* Effect.exit(get(each.build)));

        if (now === "Running") {
          yield* MemoryBuildHost.MemoryBuildHost.use((controls) => controls.end(asBuildId(each.build), each.report));
        } else {
          problems.push(`${played.name} ${index}: the model ends a running build that CI answers as ${now}`);
        }
      }

      // The fiber keeps an ending and seats after it: read again until CI answers as the model does, at most 100 times.
      for (let tries = 0; tries < 100 && each.kind === "end"; tries += 1) {
        if (JSON.stringify(yield* observe) === JSON.stringify(want)) {
          break;
        }

        yield* Effect.yieldNow;
      }

      const seen = yield* observe;

      if (JSON.stringify(seen) !== JSON.stringify(want)) {
        problems.push(
          `${played.name} ${index} (${each.kind}): CI answers ${seen.join(",")}, the model ${want.join(",")}`,
        );
      }
    }
  });

// C1. Plant: skip the seat round after an ending (d) red; start the asked jobs as an empty list when none are named (c) red; seat before the request is kept;
// hand the host only the first job of a start (c) red.
it.effect.prop(
  "C1 ask and read: a request of a held commit answers its build; get answers Waiting while slots are full, Running once seated, and Passed or Failed after the host's end, with the next waiting build seated then; a request that names no jobs runs the setting's jobs, and the host is asked to start exactly the jobs each request keeps",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const started = new Set<string>();

      for (const played of plays(drawn)) {
        expect(playMissed(played), `the generator reaches ${played.name}`).toBeUndefined();
        const values = yield* startedValues(played.raw);
        const held = played.calls.flatMap((call) => (call.play.kind === "request" ? [toCommit(call.play.commit)] : []));
        const problems: Array<string> = [];

        const { kept, asked } = yield* Effect.gen(function* () {
          yield* play(played, problems);

          return { kept: yield* stored, asked: yield* calls };
        }).pipe(Effect.provide(world(values, held)));

        expect(problems, `${played.name}: CI answers each build as the model does after each call`).toEqual([]);

        // Each request keeps the jobs it runs, with whether each counts: the setting's when it names none, in the setting's order.
        for (const call of played.calls) {
          if (call.play.kind !== "request") {
            continue;
          }

          const id = call.play.id;
          const entry = kept.find((each) => each.id === id);
          const fact = entry === undefined ? undefined : Result.getOrUndefined(fromEntry(entry));

          expect(
            fact?._tag === "Requested" ? fact.jobs : undefined,
            `${played.name}: the request ${id} keeps the jobs it runs`,
          ).toEqual(resolved(played.raw, call.play.named));

          // And the host is asked to start exactly those jobs, by name: the setting's when the ask names none.
          const starts = asked.flatMap((each) =>
            each.call === "start" && each.about === buildText(id) ? [each.jobs] : [],
          );
          const names = resolved(played.raw, call.play.named).map((job) => job.name);

          for (const jobs of starts) {
            expect(jobs, `${played.name}: the start of ${id} runs the jobs it keeps`).toEqual(names);
          }

          if (starts.length > 0) {
            started.add(call.play.named === undefined ? "none named" : "named");
          }
        }
      }

      expect(
        [...started].toSorted(),
        "the plays start a build of an ask that names jobs and of one that names none",
      ).toEqual(["named", "none named"]);
    }),
  RUNS,
);

// C2. Plant: compare only the commit of a repeat (k) red; keep jobs as asked, unsorted (j) red; append a repeat again (j) red; compare job names only,
// not whether each counts (z) red.
it.effect.prop(
  "C2 one id, one build: a repeat with an equal ask answers the same build, writes nothing and calls no host; a repeat that changes the commit, the class or the jobs fails CiRefused with IdReused; jobs named in another order or with a repeat equal the setting's order; a repeat through a layer whose settings flip an asked job's counts fails CiRefused with IdReused and writes nothing",
  { drawn: repeatTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = repeatSettings(drawn);
      const values = yield* startedValues(raw);
      const [held, other, unheld] = [0, 1, 2].map((index) => Arr.getUnsafe(commitsFrom(drawn.commits, 3), index));
      const names = raw.jobs.map((job) => job.name);
      const [first, second] = [Arr.getUnsafe(raw.classes, 0), Arr.getUnsafe(raw.classes, 1)];
      const mask = Arr.getUnsafe(drawn.rolls, 0);
      const picked = names.filter((_, index) => ((mask >> index) & 1) === 1);
      const subset = picked.length === 0 ? [Arr.getUnsafe(names, 0)] : picked;
      const changedJobs = subset.length === names.length ? [Arr.getUnsafe(names, 0)] : names;
      const one = `${drawn.pool.slice(0, 30)}.one`;
      const two = `${drawn.pool.slice(30, 60)}.two`;

      if (held === undefined || other === undefined || unheld === undefined) {
        return yield* Effect.die(new Error("three commits"));
      }

      const seen = yield* Effect.gen(function* () {
        const firstAnswers = [
          yield* Effect.exit(request(ask(held, first), one)),
          // (j): jobs named in another order and with a repeat.
          yield* Effect.exit(request(ask(held, first, [...subset.toReversed(), Arr.getUnsafe(subset, 0)]), two)),
        ];

        const entries = (yield* stored).length;
        const asked = (yield* calls).length;

        const equal = [
          yield* Effect.exit(request(ask(held, first), one)),
          // (j): jobs left out against the setting's jobs named as it lists them.
          yield* Effect.exit(request(ask(held, first, names), one)),
          yield* Effect.exit(request(ask(held, first, subset), two)),
          yield* Effect.exit(request(ask(held, first, [...subset, ...subset]), two)),
        ];

        const changed = [
          // (k): only the commit (one the host holds, and one it does not), only the class, only the jobs.
          yield* Effect.exit(request(ask(other, first), one)),
          yield* Effect.exit(request(ask(unheld, first), one)),
          yield* Effect.exit(request(ask(held, second), one)),
          yield* Effect.exit(request(ask(held, first, [Arr.getUnsafe(names, names.length - 1)]), one)),
          yield* Effect.exit(request(ask(held, first, changedJobs), two)),
        ];

        return {
          firstAnswers,
          equal,
          changed,
          written: (yield* stored).length - entries,
          called: (yield* calls).slice(asked),
          kept: yield* stored,
        };
      }).pipe(Effect.provide(world(values, [held, other])));

      expect(seen.firstAnswers.map(Exit.isSuccess), "the first asks are taken").toEqual([true, true]);
      expect(
        seen.equal.map((exit) => (Exit.isSuccess(exit) ? exit.value : said(exit))),
        "a repeat of an equal ask answers the same build",
      ).toEqual([buildText(one), buildText(one), buildText(two), buildText(two)]);
      expect(seen.changed.map(said), "a repeat that changes the commit, the class or the jobs is IdReused").toEqual(
        seen.changed.map(() => "CiRefused IdReused"),
      );

      for (const exit of seen.changed) {
        const error = failure(exit);
        expect(
          Predicate.hasProperty(error, "cause") &&
            Predicate.hasProperty(error, "reason") &&
            error.cause === error.reason,
          "the refusal's cause is its reason",
        ).toBe(true);
      }

      expect(seen.written, "no repeat writes an entry").toBe(0);
      expect(seen.called, "and no repeat calls the host").toEqual([]);

      const kept = seen.kept.find((entry) => entry.id === two);
      const fact = kept === undefined ? undefined : Result.getOrUndefined(fromEntry(kept));
      expect(
        fact?._tag === "Requested" ? fact.jobs.map((job) => job.name) : undefined,
        "jobs named out of order and with a repeat are kept in the setting's order, once each",
      ).toEqual(names.filter((name) => subset.includes(name)));

      // (z): the same commit, class and job names, asked again through a second layer over the same ledger and host whose settings flip one job's
      // counts. A job that does not count is made to count; when every job counts, the first stops, and another still counts.
      const flip = Math.max(
        0,
        raw.jobs.findIndex((job) => !job.counts),
      );

      const flipped = yield* startedValues({
        ...raw,
        jobs: raw.jobs.map((job, index) => (index === flip ? { ...job, counts: !job.counts } : job)),
      });

      const repeat = yield* Effect.scoped(
        Effect.gen(function* () {
          const shared = yield* Layer.build(
            Layer.provideMerge(watchedLedger(values, STREAM, hostCalls), MemoryBuildHost.layer([held])),
          );

          const before = yield* Layer.build(
            CI.layer(values, REPOSITORY).pipe(Layer.provide(Layer.succeedContext(shared))),
          );

          const after = yield* Layer.build(
            CI.layer(flipped, REPOSITORY).pipe(Layer.provide(Layer.succeedContext(shared))),
          );

          const taken = yield* Effect.exit(Effect.provide(request(ask(held, first), one), before));
          const entries = (yield* Effect.provide(stored, shared)).length;
          const asked = yield* Effect.exit(Effect.provide(request(ask(held, first), one), after));

          return { taken, asked, written: (yield* Effect.provide(stored, shared)).length - entries };
        }),
      );

      expect(Exit.isSuccess(repeat.taken), "(z): the first ask is taken").toBe(true);
      expect(said(repeat.asked), "(z): a repeat whose settings flip an asked job's counts is IdReused").toBe(
        "CiRefused IdReused",
      );
      expect(repeat.written, "(z): and writes nothing").toBe(0);
    }),
  RUNS,
);

// C3. Plant: call holds before the class check (l) red; call holds on every request, a known one too (m) red; append before holds (m) red; check the
// class before the jobs (l) red.
it.effect.prop(
  "C3 refused asks: an unknown job fails UnknownJob, an unknown class UnknownClass (the job checked first when both are wrong), a commit not held NoSuchCommit; none writes an entry, and only NoSuchCommit called holds; holds failing fails CiUnavailable with that HostError for a new id and is never called for a known one",
  { drawn: repeatTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = repeatSettings(drawn);
      const values = yield* startedValues(raw);
      const commits = commitsFrom(drawn.commits, 2);
      const held = Arr.getUnsafe(commits, 0);
      const unheld = Arr.getUnsafe(commits, 1);
      const names = raw.jobs.map((job) => job.name);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const wrong = unlisted(raw, drawn);
      const known = `${drawn.pool.slice(0, 24)}.known`;
      const fresh = (label: string) => `${drawn.pool.slice(24, 60)}.${label}`;
      const error = new HostError({});

      const cases = [
        {
          label: "(l) an unknown job",
          run: request(ask(held, klass, [Arr.getUnsafe(names, 0), wrong.job]), fresh("job")),
        },
        { label: "(l) an unknown class", run: request(ask(held, wrong.class), fresh("class")) },
        { label: "(l) both", run: request(ask(held, wrong.class, [wrong.job]), fresh("both")) },
        { label: "(m) a commit not held, new id", run: request(ask(unheld, klass), fresh("unheld")) },
        { label: "(m) a commit not held, known id", run: request(ask(unheld, klass), known) },
      ];

      const seen = yield* Effect.gen(function* () {
        const controls = yield* MemoryBuildHost.MemoryBuildHost;
        const first = yield* Effect.exit(request(ask(held, klass), known));

        const results: Array<{
          readonly label: string;
          readonly exit: Exit.Exit<unknown, unknown>;
          readonly written: number;
          readonly holds: ReadonlyArray<string>;
        }> = [];

        const once = <A, E, R>(label: string, run: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            const entries = (yield* stored).length;
            const before = (yield* controls.calls).length;
            const exit = yield* Effect.exit(run);

            results.push({
              label,
              exit,
              written: (yield* stored).length - entries,
              holds: (yield* controls.calls)
                .slice(before)
                .filter((each) => each.call === "holds")
                .map((each) => each.about),
            });
          });

        for (const each of cases) {
          yield* once(each.label, each.run);
        }

        yield* controls.fail("holds", Option.some(error));
        yield* once("(m) holds failing, new id", request(ask(held, klass), fresh("failing")));
        yield* once("(m) holds failing, known id", request(ask(held, klass), known));
        yield* controls.fail("holds", Option.none());

        return { first, results };
      }).pipe(Effect.provide(world(values, [held])));

      expect(Exit.isSuccess(seen.first), "the known request is taken").toBe(true);

      const view = seen.results.map((each) => ({
        label: each.label,
        said: Exit.isSuccess(each.exit) ? `answered ${String(each.exit.value)}` : said(each.exit),
        written: each.written,
        holds: each.holds,
      }));

      expect(
        view,
        "each refused ask fails with its error, writes nothing, and only a new request of a commit asks holds",
      ).toEqual([
        { label: "(l) an unknown job", said: "UnknownJob", written: 0, holds: [] },
        { label: "(l) an unknown class", said: "UnknownClass", written: 0, holds: [] },
        { label: "(l) both", said: "UnknownJob", written: 0, holds: [] },
        { label: "(m) a commit not held, new id", said: "NoSuchCommit", written: 0, holds: [unheld] },
        { label: "(m) a commit not held, known id", said: "CiRefused IdReused", written: 0, holds: [] },
        { label: "(m) holds failing, new id", said: "CiUnavailable HostError", written: 0, holds: [held] },
        { label: "(m) holds failing, known id", said: `answered ${buildText(known)}`, written: 0, holds: [] },
      ]);

      const named = seen.results.map((each) => failure(each.exit));
      expect(Predicate.hasProperty(named[0], "job") ? named[0].job : undefined, "UnknownJob names the job").toBe(
        wrong.job,
      );
      expect(
        Predicate.hasProperty(named[1], "class") ? named[1].class : undefined,
        "UnknownClass names the class",
      ).toBe(wrong.class);
      expect(
        Predicate.hasProperty(named[3], "commit") ? named[3].commit : undefined,
        "NoSuchCommit names the commit",
      ).toBe(unheld);
      expect(
        Predicate.hasProperty(named[5], "reason") && Predicate.hasProperty(named[5], "cause")
          ? [named[5].reason, named[5].cause]
          : [],
        "the host's own error is the reason and the cause",
      ).toEqual([error, error]);
      expect(
        Predicate.hasProperty(named[5], "reason") && named[5].reason === error,
        "the very error the host gave",
      ).toBe(true);
    }),
  RUNS,
);

/** What CI's watched Ledger and host show after a call: every Seated CI wrote and the head of the read before it, and each start's place. */
const seatsSeen = Effect.gen(function* () {
  const watched = yield* Watched;
  const log = yield* watched.log;
  let head: number | undefined;

  const seats: Array<{
    readonly id: string;
    readonly expected: number | undefined;
    readonly read: number | undefined;
    readonly outcome: string;
    readonly at: number;
  }> = [];

  for (const each of log) {
    if (each.kind === "read") {
      head = each.head;
    } else if (each.type === "Seated") {
      seats.push({
        id: each.id ?? "",
        expected: each.expected,
        read: head,
        outcome: each.outcome,
        at: each.hostCalls,
      });
    }
  }

  return { seats, rivals: yield* watched.rivals };
});

/** Seeds CI's stream with builds already waiting, written by another writer straight to the memory ledger. */
const seed = (facts: ReadonlyArray<ReturnType<typeof waitingFact>>) =>
  Watched.use((watched) =>
    Effect.forEach(
      facts,
      (fact) => {
        const { id, entry } = toEntry(fact);

        return Effect.orDie(watched.inner.append(STREAM, id, entry));
      },
      { concurrency: 1 },
    ),
  );

// C4. Plant: append the seat with no expected revision (n) red; retry without reading again (n) red; retry with no bound (o) red; count conflicts
// across rounds without starting again after a landed seat (n) red; count conflicts across seats, not in a row (drop `conflicts = 0`) (n) red.
it.effect.prop(
  "C4 the round: under 1 to conflicts - 1 competing appends CI reads again and seats only what the slots allow, never more running than slots; at conflicts in a row it fails CiUnavailable whose reason is RevisionConflict; every Seated CI wrote named the expected revision of the head it read; conflicts split across seats that land never add up to the bound",
  { drawn: ledgerTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = ledgerSettings(drawn);
      const values = yield* startedValues(raw);
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const waiting = Arr.makeBy(drawn.waiting, (index) => waitingFact(raw, drawn, index));
      const fewer = 1 + (drawn.rivals % (raw.conflicts - 1));
      const klass = Arr.getUnsafe(raw.classes, 0);

      for (const [label, times, kind] of [
        ["(n) fewer rivals than the bound, of the drawn kind", fewer, drawn.kind],
        ["(n) fewer rivals than the bound, each another request", fewer, "request"],
        ["(n) fewer rivals than the bound, each another seat where it can", fewer, "seat"],
        ["(o) as many rivals as the bound", raw.conflicts, "request"],
      ] as const) {
        const seen = yield* Effect.gen(function* () {
          yield* seed(waiting);
          yield* trouble({ rivals: { times, kind } });
          const exit = yield* Effect.exit(request(ask(commit, klass), `${drawn.pool.slice(0, 20)}.asked`));

          return { exit, ...(yield* seatsSeen), kept: yield* stored };
        }).pipe(Effect.provide(world(values, [commit])));

        const slots = foldEntries(seen.kept, values);

        const builds = seen.kept.flatMap((entry) => {
          const fact = Result.getOrUndefined(fromEntry(entry));

          return fact?._tag === "Requested"
            ? [Option.getOrUndefined(slots.build(asBuildId(buildText(fact.request))))?._tag]
            : [];
        });

        for (const seat of seen.seats) {
          expect(seat.expected, `${label}: every Seated CI wrote named the head it read`).toBe(seat.read);
        }

        expect(
          builds.filter((tag) => tag === "Running").length,
          `${label}: never more running than slots`,
        ).toBeLessThanOrEqual(raw.slots);

        if (label.startsWith("(o)")) {
          expect(said(seen.exit), `${label}: the call fails unavailable with the conflict`).toBe(
            "CiUnavailable RevisionConflict",
          );
          const error = failure(seen.exit);
          expect(
            Predicate.hasProperty(error, "cause") &&
              Predicate.hasProperty(error, "reason") &&
              error.cause === error.reason,
            `${label}: whose cause is its reason`,
          ).toBe(true);
          expect(seen.rivals, `${label}: every rival was met`).toBe(raw.conflicts);
          expect(
            seen.seats.filter((each) => each.outcome === "kept"),
            `${label}: and CI kept no seat`,
          ).toEqual([]);
        } else {
          expect(
            Exit.isSuccess(seen.exit) ? seen.exit.value : said(seen.exit),
            `${label}: the call answers its build`,
          ).toBe(buildText(`${drawn.pool.slice(0, 20)}.asked`));
          expect(Option.isNone(slots.seat()), `${label}: CI seated until the slots are full or nothing waits`).toBe(
            true,
          );
          expect(
            seen.seats.filter((each) => each.outcome === "RevisionConflict").length,
            `${label}: CI met each conflict`,
          ).toBeGreaterThanOrEqual(kind === "request" ? times : 1);

          if (kind === "request") {
            expect(seen.rivals, `${label}: every rival was met`).toBe(times);
          }
        }
      }

      // (n), split: conflicts - 1 rivals before the first seat lands and conflicts - 1 before the second, at least conflicts in all. Two slots at
      // least and two builds waiting at least, so one call makes two seats.
      const split = yield* startedValues({ ...raw, slots: Math.max(2, raw.slots) });
      const stretch = raw.conflicts - 1;
      const id = `${drawn.pool.slice(20, 40)}.split`;

      const seen = yield* Effect.gen(function* () {
        yield* seed(waiting);
        yield* trouble({ rivals: { times: stretch, kind: "request", afterwards: stretch } });
        const exit = yield* Effect.exit(request(ask(commit, klass), id));

        return { exit, ...(yield* seatsSeen) };
      }).pipe(Effect.provide(world(split, [commit])));

      expect(seen.rivals, "(n) split: every rival of both stretches was met").toBe(2 * stretch);
      expect(seen.rivals, "(n) split: at least the bound in all").toBeGreaterThanOrEqual(raw.conflicts);
      expect(
        seen.seats.filter((each) => each.outcome === "kept").length,
        "(n) split: two seats landed",
      ).toBeGreaterThanOrEqual(2);
      expect(
        Exit.isSuccess(seen.exit) ? seen.exit.value : said(seen.exit),
        "(n) split: conflicts split across seats that land never add up to the bound, so the call answers its build",
      ).toBe(buildText(id));
    }),
  RUNS,
);

// C5. Plant: start before the append (q) red; start after a refused or failed seat append (q) red.
it.effect.prop(
  "C5 start after the append: the host's start of a build is called only after its Seated entry is kept, and a refused or failed seat append calls no start",
  { drawn: ledgerTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = ledgerSettings(drawn);
      const values = yield* startedValues(raw);
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const waiting = Arr.makeBy(drawn.waiting, (index) => waitingFact(raw, drawn, index));
      const klass = Arr.getUnsafe(raw.classes, 0);
      const id = `${drawn.pool.slice(0, 20)}.asked`;

      for (const [label, next] of [
        ["after rivals", { rivals: { times: 1 + (drawn.rivals % (raw.conflicts - 1)), kind: drawn.kind } }],
        ["no trouble", {}],
        [
          "a seat refused",
          { append: { type: "Seated", error: new AdmissionRefused({ admission: "test", reason: "no" }) } },
        ],
        ["a seat failed", { append: { type: "Seated", error: Arr.getUnsafe(failures(), 1) } }],
      ] as const satisfies ReadonlyArray<readonly [string, Trouble]>) {
        const seen = yield* Effect.gen(function* () {
          yield* seed(waiting);
          yield* trouble(next);
          const exit = yield* Effect.exit(request(ask(commit, klass), id));

          return { exit, ...(yield* seatsSeen), calls: yield* calls };
        }).pipe(Effect.provide(world(values, [commit])));

        const starts = seen.calls.flatMap((each, index) =>
          each.call === "start" ? [{ build: each.about, index }] : [],
        );

        if (label.startsWith("a seat")) {
          expect(Exit.isFailure(seen.exit), `${label}: the call fails`).toBe(true);
          expect(starts, `${label}: and no build was started`).toEqual([]);
          continue;
        }

        expect(Exit.isSuccess(seen.exit), `${label}: the call answers`).toBe(true);
        expect(starts.length, `${label}: CI started what it seated`).toBe(
          seen.seats.filter((each) => each.outcome === "kept").length,
        );

        for (const start of starts) {
          const seat = seen.seats.find(
            (each) => each.outcome === "kept" && each.id === toEntry(Seated.make({ build: asBuildId(start.build) })).id,
          );

          expect(seat, `${label}: the start of ${start.build} has its seat kept`).toBeDefined();
          expect(seat === undefined || seat.at <= start.index, `${label}: before the host was asked to start it`).toBe(
            true,
          );
        }
      }
    }),
  RUNS,
);

// C6. Plant: map BadRow to CiRefused (p) red; let TooBig through untouched (q) red; let a read failure through as the Ledger's own (p) red; take a
// BadEntry as CiRefused (q) red.
it.effect.prop(
  "C6 the Ledger's failures and refusals: each failure on read or append fails request and get as CiUnavailable with that failure as reason and cause; each refusal fails request as CiRefused with it as reason and cause; no Ledger class is at the top of an error; a BadEntry is a defect",
  { drawn: ledgerTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      // Three slots, so the build asked after the first one is seated, and its seat is appended.
      const raw = { ...ledgerSettings(drawn), slots: 3 };
      const values = yield* startedValues(raw);
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const long = `${drawn.pool.slice(0, 80)}.long`;
      const known = `${drawn.pool.slice(80, 100)}.known`;

      const run = (next: Trouble, id: string, bytes?: number) =>
        Effect.gen(function* () {
          // A build on record first, so get has one to read, and then the trouble.
          const first = bytes === undefined ? yield* Effect.exit(request(ask(commit, klass), known)) : Exit.void;
          yield* trouble(next);

          return {
            first,
            asked: yield* Effect.exit(request(ask(commit, klass), id)),
            read: yield* Effect.exit(get(buildText(known))),
          };
        }).pipe(Effect.provide(world(values, [commit], bytes === undefined ? {} : { bytes })));

      const checks: Array<{
        readonly label: string;
        readonly exit: Exit.Exit<unknown, unknown>;
        readonly top: string;
        readonly reason: unknown;
      }> = [];

      for (const error of failures()) {
        const onRead = yield* run({ read: error }, `${long}.r`);
        checks.push({
          label: `(p) ${error._tag} on read, request`,
          exit: onRead.asked,
          top: "CiUnavailable",
          reason: error,
        });
        checks.push({
          label: `(p) ${error._tag} on read, get`,
          exit: onRead.read,
          top: "CiUnavailable",
          reason: error,
        });

        for (const type of ["Requested", "Seated"]) {
          const onAppend = yield* run({ append: { type, error } }, `${long}.a`);
          checks.push({
            label: `(p) ${error._tag} on the append of ${type}`,
            exit: onAppend.asked,
            top: "CiUnavailable",
            reason: error,
          });
        }
      }

      for (const type of ["Requested", "Seated"]) {
        const refused = new AdmissionRefused({ admission: "drawn", reason: drawn.pool.slice(0, 10) });
        const big = new TooBig({ bytes: 5000, limit: 100 });
        const onRefused = yield* run({ append: { type, error: refused } }, `${long}.q`);
        checks.push({
          label: `(q) AdmissionRefused on ${type}`,
          exit: onRefused.asked,
          top: "CiRefused",
          reason: refused,
        });
        const onBig = yield* run({ append: { type, error: big } }, `${long}.b`);
        checks.push({ label: `(q) TooBig on ${type}`, exit: onBig.asked, top: "CiRefused", reason: big });
      }

      // (q): a memory ledger whose byte limit a request's own entry passes.
      const limited = yield* run({}, long, 100);
      const limitedError = failure(limited.asked);
      checks.push({
        label: "(q) a real byte limit on Requested",
        exit: limited.asked,
        top: "CiRefused",
        reason: Predicate.hasProperty(limitedError, "reason") ? limitedError.reason : "no reason",
      });
      expect(said(limited.asked), "the real byte limit is TooBig").toBe("CiRefused TooBig");

      for (const check of checks) {
        const error = failure(check.exit);

        expect(
          Predicate.hasProperty(error, "_tag") ? error._tag : String(error),
          `${check.label}: CI's own error is at the top`,
        ).toBe(check.top);
        expect(
          Predicate.hasProperty(error, "reason") && error.reason === check.reason,
          `${check.label}: its reason is the Ledger's error`,
        ).toBe(true);
        expect(
          Predicate.hasProperty(error, "cause") && error.cause === check.reason,
          `${check.label}: and so is its cause`,
        ).toBe(true);
      }

      const bad = yield* run({ append: { type: "Requested", error: new BadEntry({ part: "body" }) } }, `${long}.e`);
      expect(failure(bad.asked), "a BadEntry is a defect").toBe("died");
    }),
  RUNS,
);

// C7. Plant: skip an undecodable Requested (r) red; take a Requested, a Seated or an Ended kept under another id (r) red; fail on an entry of a type CI does not know (r) red; skip a seat Slots refuses (r) red; keep the
// head where it was when an entry is skipped (r) red.
it.effect.prop(
  "C7 a broken stream: each entry on CI's stream that CI cannot use fails request and get as CiUnavailable whose reason is a BadRow; an entry of a type CI does not know is skipped, and the head CI reads moves past it",
  { drawn: ledgerTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = ledgerSettings(drawn);
      const values = yield* startedValues(raw);
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const known = `${drawn.pool.slice(0, 20)}.known`;

      let unlistedClass = `zq${drawn.pool
        .toLowerCase()
        .replaceAll(/[^a-z0-9]/gu, "")
        .slice(0, 6)}`;

      while (raw.classes.includes(unlistedClass)) {
        unlistedClass = `${unlistedClass}0`;
      }

      const foreign = [
        {
          label: "a Requested whose body CI cannot decode",
          id: "foreign.body",
          entry: { type: "Requested", body: { word: drawn.pool.slice(0, 12) } },
          broken: true,
        },
        {
          label: "a Seated of a build not on record",
          ...toEntry(Seated.make({ build: asBuildId(buildText(`${drawn.pool.slice(20, 40)}.stranger`)) })),
          broken: true,
        },
        {
          label: "a Requested of a class the settings do not list",
          ...toEntry(requestFact(`${drawn.pool.slice(40, 60)}.dropped`, commit, unlistedClass, raw.jobs)),
          broken: true,
        },
        {
          // The body names the request the next ask makes, so a fold that took it would answer that ask from it.
          label: "a Requested kept under an id that is not its request id",
          id: `${drawn.pool.slice(100, 120)}.elsewhere`,
          entry: toEntry(requestFact(`${drawn.pool.slice(60, 80)}.after`, commit, klass, raw.jobs)).entry,
          broken: true,
        },
        {
          // A waiting build another writer asked for, then seated under an id that is not its seat's: a fold that took it would hold the build
          // running though no host was asked to start it.
          label: "a Seated kept under an id that is not its own",
          before: [toEntry(requestFact(`${drawn.pool.slice(80, 100)}.waiting`, commit, klass, raw.jobs))],
          id: `${drawn.pool.slice(100, 120)}.seat-elsewhere`,
          entry: toEntry(Seated.make({ build: asBuildId(buildText(`${drawn.pool.slice(80, 100)}.waiting`)) })).entry,
          broken: true,
        },
        {
          // The ending of CI's running build under an id that is not its ending's: a fold that took it would end the build with a report the host
          // never gave.
          label: "an Ended kept under an id that is not its own",
          id: `${drawn.pool.slice(100, 120)}.end-elsewhere`,
          entry: toEntry(
            Ended.make({
              build: asBuildId(buildText(known)),
              jobs: Object.fromEntries(raw.jobs.map((job) => [toJob(job.name), "passed" as const])),
            }),
          ).entry,
          broken: true,
        },
        {
          label: "an entry of a type CI does not know",
          id: "foreign.note",
          entry: { type: "Note", body: { word: "kept" } },
          broken: false,
        },
      ];

      for (const each of foreign) {
        const seen = yield* Effect.gen(function* () {
          const first = yield* Effect.exit(request(ask(commit, klass), known));
          for (const earlier of "before" in each ? each.before : []) {
            yield* Watched.use((watched) => Effect.orDie(watched.inner.append(STREAM, earlier.id, earlier.entry)));
          }
          yield* Watched.use((watched) => Effect.orDie(watched.inner.append(STREAM, toRequest(each.id), each.entry)));

          return {
            first,
            asked: yield* Effect.exit(request(ask(commit, klass), `${drawn.pool.slice(60, 80)}.after`)),
            read: yield* Effect.exit(get(buildText(known))),
          };
        }).pipe(Effect.provide(world(values, [commit])));

        expect(Exit.isSuccess(seen.first), `${each.label}: the first request is taken`).toBe(true);

        if (each.broken) {
          expect(
            [said(seen.asked), said(seen.read)],
            `${each.label}: request and get fail unavailable with a BadRow`,
          ).toEqual(["CiUnavailable BadRow", "CiUnavailable BadRow"]);
        } else {
          expect(Exit.isSuccess(seen.asked), `${each.label}: is skipped, and a request is taken`).toBe(true);
          expect(tagSaid(seen.read), `${each.label}: and get answers`).not.toMatch(/^Ci/u);
        }
      }

      // (r), at the head: an entry of a type CI does not know, written right after CI's request, is the head CI reads before its seat.
      const atHead = `${drawn.pool.slice(80, 100)}.head`;

      const seen = yield* Effect.gen(function* () {
        yield* trouble({
          foreign: {
            after: "Requested",
            id: "foreign.head",
            entry: { type: "Note", body: { word: drawn.pool.slice(0, 8) } },
          },
        });
        const exit = yield* Effect.exit(request(ask(commit, klass), atHead));
        const kept = yield* stored;

        return { exit, kept, ...(yield* seatsSeen) };
      }).pipe(Effect.provide(world(values, [commit])));

      const note = seen.kept.find((entry) => entry.id === "foreign.head");

      expect(note?.type, "(r) at the head: the entry CI does not know is on the stream").toBe("Note");
      expect(
        Exit.isSuccess(seen.exit) ? seen.exit.value : said(seen.exit),
        "(r) at the head: it is skipped, and the request answers its build",
      ).toBe(buildText(atHead));
      expect(
        seen.seats.map((each) => [each.outcome, each.expected]),
        "(r) at the head: the seat lands first time, naming the skipped entry's revision as the head",
      ).toEqual([["kept", note?.revision]]);
    }),
  RUNS,
);

// C8. Plant: write every repository to one stream `ci` (x) red; count the slots of every repository together (x) red.
it.effect.prop(
  "C8 one repository per layer: two layers for two repositories over one ledger, each with its own host, under the same request id and under different ones, each seat their own build into their one slot, each host is asked to start only its own repository's commit, and neither layer sees the other's",
  { drawn: placeTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = { ...settingsFrom(drawn.settings), slots: 1 };
      const values = yield* startedValues(raw);
      const [nameA, nameB] = drawn.names.map((name, index) => `${index}${name}`);
      const repositories = [toRepository(`${drawn.owner}/${nameA}`), toRepository(`${drawn.owner}/${nameB}`)] as const;
      const commits = commitsFrom(drawn.commits, 2);
      const [commitA, commitB] = [Arr.getUnsafe(commits, 0), Arr.getUnsafe(commits, 1)];
      const klass = Arr.getUnsafe(raw.classes, 0);
      const second = `${drawn.ids.slice(40, 60)}.a2`;

      // (x): the same request id in both repositories, and a different one in each.
      for (const [label, ids] of [
        ["the same request id", [`${drawn.ids.slice(0, 20)}.same`, `${drawn.ids.slice(0, 20)}.same`]],
        ["different request ids", [`${drawn.ids.slice(0, 20)}.a`, `${drawn.ids.slice(20, 40)}.b`]],
      ] as const) {
        const seen = yield* Effect.scoped(
          Effect.gen(function* () {
            const ledger = yield* Layer.build(MemoryLedger.layer());
            const hostA = yield* Layer.build(MemoryBuildHost.layer([commitA]));
            const hostB = yield* Layer.build(MemoryBuildHost.layer([commitB]));

            const a = yield* Layer.build(
              CI.layer(values, repositories[0]).pipe(Layer.provide(Layer.succeedContext(Context.merge(ledger, hostA)))),
            );

            const b = yield* Layer.build(
              CI.layer(values, repositories[1]).pipe(Layer.provide(Layer.succeedContext(Context.merge(ledger, hostB)))),
            );

            const inA = <A, E>(effect: Effect.Effect<A, E, CI.CI>) => Effect.provide(effect, a);
            const inB = <A, E>(effect: Effect.Effect<A, E, CI.CI>) => Effect.provide(effect, b);

            const asked = [
              yield* Effect.exit(inA(request(ask(commitA, klass), ids[0]))),
              yield* Effect.exit(inB(request(ask(commitB, klass), ids[1]))),
            ];

            return {
              asked,
              own: [
                tagSaid(yield* Effect.exit(inA(get(buildText(ids[0]))))),
                tagSaid(yield* Effect.exit(inB(get(buildText(ids[1]))))),
              ],
              // With different ids, each layer asks for the other's build; with the same id, there is no other build to ask for.
              other:
                ids[0] === ids[1]
                  ? ["NoSuchBuild", "NoSuchBuild"]
                  : [
                      tagSaid(yield* Effect.exit(inA(get(buildText(ids[1]))))),
                      tagSaid(yield* Effect.exit(inB(get(buildText(ids[0]))))),
                    ],
              next: [
                said(yield* Effect.exit(inA(request(ask(commitA, klass), second)))),
                tagSaid(yield* Effect.exit(inA(get(buildText(second))))),
              ],
              hosts: [yield* Effect.provide(calls, hostA), yield* Effect.provide(calls, hostB)],
              streams: yield* Effect.provide(
                Effect.forEach(
                  repositories,
                  (repository) =>
                    Ledger.use((each) =>
                      Effect.map(entriesIn(each, streamFor(repository)), (entries) => entries.length),
                    ),
                  { concurrency: 1 },
                ),
                ledger,
              ),
            };
          }),
        );

        expect(seen.asked.map(Exit.isSuccess), `${label}: each layer takes its own request`).toEqual([true, true]);
        expect(seen.own, `${label}: each seats its own build into its one slot`).toEqual(["Running", "Running"]);
        expect(seen.other, `${label}: and neither sees the other's`).toEqual(["NoSuchBuild", "NoSuchBuild"]);
        expect(seen.next, `${label}: a second build of one repository waits for that repository's slot`).toEqual([
          "answered",
          "Waiting",
        ]);
        expect(
          // CI's fiber also reads each host's changes; this law is about what each host is asked to hold and start.
          seen.hosts.map((asked) =>
            asked.filter((each) => each.call !== "changes").map((each) => `${each.call} ${each.about}`),
          ),
          `${label}: each host is asked about its own repository's commit and starts only its own build`,
        ).toEqual([
          [`holds ${commitA}`, `start ${buildText(ids[0])}`, `holds ${commitA}`],
          [`holds ${commitB}`, `start ${buildText(ids[1])}`],
        ]);
        expect(
          seen.streams.every((count) => count > 0),
          `${label}: each repository's facts are on its own stream`,
        ).toBe(true);
      }
    }),
  RUNS,
);

// C9. Plant: keep a build's state in the layer, outside the stream, and answer get from it (c) red; start each layer from an empty fold (c) red.
it.effect.prop(
  "C9 restart: a new CI layer over the same ledger and host answers every get as the old one did",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const played of plays(drawn)) {
        const values = yield* startedValues(played.raw);
        const held = played.calls.flatMap((call) => (call.play.kind === "request" ? [toCommit(call.play.commit)] : []));

        const builds = [
          ...played.calls.flatMap((call) => (call.play.kind === "request" ? [buildText(call.play.id)] : [])),
          buildText(`${drawn.pool.slice(0, 20)}.stranger`),
        ];

        const problems: Array<string> = [];

        const seen = yield* Effect.scoped(
          Effect.gen(function* () {
            const shared = yield* Layer.build(
              Layer.provideMerge(watchedLedger(values, STREAM, hostCalls), MemoryBuildHost.layer(held)),
            );

            const answers = (context: Context.Context<CI.CI>) =>
              Effect.forEach(builds, (build) => Effect.map(Effect.exit(Effect.provide(get(build), context)), tagSaid), {
                concurrency: 1,
              });

            const before = yield* Effect.scoped(
              Effect.gen(function* () {
                const old = yield* Layer.build(
                  CI.layer(values, REPOSITORY).pipe(Layer.provide(Layer.succeedContext(shared))),
                );

                yield* Effect.provide(play(played, problems), Context.merge(shared, old));

                return yield* answers(old);
              }),
            );

            const fresh = yield* Layer.build(
              CI.layer(values, REPOSITORY).pipe(Layer.provide(Layer.succeedContext(shared))),
            );

            return { before, after: yield* answers(fresh) };
          }),
        );

        expect(problems, `${played.name}: the old layer answers as the model does`).toEqual([]);
        expect(seen.before.at(-1), `${played.name}: a build not on record is NoSuchBuild`).toBe("NoSuchBuild");
        expect(seen.after, `${played.name}: the new layer answers every get as the old one did`).toEqual(seen.before);
      }
    }),
  RUNS,
);

// C10. Plant: write Ended for any host build (h) red; die on a changes failure red; stop the fiber on a failed round red; drop the Running check, so
// Ended is written for any build on record (y) red.
it.effect.prop(
  "C10 the fiber: an ending of a build that is not running is not written; the same ending reported twice is kept once; a round that fails logs a warning and the fiber reads on; a changes failure logs one warning and leaves request and get working; an ending of a build CI holds as waiting, or a second ending with another report of an ended build, writes nothing, logs no warning, and leaves get answering as before",
  { drawn: endingTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      // Two slots: one stays taken by the build whose ending could not be kept.
      const raw = { ...endingSettings(drawn), slots: 2 };
      const values = yield* startedValues(raw);
      const commit = Arr.getUnsafe(commitsFrom(drawn.commit, 1), 0);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const all = endings(drawn);
      const id = (label: string) => `${drawn.pool.slice(0, 20)}.${label}`;
      const stranger = asBuildId(buildText(id("stranger")));
      const logs = recording();

      const seen = yield* Effect.gen(function* () {
        const controls = yield* MemoryBuildHost.MemoryBuildHost;
        const host = yield* BuildHost;
        const verdicts: Array<string> = [];

        const waitEnded = (build: string) =>
          Effect.gen(function* () {
            for (let tries = 0; tries < 100; tries += 1) {
              const tag = tagSaid(yield* Effect.exit(get(build)));

              if (tag === "Passed" || tag === "Failed") {
                return tag;
              }

              yield* Effect.yieldNow;
            }

            return tagSaid(yield* Effect.exit(get(build)));
          });

        // A round that fails: the ending cannot be kept, so the fiber logs one warning and reads on.
        yield* request(ask(commit, klass), id("lost"));
        yield* trouble({ append: { type: "Ended", error: Arr.getUnsafe(failures(), 1) } });
        yield* controls.end(asBuildId(buildText(id("lost"))), {});

        for (
          let tries = 0;
          tries < 100 && logs.lines.filter((line) => line.level === "Warn").length === 0;
          tries += 1
        ) {
          yield* Effect.yieldNow;
        }

        const warnedLost = logs.lines.filter((line) => line.level === "Warn").length;
        yield* trouble({});

        // A build the host runs that CI never asked for, ended: no running build of CI's, so no ending is written.
        yield* host.start(stranger, commit, [toJob(Arr.getUnsafe(raw.jobs, 0).name)]);
        yield* controls.end(stranger, {});

        for (const [index, ending] of all.entries()) {
          const build = buildText(id(`e${index}`));
          yield* request(ask(commit, klass), id(`e${index}`));
          yield* controls.end(asBuildId(build), ending.report);
          yield* controls.end(asBuildId(build), ending.report);
          verdicts.push(yield* waitEnded(build));
        }

        // A last build after the repeats, so the fiber has read every change before it.
        yield* request(ask(commit, klass), id("last"));
        yield* controls.end(asBuildId(buildText(id("last"))), {});
        yield* waitEnded(buildText(id("last")));

        // (y): the lost build and `fill` take both slots, so `waits` waits. The host starts `waits` itself and ends it, and reports a second ending,
        // with another report, of the first ended build. Then `fill` ends: once its ending is kept, the fiber has read both before it.
        const [fill, waits, first] = [buildText(id("fill")), buildText(id("waits")), buildText(id("e0"))];
        const firstReport = Arr.getUnsafe(all, 0).report;

        const otherReport = Object.fromEntries(
          raw.jobs.map((job) => [
            job.name,
            firstReport[job.name] === "passed" ? ("failed" as const) : ("passed" as const),
          ]),
        );

        yield* request(ask(commit, klass), id("fill"));
        yield* request(ask(commit, klass), id("waits"));
        const waitingBefore = tagSaid(yield* Effect.exit(get(waits)));
        yield* host.start(asBuildId(waits), commit, [toJob(Arr.getUnsafe(raw.jobs, 0).name)]);
        yield* controls.end(asBuildId(waits), {});
        yield* controls.end(asBuildId(first), otherReport);
        yield* controls.end(asBuildId(fill), {});
        const fillEnded = yield* waitEnded(fill);

        const late = {
          waitingBefore,
          fillEnded,
          waits: tagSaid(yield* Effect.exit(get(waits))),
          first: tagSaid(yield* Effect.exit(get(first))),
        };

        const warnedBefore = logs.lines.filter((line) => line.level === "Warn").length;

        yield* controls.fail("changes", Option.some(new HostError({})));

        for (
          let tries = 0;
          tries < 100 && logs.lines.filter((line) => line.level === "Warn").length === warnedBefore;
          tries += 1
        ) {
          yield* Effect.yieldNow;
        }

        const after = yield* Effect.exit(request(ask(commit, klass), id("after")));
        const read = yield* Effect.exit(get(buildText(id("after"))));

        return { verdicts, warnedLost, warnedBefore, late, after, read, kept: yield* stored };
      }).pipe(Effect.provide(world(values, [commit]).pipe(Layer.provide(logs.layer))));

      expect(seen.verdicts, "each ending is read, and decides the verdict").toEqual(all.map((each) => each.verdict));

      const ended = seen.kept.flatMap((entry) => {
        const fact = Result.getOrUndefined(fromEntry(entry));

        return fact?._tag === "Ended" ? [fact.build] : [];
      });

      expect(ended.includes(stranger), "an ending of a build that is not running is not written").toBe(false);
      expect(
        ended.includes(asBuildId(buildText(id("waits")))),
        "(y): an ending of a build CI holds as waiting is not written",
      ).toBe(false);
      expect(
        seen.late,
        "(y): and get answers as before: the waiting build is seated when a slot frees, the ended one keeps its first verdict",
      ).toEqual({
        waitingBefore: "Waiting",
        fillEnded: "Failed",
        waits: "Running",
        first: Arr.getUnsafe(all, 0).verdict,
      });
      expect(
        seen.kept.flatMap((entry) => {
          const fact = Result.getOrUndefined(fromEntry(entry));

          return fact?._tag === "Ended" && fact.build === buildText(id("e0")) ? [fact.jobs] : [];
        }),
        "(y): the ended build keeps its first report, once",
      ).toEqual([Arr.getUnsafe(all, 0).report]);
      expect(
        all.map((_, index) => ended.filter((build) => build === buildText(id(`e${index}`))).length),
        "the same ending reported twice is kept once",
      ).toEqual(all.map(() => 1));
      expect(seen.warnedLost, "a round that fails logs one warning").toBe(1);
      expect(seen.warnedBefore, "and the fiber reads on: no other warning before the changes fail").toBe(1);
      expect(logs.lines.filter((line) => line.level === "Warn").length, "a changes failure logs one warning").toBe(2);
      expect(
        logs.lines.filter((line) => line.level === "Error" || line.level === "Fatal"),
        "and nothing worse",
      ).toEqual([]);
      expect(Exit.isSuccess(seen.after), "request still works").toBe(true);
      expect(tagSaid(seen.read), "and get too").toMatch(/^(Waiting|Running)$/u);
    }),
  RUNS,
);

/** An attribute value that is one text or one finite number: no list and no body. A span number is a count or a time, so NaN or Infinity there is a bug too. */
const isScalar = Schema.is(Schema.Union([Schema.String, Schema.Finite]));

// C11. Plant: put a value that differs on each call in the body of `Requested`, as a stamp would if its slot were the body: (aa) red.
it.effect.prop(
  "C11 stamps: over a RemoteLedger a stamp wraps, a request another CI kept first under the same id, with the same ask, is the Ledger's resend: it answers the same build and keeps one Requested, though each call stamped another value",
  { drawn: repeatTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = repeatSettings(drawn);
      const values = yield* startedValues(raw);
      const held = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const names = raw.jobs.map((job) => job.name);
      const first = Arr.getUnsafe(raw.classes, 0);
      const mask = Arr.getUnsafe(drawn.rolls, 0);
      const picked = names.filter((_, index) => ((mask >> index) & 1) === 1);
      const subset = picked.length === 0 ? [Arr.getUnsafe(names, 0)] : picked;

      // (j) under (aa): the rival and CI ask the same thing in two ways, jobs left out against named as the setting lists them, and a subset named
      // in another order with a repeat against it named in order.
      const pairs: ReadonlyArray<readonly [string, BuildRequest, BuildRequest]> = [
        [`${drawn.pool.slice(0, 30)}.left-out`, ask(held, first), ask(held, first, names)],
        [
          `${drawn.pool.slice(30, 60)}.reordered`,
          ask(held, first, [...subset.toReversed(), Arr.getUnsafe(subset, 0)]),
          ask(held, first, subset),
        ],
      ];

      for (const [id, mine, theirs] of pairs) {
        const seen = yield* Effect.scoped(
          Effect.gen(function* () {
            const base = yield* Layer.build(
              Layer.provideMerge(watchedLedger(values, STREAM, hostCalls), MemoryBuildHost.layer([held])),
            );

            const stamped = yield* Layer.build(
              LedgerMiddleware.wrapRemote(Nonce).pipe(
                Layer.provide(nonceLayer),
                Layer.provide(Layer.succeedContext(base)),
              ),
            );

            const shared = Context.merge(base, stamped);

            const rival = yield* Layer.build(
              CI.layer(values, REPOSITORY).pipe(Layer.provide(Layer.succeedContext(shared))),
            );

            // The rival keeps the same request between CI's read and CI's append: CI's host call `holds` is where the two meet.
            const racing = Layer.effect(
              BuildHost,
              BuildHost.useSync((inner) =>
                BuildHost.of({
                  ...inner,
                  holds: (commit) =>
                    Effect.andThen(Effect.exit(Effect.provide(request(theirs, id), rival)), inner.holds(commit)),
                }),
              ),
            );

            const ours = yield* Layer.build(
              CI.layer(values, REPOSITORY).pipe(Layer.provide(racing), Layer.provide(Layer.succeedContext(shared))),
            );

            const answered = yield* Effect.exit(Effect.provide(request(mine, id), ours));
            const theirsNow = yield* Effect.exit(Effect.provide(request(theirs, id), rival));
            const log = yield* Effect.provide(
              Watched.use((watched) => watched.log),
              base,
            );
            const kept = yield* Effect.provide(stored, base);

            return { answered, theirsNow, log, kept };
          }),
        );

        const requests = seen.log.filter(
          (each) => each.kind === "append" && each.type === "Requested" && each.id === id,
        );

        expect(
          Exit.isSuccess(seen.answered) ? seen.answered.value : said(seen.answered),
          `${id}: CI's request, a resend at the Ledger, answers the same build`,
        ).toBe(buildText(id));
        expect(
          Exit.isSuccess(seen.theirsNow) ? seen.theirsNow.value : said(seen.theirsNow),
          `${id}: and the rival's repeat does too`,
        ).toBe(buildText(id));
        expect(
          requests.map((each) => each.outcome),
          `${id}: both appends of the request were kept as one`,
        ).toEqual(["kept", "kept"]);

        const entries = seen.kept.filter((entry) => entry.id === id);
        expect(entries.length, `${id}: the stream holds one Requested under the id`).toBe(1);
        expect(
          entries.map((entry) => Predicate.hasProperty(entry.metadata, "nonce")),
          `${id}: and the stamp filled its slot`,
        ).toEqual([true]);
      }
    }),
  RUNS,
);

/** What a span of CI's may hold, by its name: the keys it always has, and the ones it may have. */
const SPAN_KEYS: Readonly<
  Record<string, { readonly always: ReadonlyArray<string>; readonly may: ReadonlyArray<string> }>
> = {
  "ci.request": {
    always: ["vcs.ref.head.revision", "kalfa.ci.request", "kalfa.ci.class"],
    may: ["cicd.pipeline.run.id"],
  },
  "ci.get": { always: [], may: ["cicd.pipeline.run.id", "cicd.pipeline.run.state", "cicd.pipeline.result"] },
  "ci.seat": {
    always: ["cicd.pipeline.run.id", "vcs.ref.head.revision", "kalfa.ci.class", "kalfa.ci.expected_revision"],
    may: [],
  },
  "ci.holds": { always: ["vcs.ref.head.revision"], may: [] },
  "ci.start": { always: ["cicd.pipeline.run.id", "vcs.ref.head.revision"], may: [] },
};

// S1. Plant: name the request span `ci.ask` red; put the job list in `ci.start` (i) red; leave `error.type` off a failed span red; put the slot count on
// `ci.seat` red.
it.effect.prop(
  "S1 spans: each call and host step makes its span from the Spans table, with exactly those attribute keys, error.type on a failure, and no body, job list or setting value in any attribute",
  { drawn: askTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const base = settingsFrom(drawn.settings);

      // Job names no id, commit or class can hold by chance, so a job name in an attribute is seen.
      const raw = {
        ...base,
        slots: 16,
        jobs: base.jobs.map((job, index) => ({ ...job, name: `qzjob${index}x${drawn.commit.slice(0, 6)}` })),
      };

      const values = yield* startedValues(raw);
      const commit = toCommit(drawn.commit);
      const unheld = Arr.getUnsafe(commitsFrom(drawn.pool.replaceAll(/[^0-9a-f]/gu, "0").padEnd(80, "0"), 1, 7), 0);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const ids = asks(drawn).map((each) => each.id);
      const watch = yield* watching;

      yield* Effect.gen(function* () {
        for (const each of ids) {
          yield* Effect.exit(request(ask(commit, klass), each));
        }

        // A conflict on a seat, a class not listed, a commit not held, and a build not on record.
        yield* trouble({ rivals: { times: 1, kind: "request" } });
        yield* Effect.exit(request(ask(commit, klass), "s1.conflict"));
        yield* Effect.exit(request(ask(commit, "zq-not-listed"), "s1.class"));
        yield* Effect.exit(request(ask(unheld, klass), "s1.unheld"));

        for (const each of [...ids, "s1.conflict", "s1.stranger"]) {
          yield* Effect.exit(get(buildText(each)));
        }
      }).pipe(Effect.provide(world(values, [commit])), Effect.withTracer(watch.tracer));

      const ours = watch.spans.filter((span) => span.name.startsWith("ci."));
      const names = new Set(ours.map((span) => span.name));
      const problems: Array<string> = [];
      const jobs = raw.jobs.map((job) => job.name);

      expect([...names].toSorted(), "every span of the table is made, and no other").toEqual(
        Object.keys(SPAN_KEYS).toSorted(),
      );

      for (const span of ours) {
        const attributes = ciAttributes(span);
        const keys = Object.keys(attributes).filter((key) => key !== "error.type");
        const shape = SPAN_KEYS[span.name];
        const tag = failedTag(span);

        if (shape === undefined) {
          continue;
        }

        const missing = shape.always.filter((key) => !keys.includes(key));
        const extra = keys.filter((key) => !shape.always.includes(key) && !shape.may.includes(key));

        if (missing.length > 0 || extra.length > 0) {
          problems.push(`${span.name}: missing ${missing.join(",")}, extra ${extra.join(",")}`);
        }

        if (attributes["error.type"] !== tag) {
          problems.push(
            `${span.name}: error.type ${String(attributes["error.type"])} for a span that ended with ${String(tag)}`,
          );
        }

        if (span.name === "ci.get" && tag === undefined) {
          const states = ["cicd.pipeline.run.state", "cicd.pipeline.result"].filter((key) => keys.includes(key));

          if (states.length !== 1 || !keys.includes("cicd.pipeline.run.id")) {
            problems.push(`ci.get: a read of a build says its id and one state, not ${keys.join(",")}`);
          }
        }

        if (span.name === "ci.request" && tag === undefined && !keys.includes("cicd.pipeline.run.id")) {
          problems.push("ci.request: an answered request names its build");
        }

        for (const [key, value] of span.attributes) {
          const text = Predicate.isString(value) ? value : (JSON.stringify(value) ?? "");

          if (jobs.some((job) => text.includes(job)) || !isScalar(value)) {
            problems.push(`${span.name}: ${key} holds a job list or a body`);
          }
        }

        if (span.name === "ci.request" && tag === undefined) {
          const id = String(attributes["kalfa.ci.request"]);

          if (
            attributes["cicd.pipeline.run.id"] !== buildText(id) ||
            attributes["vcs.ref.head.revision"] !== commit ||
            attributes["kalfa.ci.class"] !== klass
          ) {
            problems.push(`ci.request: the attributes of ${id} are not its own`);
          }
        }
      }

      expect(problems, "every span holds exactly its attributes").toEqual([]);
      expect(
        ["ci.request", "ci.seat", "ci.get"].map((name) =>
          ours.some((span) => span.name === name && failedTag(span) !== undefined),
        ),
        "the run reaches a failed request, a failed seat and a failed read",
      ).toEqual([true, true, true]);
      expect(
        ours.some((span) => span.name === "ci.seat" && failedTag(span) === "RevisionConflict"),
        "a seat that met a conflict says RevisionConflict",
      ).toBe(true);
      expect(ids.length, "an id of each length of (i)").toBe(9);
    }),
  RUNS,
);
