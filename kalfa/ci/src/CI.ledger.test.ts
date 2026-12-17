// C4, C5, C6, C7, C10 and C11, the ledger laws of the CI service over the memory host and a memory ledger: the seat round, start after the append, the
// Ledger's failures, a broken stream, the fiber's writes, stamps. Each draws its whole class. The world they run in and how a law waits for CI's fiber:
// `CI.world.test-support.ts`; CI's other laws: the other `CI.<group>.test.ts` files. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { AdmissionRefused, BadEntry, LedgerMiddleware, TooBig } from "@kalfa/ledger";
import { Array as Arr, Context, Effect, Exit, Layer, Option, Predicate, Result } from "effect";

import { BuildRequest } from "./Build.ts";
import { asBuildId, buildText, toJob, commitsFrom } from "./BuildHost.test-support.ts";
import { BuildHost } from "./BuildHost.ts";
import {
  failures,
  foldEntries,
  ledgerSettings,
  ledgerTexture,
  recording,
  repeatSettings,
  repeatTexture,
  Nonce,
  nonceLayer,
  type Trouble,
  withCounting,
  waitingFact,
  Watched,
  watchedLedger,
} from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import {
  RUNS,
  REPOSITORY,
  STREAM,
  hostCalls,
  world,
  request,
  get,
  stored,
  calls,
  trouble,
  ask,
  failure,
  said,
  tagSaid,
} from "./CI.world.test-support.ts";
import { HostError } from "./Errors.ts";
import { Ended, Seated, fromEntry, toEntry } from "./Fact.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { startedValues } from "./Settings.test-support.ts";
import {
  endings,
  endingSettings,
  endingTexture,
  requestFact,
  toRequest,
} from "./Slots.test-support.ts";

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
          const exit = yield* Effect.exit(
            request(ask(commit, klass), `${drawn.pool.slice(0, 20)}.asked`),
          );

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
          expect(seat.expected, `${label}: every Seated CI wrote named the head it read`).toBe(
            seat.read,
          );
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
          expect(
            Option.isNone(slots.seat()),
            `${label}: CI seated until the slots are full or nothing waits`,
          ).toBe(true);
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
      expect(seen.rivals, "(n) split: at least the bound in all").toBeGreaterThanOrEqual(
        raw.conflicts,
      );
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
        [
          "after rivals",
          { rivals: { times: 1 + (drawn.rivals % (raw.conflicts - 1)), kind: drawn.kind } },
        ],
        ["no trouble", {}],
        [
          "a seat refused",
          {
            append: {
              type: "Seated",
              error: new AdmissionRefused({ admission: "test", reason: "no" }),
            },
          },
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
            (each) =>
              each.outcome === "kept" &&
              each.id === toEntry(Seated.make({ build: asBuildId(start.build) })).id,
          );

          expect(seat, `${label}: the start of ${start.build} has its seat kept`).toBeDefined();
          expect(
            seat === undefined || seat.at <= start.index,
            `${label}: before the host was asked to start it`,
          ).toBe(true);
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
          const first =
            bytes === undefined
              ? yield* Effect.exit(request(ask(commit, klass), known))
              : Exit.void;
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
        const refused = new AdmissionRefused({
          admission: "drawn",
          reason: drawn.pool.slice(0, 10),
        });
        const big = new TooBig({ bytes: 5000, limit: 100 });
        const onRefused = yield* run({ append: { type, error: refused } }, `${long}.q`);
        checks.push({
          label: `(q) AdmissionRefused on ${type}`,
          exit: onRefused.asked,
          top: "CiRefused",
          reason: refused,
        });
        const onBig = yield* run({ append: { type, error: big } }, `${long}.b`);
        checks.push({
          label: `(q) TooBig on ${type}`,
          exit: onBig.asked,
          top: "CiRefused",
          reason: big,
        });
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

      const bad = yield* run(
        { append: { type: "Requested", error: new BadEntry({ part: "body" }) } },
        `${long}.e`,
      );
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
          ...toEntry(
            Seated.make({ build: asBuildId(buildText(`${drawn.pool.slice(20, 40)}.stranger`)) }),
          ),
          broken: true,
        },
        {
          label: "a Requested of a class the settings do not list",
          ...toEntry(
            requestFact(`${drawn.pool.slice(40, 60)}.dropped`, commit, unlistedClass, raw.jobs),
          ),
          broken: true,
        },
        {
          // The body names the request the next ask makes, so a fold that took it would answer that ask from it.
          label: "a Requested kept under an id that is not its request id",
          id: `${drawn.pool.slice(100, 120)}.elsewhere`,
          entry: toEntry(requestFact(`${drawn.pool.slice(60, 80)}.after`, commit, klass, raw.jobs))
            .entry,
          broken: true,
        },
        {
          // A waiting build another writer asked for, then seated under an id that is not its seat's: a fold that took it would hold the build
          // running though no host was asked to start it.
          label: "a Seated kept under an id that is not its own",
          before: [
            toEntry(requestFact(`${drawn.pool.slice(80, 100)}.waiting`, commit, klass, raw.jobs)),
          ],
          id: `${drawn.pool.slice(100, 120)}.seat-elsewhere`,
          entry: toEntry(
            Seated.make({ build: asBuildId(buildText(`${drawn.pool.slice(80, 100)}.waiting`)) }),
          ).entry,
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
            yield* Watched.use((watched) =>
              Effect.orDie(watched.inner.append(STREAM, earlier.id, earlier.entry)),
            );
          }
          yield* Watched.use((watched) =>
            Effect.orDie(watched.inner.append(STREAM, toRequest(each.id), each.entry)),
          );

          return {
            first,
            asked: yield* Effect.exit(
              request(ask(commit, klass), `${drawn.pool.slice(60, 80)}.after`),
            ),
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
          expect(
            Exit.isSuccess(seen.asked),
            `${each.label}: is skipped, and a request is taken`,
          ).toBe(true);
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

      expect(note?.type, "(r) at the head: the entry CI does not know is on the stream").toBe(
        "Note",
      );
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

// C10. Plant: write Ended for any host build (h) red; die on a changes failure red; stop the fiber on a failed round red; drop the Running check, so
// Ended is written for any build on record (y) red.
it.effect.prop(
  "C10 the fiber: an ending of a build that is not running is not written; the same ending reported twice is kept once; an ending that could not be kept logs a warning and the fiber reads on; a changes failure logs one warning and leaves request and get working; an ending of a build CI holds as waiting, or a second ending with another report of an ended build, writes nothing, logs no warning, and leaves get answering as before",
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

        // Both ending appends fail, so the fiber logs one warning and reads on.
        const watched = yield* Watched;
        const lostAttempts = Effect.map(watched.log, (log) =>
          log.filter(
            (each) => each.kind === "append" && each.id === `ended:${buildText(id("lost"))}`,
          ),
        );
        yield* request(ask(commit, klass), id("lost"));
        yield* trouble({ append: { type: "Ended", error: Arr.getUnsafe(failures(), 1) } });
        yield* controls.end(asBuildId(buildText(id("lost"))), {});

        for (let tries = 0; tries < 100 && (yield* lostAttempts).length < 2; tries += 1) {
          yield* Effect.yieldNow;
        }

        const warnedLost = logs.lines.filter((line) => line.level === "Warn").length;
        const rejectedLost = (yield* lostAttempts).map((each) => each.outcome);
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
        const [fill, waits, first] = [
          buildText(id("fill")),
          buildText(id("waits")),
          buildText(id("e0")),
        ];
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

        return {
          verdicts,
          rejectedLost,
          warnedLost,
          warnedBefore,
          late,
          after,
          read,
          kept: yield* stored,
        };
      }).pipe(Effect.provide(world(values, [commit]).pipe(Layer.provide(logs.layer))));

      expect(seen.verdicts, "each ending is read, and decides the verdict").toEqual(
        all.map((each) => each.verdict),
      );

      const ended = seen.kept.flatMap((entry) => {
        const fact = Result.getOrUndefined(fromEntry(entry));

        return fact?._tag === "Ended" ? [fact.build] : [];
      });

      expect(
        ended.includes(stranger),
        "an ending of a build that is not running is not written",
      ).toBe(false);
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
      expect(seen.rejectedLost, "both live sends were rejected before restoring writes").toEqual([
        "StorageFailed",
        "StorageFailed",
      ]);
      expect(seen.warnedLost, "an ending that could not be kept logs one warning").toBe(1);
      expect(
        seen.warnedBefore,
        "and the fiber reads on: no other warning before the changes fail",
      ).toBe(1);
      expect(
        logs.lines.filter((line) => line.level === "Warn").length,
        "a changes failure logs one warning",
      ).toBe(2);
      expect(
        logs.lines.filter((line) => line.level === "Error" || line.level === "Fatal"),
        "and nothing worse",
      ).toEqual([]);
      expect(Exit.isSuccess(seen.after), "request still works").toBe(true);
      expect(tagSaid(seen.read), "and get too").toMatch(/^(Waiting|Running)$/u);
    }),
  RUNS,
);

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
      const subset = names.filter((name) => withCounting(raw, picked).includes(name));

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
              Layer.provideMerge(
                watchedLedger(values, STREAM, hostCalls),
                MemoryBuildHost.layer([held]),
              ),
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
                    Effect.andThen(
                      Effect.exit(Effect.provide(request(theirs, id), rival)),
                      inner.holds(commit),
                    ),
                }),
              ),
            );

            const ours = yield* Layer.build(
              CI.layer(values, REPOSITORY).pipe(
                Layer.provide(racing),
                Layer.provide(Layer.succeedContext(shared)),
              ),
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
