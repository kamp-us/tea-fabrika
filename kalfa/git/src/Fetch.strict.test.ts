// F26: a strict fetch of the in-memory adapter. A store holds only parsed commits, trees and files, so there is no malformed object to refuse, and strict changes no answer.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";

import * as Credentials from "./Credentials.ts";
import {
  eachAttempt,
  expectOutcome,
  fetchCarrier,
  readBack,
  remoteForms,
} from "./Fetch.carrier.test-support.ts";
import { textureArb } from "./History.test-support.ts";
import { memoryFetchSubject, refNameFrom } from "./MemorySeed.test-support.ts";

// Plant (F26): fail `FetchFailed` in the memory adapter when `strict` is true; answer `[]` then.
it.effect.prop(
  "F26 in memory a strict fetch answers and fails as one that is not strict, in every case of the laws of fetch, and adds the same commits",
  { texture: textureArb },
  ({ texture }) =>
    Effect.gen(function* () {
      let answered = 0;

      yield* eachAttempt(
        memoryFetchSubject,
        fetchCarrier(texture),
        () => true,
        (seeded, scenario, attempt) =>
          Effect.forEach(
            remoteForms(seeded, attempt),
            (remote) =>
              Effect.gen(function* () {
                const place = `${attempt.label} (${remote._tag})`;
                const ask = (strict: boolean) =>
                  Effect.result(
                    seeded.repository
                      .fetch({ remote, under: refNameFrom(attempt.under), strict })
                      .pipe(Effect.provide(Credentials.none)),
                  );
                const strict = yield* ask(true);

                if (attempt.outcome.kind === "refs") {
                  expectOutcome(place, strict, attempt, seeded);
                  yield* readBack(seeded, scenario, attempt.outcome.refs, place);
                  answered += 1;
                }

                const held = yield* seeded.fingerprint;
                expect(yield* ask(false), `${place}: the same without strict`).toEqual(strict);
                expect(yield* seeded.fingerprint, `${place}: which adds nothing more`).toEqual(
                  held,
                );
              }),
            { concurrency: 1 },
          ),
      );

      expect(answered, "the law fetched").toBeGreaterThan(10);
    }),
  { arbitrary: { runs: 20, seed: 119120 }, timeout: 300_000 },
);
