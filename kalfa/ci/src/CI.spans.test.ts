// S1, S2 and S3, the span laws of the CI service over the memory host and a memory ledger. Each draws its whole class. The world they run in and how a law
// waits for CI's fiber: `CI.world.test-support.ts`; CI's other laws: the other `CI.<group>.test.ts` files. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Cause, DateTime, Effect, Exit, Option, Predicate, Schema, Stream, type Tracer } from "effect";
import { type Build } from "./Build.ts";
import { asBuildId, buildText, toCommit, commitsFrom } from "./BuildHost.test-support.ts";
import { BuildHost, HostRunning } from "./BuildHost.ts";
import {
  catchUpTexture,
  downRun,
  downScenes,
  failRun,
  failScenes,
  healRun,
  healScenes,
} from "./CI.catchup.test-support.ts";
import { follow, settled, ciAttributes, failedTag, failures, watching } from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import { RUNS, world, request, get, trouble, ask, watchOf, endingsOf } from "./CI.world.test-support.ts";
import * as MemoryBuildHost from "./MemoryBuildHost.ts";
import { Read } from "./Read.ts";
import { type RawSettings, settingsFrom, startedValues } from "./Settings.test-support.ts";
import { asks, askTexture, toRequest } from "./Slots.test-support.ts";
import type { Slots } from "./Slots.ts";

/** An attribute value that is one text or one finite number: no list and no body. A span number is a count or a time, so NaN or Infinity there is a bug too. */
const isScalar = Schema.is(Schema.Union([Schema.String, Schema.Finite]));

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
  "ci.catchUp": { always: ["kalfa.ci.facts", "kalfa.ci.started", "kalfa.ci.listed"], may: ["kalfa.ci.since"] },
};

/** The tag of a span's typed error, or none: an interrupted stream's span has none. */
const errorOf = (span: Tracer.Span): string | undefined =>
  Predicate.isTagged(span.status, "Ended") && Exit.isFailure(span.status.exit)
    ? Option.match(Cause.findErrorOption(span.status.exit.cause), {
        onNone: () => undefined,
        onSome: (error) => (Predicate.hasProperty(error, "_tag") ? String(error._tag) : "unknown"),
      })
    : undefined;

/** The keys the new spans hold: always, and when they apply. */
const STREAM_SPAN_KEYS: Readonly<
  Record<string, { readonly always: ReadonlyArray<string>; readonly may: ReadonlyArray<string> }>
