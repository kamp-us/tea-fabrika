// C1, C2, C3 and C8, the ask laws of the CI service over the memory host and a memory ledger: request and get, one id one build, refused asks, one
// repository per layer. Each draws its whole class. The world they run in and how a law waits for CI's fiber: `CI.world.test-support.ts`; CI's other laws:
// the other `CI.<group>.test.ts` files. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Ledger } from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import { Array as Arr, Context, Effect, Exit, Layer, Option, Predicate, Result } from "effect";

import { buildText, toCommit, commitsFrom } from "./BuildHost.test-support.ts";
import {
  entriesIn,
  placeTexture,
  playMissed,
  plays,
  repeatSettings,
  repeatTexture,
  toRepository,
  resolved,
  streamFor,
  unlisted,
  withCounting,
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
  ask,
  failure,
  said,
  tagSaid,
  play,
} from "./CI.world.test-support.ts";
import { HostError } from "./Errors.ts";
import { fromEntry } from "./Fact.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { settingsFrom, startedValues } from "./Settings.test-support.ts";
import { historyTexture } from "./Slots.test-support.ts";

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
        const held = played.calls.flatMap((call) =>
          call.play.kind === "request" ? [toCommit(call.play.commit)] : [],
        );
        const problems: Array<string> = [];

        const { kept, asked } = yield* Effect.gen(function* () {
          yield* play(played, problems);

          return { kept: yield* stored, asked: yield* calls };
        }).pipe(Effect.provide(world(values, held)));

        expect(
          problems,
          `${played.name}: CI answers each build as the model does after each call`,
        ).toEqual([]);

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
            expect(jobs, `${played.name}: the start of ${id} runs the jobs it keeps`).toEqual(
              names,
            );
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
      const [held, other, unheld] = [0, 1, 2].map((index) =>
        Arr.getUnsafe(commitsFrom(drawn.commits, 3), index),
      );
      const names = raw.jobs.map((job) => job.name);
      const [first, second] = [Arr.getUnsafe(raw.classes, 0), Arr.getUnsafe(raw.classes, 1)];
      const mask = Arr.getUnsafe(drawn.rolls, 0);
      const picked = names.filter((_, index) => ((mask >> index) & 1) === 1);
      // A subset with a job that counts among them, and a changed list that still holds one.
      const subset = names.filter((name) => withCounting(raw, picked).includes(name));
      const counting = Arr.getUnsafe(withCounting(raw, []), 0);
      const changedJobs = subset.length === names.length ? [counting] : names;
      const one = `${drawn.pool.slice(0, 30)}.one`;
      const two = `${drawn.pool.slice(30, 60)}.two`;

      if (held === undefined || other === undefined || unheld === undefined) {
        return yield* Effect.die(new Error("three commits"));
      }

      const seen = yield* Effect.gen(function* () {
        const firstAnswers = [
          yield* Effect.exit(request(ask(held, first), one)),
          // (j): jobs named in another order and with a repeat.
          yield* Effect.exit(
            request(ask(held, first, [...subset.toReversed(), Arr.getUnsafe(subset, 0)]), two),
          ),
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
          yield* Effect.exit(request(ask(held, first, [counting]), one)),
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

      expect(seen.firstAnswers.map(Exit.isSuccess), "the first asks are taken").toEqual([
        true,
        true,
      ]);
      expect(
        seen.equal.map((exit) => (Exit.isSuccess(exit) ? exit.value : said(exit))),
        "a repeat of an equal ask answers the same build",
      ).toEqual([buildText(one), buildText(one), buildText(two), buildText(two)]);
      expect(
        seen.changed.map(said),
        "a repeat that changes the commit, the class or the jobs is IdReused",
      ).toEqual(seen.changed.map(() => "CiRefused IdReused"));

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
        jobs: raw.jobs.map((job, index) =>
          index === flip ? { ...job, counts: !job.counts } : job,
        ),
      });

      const repeat = yield* Effect.scoped(
        Effect.gen(function* () {
          const shared = yield* Layer.build(
            Layer.provideMerge(
              watchedLedger(values, STREAM, hostCalls),
              MemoryBuildHost.layer([held]),
            ),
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

          return {
            taken,
            asked,
            written: (yield* Effect.provide(stored, shared)).length - entries,
          };
        }),
      );

      expect(Exit.isSuccess(repeat.taken), "(z): the first ask is taken").toBe(true);
      expect(
        said(repeat.asked),
        "(z): a repeat whose settings flip an asked job's counts is IdReused",
      ).toBe("CiRefused IdReused");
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
        {
          label: "(m) a commit not held, new id",
          run: request(ask(unheld, klass), fresh("unheld")),
        },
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
        {
          label: "(m) a commit not held, new id",
          said: "NoSuchCommit",
          written: 0,
          holds: [unheld],
        },
        {
          label: "(m) a commit not held, known id",
          said: "CiRefused IdReused",
          written: 0,
          holds: [],
        },
        {
          label: "(m) holds failing, new id",
          said: "CiUnavailable HostError",
          written: 0,
          holds: [held],
        },
        {
          label: "(m) holds failing, known id",
          said: `answered ${buildText(known)}`,
          written: 0,
          holds: [],
        },
      ]);

      const named = seen.results.map((each) => failure(each.exit));
      expect(
        Predicate.hasProperty(named[0], "job") ? named[0].job : undefined,
        "UnknownJob names the job",
      ).toBe(wrong.job);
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

