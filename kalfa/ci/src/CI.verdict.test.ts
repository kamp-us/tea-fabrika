// V1, V2 and V3, the verdict laws of the CI service over the memory host and a memory ledger. Each draws its whole class. The world they run in and how a
// law waits for CI's fiber: `CI.world.test-support.ts`; CI's other laws: the other `CI.<group>.test.ts` files. They run in memory on every pull request.
import { expect, it } from "@effect/vitest";
import { Array as Arr, Effect, Equal, Exit, Option, Predicate, Stream } from "effect";

import { type Build } from "./Build.ts";
import { buildText, commitsFrom } from "./BuildHost.test-support.ts";
import {
  follow,
  settled,
  toAsk,
  failures,
  type Played,
  plays,
  repeatSettings,
  repeatTexture,
  uncountedAsks,
  unlisted,
} from "./CI.test-support.ts";
import * as CI from "./CI.ts";
import {
  RUNS,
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
  play,
  part,
  heldOf,
} from "./CI.world.test-support.ts";
import { startedValues } from "./Settings.test-support.ts";
import { historyTexture, toRequest } from "./Slots.test-support.ts";

// V1. Plant: answer the first answer of the watch, `Running`: (c) red; answer `Failed` for a canceled build: (ak) red.
it.effect.prop(
  "V1 verdict: for each played history, CI.verdict of a new request answers Passed or Failed exactly as get answers the build once it ends, and never before its ending is kept; of a build canceled on the host it fails BuildCanceled with that build and canceler person; asked again under the same id after the ending, it answers the same",
  { drawn: historyTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      for (const played of plays(drawn)) {
        const values = yield* startedValues(played.raw);
        const problems: Array<string> = [];

        yield* Effect.scoped(
          Effect.gen(function* () {
            const asked = new Map<
              string,
              { readonly ended: Effect.Effect<Option.Option<Exit.Exit<void, unknown>>> }
            >();
            const answers = new Map<string, Exit.Exit<Build, unknown>>();

            const asking = (each: Extract<Played["calls"][number]["play"], { kind: "request" }>) =>
              Effect.gen(function* () {
                const build = buildText(each.id);
                const reader = yield* follow(
                  Stream.fromEffect(
                    Effect.tap(Effect.exit(CI.verdict(toAsk(each), toRequest(each.id))), (exit) =>
                      Effect.sync(() => answers.set(build, exit)),
                    ),
                  ),
                );

                asked.set(build, reader);

                // The verdict asks first: once the build is on record, the play goes on.
                for (
                  let tries = 0;
                  tries < 100 && tagSaid(yield* Effect.exit(get(build))) === "NoSuchBuild";
                  tries += 1
                ) {
                  yield* Effect.yieldNow;
                }
              });

            const early = () =>
              Effect.gen(function* () {
                for (const [build] of asked) {
                  const now = tagSaid(yield* Effect.exit(get(build)));
                  const answered = answers.get(build);

                  if (answered !== undefined && (now === "Waiting" || now === "Running")) {
                    problems.push(
                      `${build}: the verdict answered ${said(answered)} while the build is ${now}`,
                    );
                  }
                }
              });

            for (const [index] of played.calls.entries()) {
              yield* play(part(played, index, index + 1), problems, asking);
              yield* settled(() => false, 5);
              yield* early();
            }

            const rows = Arr.getUnsafe(played.calls, played.calls.length - 1).after;
            const over = rows.filter((row) => row.state === "ended" || row.state === "canceled");
            yield* settled(() => over.every((row) => answers.has(row.build)));
            yield* settled(() => false, 10);

            for (const row of rows) {
              const exit = answers.get(row.build);
              const now = yield* Effect.exit(get(row.build));
              const each = played.calls.find(
                (call) => call.play.kind === "request" && buildText(call.play.id) === row.build,
              );

              if (row.state === "waiting" || row.state === "running") {
                if (exit !== undefined) {
                  problems.push(`${row.build}: a verdict of a ${row.state} build`);
                }
              } else if (row.state === "canceled") {
                const error = exit === undefined ? undefined : failure(exit);

                if (
                  !Predicate.isTagged(error, "BuildCanceled") ||
                  !Predicate.hasProperty(error, "build") ||
                  error.build !== row.build ||
                  !Predicate.hasProperty(error, "canceler") ||
                  error.canceler !== "person"
                ) {
                  problems.push(
                    `${row.build}: a canceled build's verdict is ${exit === undefined ? "none" : said(exit)}`,
                  );
                }
              } else if (
                exit === undefined ||
                !Exit.isSuccess(exit) ||
                !Exit.isSuccess(now) ||
                !Equal.equals(exit.value, now.value)
              ) {
                problems.push(
                  `${row.build}: the verdict is ${exit === undefined ? "none" : tagSaid(exit)}, get ${tagSaid(now)}`,
                );
              }

              if (
                row.state !== "waiting" &&
                row.state !== "running" &&
                each?.play.kind === "request"
              ) {
                const again = yield* Effect.exit(
                  CI.verdict(toAsk(each.play), toRequest(each.play.id)),
                );

                if (
                  exit === undefined ||
                  tagSaid(again) !== tagSaid(exit) ||
                  (Exit.isSuccess(again) &&
                    Exit.isSuccess(exit) &&
                    !Equal.equals(again.value, exit.value))
                ) {
                  problems.push(`${row.build}: asked again, the verdict is ${tagSaid(again)}`);
                }
              }
            }
          }),
        ).pipe(Effect.provide(world(values, heldOf(played))));

        expect(problems, played.name).toEqual([]);
      }
    }),
  { arbitrary: { runs: 30 }, timeout: 120_000 },
);

