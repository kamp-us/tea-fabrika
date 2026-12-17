// F1, F2 and F9: what a fetch answers, that it changes nothing of this repository but its objects, and that a failure adds no commit. One group of the laws of fetch: Fetch.test-support.ts's `suite` runs it first.

import { it, expect } from "@effect/vitest";
import { Effect, Option, Result, Schema } from "effect";

import {
  fetchCarrier,
  reachedClasses,
  FETCH_CLASSES,
  eachAttempt,
  remoteForms,
  call,
  expectOutcome,
  readBack,
  refsOfFolders,
} from "./Fetch.carrier.test-support.ts";
import { recorder, type FetchSubject } from "./Fetch.subject.test-support.ts";
import { textureArb } from "./History.test-support.ts";
import * as Repository from "./Repository.ts";
import type { Laws } from "./SharedChecks.test-support.ts";

export const answers: Laws<FetchSubject> = (subject, run) => {
  // Plant: read the answer by text prefix (`startsWith(under)`), so `<under>-2` is answered, F1 red; fetch only `<under>/*`, so the exact ref is
  // missing, red; fetch only under `refs/heads/`, so the candidate ref is missing, red; fetch only the exact ref, so a folder is missing, red;
  // answer only the refs whose commit was new to this repository, red; copy the commits and not their trees or blobs in memory, so a file does not
  // read, red.
  it.effect.prop(
    "F1 the answer: for (a) to (d), (f), (h) and (j), the answer equals the model of the remote's refs at and below under, sorted by UTF-8 bytes, and each answered commit and every commit it reaches reads back equal to the remote's; the carrier reached every class",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);
        expect(reachedClasses(carrier), "the carrier reaches every class").toEqual(FETCH_CLASSES);
        const slot = yield* recorder(Option.none());
        let answers = 0;

        yield* eachAttempt(
          subject,
          carrier,
          (attempt) => attempt.outcome.kind === "refs",
          (seeded, scenario, attempt) =>
            Effect.forEach(
              remoteForms(seeded, attempt),
              (remote) =>
                Effect.gen(function* () {
                  const place = `${attempt.label} (${remote._tag})`;
                  const result = yield* Effect.result(
                    call(seeded, remote, attempt.under, slot.layer),
                  );
                  expectOutcome(place, result, attempt, seeded);
                  answers += 1;

                  if (attempt.outcome.kind === "refs") {
                    yield* readBack(seeded, scenario, attempt.outcome.refs, place);
                  }
                }),
              { concurrency: 1 },
            ),
        );

        expect(answers, "the law fetched").toBeGreaterThan(10);
      }),
    run,
  );

  // Plant: fetch with git's default mapping, into `refs/heads/*`, so the local branch moves, F2 red; run the transfer in the repository itself, so
  // the scratch refs land there, red; mark the remote's shallow commits in this store, so the store turns shallow, red.
  it.effect.prop(
    "F2 nothing of this repository changes but its objects: after every answer and every failure, the refs of refs/heads, refs/kalfa, refs/remotes, refs/tags and refs/fetched are as they were, and a repository that was not shallow still is not",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);
        const slot = yield* recorder(Option.none());
        let fetched = 0;

        yield* eachAttempt(
          subject,
          carrier,
          () => true,
          (seeded, _scenario, attempt) =>
            Effect.forEach(
              remoteForms(seeded, attempt),
              (remote) =>
                Effect.gen(function* () {
                  const place = `${attempt.label} (${remote._tag})`;
                  const wasShallow = yield* seeded.shallow;
                  const before = yield* refsOfFolders(seeded);
                  yield* Effect.result(call(seeded, remote, attempt.under, slot.layer));
                  fetched += 1;

                  expect(yield* refsOfFolders(seeded), `${place}: the refs`).toEqual(before);
                  expect(yield* seeded.shallow, `${place}: shallow`).toBe(wasShallow);
                }),
              { concurrency: 1 },
            ),
        );

        expect(fetched, "the law fetched").toBeGreaterThan(10);
      }),
    run,
  );

  // Plant: copy the remote's commits into the store before the cut check and the limit check, as the memory adapter once did, so a commit of a
  // fetch that failed `HistoryTooShort` or `TooMany` reads back, F9 red.
  it.effect.prop(
    "F9 a failure adds no commit: after every failure of a fetch, each commit of the remote that this repository did not hold before still reads NoSuchCommit",
    { texture: textureArb },
    ({ texture }) =>
      Effect.gen(function* () {
        const carrier = fetchCarrier(texture);
        const slot = yield* recorder(Option.none());
        let failures = 0;
        let checked = 0;
        const kinds = new Set<string>();

        yield* eachAttempt(
          subject,
          carrier,
          (attempt) => attempt.outcome.kind !== "refs",
          (seeded, _scenario, attempt) =>
            Effect.forEach(
              remoteForms(seeded, attempt),
              (remote) =>
                Effect.gen(function* () {
                  const place = `${attempt.label} (${remote._tag})`;

                  const missing = yield* Effect.filter(
                    seeded.remoteIds,
                    (id) =>
                      Effect.map(Effect.result(seeded.repository.readCommit(id)), Result.isFailure),
                    { concurrency: 1 },
                  );

                  const result = yield* Effect.result(
                    call(seeded, remote, attempt.under, slot.layer),
                  );
                  expect(Result.isFailure(result), `${place}: it fails`).toBe(true);
                  failures += 1;
                  kinds.add(attempt.outcome.kind);

                  for (const id of missing) {
                    const read = yield* Effect.result(seeded.repository.readCommit(id));
                    expect(Result.isFailure(read), `${place}: ${id} is still missing`).toBe(true);

                    if (Result.isFailure(read)) {
                      expect(
                        Schema.is(Repository.NoSuchCommit)(read.failure),
                        `${place}: ${id} is NoSuchCommit`,
                      ).toBe(true);
                    }

                    checked += 1;
                  }
                }),
              { concurrency: 1 },
            ),
        );

        expect(failures, "the law failed some fetches").toBeGreaterThan(5);
        expect(checked, "and looked at some commits").toBeGreaterThan(5);
        expect([...kinds].toSorted(), "the failures it reached").toEqual([
          "fetch-failed",
          "no-such-remote",
          "too-many",
          "too-short",
        ]);
      }),
    run,
  );
};
