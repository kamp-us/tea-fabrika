import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, Redacted, Result, Schema } from "effect";
import { failureWord, SEED, traced } from "./CodeHost.test-support.ts";
import { CodeHost, type HostSettingsWriter } from "./CodeHost.ts";
import type { SuiteOptions } from "./CodeHostTest.ts";
import { HostRefused, SettingRefused } from "./Errors.ts";
import { hostSettingsDraw, hostSettingsPutWorld, type HostSettingsPutSeed } from "./HostSettings.test-support.ts";
import { putHostSettings, type Patch } from "./HostSettings.ts";
import { checkSettingsSpan } from "./HostSettingsTest.ts";
import { Read } from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

/** A fresh synthetic host with seeded settings, the settings writer and a definite refusal fixture. */
export interface PutHostSettingsSubject<R> {
  readonly host: (seed: HostSettingsPutSeed) => Layer.Layer<CodeHost | HostSettingsWriter | R>;
  readonly refuse: (error: Option.Option<HostRefused>) => Effect.Effect<void, never, R>;
}

export const PUT_HOST_SETTINGS_LAWS = ["HP1", "HP2", "HP4"] as const;

const read = (repository: RepositoryPath) => CodeHost.use((host) => host.get(Read.hostSettings(repository)));

export const putHostSettingsSuite = <R>(
  name: string,
  subject: PutHostSettingsSubject<R>,
  options: SuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const draws = { drawn: hostSettingsDraw };

  describe(`${name}: put host settings laws`, () => {
    it.effect.prop(
      "HP1 puts answer and store the full settings for only the exact path and supplied fields",
      draws,
      ({ drawn }) => {
        const { seed, changed } = hostSettingsPutWorld(drawn);
        const { repository, twin, neighbor, missing, current, twinSettings, neighborSettings } = seed;
        return Effect.gen(function* () {
          const earlier = yield* read(repository);
          const checkReads = (
            expected: typeof current,
            expectedTwin: typeof current,
            expectedNeighbor: typeof current,
          ) =>
            Effect.gen(function* () {
              expect({ ...(yield* read(repository)) }, "public read of exact target").toStrictEqual(expected);
              expect({ ...(yield* read(twin)) }, "public read of case twin").toStrictEqual(expectedTwin);
              expect({ ...(yield* read(neighbor)) }, "public read of other owner").toStrictEqual(expectedNeighbor);
              const absent = yield* Effect.result(read(missing));
              expect(
                Result.isFailure(absent) ? failureWord(absent.failure) : "held",
                "public read of unseeded case variant",
              ).toBe("HostRefused missing");
              expect({ ...earlier }).toStrictEqual(current);
            });
          const check = (patch: Patch, expected: typeof current) =>
            Effect.gen(function* () {
              expect({ ...(yield* putHostSettings(repository, patch)) }, "reply").toStrictEqual(expected);
              yield* checkReads(expected, twinSettings, neighborSettings);
            });
          for (const field of [
            "mergeCommit",
            "squash",
            "rebase",
            "deleteSourceBranch",
            "autoMerge",
            "defaultBranch",
          ] as const) {
            yield* check({ [field]: changed[field] }, { ...current, [field]: changed[field] });
            yield* check({ [field]: current[field] }, current);
          }
          const patch = { autoMerge: changed.autoMerge, defaultBranch: changed.defaultBranch };
          yield* check(patch, { ...current, ...patch });
          yield* check(changed, changed);
          const held = { ...changed, autoMerge: true };
          yield* check({ autoMerge: true }, held);
          yield* check({}, held);
          yield* check(held, held);
          const inherited = { squash: !held.squash, defaultBranch: current.defaultBranch };
          const inheritedOnly = {};
          Reflect.setPrototypeOf(inheritedOnly, inherited);
          yield* check(inheritedOnly, held);
          const own = { autoMerge: false, allow_squash_merge: !held.squash, unknown: current.defaultBranch };
          Reflect.setPrototypeOf(own, inherited);
          const expected = { ...held, autoMerge: false };
          yield* check(own, expected);
          const twinPatch = { squash: !twinSettings.squash };
          const expectedTwin = { ...twinSettings, ...twinPatch };
          expect({ ...(yield* putHostSettings(twin, twinPatch)) }).toStrictEqual(expectedTwin);
          yield* checkReads(expected, expectedTwin, neighborSettings);
          const neighborPatch = { rebase: !neighborSettings.rebase };
          const expectedNeighbor = { ...neighborSettings, ...neighborPatch };
          expect({ ...(yield* putHostSettings(neighbor, neighborPatch)) }).toStrictEqual(expectedNeighbor);
          yield* checkReads(expected, expectedTwin, expectedNeighbor);
          yield* done("HP1");
        }).pipe(Effect.provide(subject.host(seed)));
      },
      run,
    );

    it.effect.prop(
      "HP2 missing and definite refusals change nothing and clearing allows an explicit retry",
      draws,
      ({ drawn }) => {
        const { seed, changed, causeMarker } = hostSettingsPutWorld(drawn);
        const { repository, twin, neighbor, missing, current, twinSettings, neighborSettings } = seed;
        return Effect.gen(function* () {
          const patch = { autoMerge: changed.autoMerge, defaultBranch: changed.defaultBranch };
          const checkReads = (expected: typeof current) =>
            Effect.gen(function* () {
              expect({ ...(yield* read(repository)) }).toStrictEqual(expected);
              expect({ ...(yield* read(twin)) }).toStrictEqual(twinSettings);
              expect({ ...(yield* read(neighbor)) }).toStrictEqual(neighborSettings);
              expect(failureWord(yield* Effect.flip(read(missing)))).toBe("HostRefused missing");
            });
          const absent = Effect.gen(function* () {
            const error = yield* Effect.flip(putHostSettings(missing, patch));
            expect(failureWord(error)).toBe("HostRefused missing");
            expect(error).not.toHaveProperty("cause");
            yield* checkReads(current);
          });
          yield* absent;
          for (const cause of [undefined, Redacted.make(causeMarker)]) {
            const error = new HostRefused({ reason: "denied", cause });
            yield* subject.refuse(Option.some(error));
            yield* absent;
            for (const ask of [patch, {}, current, patch]) {
              const refused = yield* Effect.flip(putHostSettings(repository, ask));
              expect(Schema.is(SettingRefused)(refused)).toBe(true);
              expect({ ...refused }).toStrictEqual({ _tag: "SettingRefused" });
              expect(refused).not.toHaveProperty("cause");
              yield* checkReads(current);
            }
            yield* subject.refuse(Option.none());
          }
          const expected = { ...current, ...patch };
          expect({ ...(yield* putHostSettings(repository, patch)) }).toStrictEqual(expected);
          yield* checkReads(expected);
          yield* done("HP2");
        }).pipe(Effect.provide(subject.host(seed)));
      },
      run,
    );

    it.effect.prop(
      "HP4 each valid put ends one span with only the exact repository and no exit payload or events",
      draws,
      ({ drawn }) => {
        const { seed, changed, branchMarker, causeMarker } = hostSettingsPutWorld(drawn);
        return Effect.gen(function* () {
          const observe = (repository: RepositoryPath, patch: Patch, outcome: string) =>
            Effect.gen(function* () {
              const { answer, spans } = yield* traced(Effect.result(putHostSettings(repository, patch)));
              expect(Result.isSuccess(answer) ? "held" : failureWord(answer.failure)).toBe(outcome);
              expect(
                spans.map((span) => span.name),
                outcome,
              ).toEqual(["codehost.putHostSettings"]);
              for (const span of spans) {
                checkSettingsSpan(
                  span,
                  { "kalfa.codehost.repository": repository },
                  [branchMarker, causeMarker],
                  "Success",
                );
              }
            });
          const patch = { defaultBranch: changed.defaultBranch };
          const expected = { ...seed.current, ...patch };
          yield* observe(seed.repository, patch, "held");
          expect({ ...(yield* read(seed.repository)) }).toStrictEqual(expected);
          yield* observe(seed.repository, {}, "held");
          expect({ ...(yield* read(seed.repository)) }).toStrictEqual(expected);
          yield* observe(seed.missing, patch, "HostRefused missing");
          expect(failureWord(yield* Effect.flip(read(seed.missing)))).toBe("HostRefused missing");
          yield* subject.refuse(Option.some(new HostRefused({ reason: "denied", cause: Redacted.make(causeMarker) })));
          yield* observe(seed.repository, { defaultBranch: seed.current.defaultBranch }, "SettingRefused");
          expect({ ...(yield* read(seed.repository)) }).toStrictEqual(expected);
          yield* done("HP4");
        }).pipe(Effect.provide(subject.host(seed)));
      },
      run,
    );
  });
};