// V2. Plant: map `UnknownJob` to `CiUnavailable`: (l) red.
it.effect.prop(
  "V2 verdict passes refusals through: each refusal of request (a job not listed, a class not listed, a commit not held, CiRefused with IdReused, CiUnavailable for each Ledger failure) is verdict's failure, unchanged; a NoSuchBuild never comes out of it",
  { drawn: repeatTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const raw = repeatSettings(drawn);
      const values = yield* startedValues(raw);
      const [held, unheld] = commitsFrom(drawn.commits, 2);
      const strange = unlisted(raw, drawn);
      const [first, second] = raw.classes;

      if (
        held === undefined ||
        unheld === undefined ||
        first === undefined ||
        second === undefined
      ) {
        return expect.unreachable("two commits and two classes");
      }

      const id = (label: string) => `${drawn.pool.slice(0, 30)}.${label}`;

      const cases = [
        { label: "a job not listed", ask: ask(held, first, [strange.job]), trouble: {} },
        { label: "a class not listed", ask: ask(held, strange.class), trouble: {} },
        { label: "a commit not held", ask: ask(unheld, first), trouble: {} },
        {
          label: "a request id kept with another class",
          ask: ask(held, second),
          trouble: {},
          known: true,
        },
        ...failures().map((each) => ({
          label: `a read that fails with ${each._tag}`,
          ask: ask(held, first),
          trouble: { read: each },
        })),
      ];

      for (const each of cases) {
        const seen = yield* Effect.gen(function* () {
          const name = "known" in each ? id("known") : id(each.label.replaceAll(" ", "-"));

          if ("known" in each) {
            yield* request(ask(held, first), name);
          }

          yield* trouble(each.trouble);
          const asked = yield* Effect.exit(request(each.ask, name));
          const verdict = yield* Effect.exit(CI.verdict(each.ask, toRequest(name)));

          return { asked, verdict };
        }).pipe(Effect.provide(world(values, [held])));

        expect(Exit.isFailure(seen.asked), `${each.label}: request refuses it`).toBe(true);
        expect(said(seen.verdict), `${each.label}: verdict fails as request does`).toBe(
          said(seen.asked),
        );
        expect(failure(seen.verdict), `${each.label}: with an equal error`).toEqual(
          failure(seen.asked),
        );
        expect(said(seen.verdict), `${each.label}: never NoSuchBuild`).not.toBe("NoSuchBuild");
      }
    }),
  RUNS,
);

// V3. Plant: let such a request through (2156's D7): (af) red; check after the read, so a known id answers as one on record: (af) red.
it.effect.prop(
  "V3 nothing counts: a request, and a verdict, whose jobs hold none that counts fails NothingCounts with the asked names, writes nothing and calls no host, for a new request id and a known one; with one counting job among them it is asked as today",
  { drawn: repeatTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      const { raw, refused, taken } = uncountedAsks(drawn);
      const values = yield* startedValues(raw);
      const held = Arr.getUnsafe(commitsFrom(drawn.commits, 1), 0);
      const klass = Arr.getUnsafe(raw.classes, 0);
      const id = (label: string) =>
        `${drawn.pool.slice(0, 30)}.${label.replaceAll(" ", "-").replaceAll(",", "")}`;

      for (const each of refused) {
        for (const known of [false, true]) {
          const label = `${each.label}, ${known ? "a known" : "a new"} request id`;
          const name = id(each.label);

          const seen = yield* Effect.gen(function* () {
            if (known) {
              yield* request(ask(held, klass, taken.jobs), name);
            }

            const before = { kept: yield* stored, asked: yield* calls };
            const asked = yield* Effect.exit(request(ask(held, klass, each.jobs), name));

            // A verdict let through would wait for an ending that never comes: it is read on its own fiber.
            const reader = yield* follow(
              Stream.fromEffect(
                Effect.exit(CI.verdict(ask(held, klass, each.jobs), toRequest(name))),
              ),
            );

            yield* settled(() => reader.items.length > 0);
            const verdict = reader.items[0] ?? Exit.succeed("still waiting");

            return { before, asked, verdict, kept: yield* stored, calls: yield* calls };
          }).pipe(Effect.scoped, Effect.provide(world(values, [held])));

          for (const [call, exit] of [
            ["request", seen.asked],
            ["verdict", seen.verdict],
          ] as const) {
            const error = failure(exit);

            expect(said(exit), `${label}: ${call} fails`).toBe("NothingCounts");
            expect(
              Predicate.hasProperty(error, "jobs") ? error.jobs : undefined,
              `${label}: ${call} names the jobs asked`,
            ).toEqual(each.jobs);
          }

          expect(seen.kept, `${label}: writes nothing`).toEqual(seen.before.kept);
          expect(seen.calls, `${label}: calls no host`).toEqual(seen.before.asked);
        }
      }

      const answered = yield* Effect.exit(request(ask(held, klass, taken.jobs), id("taken"))).pipe(
        Effect.provide(world(values, [held])),
      );

      expect(
        Exit.isSuccess(answered) ? answered.value : said(answered),
        `${taken.label}: asked as today`,
      ).toBe(buildText(id("taken")));
    }),
  RUNS,
);