// C8. Plant: write every repository to one stream `ci` (x) red; count the slots of every repository together (x) red.
it.effect.prop(
  "C8 one repository per layer: two layers for two repositories over one ledger, each with its own host, under the same request id and under different ones, each seat their own build into their one slot, each host is asked to start only its own repository's commit, and neither layer sees the other's",
  { drawn: placeTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = { ...settingsFrom(drawn.settings), slots: 1 };
      const values = yield* startedValues(raw);
      const [nameA, nameB] = drawn.names.map((name, index) => `${index}${name}`);
      const repositories = [
        toRepository(`${drawn.owner}/${nameA}`),
        toRepository(`${drawn.owner}/${nameB}`),
      ] as const;
      const commits = commitsFrom(drawn.commits, 2);
      const [commitA, commitB] = [Arr.getUnsafe(commits, 0), Arr.getUnsafe(commits, 1)];
      const klass = Arr.getUnsafe(raw.classes, 0);
      const second = `${drawn.ids.slice(40, 60)}.a2`;

      // (x): the same request id in both repositories, and a different one in each.
      for (const [label, ids] of [
        [
          "the same request id",
          [`${drawn.ids.slice(0, 20)}.same`, `${drawn.ids.slice(0, 20)}.same`],
        ],
        ["different request ids", [`${drawn.ids.slice(0, 20)}.a`, `${drawn.ids.slice(20, 40)}.b`]],
      ] as const) {
        const seen = yield* Effect.scoped(
          Effect.gen(function* () {
            const ledger = yield* Layer.build(MemoryLedger.layer());
            const hostA = yield* Layer.build(MemoryBuildHost.layer([commitA]));
            const hostB = yield* Layer.build(MemoryBuildHost.layer([commitB]));

            const a = yield* Layer.build(
              CI.layer(values, repositories[0]).pipe(
                Layer.provide(Layer.succeedContext(Context.merge(ledger, hostA))),
              ),
            );

            const b = yield* Layer.build(
              CI.layer(values, repositories[1]).pipe(
                Layer.provide(Layer.succeedContext(Context.merge(ledger, hostB))),
              ),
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
                      Effect.map(
                        entriesIn(each, streamFor(repository)),
                        (entries) => entries.length,
                      ),
                    ),
                  { concurrency: 1 },
                ),
                ledger,
              ),
            };
          }),
        );

        expect(
          seen.asked.map(Exit.isSuccess),
          `${label}: each layer takes its own request`,
        ).toEqual([true, true]);
        expect(seen.own, `${label}: each seats its own build into its one slot`).toEqual([
          "Running",
          "Running",
        ]);
        expect(seen.other, `${label}: and neither sees the other's`).toEqual([
          "NoSuchBuild",
          "NoSuchBuild",
        ]);
        expect(
          seen.next,
          `${label}: a second build of one repository waits for that repository's slot`,
        ).toEqual(["answered", "Waiting"]);
        expect(
          // CI's fiber also reads each host's changes; this law is about what each host is asked to hold and start.
          seen.hosts.map((asked) =>
            asked
              .filter((each) => each.call !== "changes")
              .map((each) => `${each.call} ${each.about}`),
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
