import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, type Layer, Option, Redacted } from "effect";
import { failureWord, forms, SEED, shown, traced } from "./CodeHost.test-support.ts";
import type { SuiteOptions } from "./CodeHostTest.ts";
import { HostRefused, type ReadError } from "./Errors.ts";
import { hostSettingsDraw, hostSettingsPutWorld, type HostSettingsPutSeed } from "./HostSettings.test-support.ts";
import type { HostSettings, Patch } from "./HostSettings.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

/** A synthetic host seeded for put laws, with a separate reader and a definite refusal fixture. */
export interface PutHostSettingsSubject<R> {
  readonly host: (seed: HostSettingsPutSeed) => Layer.Layer<R>;
  readonly put: (repository: RepositoryPath, patch: Patch) => Effect.Effect<HostSettings, HostRefused, R>;
  readonly read: (repository: RepositoryPath) => Effect.Effect<HostSettings, ReadError, R>;
  readonly refuse: (error: Option.Option<HostRefused>) => Effect.Effect<void, never, R>;
}

export const PUT_HOST_SETTINGS_LAWS = ["HP1", "HP2", "HP4"] as const;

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
        const { repository, twin, current, neighbor } = seed;
        return Effect.gen(function* () {
          const earlier = yield* subject.read(repository);
          const check = (patch: Patch, expected: typeof current) =>
            Effect.gen(function* () {
              expect({ ...(yield* subject.put(repository, patch)) }).toStrictEqual(expected);
              expect({ ...(yield* subject.read(repository)) }).toStrictEqual(expected);
              expect({ ...(yield* subject.read(twin)) }).toStrictEqual(neighbor);
              expect({ ...earlier }).toStrictEqual(current);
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
          yield* check(
            { autoMerge: changed.autoMerge, defaultBranch: changed.defaultBranch },
            {
              ...current,
              autoMerge: changed.autoMerge,
              defaultBranch: changed.defaultBranch,
            },
          );
          yield* check(current, current);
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
          yield* check(own, { ...held, autoMerge: false });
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
        const { repository, twin, missing, current, neighbor } = seed;
        return Effect.gen(function* () {
          const patch = { autoMerge: changed.autoMerge, defaultBranch: changed.defaultBranch };
          const unchanged = Effect.gen(function* () {
            expect({ ...(yield* subject.read(repository)) }).toStrictEqual(current);
            expect({ ...(yield* subject.read(twin)) }).toStrictEqual(neighbor);
            expect(failureWord(yield* Effect.flip(subject.read(missing)))).toBe("HostRefused missing");
          });
          const absent = Effect.gen(function* () {
            expect(failureWord(yield* Effect.flip(subject.put(missing, patch)))).toBe("HostRefused missing");
            yield* unchanged;
          });
          yield* absent;
          for (const cause of [undefined, Redacted.make(causeMarker)]) {
            const error = new HostRefused({ reason: "denied", cause });
            yield* subject.refuse(Option.some(error));
            yield* absent;
            for (const ask of [patch, {}, patch]) {
              const refused = yield* Effect.flip(subject.put(repository, ask));
              expect(refused).toBe(error);
              expect(refused.cause).toBe(cause);
              yield* unchanged;
            }
            yield* subject.refuse(Option.none());
          }
          const expected = { ...current, autoMerge: changed.autoMerge, defaultBranch: changed.defaultBranch };
          expect({ ...(yield* subject.put(repository, patch)) }).toStrictEqual(expected);
          expect({ ...(yield* subject.read(repository)) }).toStrictEqual(expected);
          expect({ ...(yield* subject.read(twin)) }).toStrictEqual(neighbor);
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
              const { answer, spans } = yield* traced(Effect.result(subject.put(repository, patch)));
              expect(answer._tag === "Success" ? "held" : failureWord(answer.failure)).toBe(outcome);
              expect(
                spans.map((span) => span.name),
                outcome,
              ).toEqual(["codehost.putHostSettings"]);
              for (const span of spans) {
                const status = span.status;
                expect(status._tag, outcome).toBe("Ended");
                if (status._tag === "Ended") expect(status.exit, outcome).toEqual(Exit.void);
                expect([...span.attributes]).toEqual([["kalfa.codehost.repository", repository]]);
                expect(span.events).toEqual([]);
                for (const text of shown(span)) {
                  for (const marker of [...forms(branchMarker), ...forms(causeMarker)])
                    expect(text).not.toContain(marker);
                }
              }
            });
          const patch = { defaultBranch: changed.defaultBranch };
          yield* observe(seed.repository, patch, "held");
          yield* observe(seed.repository, {}, "held");
          yield* observe(seed.missing, patch, "HostRefused missing");
          yield* subject.refuse(Option.some(new HostRefused({ reason: "denied", cause: Redacted.make(causeMarker) })));
          yield* observe(seed.repository, { defaultBranch: seed.current.defaultBranch }, "HostRefused denied");
          yield* done("HP4");
        }).pipe(Effect.provide(subject.host(seed)));
      },
      run,
    );
  });
};
