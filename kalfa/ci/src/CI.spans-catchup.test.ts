// S3, the span law of the CI service's catch-up over the memory host and a memory ledger: each pass makes one span that says what it did. It draws its whole
// class through the scenes of `CI.catchup.test-support.ts`; S1 and S2: `CI.spans.test.ts`. It runs in memory on every pull request, on the test's own clock.
import { expect, it } from "@effect/vitest";
import { Array as Arr, DateTime, Effect, Option, Predicate, type Tracer } from "effect";

import { commitsFrom } from "./BuildHost.test-support.ts";
import {
  catchUpTexture,
  downRun,
  downScenes,
  failRun,
  failScenes,
  healRun,
  healScenes,
} from "./CI.catchup.test-support.ts";
import { isScalar, SPAN_KEYS } from "./CI.spans.test-support.ts";
import { ciAttributes, failedTag, watching } from "./CI.test-support.ts";
import { RUNS, withMicrotasks } from "./CI.world.test-support.ts";
import { type RawSettings, startedValues } from "./Settings.test-support.ts";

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
const catchUpWants = (
  facts: number,
  started: number,
  listed: number,
  since: Option.Option<DateTime.Utc>,
) => ({
  facts,
  started,
  listed,
  since: Option.getOrUndefined(Option.map(since, DateTime.formatIso)),
  error: undefined,
});

/** Settings whose job names no id, commit or class can hold by chance, so a job name or a report in an attribute is seen. */
const distinct = <S extends { readonly raw: RawSettings }>(scene: S, tag: string): S => ({
  ...scene,
  raw: {
    ...scene.raw,
    jobs: scene.raw.jobs.map((job, index) => ({ ...job, name: `qzjob${index}x${tag}` })),
  },
});

// S3. Plant: (1) name it `ci.catch_up`: red. (2) count every listed change as a fact: (aw) red. (3) leave `kalfa.ci.facts` off a pass that wrote none:
// red. (4) leave `error.type` off a failed pass: (bd) red. (5) put the report on the span: red.
it.effect.prop(
  "S3 the catch-up's span: each pass makes one ci.catchUp span with exactly kalfa.ci.facts, kalfa.ci.started, kalfa.ci.listed, and kalfa.ci.since when something ran, each the count or time the law expects; a failed pass has error.type; a heal's ci.start is its child; no body, report or job list in any attribute",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        const commit = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
        const tag = drawn.commits.slice(0, 6);
        const problems: Array<string> = [];

        const check = (
          label: string,
          spans: ReadonlyArray<Tracer.Span>,
          jobs: ReadonlyArray<string>,
        ) => {
          for (const span of spans.filter((each) => each.name === "ci.catchUp")) {
            const keys = Object.keys(ciAttributes(span)).filter((key) => key !== "error.type");
            const shape = SPAN_KEYS["ci.catchUp"] ?? { always: [], may: [] };
            const failed = failedTag(span);
            const missing =
              failed === undefined ? shape.always.filter((key) => !keys.includes(key)) : [];
            const extra = keys.filter(
              (key) => !shape.always.includes(key) && !shape.may.includes(key),
            );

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

        const catchUps = (spans: ReadonlyArray<Tracer.Span>) =>
          spans.filter((span) => span.name === "ci.catchUp");
        const scenes = downScenes(drawn);

        // A down-time scene of each fate, extras among them, and one where nothing runs: the old layer's pass and the new one's.
        for (const each of scenes.filter(
          (scene, index) =>
            index === 0 || scene.extras || scene.endAll || scene.label.startsWith("(av)"),
        )) {
          const scene = distinct(each, tag);
          const values = yield* startedValues(scene.raw);
          const watch = yield* watching;
          const seen = yield* downRun(scene, values, commit, drawn.pool).pipe(
            Effect.withTracer(watch.tracer),
          );
          const kept = [...seen.fates.values()].filter(
            (fate) => fate === "end" || fate === "cancel",
          ).length;
          const spans = catchUps(watch.spans);

          check(
            scene.label,
            watch.spans,
            scene.raw.jobs.map((job) => job.name),
          );

          if (
            JSON.stringify(spans.map(catchUpSaid)) !==
            JSON.stringify([
              catchUpWants(0, 0, 0, Option.none()),
              catchUpWants(kept, 0, seen.listed, seen.since),
            ])
          ) {
            problems.push(
              `${scene.label}: the passes say ${JSON.stringify(spans.map(catchUpSaid))}`,
            );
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
            JSON.stringify(catchUpSaid(last)) !==
              JSON.stringify(catchUpWants(1, scene.failed, seen.listed, seen.since))
          ) {
            problems.push(
              `${scene.label}: the new layer's pass says ${JSON.stringify(last && catchUpSaid(last))}`,
            );
          }

          for (const build of seen.missing) {
            const starts = watch.spans.filter(
              (span) =>
                span.name === "ci.start" && ciAttributes(span)["cicd.pipeline.run.id"] === build,
            );

            if (
              !starts.some((span) => Option.getOrUndefined(span.parent)?.spanId === last?.spanId)
            ) {
              problems.push(
                `${scene.label}: the heal's start of ${build} is not a child of the pass`,
              );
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

          if (
            failed.length === 0 ||
            failed.some((span) => catchUpSaid(span).error !== "CiUnavailable")
          ) {
            problems.push(
              `${scene.label}: the failed passes say ${JSON.stringify(failed.map(catchUpSaid))}`,
            );
          }

          if (
            spans.at(-1) === undefined ||
            catchUpSaid(Arr.getUnsafe(spans, spans.length - 1)).facts !== 1
          ) {
            problems.push(
              `${scene.label}: the pass after list answered again does not say its one fact`,
            );
          }
        }

        expect(problems.join("\n")).toBe("");
      }),
    ),
  RUNS,
);