> = {
  "ci.verdict": {
    always: ["vcs.ref.head.revision", "kalfa.ci.request", "kalfa.ci.class"],
    may: ["cicd.pipeline.run.id", "cicd.pipeline.result"],
  },
  "ci.watch": { always: ["kalfa.ci.read"], may: ["cicd.pipeline.run.id"] },
  "ci.endings": { always: [], may: ["kalfa.ci.after"] },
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

// S2. Plant: name the span `ci.wait`: red; put the job list on `ci.verdict`: (i) red; leave `error.type` off a failed watch: (ah) red; leave
// `error.type` off failed endings: (ah) red.
it.effect.prop(
  "S2 spans: ci.verdict, ci.watch and ci.endings each have exactly the attribute keys of the Spans table, error.type on a failure, and no body, job list or setting value; a verdict says its result; ci.get of a canceled build has cicd.pipeline.result cancellation; ci.verdict is the parent of its ci.request and its ci.watch; a failed watch and failed endings each say error.type",
  { drawn: askTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const base = settingsFrom(drawn.settings);
      const raw = {
        ...base,
        slots: 16,
        jobs: base.jobs.map((job, index) => ({ ...job, name: `qzjob${index}x${drawn.commit.slice(0, 6)}` })),
      };
      const values = yield* startedValues(raw);
      const commit = toCommit(drawn.commit);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const ids = asks(drawn).map((each) => each.id);
      const watch = yield* watching;
      const failing = Arr.getUnsafe(failures(), Arr.getUnsafe(drawn.bits, 0) ? 0 : 1);

      yield* Effect.scoped(
        Effect.gen(function* () {
          const controls = yield* MemoryBuildHost.MemoryBuildHost;
          const host = yield* BuildHost;
          const at = yield* DateTime.now;

          // A verdict of each id: the first is canceled, the rest end with a report.
          for (const [index, each] of ids.entries()) {
            // Every other ask names its jobs, so a job list on a span would be seen.
            const named = index % 2 === 1 ? raw.jobs.map((job) => job.name) : undefined;
            const reader = yield* follow(
              Stream.fromEffect(Effect.exit(CI.verdict(ask(commit, klass, named), toRequest(each)))),
            );
            yield* settled(() => false, 5);
            yield* index === 0
              ? host.cancel(new HostRunning({ build: asBuildId(buildText(each)), at }))
              : controls.end(
                  asBuildId(buildText(each)),
                  Object.fromEntries(
                    raw.jobs.map((job) => [job.name, drawn.bits[index % 8] === true ? "passed" : "failed"]),
                  ),
                );
            yield* settled(() => reader.items.length > 0);
          }

          yield* Effect.exit(CI.verdict(ask(commit, "zq-not-listed"), toRequest("s2.class")));
          yield* Effect.exit(get(buildText(Arr.getUnsafe(ids, 0))));

          for (const read of [Read.build(asBuildId(buildText(Arr.getUnsafe(ids, 1)))), Read.slots] as const) {
            const reader = yield* follow(watchOf<Build | Slots, unknown>(read));
            yield* settled(() => reader.items.length > 0);
            yield* reader.stop;
          }

          for (const after of [0, 1]) {
            const reader = yield* follow(endingsOf(after));
            yield* settled(() => reader.items.length > 0);
            yield* reader.stop;
          }

          yield* trouble({ wait: failing });
          const broken = yield* follow(watchOf(Read.slots));
          yield* settled(() => false, 20);
          yield* broken.stop;

          // The endings under the same failing wait.
          const brokenEndings = yield* follow(endingsOf(0));
          yield* settled(() => false, 20);
          yield* brokenEndings.stop;
          yield* trouble({});
        }),
      ).pipe(Effect.provide(world(values, [commit])), Effect.withTracer(watch.tracer));

      const ours = watch.spans.filter((span) => span.name in STREAM_SPAN_KEYS);
      const problems: Array<string> = [];
      const jobs = raw.jobs.map((job) => job.name);

      for (const span of ours) {
        const attributes = ciAttributes(span);
        const keys = Object.keys(attributes).filter((key) => key !== "error.type");
        const shape = STREAM_SPAN_KEYS[span.name];
        const tag = errorOf(span);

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
            `${span.name}: error.type ${String(attributes["error.type"])} for a span that failed with ${String(tag)}`,
          );
        }

        for (const [key, value] of span.attributes) {
          const text = Predicate.isString(value) ? value : (JSON.stringify(value) ?? "");

          if (jobs.some((job) => text.includes(job)) || !isScalar(value)) {
            problems.push(`${span.name}: ${key} holds a job list or a body`);
          }
        }

        if (
          span.name === "ci.watch" &&
          (attributes["kalfa.ci.read"] === "build") !== keys.includes("cicd.pipeline.run.id")
        ) {
          problems.push("ci.watch: a read of a build, and only it, names the build");
        }
      }

      const verdicts = ours.filter((span) => span.name === "ci.verdict");
      const results = verdicts.map((span) => [errorOf(span) ?? "answered", ciAttributes(span)["cicd.pipeline.result"]]);
      const canceledGet = watch.spans.filter(
        (span) => span.name === "ci.get" && ciAttributes(span)["cicd.pipeline.result"] === "cancellation",
      );

      const childrenOf = (parent: Tracer.Span, name: string) =>
        watch.spans.filter((span) => span.name === name && Option.getOrUndefined(span.parent)?.spanId === parent.spanId)
          .length;

      expect(problems, "every span holds exactly its attributes").toEqual([]);
      expect(results.at(0), "a canceled verdict fails BuildCanceled and says cancellation").toEqual([
        "BuildCanceled",
        "cancellation",
      ]);
      expect(
        results
          .slice(1, ids.length)
          .every(([error, result]) => error === "answered" && (result === "success" || result === "failure")),
        "an answered verdict says success or failure",
      ).toBe(true);
      expect(results.at(-1)?.[0], "a refused verdict says its error").toBe("UnknownClass");
      expect(canceledGet.length, "ci.get of a canceled build says cancellation").toBeGreaterThan(0);
      expect(
        verdicts.slice(0, ids.length).map((span) => [childrenOf(span, "ci.request"), childrenOf(span, "ci.watch")]),
        "each verdict is the parent of its request and its watch",
      ).toEqual(ids.map(() => [1, 1]));
      expect(
        ours.filter((span) => span.name === "ci.endings").map((span) => ciAttributes(span)["kalfa.ci.after"]),
        "ci.endings says the number it resumes after, and nothing for none",
      ).toEqual([undefined, 1, undefined]);
      expect(
        ours.some((span) => span.name === "ci.watch" && errorOf(span) === "CiUnavailable"),
        "the run reaches a failed watch",
      ).toBe(true);
      expect(
        ours
          .filter((span) => span.name === "ci.endings" && errorOf(span) !== undefined)
          .map((span) => [errorOf(span), ciAttributes(span)["error.type"]]),
        "the run reaches failed endings, which say error.type",
      ).toEqual([["CiUnavailable", "CiUnavailable"]]);
    }),
  RUNS,
);

