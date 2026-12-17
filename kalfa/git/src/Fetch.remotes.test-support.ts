// F3, F4 and F5: a remote by name or by URL, and what each one answers. One group of the laws of fetch: Fetch.test-support.ts's `suite` runs it third.

import { it, expect } from "@effect/vitest";
import { Effect, Option, Result } from "effect";

import {
  fetchCarrier,
  call,
  remoteFor,
  expectOutcome,
  eachAttempt,
  remoteForms,
  modelRefs,
  readBack,
} from "./Fetch.carrier.test-support.ts";
import { recorder, remoteText, type FetchSubject } from "./Fetch.subject.test-support.ts";
import { textureArb, refsModel } from "./History.test-support.ts";
import type { Laws } from "./SharedChecks.test-support.ts";

export const remotes: Laws<FetchSubject> = (subject, run) => {
  // Plant: fetch a named remote by passing its name as the URL, so git reads `origin` as a path, F3 red; treat an unknown name as a URL, so it
  // fails FetchFailed, red; map FetchFailed to `[]`, red; look a URL up among the names first, so an unnamed URL fails, red.
  it.effect.prop(
    "F3 by name or by URL: the remote by its name and by each URL answer the same; a name with no remote fails NoSuchRemote naming the name; a URL that reaches nothing fails FetchFailed naming the URL; neither is []",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);
        const slot = yield* recorder(Option.none());
        const plain = carrier.attempts.filter((attempt) => attempt.scenario === "plain");
        const scenario = carrier.scenarios.plain;

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(scenario.remote, scenario.local, scenario.settings);

            for (const attempt of plain.filter((each) => each.via === "name")) {
              const byName = yield* Effect.result(
                call(seeded, seeded.named, attempt.under, slot.layer),
              );
              expect(Result.isSuccess(byName), `${attempt.under}: by name it answers`).toBe(true);

              for (const url of seeded.urls) {
                const byUrl = yield* Effect.result(call(seeded, url, attempt.under, slot.layer));
                expect(
                  byUrl,
                  `${attempt.under}: by ${remoteText(url)}, the same answer as by name`,
                ).toEqual(byName);
              }
            }

            for (const attempt of plain.filter(
              (each) => each.via === "unnamed" || each.via === "nowhere",
            )) {
              const result = yield* Effect.result(
                call(seeded, remoteFor(seeded, attempt, undefined), attempt.under, slot.layer),
              );

              expectOutcome(attempt.label, result, attempt, seeded);
            }
          }),
        );
      }),
    run,
  );

  // Plant: drop `--update-shallow`, and in memory leave out the refs that reach a cut, so the answer is `[]`, F4 red; check only the fetched
  // directory for a shallow local, so the transfer runs and fails FetchFailed, red; count with `>=`, so exactly the limit fails, red; answer
  // `[]` on HistoryTooShort, red.
  it.effect.prop(
    "F4 a fetch that cannot answer fails: a cut remote and a shallow local fail HistoryTooShort, the shallow local with no transfer and the repository as it was; one ref past limits.refs fails TooMany and exactly the limit answers; [] only where the remote holds no ref",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);
        const slot = yield* recorder(Option.none());
        const kinds = new Set<string>();

        yield* eachAttempt(
          subject,
          carrier,
          (attempt) => attempt.scenario !== "plain",
          (seeded, _scenario, attempt) =>
            Effect.forEach(
              remoteForms(seeded, attempt),
              (remote) =>
                Effect.gen(function* () {
                  const before = yield* seeded.fingerprint;
                  const result = yield* Effect.result(
                    call(seeded, remote, attempt.under, slot.layer),
                  );
                  expectOutcome(attempt.label, result, attempt, seeded);
                  kinds.add(`${attempt.scenario}:${attempt.outcome.kind}`);

                  if (attempt.scenario === "shallow") {
                    expect(yield* seeded.fingerprint, `${attempt.label}: no transfer ran`).toEqual(
                      before,
                    );
                  }
                }),
              { concurrency: 1 },
            ),
        );

        expect([...kinds].sort(), "the law reached every kind").toEqual(
          ["cut:refs", "cut:too-short", "exact:refs", "past:too-many", "shallow:too-short"].sort(),
        );
      }),
    run,
  );

  // Plant: keep each answer by URL and `under` in the layer, so the second fetch gives the old commit, F5 red.
  it.effect.prop(
    "F5 no answer is kept: after the remote's ref moves, the second fetch answers the moved commit, and the commit it now names reads back",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);
        const scenario = carrier.scenarios.plain;
        const slot = yield* recorder(Option.none());

        yield* Effect.scoped(
          Effect.gen(function* () {
            const seeded = yield* subject.seed(scenario.remote, scenario.local, scenario.settings);
            const under = carrier.move.ref;

            const first = yield* call(seeded, seeded.named, under, slot.layer);
            const before = refsModel(scenario.remote, under);
            expect(first, "the first answer").toEqual(modelRefs(seeded, before));

            yield* seeded.moveRemoteRef(under, carrier.move.to);

            const second = yield* call(seeded, seeded.named, under, slot.layer);
            const moved = [{ name: under, commit: carrier.move.to }];
            expect(second, "the second answer is the moved commit").toEqual(
              modelRefs(seeded, moved),
            );
            expect(second, "and not the first").not.toEqual(first);
            yield* readBack(seeded, scenario, moved, "after the move");
          }),
        );
      }),
    run,
  );
};
