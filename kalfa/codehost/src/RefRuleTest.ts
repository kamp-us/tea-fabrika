import { describe, expect, it } from "@effect/vitest";
import { Effect, type Layer, Option, Redacted, Result, Schema } from "effect";
import { between, path, SEED, withMost, wordPart } from "./CodeHost.test-support.ts";
import type { SuiteOptions } from "./CodeHostTest.ts";
import { Check, Errors, RefRule, type RepositoryPath, type Settings } from "./index.ts";

/** The test-only controls and read a ref rule subject provides. */
export interface RefRuleSubject<R> {
  readonly host: (settings: Settings.Values) => Layer.Layer<R>;
  readonly read: (
    repository: RepositoryPath.RepositoryPath,
    most: Settings.Most,
  ) => Effect.Effect<RefRule.RefRuleList, Errors.ReadError, R>;
  readonly set: (
    repository: RepositoryPath.RepositoryPath,
    rules: RefRule.RefRuleList,
  ) => Effect.Effect<void, never, R>;
  readonly fail: (error: Option.Option<Errors.ReadError>) => Effect.Effect<void, never, R>;
}

export const REF_RULE_LAWS = ["RR2", "RR4", "RR5", "RR6"] as const;

export const ruleDraw = { word: wordPart, count: between(1, 5), opaque: Schema.Json };

export const unknownLimits = (marker: string, opaque: Schema.Json) =>
  [
    { kind: "extra", detail: { [`novel-${marker}`]: [null, false, 0, `"\\\n${marker}`, {}, [], opaque] } },
    null,
    [false, 0],
    null,
  ] as const;

export const rawRule = (word: string, id: number, opaque: Schema.Json) => ({
  _tag: "Current" as const,
  name: ` Main-${word} `,
  matches: {
    include: [`refs/heads/Main-${word}`, `refs/tags/V-${word}`],
    exclude: [`refs/heads/Release-${word}/*`, `not a ref ${word}`],
  },
  mayPush: [{ id, name: `account-${word}` }],
  forcePush: false,
  requiredChecks: [` CI-${word} `, `ci-${word}`],
  approvals: 0,
  unrecognizedLimits: unknownLimits(`«limit-${word}»`, opaque),
});

export const rawPair = (word: string, id: number, opaque: Schema.Json) => {
  const current = rawRule(word, id, opaque);
  return [
    current,
    {
      ...current,
      _tag: "Older" as const,
      matches: { include: [`refs/tags/${word}*`], exclude: [`retired-${word}`] },
      mayPush: [...current.mayPush, { id: id + 1, name: `second-${word}` }],
      forcePush: true,
      approvals: id,
    },
  ] as const;
};

export const readFailures = (marker: string) => {
  const cause = Redacted.make(marker);
  return [
    new Errors.HostUnavailable({ cause }),
    new Errors.HostRefused({ reason: "denied", cause }),
    new Errors.HostUnreadable({ cause }),
  ];
};

const decodeList = (rules: ReadonlyArray<unknown>) => Schema.decodeUnknownSync(RefRule.RefRuleList)({ rules });

