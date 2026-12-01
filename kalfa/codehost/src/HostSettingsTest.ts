import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, type Layer, Option, Result } from "effect";
import { failureWord, forms, SEED, shown, traced } from "./CodeHost.test-support.ts";
import type { SuiteOptions } from "./CodeHostTest.ts";
import type { ReadError } from "./Errors.ts";
import { hostSettingsDraw, hostSettingsWorld } from "./HostSettings.test-support.ts";
import { HostSettings } from "./HostSettings.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

/** A synthetic host that can hold settings and fail its settings read. */
export interface HostSettingsSubject<R> {
  readonly host: () => Layer.Layer<R>;
  readonly read: (repository: RepositoryPath) => Effect.Effect<HostSettings, ReadError, R>;
  readonly set: (repository: RepositoryPath, value: HostSettings) => Effect.Effect<void, never, R>;
  readonly fail: (error: Option.Option<ReadError>) => Effect.Effect<void, never, R>;
}

export const HOST_SETTINGS_LAWS = ["HS3", "HS4", "HS5"] as const;

const said = (exit: Exit.Exit<HostSettings, ReadError>) =>
  Exit.isSuccess(exit)
    ? "held"
    : Result.match(Cause.findError(exit.cause), {
        onFailure: () => "not a read error",
        onSuccess: failureWord,
      });

export const hostSettingsSuite = <R>(
  name: string,
  subject: HostSettingsSubject<R>,
  options: SuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const draws = { drawn: hostSettingsDraw };

  describe(`${name}: host settings laws`, () => {
    it.effect.prop(
      "HS3 reads return the exact repository's current settings without changing earlier answers or neighbors",
      draws,
      ({ drawn }) =>
        Effect.gen(function* () {
          const { repository, twin, missing, current, changed, uniform } = hostSettingsWorld(drawn);
          yield* subject.set(repository, new HostSettings(current));
          yield* subject.set(twin, new HostSettings(changed));
          const earlier = yield* subject.read(repository);
          expect({ ...earlier }).toStrictEqual(current);
          expect({ ...(yield* subject.read(twin)) }).toStrictEqual(changed);
          expect(yield* Effect.flip(subject.read(missing)).pipe(Effect.map(failureWord))).toBe("HostRefused missing");

          for (const next of [changed, uniform(false), uniform(true)]) {
            yield* subject.set(repository, new HostSettings(next));
            expect({ ...(yield* subject.read(repository)) }).toStrictEqual(next);
            expect({ ...earlier }).toStrictEqual(current);
            expect({ ...(yield* subject.read(twin)) }).toStrictEqual(changed);
          }
          yield* done("HS3");
        }).pipe(Effect.provide(subject.host())),
      run,
    );

    it.effect.prop(
      "HS4 injected failures win over held and missing settings and clearing restores both answers",
      draws,
      ({ drawn }) =>
        Effect.gen(function* () {
          const { repository, missing, current, failures } = hostSettingsWorld(drawn);
          yield* subject.set(repository, new HostSettings(current));
          for (const error of failures) {
            yield* subject.fail(Option.some(error));
            for (const path of [repository, missing]) {
              expect(said(yield* Effect.exit(subject.read(path)))).toBe(failureWord(error));
            }
            yield* subject.fail(Option.none());
            expect({ ...(yield* subject.read(repository)) }).toStrictEqual(current);
            expect(failureWord(yield* Effect.flip(subject.read(missing)))).toBe("HostRefused missing");
          }
          yield* done("HS4");
        }).pipe(Effect.provide(subject.host())),
      run,
    );

    it.effect.prop(
      "HS5 each settings read ends one span with only the exact repository path and no exit payload or events",
      draws,
      ({ drawn }) =>
        Effect.gen(function* () {
          const { repository, missing, current, failures, branchMarker, causeMarker } = hostSettingsWorld(drawn);
          yield* subject.set(repository, new HostSettings(current));
          const exits: Array<{ readonly outcome: string; readonly payloadFree: boolean }> = [];
          const observe = (path: RepositoryPath, expected: string) =>
            Effect.gen(function* () {
              const { answer, spans } = yield* traced(Effect.exit(subject.read(path)));
              expect(said(answer)).toBe(expected);
              expect(spans.map((span) => span.name)).toEqual(["codehost.hostSettings"]);
              for (const span of spans) {
                const status = span.status;
                expect(status._tag).toBe("Ended");
                if (status._tag === "Ended") {
                  exits.push({
                    outcome: expected,
                    payloadFree: Exit.isSuccess(status.exit)
                      ? status.exit.value === undefined
                      : status.exit.cause.reasons.length === 0,
                  });
                }
                expect([...span.attributes]).toEqual([["kalfa.codehost.repository", path]]);
                expect(span.events).toEqual([]);
                for (const text of shown(span)) {
                  for (const marker of [...forms(branchMarker), ...forms(causeMarker)]) {
                    expect(text).not.toContain(marker);
                  }
                }
              }
            });
          yield* observe(repository, "held");
          yield* observe(missing, "HostRefused missing");
          for (const error of failures) {
            yield* subject.fail(Option.some(error));
            yield* observe(repository, failureWord(error));
            yield* observe(missing, failureWord(error));
          }
          expect(exits.filter((exit) => !exit.payloadFree).map((exit) => exit.outcome)).toEqual([]);
          yield* done("HS5");
        }).pipe(Effect.provide(subject.host())),
      run,
    );
  });
};
