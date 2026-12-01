import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { Effect, Exit, Option, Result, Schema } from "effect";
import { path, SEED, shown, traced, withMost } from "./CodeHost.test-support.ts";
import { lawsRun, REF_RULE_LAWS, type RefRuleSubject, refRules } from "./CodeHostTest.ts";
import { Errors, RefRule } from "./index.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { rawPair, readFailures, ruleDraw } from "./RefRuleTest.ts";
import { checksOf } from "./ReviewCheck.test-support.ts";

const subject: RefRuleSubject<MemoryHost.MemoryHost> = {
  host: (settings) => MemoryHost.layer(MemoryHost.empty, settings),
  read: (repository, most) => MemoryHost.refRules(repository, most),
  set: (repository, rules) =>
    Effect.orDie(MemoryHost.update((host) => Result.succeed(MemoryHost.setRefRules(host, repository, rules)))),
  fail: (error) =>
    Effect.orDie(
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(error, {
            onNone: () => MemoryHost.answer(host, "refRules"),
            onSome: (failure) => MemoryHost.fail(host, "refRules", failure),
          }),
        ),
      ),
    ),
};

const runs = 100;
const run = { arbitrary: { runs, seed: SEED } };
const suiteName = "memory ref rules";
refRules(suiteName, subject, { runs, timeout: 5000 });

it("RR8 scenario: the memory suite ran every shared ref rule law", () => {
  expect(REF_RULE_LAWS).toEqual(["RR2", "RR4", "RR5", "RR6"]);
  expect(lawsRun(suiteName)).toEqual(REF_RULE_LAWS);
});

const here = path("example/Project");
const withCommit = path("example/Unseeded");
const commit = Schema.decodeSync(CommitId)("a".repeat(40));

it.effect.prop(
  "RR4 and RR5 memory layers stay independent and only the injected read fails, with the same error",
  ruleDraw,
  ({ word, count, opaque }) => {
    const settings = withMost(2);
    const decode = Schema.decodeUnknownSync(RefRule.RefRuleList);
    const raw = rawPair(word, count, opaque);
    const before = decode({ rules: [raw[0]] });
    const after = decode({ rules: raw });
    const initial = MemoryHost.setRefRules(
      Result.getOrThrow(
        MemoryHost.hold(MemoryHost.empty, withCommit, commit, {
          files: new Map(),
          message: word,
          parents: [],
        }),
      ),
      here,
      before,
    );
    const first = MemoryHost.layer(initial, settings);
    const second = MemoryHost.layer(initial, settings);
    const read = (repository: typeof here) => subject.read(repository, settings.most);
    const encode = Schema.encodeSync(RefRule.RefRuleList);
    return Effect.gen(function* () {
      const saved = yield* read(here);
      expect(encode(saved)).toEqual({ rules: [raw[0]] });
      expect((yield* read(withCommit)).rules).toEqual([]);
      yield* subject.set(here, after);
      expect(encode(yield* read(here))).toEqual({ rules: raw });
      yield* MemoryHost.update((host) =>
        MemoryHost.hold(host, here, commit, { files: new Map(), message: word, parents: [] }),
      );
      expect(encode(yield* read(here))).toEqual({ rules: raw });
      for (const error of readFailures(`«cause-${word}»`)) {
        yield* subject.fail(Option.some(error));
        expect(yield* Effect.flip(read(here))).toBe(error);
        expect(yield* Effect.flip(read(withCommit))).toBe(error);
        expect((yield* checksOf(withCommit, commit)).checks).toEqual([]);
        yield* subject.fail(Option.none());
        expect(encode(yield* read(here))).toEqual({ rules: raw });
      }
      expect(encode(yield* read(here).pipe(Effect.provide(second)))).toEqual({ rules: [raw[0]] });
      expect(encode(saved)).toEqual({ rules: [raw[0]] });
    }).pipe(Effect.provide(first));
  },
  run,
);

it.effect.prop(
  "RR7 every read ends one path-only span with a void exit and keeps the real outcome",
  ruleDraw,
  ({ word, count, opaque }) => {
    const settings = withMost(1);
    const raw = rawPair(word, count, opaque);
    const decode = Schema.decodeUnknownSync(RefRule.RefRuleList);
    const full = decode({ rules: raw });
    const one = decode({ rules: [raw[0]] });
    const empty = decode({ rules: [] });
    const marker = `«cause-${word}»`;
    const hidden = [`«limit-${word}»`, marker, raw[0].mayPush[0]?.name, ...raw[0].requiredChecks];
    return Effect.gen(function* () {
      const observe = (repository: typeof here) =>
        Effect.gen(function* () {
          const { answer, spans } = yield* traced(Effect.result(subject.read(repository, settings.most)));
          expect(spans.map((span) => span.name)).toEqual(["codehost.refRules"]);
          for (const span of spans) {
            expect([...span.attributes]).toEqual([["kalfa.codehost.repository", repository]]);
            expect(span.events).toEqual([]);
            expect(span.status._tag).toBe("Ended");
            if (span.status._tag === "Ended") expect(span.status.exit).toEqual(Exit.void);
            for (const text of shown(span)) {
              expect(hidden.some((each) => each !== undefined && text.includes(each))).toBe(false);
            }
          }
          return answer;
        });
      expect(yield* observe(withCommit)).toEqual(Result.succeed(empty));
      yield* subject.set(here, one);
      expect(yield* observe(here)).toEqual(Result.succeed(one));
      yield* subject.set(here, full);
      expect(yield* observe(here)).toEqual(Result.fail(new Errors.TooMany({ most: 1 })));
      for (const error of readFailures(marker)) {
        yield* subject.fail(Option.some(error));
        expect(Result.getFailure(yield* observe(here)).pipe(Option.getOrThrow)).toBe(error);
      }
    }).pipe(Effect.provide(subject.host(settings)));
  },
  run,
);
