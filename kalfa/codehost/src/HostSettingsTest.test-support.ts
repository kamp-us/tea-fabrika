import { describe, expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, type Layer, Option, Result, type Tracer } from "effect";

import { failureWord, forms, SEED, shown, traced } from "./CodeHost.test-support.ts";
import { CodeHost } from "./CodeHost.ts";
import type { SuiteOptions } from "./CodeHostTest.test-support.ts";
import type { ReadError } from "./Errors.ts";
import { hostSettingsDraw, hostSettingsWorld } from "./HostSettings.test-support.ts";
import { HostSettings } from "./HostSettings.ts";
import { Read } from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

/** A synthetic host that can hold settings and fail its settings read. */
export interface HostSettingsSubject<R> {
  readonly host: () => Layer.Layer<CodeHost | R>;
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

const read = (repository: RepositoryPath) =>
  CodeHost.use((host) => host.get(Read.hostSettings(repository)));

export const checkSettingsSpan = (
  span: Tracer.NativeSpan,
  attributes: Readonly<Record<string, unknown>>,
  markers: ReadonlyArray<string>,
  /** `Interrupted`: a failure of interruptions only, with no fiber id, the way a `github.call` span keeps a call cut short. */
  outcome: "Success" | "Failure" | "Interrupted",
): void => {
  expect(Object.fromEntries(span.attributes)).toStrictEqual(attributes);
  expect(span.events).toEqual([]);
  for (const text of shown(span)) {
    for (const marker of markers.flatMap(forms)) expect(text).not.toContain(marker);
  }
  const status = span.status;
  expect(status._tag).toBe("Ended");
  if (status._tag === "Ended") {
    expect(status.exit._tag).toBe(outcome === "Interrupted" ? "Failure" : outcome);
    if (Exit.isSuccess(status.exit)) expect(status.exit.value).toBeUndefined();
    else if (outcome === "Interrupted") {
      expect(Cause.hasInterruptsOnly(status.exit.cause)).toBe(true);
      expect(Cause.interruptors(status.exit.cause)).toEqual(new Set());
    } else expect(status.exit.cause.reasons).toEqual([]);
  }
};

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
          const { repository, neighbor, missing, current, changed, uniform } =
            hostSettingsWorld(drawn);
          yield* subject.set(repository, new HostSettings(current));
          yield* subject.set(neighbor, new HostSettings(changed));
          const earlier = yield* read(repository);
          expect({ ...earlier }).toStrictEqual(current);
          expect({ ...(yield* read(neighbor)) }).toStrictEqual(changed);
          expect(yield* Effect.flip(read(missing)).pipe(Effect.map(failureWord))).toBe(
            "HostRefused missing",
          );

          for (const next of [changed, uniform(false), uniform(true)]) {
            yield* subject.set(repository, new HostSettings(next));
            expect({ ...(yield* read(repository)) }).toStrictEqual(next);
            expect({ ...earlier }).toStrictEqual(current);
            expect({ ...(yield* read(neighbor)) }).toStrictEqual(changed);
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
              expect(said(yield* Effect.exit(read(path)))).toBe(failureWord(error));
            }
            yield* subject.fail(Option.none());
            expect({ ...(yield* read(repository)) }).toStrictEqual(current);
            expect(failureWord(yield* Effect.flip(read(missing)))).toBe("HostRefused missing");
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
          const { repository, missing, current, failures, branchMarker, causeMarker } =
            hostSettingsWorld(drawn);
          yield* subject.set(repository, new HostSettings(current));
          const observe = (path: RepositoryPath, expected: string) =>
            Effect.gen(function* () {
              const { answer, spans } = yield* traced(Effect.exit(read(path)));
              expect(said(answer)).toBe(expected);
              expect(spans.map((span) => span.name)).toEqual(
                spans.length === 1 ? ["codehost.get"] : ["codehost.get", "github.call"],
              );
              for (const span of spans) {
                if (span.name === "codehost.get") {
                  checkSettingsSpan(
                    span,
                    {
                      "kalfa.codehost.read": "hostSettings",
                      "kalfa.codehost.repository": path,
                    },
                    [branchMarker, causeMarker],
                    "Success",
                  );
                } else {
                  checkSettingsSpan(
                    span,
                    {
                      "http.request.method": "GET",
                      "kalfa.github.operation": "GET /repos/{owner}/{repo}",
                      "http.response.status_code":
                        expected === "HostUnavailable"
                          ? 503
                          : expected === "HostRefused denied"
                            ? 403
                            : expected === "HostRefused missing"
                              ? 404
                              : 200,
                    },
                    [branchMarker, causeMarker],
                    answer._tag,
                  );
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
          yield* done("HS5");
        }).pipe(Effect.provide(subject.host())),
      run,
    );
  });
};