export const refRuleSuite = <R>(
  name: string,
  subject: RefRuleSubject<R>,
  options: SuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const here = path("example/Project");
  const twin = path("example/project");
  const beside = path("another/Project");
  const empty = path("example/Unseeded");
  const withHost = <A, E>(settings: Settings.Values, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(Effect.provide(subject.host(settings)));

  describe(`${name}: ref rule laws`, () => {
    it.effect.prop(
      "RR2 the read and its encoded form show the whole opaque payload",
      ruleDraw,
      ({ word, count, opaque }) => {
        const settings = withMost(2);
        return withHost(
          settings,
          Effect.gen(function* () {
            const raw = rawPair(word, count, opaque);
            yield* subject.set(here, decodeList(raw));
            const found = yield* subject.read(here, settings.most);
            expect(found.rules.map((rule) => rule.unrecognizedLimits)).toEqual(
              raw.map((rule) => rule.unrecognizedLimits),
            );
            expect(Schema.encodeSync(RefRule.RefRuleList)(found)).toEqual({ rules: raw });
            yield* done("RR2");
          }),
        );
      },
      run,
    );

    it.effect.prop(
      "RR4 exact repository reads keep every row until replaced or cleared",
      ruleDraw,
      ({ word, count, opaque }) => {
        const settings = withMost(3);
        return withHost(
          settings,
          Effect.gen(function* () {
            const raw = rawPair(word, count, opaque).toReversed();
            const replacement = [rawRule(`${word}-replacement`, count, opaque)];
            const twinRows = [rawRule(`${word}-twin`, count, opaque)];
            const otherRows = [rawRule(`${word}-other`, count, opaque)];
            const read = (repository: RepositoryPath.RepositoryPath) => subject.read(repository, settings.most);
            const encode = Schema.encodeSync(RefRule.RefRuleList);
            expect((yield* read(empty)).rules).toEqual([]);
            yield* subject.set(empty, decodeList([]));
            yield* subject.set(here, decodeList(raw));
            yield* subject.set(twin, decodeList(twinRows));
            yield* subject.set(beside, decodeList(otherRows));
            const first = yield* read(here);
            expect(first.rules.map((rule) => rule.readOnly)).toEqual([true, false]);
            expect(encode(first)).toEqual({ rules: raw });
            yield* subject.set(here, decodeList(replacement));
            expect(encode(yield* read(here))).toEqual({ rules: replacement });
            yield* subject.set(here, decodeList([]));
            expect((yield* read(here)).rules).toEqual([]);
            expect((yield* read(empty)).rules).toEqual([]);
            expect(encode(yield* read(twin))).toEqual({ rules: twinRows });
            expect(encode(yield* read(beside))).toEqual({ rules: otherRows });
            expect(encode(first)).toEqual({ rules: raw });
            yield* done("RR4");
          }),
        );
      },
      run,
    );

    it.effect.prop(
      "RR5 the row cap and injected failures never return a partial answer",
      ruleDraw,
      ({ word, count, opaque }) =>
        Effect.gen(function* () {
          for (const limit of new Set([1, count])) {
            const settings = withMost(limit);
            yield* withHost(
              settings,
              Effect.gen(function* () {
                const [current, older] = rawPair(word, count, opaque);
                const rows = Array.from({ length: limit }, (_, i) => ({ ...current, approvals: i }));
                const read = (repository: RepositoryPath.RepositoryPath) =>
                  Effect.result(subject.read(repository, settings.most));
                const tooMany = Option.some(new Errors.TooMany({ most: limit }));
                yield* subject.set(beside, decodeList([...rows, ...rows, older]));
                yield* subject.set(here, decodeList(rows));
                const whole = Result.getOrThrow(yield* read(here));
                expect(Schema.encodeSync(RefRule.RefRuleList)(whole)).toEqual({ rules: rows });
                const distinctCurrent = Array.from({ length: limit + 1 }, (_, i) => ({
                  ...current,
                  name: `${current.name}-${i}`,
                }));
                yield* subject.set(here, decodeList(distinctCurrent));
                expect(Result.getFailure(yield* read(here)), "every row is current").toEqual(tooMany);
                yield* subject.set(here, decodeList([...rows, older]));
                expect(Result.getFailure(yield* read(here)), "one row is older").toEqual(tooMany);
                for (const error of readFailures(`«cause-${word}»`)) {
                  yield* subject.fail(Option.some(error));
                  expect(Result.getFailure(yield* read(empty))).toEqual(Option.some(error));
                  expect(Result.getFailure(yield* read(here))).toEqual(Option.some(error));
                  yield* subject.fail(Option.none());
                  expect(Result.getOrThrow(yield* read(empty)).rules).toEqual([]);
                  expect(Result.getFailure(yield* read(here))).toEqual(tooMany);
                }
              }),
            );
          }
          yield* done("RR5");
        }),
      run,
    );

    it.effect.prop(
      "RR6 tally reads exact check names, in asked order and with repeats",
      ruleDraw,
      ({ word, count, opaque }) => {
        const settings = withMost(1);
        return withHost(
          settings,
          Effect.gen(function* () {
            const check = (name: string, state: Check.CheckState) =>
              new Check.Check({ name: Check.CheckName.make(name), state });
            const passed = `CI-${word}`;
            const failed = `ci-${word}`;
            const pending = `lint-${word}`;
            const none = `scan-${word}`;
            const missing = ` build-${word} `;
            const alsoPassed = `also-${word}`;
            const asked = [passed, pending, failed, alsoPassed, missing, passed, none];
            const checks = Check.CheckSet.from([
              check(passed, "Passed"),
              check(failed, "Failed"),
              check(pending, "Pending"),
              check(none, "None"),
              check(alsoPassed, "Passed"),
              check(missing.trim(), "Passed"),
              check(`unasked-${word}`, "Passed"),
            ]);
            yield* subject.set(here, decodeList([{ ...rawRule(word, count, opaque), requiredChecks: asked }]));
            const [rule] = (yield* subject.read(here, settings.most)).rules;
            if (rule === undefined) return yield* Effect.die("the seeded rule was not read");
            expect(rule.requiredChecks).toEqual(asked);
            expect(checks.tally(rule.requiredChecks)).toEqual({
              passed: [passed, alsoPassed, passed],
              failed: [failed],
              pending: [pending],
              none: [none],
              missing: [missing],
            });
            yield* done("RR6");
          }),
        );
      },
      run,
    );
  });
};
