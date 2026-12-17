import { expect, it } from "@effect/vitest";
import { NoSuchCommit } from "@kalfa/git/Repository";
import { Effect, HashMap, Option, Redacted, Result } from "effect";

import * as Check from "./Check.ts";
import { SEED, withMost } from "./CodeHost.test-support.ts";
import {
  lawsRun,
  POST_CHECK_LAWS,
  postChecks,
  type PostCheckSubject,
} from "./CodeHostTest.test-support.ts";
import { HostRefused, HostUnavailable, HostUnreadable } from "./Errors.ts";
import * as MemoryHost from "./MemoryHost.ts";
import { postCheckScene, row } from "./PostCheck.test-support.ts";
import { checksOf, plainChecks } from "./ReviewCheck.test-support.ts";

const setTrouble = (trouble: Option.Option<MemoryHost.Trouble>) =>
  Effect.orDie(
    MemoryHost.update((host) =>
      Result.succeed(
        Option.match(trouble, {
          onNone: () => MemoryHost.clear(host, "postCheck"),
          onSome: (failure) => MemoryHost.trouble(host, "postCheck", failure),
        }),
      ),
    ),
  );

const subject: PostCheckSubject<MemoryHost.MemoryHost> = {
  host: (seed, settings) =>
    MemoryHost.layer(
      seed.reduce(
        (host, { repository, commit }) =>
          Result.getOrThrow(
            MemoryHost.hold(host, repository, commit, {
              files: new Map(),
              message: "seed",
              parents: [],
            }),
          ),
        MemoryHost.empty,
      ),
      settings,
    ),
  stored: (repository, commit) =>
    Effect.map(MemoryHost.get, (host) => {
      const checks = Option.flatMap(HashMap.get(host.repositories, repository), (store) =>
        HashMap.get(store.checks, commit),
      );
      return [...(Option.getOrUndefined(checks)?.values() ?? [])];
    }),
  trouble: (trouble) =>
    setTrouble(
      Option.map(trouble, (failure) =>
        failure._tag === "Unclear" ? new MemoryHost.Unclear({ applies: failure.applies }) : failure,
      ),
    ),
};

const runs = 100;
const suiteName = "memory post checks";
postChecks(suiteName, subject, { runs, timeout: 5000 });

it("scenario: the memory post check suite ran every shared law", () => {
  expect(lawsRun(suiteName)).toEqual(POST_CHECK_LAWS);
});

it.effect.prop(
  "PC3 memory definite trouble wins over an unheld commit without changing rows",
  { world: postCheckScene },
  ({ world: { repository, other, head, elsewhere, absent, name, marker, seed } }) =>
    Effect.gen(function* () {
      const prior = row(name, "Pending");
      const across = row(name, "Passed");
      const post = row(name, "Failed");
      yield* Check.postCheck(repository, head, prior);
      yield* Check.postCheck(other, elsewhere, across);
      const storedRows = Effect.map(MemoryHost.get, ({ repositories }) =>
        Object.fromEntries(
          [...repositories].map(([path, { checks }]) => [
            path,
            Object.fromEntries(
              [...checks].map(([commit, rows]) => [commit, plainChecks([...rows.values()])]),
            ),
          ]),
        ),
      );
      const expectedRows = {
        [repository]: { [head]: [prior] },
        [other]: { [elsewhere]: [across] },
      };
      expect(yield* storedRows).toEqual(expectedRows);

      const unavailable = new HostUnavailable({});
      const refused = new HostRefused({ reason: "missing" });
      const cause = Redacted.make(marker);
      for (const [trouble, error] of [
        [unavailable, unavailable],
        [refused, refused],
        [new HostUnreadable({ cause }), new HostRefused({ reason: "denied", cause })],
      ] as const) {
        yield* setTrouble(Option.some(trouble));
        for (const commit of [elsewhere, absent]) {
          const failure = yield* Effect.flip(Check.postCheck(repository, commit, post));
          expect(failure).toMatchObject({
            _tag: error._tag,
            ...("reason" in error ? { reason: error.reason } : {}),
          });
          if (error.cause !== undefined)
            expect("cause" in failure && failure.cause).toBe(error.cause);
          expect(yield* storedRows).toEqual(expectedRows);
        }
        yield* setTrouble(Option.none());
        for (const commit of [elsewhere, absent]) {
          const failure = yield* Effect.flip(Check.postCheck(repository, commit, post));
          expect(failure).toStrictEqual(new NoSuchCommit({ id: commit }));
          expect(yield* storedRows).toEqual(expectedRows);
        }
      }
    }).pipe(Effect.provide(subject.host(seed, withMost(5)))),
  { arbitrary: { runs, seed: SEED } },
);

it.effect.prop(
  "PC4 memory maps unreadable trouble to definite refusal without changing the held check",
  { world: postCheckScene },
  ({ world: { repository, head, name, marker, seed } }) =>
    Effect.gen(function* () {
      expect(Check.postCheck).toBeTypeOf("function");
      const prior = row(name, "Pending");
      const next = row(name, "None");
      yield* Check.postCheck(repository, head, prior);
      expect(plainChecks((yield* checksOf(repository, head)).checks)).toEqual([prior]);
      const cause = Redacted.make(marker);
      yield* setTrouble(Option.some(new HostUnreadable({ cause })));
      const failure = yield* Effect.flip(Check.postCheck(repository, head, next));
      expect(failure).toEqual(new HostRefused({ reason: "denied", cause }));
      if (failure._tag !== "HostRefused") return expect.fail("the unreadable answer is a refusal");
      expect(failure.cause).toBe(cause);
      expect(JSON.stringify(failure)).not.toContain(marker);
      expect(plainChecks((yield* checksOf(repository, head)).checks)).toEqual([prior]);
      expect(plainChecks(yield* subject.stored(repository, head))).toEqual([prior]);
      yield* setTrouble(Option.none());
      expect(yield* Check.postCheck(repository, head, next)).toEqual(new Check.Check(next));
      expect(plainChecks((yield* checksOf(repository, head)).checks)).toEqual([next]);
    }).pipe(Effect.provide(subject.host(seed, withMost(5)))),
  { arbitrary: { runs, seed: SEED } },
);

it.effect.prop(
  "PC1 memory answers cannot mutate the held check",
  { world: postCheckScene },
  ({ world: { repository, head, name, seed } }) =>
    Effect.gen(function* () {
      expect(Check.postCheck).toBeTypeOf("function");
      const post = row(name, "None");
      const answer = yield* Check.postCheck(repository, head, post);
      for (const check of [answer, ...(yield* checksOf(repository, head)).checks]) {
        Reflect.set(check, "state", "Failed");
        Reflect.set(check, "name", Check.CheckName.make(`${name}/other`));
        expect(plainChecks((yield* checksOf(repository, head)).checks)).toEqual([post]);
        expect(plainChecks(yield* subject.stored(repository, head))).toEqual([post]);
      }
    }).pipe(Effect.provide(subject.host(seed, withMost(5)))),
  { arbitrary: { runs, seed: SEED } },
);