/** What one catch-up span says: its counts and its time, or the error it failed with. */
const catchUpSaid = (span: Tracer.Span) => {
  const attributes = ciAttributes(span);

  return {
    facts: attributes["kalfa.ci.facts"],
    started: attributes["kalfa.ci.started"],
    listed: attributes["kalfa.ci.listed"],
    since: attributes["kalfa.ci.since"],
    error: attributes["error.type"],
  };
};

/** What a catch-up span must say when it wrote `facts` facts, started `started` builds and listed `listed`, from `since` when something ran. */
const catchUpWants = (facts: number, started: number, listed: number, since: Option.Option<DateTime.Utc>) => ({
  facts,
  started,
  listed,
  since: Option.getOrUndefined(Option.map(since, DateTime.formatIso)),
  error: undefined,
});

/** Settings whose job names no id, commit or class can hold by chance, so a job name or a report in an attribute is seen. */
const distinct = <S extends { readonly raw: RawSettings }>(scene: S, tag: string): S => ({
  ...scene,
  raw: { ...scene.raw, jobs: scene.raw.jobs.map((job, index) => ({ ...job, name: `qzjob${index}x${tag}` })) },
});

// S3. Plant: (1) name it `ci.catch_up`: red. (2) count every listed change as a fact: (aw) red. (3) leave `kalfa.ci.facts` off a pass that wrote none:
// red. (4) leave `error.type` off a failed pass: (bd) red. (5) put the report on the span: red.
it.effect.prop(
  "S3 the catch-up's span: each pass makes one ci.catchUp span with exactly kalfa.ci.facts, kalfa.ci.started, kalfa.ci.listed, and kalfa.ci.since when something ran, each the count or time the law expects; a failed pass has error.type; a heal's ci.start is its child; no body, report or job list in any attribute",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const tag = drawn.commits.slice(0, 6);
      const problems: Array<string> = [];

      const check = (label: string, spans: ReadonlyArray<Tracer.Span>, jobs: ReadonlyArray<string>) => {
        for (const span of spans.filter((each) => each.name === "ci.catchUp")) {
          const keys = Object.keys(ciAttributes(span)).filter((key) => key !== "error.type");
          const shape = SPAN_KEYS["ci.catchUp"] ?? { always: [], may: [] };
          const failed = failedTag(span);
          const missing = failed === undefined ? shape.always.filter((key) => !keys.includes(key)) : [];
          const extra = keys.filter((key) => !shape.always.includes(key) && !shape.may.includes(key));

          if (missing.length > 0 || extra.length > 0) {
            problems.push(`${label}: missing ${missing.join(",")}, extra ${extra.join(",")}`);
          }

          if (ciAttributes(span)["error.type"] !== failed) {
            problems.push(
              `${label}: error.type ${String(ciAttributes(span)["error.type"])} on a span that ended ${String(failed)}`,
            );
          }

          for (const [key, value] of span.attributes) {
            const text = Predicate.isString(value) ? value : (JSON.stringify(value) ?? "");

            if (jobs.some((job) => text.includes(job)) || !isScalar(value)) {
              problems.push(`${label}: ${key} holds a job list or a body`);
            }
          }
        }
      };

      const catchUps = (spans: ReadonlyArray<Tracer.Span>) => spans.filter((span) => span.name === "ci.catchUp");
      const scenes = downScenes(drawn);

      // A down-time scene of each fate, extras among them, and one where nothing runs: the old layer's pass and the new one's.
      for (const each of scenes.filter(
        (scene, index) => index === 0 || scene.extras || scene.endAll || scene.label.startsWith("(av)"),
      )) {
        const scene = distinct(each, tag);
        const values = yield* startedValues(scene.raw);
        const watch = yield* watching;
        const seen = yield* downRun(scene, values, commit, drawn.pool).pipe(Effect.withTracer(watch.tracer));
        const kept = [...seen.fates.values()].filter((fate) => fate === "end" || fate === "cancel").length;
        const spans = catchUps(watch.spans);

        check(
          scene.label,
          watch.spans,
          scene.raw.jobs.map((job) => job.name),
        );

        if (
          JSON.stringify(spans.map(catchUpSaid)) !==
          JSON.stringify([catchUpWants(0, 0, 0, Option.none()), catchUpWants(kept, 0, seen.listed, seen.since)])
        ) {
          problems.push(`${scene.label}: the passes say ${JSON.stringify(spans.map(catchUpSaid))}`);
        }
      }

      // (bb): the heal's starts are children of the new layer's pass.
      for (const each of healScenes(drawn)) {
        const scene = distinct(each, tag);
        const values = yield* startedValues(scene.raw);
        const watch = yield* watching;
        const seen = yield* healRun(scene, values, commit).pipe(Effect.withTracer(watch.tracer));
        const last = catchUps(watch.spans).at(-1);

        check(
          scene.label,
          watch.spans,
          scene.raw.jobs.map((job) => job.name),
        );

        if (
          last === undefined ||
          JSON.stringify(catchUpSaid(last)) !== JSON.stringify(catchUpWants(1, scene.failed, seen.listed, seen.since))
        ) {
          problems.push(`${scene.label}: the new layer's pass says ${JSON.stringify(last && catchUpSaid(last))}`);
        }

        for (const build of seen.missing) {
          const starts = watch.spans.filter(
            (span) => span.name === "ci.start" && ciAttributes(span)["cicd.pipeline.run.id"] === build,
          );

          if (!starts.some((span) => Option.getOrUndefined(span.parent)?.spanId === last?.spanId)) {
            problems.push(`${scene.label}: the heal's start of ${build} is not a child of the pass`);
          }
        }
      }

      // (bd): each pass that failed at list says error.type; every pass made one span.
      for (const each of failScenes(drawn).filter((scene) => scene.failing === "list")) {
        const scene = distinct(each, tag);
        const values = yield* startedValues(scene.raw);
        const watch = yield* watching;
        const seen = yield* failRun(scene, values, commit).pipe(Effect.withTracer(watch.tracer));
        const spans = catchUps(watch.spans);
        const failed = spans.filter((span) => failedTag(span) !== undefined);

        check(
          scene.label,
          watch.spans,
          scene.raw.jobs.map((job) => job.name),
        );

        if (spans.length !== seen.changes) {
          problems.push(`${scene.label}: ${spans.length} spans for ${seen.changes} passes`);
        }

        if (failed.length === 0 || failed.some((span) => catchUpSaid(span).error !== "CiUnavailable")) {
          problems.push(`${scene.label}: the failed passes say ${JSON.stringify(failed.map(catchUpSaid))}`);
        }

        if (spans.at(-1) === undefined || catchUpSaid(Arr.getUnsafe(spans, spans.length - 1)).facts !== 1) {
          problems.push(`${scene.label}: the pass after list answered again does not say its one fact`);
        }
      }

      expect(problems.join("\n")).toBe("");
    }),
  RUNS,
);
