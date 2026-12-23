import { inspect, isDeepStrictEqual } from "node:util";

import { describe, expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import { NoSuchCommit } from "@kalfa/git/Repository";
import { Deferred, Effect, Fiber, type Layer, Option, Redacted, Result, type Tracer } from "effect";

import * as Check from "./Check.ts";
import { between, SEED, shown, traced, withMost, wordPart } from "./CodeHost.test-support.ts";
import type * as CodeHost from "./CodeHost.ts";
import type { SuiteOptions } from "./CodeHostTest.test-support.ts";
import * as Errors from "./Errors.ts";
import {
  filled,
  noted,
  plainNoted,
  postCheckScene,
  row,
  states,
  summaryText,
  WIDTHS,
} from "./PostCheck.test-support.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import { checksOf, plainChecks } from "./ReviewCheck.test-support.ts";
import type { ReviewCheckSeed } from "./ReviewCheckTest.test-support.ts";
import type * as Settings from "./Settings.ts";

type CheckCommitSeed = ReviewCheckSeed["commits"][number];

type PostCheckTrouble =
  | Errors.HostUnavailable
  | Errors.HostRefused
  | { readonly _tag: "Unclear"; readonly applies: boolean };

type PostCheckPath = "create" | "update" | "missing";

type ChildSpan = {
  readonly name: string;
  readonly parent: number;
  readonly attributes: Readonly<Record<string, string | number>>;
};

/** Check the whole trace, including the route and ancestry of each declared adapter operation. */
export const checkPostTrace = (
  spans: ReadonlyArray<Tracer.NativeSpan>,
  children: ReadonlyArray<ChildSpan>,
) => {
  expect(spans.map(({ name }) => name)).toEqual([
    "codehost.postCheck",
    ...children.map(({ name }) => name),
  ]);
  expect(spans.filter(({ name }) => name === "codehost.postCheck")).toHaveLength(1);
  const [post, ...rest] = spans;
  if (post === undefined) return expect.fail("the write ended a span");
  expect(post.status._tag).toBe("Ended");
  for (const [index, child] of rest.entries()) {
    const expected = children[index];
    if (expected === undefined) return expect.fail("unexpected child span");
    expect(child.status._tag).toBe("Ended");
    expect(Option.getOrUndefined(child.parent)).toBe(spans[expected.parent]);
    expect(Object.fromEntries(child.attributes)).toMatchObject(expected.attributes);
  }
  return post;
};

export interface PostCheckSubject<R> {
  readonly host: (
    seed: ReadonlyArray<CheckCommitSeed>,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | CodeHost.PostCheckWriter | R>;
  /** Raw rows, without folding or sorting. */
  readonly stored: (
    repository: RepositoryPath,
    commit: CommitId,
  ) => Effect.Effect<ReadonlyArray<Check.Check>, never, R>;
  readonly trouble: (trouble: Option.Option<PostCheckTrouble>) => Effect.Effect<void, never, R>;
  /** A subject with no client spans still expects one span total. */
  readonly childSpans?: (path: PostCheckPath) => ReadonlyArray<ChildSpan>;
}

export const POST_CHECK_LAWS = ["PC1", "PC2", "PC3", "PC4", "PC5", "PC7", "PC9"] as const;

/** A kind of trouble a subject can make its next posts meet. */
type PostCheckTroubleKind = PostCheckTrouble["_tag"];

export interface PostCheckSuiteOptions extends SuiteOptions {
  /**
   * The troubles the subject can make, all three when left out. A host that never answers one of them on its own (a local host never
   * refuses a post for a reason of its own, and its store's commit is all or nothing) leaves it out, and PC3 to PC5 draw the others.
   */
  readonly troubles?: ReadonlyArray<PostCheckTroubleKind>;
}

const unclear = (applies: boolean): PostCheckTrouble => ({ _tag: "Unclear", applies });
const unavailable = new Errors.HostUnavailable({});
const refused = new Errors.HostRefused({ reason: "denied" });
const ambiguous = new Errors.WriteMayHaveApplied({});
type PlainCheck = typeof Check.CheckPost.Encoded;

const byName = (rows: ReadonlyArray<PlainCheck>) =>
  rows.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

export const postCheckSuite = <R>(
  name: string,
  subject: PostCheckSubject<R>,
  options: PostCheckSuiteOptions,
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const makes = new Set<PostCheckTroubleKind>(
    options.troubles ?? ["HostUnavailable", "HostRefused", "Unclear"],
  );
  /** The troubles of a law's list this subject can make. */
  const canMake = <A extends { readonly trouble: PostCheckTrouble }>(cases: ReadonlyArray<A>) =>
    cases.filter((each) => makes.has(each.trouble._tag));
  const draws = { world: postCheckScene };
  const held = (
    repository: RepositoryPath,
    commit: CommitId,
    expected: ReadonlyArray<Check.CheckPost>,
  ) =>
    Effect.gen(function* () {
      expect(byName(plainChecks(yield* subject.stored(repository, commit)))).toEqual(
        byName(expected),
      );
      expect(byName(plainChecks((yield* checksOf(repository, commit)).checks))).toEqual(
        byName(expected),
      );
    });

  describe(`${name}: post check laws`, () => {
    it.effect.prop(
      "PC1 each transition replaces one held check, including None and repeats, without a write limit",
      draws,
      ({ world: { repository, head, name, seed } }) =>
        Effect.gen(function* () {
          expect(Check.postCheck).toBeTypeOf("function");
          yield* Effect.gen(function* () {
            yield* held(repository, head, []);
            for (const from of states)
              for (const to of states) {
                const key = Check.CheckName.make(`${name}/${from}/${to}`);
                const missing = Check.CheckName.make(`${key}/unwritten`);
                for (const state of [from, to]) {
                  const posted = row(key, state);
                  expect(yield* Check.postCheck(repository, head, posted)).toEqual(
                    new Check.Check(posted),
                  );
                  const read = yield* checksOf(repository, head);
                  expect(read.checks.filter((each) => each.name === key)).toEqual([
                    new Check.Check(posted),
                  ]);
                  expect(
                    plainChecks(
                      (yield* subject.stored(repository, head)).filter((each) => each.name === key),
                    ),
                  ).toEqual([posted]);
                  if (state === "None")
                    expect(read.tally([key, missing])).toEqual({
                      passed: [],
                      failed: [],
                      pending: [],
                      none: [key],
                      missing: [missing],
                    });
                }
              }
            expect(yield* subject.stored(repository, head)).toHaveLength(16);
          }).pipe(Effect.provide(subject.host(seed, withMost(32))));
          yield* Effect.gen(function* () {
            const first = row(name, "Pending");
            const second = row(Check.CheckName.make(`${name}/second`), "Passed");
            yield* Check.postCheck(repository, head, first);
            expect(yield* Check.postCheck(repository, head, second)).toEqual(
              new Check.Check(second),
            );
            expect(yield* Effect.flip(checksOf(repository, head))).toEqual(
              new Errors.TooMany({ most: 1 }),
            );
            expect(byName(plainChecks(yield* subject.stored(repository, head)))).toEqual(
              byName([first, second]),
            );
          }).pipe(Effect.provide(subject.host(seed, withMost(1))));
          yield* done("PC1");
        }),
      run,
    );

    it.effect.prop(
      "PC2 posting changes only the exact repository, commit and name",
      draws,
      ({ world: { repository, other, head, earlier, name, seed } }) =>
        Effect.gen(function* () {
          expect(Check.postCheck).toBeTypeOf("function");
          const prior = row(name, "Pending");
          const neighbor = row(Check.CheckName.make(`${name}/more`), "Passed");
          const variant = row(Check.CheckName.make(name.toUpperCase()), "Failed");
          for (const posted of [prior, neighbor, variant])
            yield* Check.postCheck(repository, head, posted);
          yield* Check.postCheck(repository, earlier, prior);
          yield* Check.postCheck(other, head, prior);
          yield* held(repository, head, [prior, neighbor, variant]);
          const next = row(name, "Failed");
          yield* Check.postCheck(repository, head, next);
          yield* held(repository, head, [next, neighbor, variant]);
          yield* held(repository, earlier, [prior]);
          yield* held(other, head, [prior]);
          yield* done("PC2");
        }).pipe(Effect.provide(subject.host(seed, withMost(5)))),
      run,
    );

    it.effect.prop(
      "PC3 a commit held elsewhere or nowhere fails definitively without changing rows",
      draws,
      ({ world: { repository, other, head, earlier, elsewhere, absent, name, seed } }) =>
        Effect.gen(function* () {
          expect(Check.postCheck).toBeTypeOf("function");
          const prior = row(name, "Pending");
          yield* Check.postCheck(repository, head, prior);
          yield* Check.postCheck(other, elsewhere, prior);
          yield* held(other, elsewhere, [prior]);
          for (const trouble of [
            Option.none(),
            ...canMake([{ trouble: unclear(false) }, { trouble: unclear(true) }]).map((each) =>
              Option.some(each.trouble),
            ),
          ]) {
            yield* subject.trouble(trouble);
            for (const commit of [elsewhere, absent]) {
              expect(
                yield* Effect.flip(Check.postCheck(repository, commit, row(name, "Failed"))),
              ).toEqual(new NoSuchCommit({ id: commit }));
              expect(yield* subject.stored(repository, commit)).toEqual([]);
              yield* held(repository, head, [prior]);
              yield* held(repository, earlier, []);
              yield* held(other, elsewhere, [prior]);
              yield* held(other, head, []);
              expect(yield* subject.stored(other, absent)).toEqual([]);
            }
          }
          yield* done("PC3");
        }).pipe(Effect.provide(subject.host(seed, withMost(5)))),
      run,
    );

    it.effect.prop(
      "PC4 definite trouble preserves rows, unclear trouble keeps only applied posts, and clearing restores writes",
      draws,
      ({ world: { repository, head, name, seed } }) =>
        Effect.gen(function* () {
          expect(Check.postCheck).toBeTypeOf("function");
          const beside = row(Check.CheckName.make(`${name}/beside`), "Passed");
          yield* Check.postCheck(repository, head, beside);
          const settled = [beside];
          for (const [index, { trouble, error, applies }] of canMake([
            { trouble: unavailable, error: unavailable, applies: false },
            { trouble: refused, error: refused, applies: false },
            { trouble: unclear(false), error: ambiguous, applies: false },
            { trouble: unclear(true), error: ambiguous, applies: true },
          ]).entries()) {
            const key = Check.CheckName.make(`${name}/${index}`);
            const prior = row(key, "Pending");
            const next = row(key, "None");
            yield* Check.postCheck(repository, head, prior);
            const before = [...settled];
            yield* held(repository, head, [...before, prior]);
            yield* subject.trouble(Option.some(trouble));
            expect(yield* Effect.flip(Check.postCheck(repository, head, next))).toEqual(error);
            yield* held(repository, head, [...before, applies ? next : prior]);
            yield* subject.trouble(Option.none());
            expect(yield* Check.postCheck(repository, head, next)).toEqual(new Check.Check(next));
            yield* held(repository, head, [...before, next]);
            settled.push(next);
          }
          for (const applies of makes.has("Unclear") ? [false, true] : []) {
            const key = Check.CheckName.make(`${name}/new-${applies}`);
            const next = row(key, "None");
            const before = [...settled];
            yield* held(repository, head, before);
            expect((yield* checksOf(repository, head)).tally([key]).missing).toEqual([key]);
            yield* subject.trouble(Option.some(unclear(applies)));
            expect(yield* Effect.flip(Check.postCheck(repository, head, next))).toEqual(ambiguous);
            yield* held(repository, head, applies ? [...before, next] : before);
            const tally = (yield* checksOf(repository, head)).tally([key]);
            expect(tally.none).toEqual(applies ? [key] : []);
            expect(tally.missing).toEqual(applies ? [] : [key]);
            yield* subject.trouble(Option.none());
            expect(yield* Check.postCheck(repository, head, next)).toEqual(new Check.Check(next));
            yield* held(repository, head, [...before, next]);
            settled.push(next);
          }
          yield* done("PC4");
        }).pipe(Effect.provide(subject.host(seed, withMost(10)))),
      run,
    );

    it.effect.prop(
      "PC5 each post ends one span with the exact safe request and success attributes",
      { ...draws, causePart: wordPart },
      ({ world: { repository, head, elsewhere, absent, name, marker, seed }, causePart }) =>
        Effect.gen(function* () {
          expect(Check.postCheck).toBeTypeOf("function");
          const causeMarker = `«hidden cause/${causePart}»`;
          const refusalWithCause = new Errors.HostRefused({
            reason: "denied",
            cause: Redacted.make(causeMarker),
          });
          const record = (
            path: PostCheckPath,
            commit: CommitId,
            post: Check.CheckPost,
            failure?: Errors.PostCheckError,
          ) =>
            Effect.gen(function* () {
              const { answer, spans } = yield* traced(
                Effect.result(Check.postCheck(repository, commit, post)),
              );
              if (failure === undefined)
                expect(Result.getOrThrow(answer)).toEqual(new Check.Check(post));
              else {
                const failed = Option.getOrThrow(Result.getFailure(answer));
                expect(failed).toEqual(failure);
                // An error's text and its JSON are what a log shows.
                for (const seen of [String(failed), JSON.stringify(failed), inspect(failed)])
                  expect(seen).not.toContain(marker);
              }
              const span = checkPostTrace(spans, subject.childSpans?.(path) ?? []);
              expect(Object.fromEntries(span.attributes)).toEqual({
                "kalfa.codehost.repository": repository,
                "vcs.ref.head.revision": commit,
                ...(failure === undefined ? { "kalfa.codehost.check.state": post.state } : {}),
              });
              for (const captured of spans) {
                const visible = shown(captured).join("\n");
                const events = JSON.stringify(
                  captured.events.map(([name, , attributes]) => [name, attributes]),
                );
                for (const text of [marker, causeMarker]) {
                  expect(visible).not.toContain(text);
                  expect(visible).not.toContain(encodeURIComponent(text));
                  expect(events).not.toContain(text);
                  expect(events).not.toContain(encodeURIComponent(text));
                }
              }
            });
          const secret = (state: Check.CheckState) => noted(name, state, `notes on ${marker}`);
          for (const [index, state] of states.entries())
            yield* record(index === 0 ? "create" : "update", head, secret(state));
          for (const commit of [elsewhere, absent])
            yield* record("missing", commit, secret("Passed"), new NoSuchCommit({ id: commit }));
          for (const { trouble, error } of canMake<{
            readonly trouble: PostCheckTrouble;
            readonly error: Errors.PostCheckError;
          }>([
            { trouble: unavailable, error: unavailable },
            { trouble: refusalWithCause, error: refusalWithCause },
            { trouble: unclear(false), error: ambiguous },
            { trouble: unclear(true), error: ambiguous },
          ])) {
            yield* subject.trouble(Option.some(trouble));
            yield* record("update", head, secret("Passed"), error);
          }
          yield* done("PC5");
        }).pipe(Effect.provide(subject.host(seed, withMost(5)))),
      run,
    );

    it.effect.prop(
      "PC7 overlapping same-key posts return their own answer and leave one serial result",
      draws,
      ({ world: { repository, head, name, seed } }) =>
        Effect.gen(function* () {
          expect(Check.postCheck).toBeTypeOf("function");
          const previous: Array<PlainCheck> = [];
          for (const [first, second] of [
            ["Pending", "Pending"],
            ["Passed", "Failed"],
          ] as const) {
            const key = Check.CheckName.make(`${name}/${first}/${second}`);
            const start = yield* Deferred.make<void>();
            const left = yield* Deferred.make<void>();
            const right = yield* Deferred.make<void>();
            const post = (ready: Deferred.Deferred<void>, state: Check.CheckState) =>
              Deferred.succeed(ready, undefined).pipe(
                Effect.andThen(Deferred.await(start)),
                Effect.andThen(Check.postCheck(repository, head, row(key, state))),
              );
            const a = yield* Effect.forkChild(post(left, first));
            const b = yield* Effect.forkChild(post(right, second));
            yield* Deferred.await(left);
            yield* Deferred.await(right);
            yield* Deferred.succeed(start, undefined);
            expect(yield* Fiber.join(a)).toEqual(new Check.Check(row(key, first)));
            expect(yield* Fiber.join(b)).toEqual(new Check.Check(row(key, second)));
            const stored = plainChecks(yield* subject.stored(repository, head));
            expect([
              byName([...previous, row(key, first)]),
              byName([...previous, row(key, second)]),
            ]).toContainEqual(byName(stored));
            expect(byName(plainChecks((yield* checksOf(repository, head)).checks))).toEqual(
              byName(stored),
            );
            previous.push(...stored.filter((each) => each.name === key));
          }
          yield* done("PC7");
        }).pipe(Effect.provide(subject.host(seed, withMost(5)))),
      run,
    );

    // Plant: drop `summary` where the host stores a check; keep the old summary when a post has none; cut a long one.
    it.effect.prop(
      "PC9 a summary of 1 to 60,000 bytes reads back exactly as posted, a post without one leaves none, and a longer one is refused with nothing changed",
      { ...draws, text: summaryText, wide: between(0, 3) },
      ({ world: { repository, head, name, marker, seed }, text, wide }) =>
        Effect.gen(function* () {
          const width = WIDTHS[wide]!;
          const shownAs = (key: Check.CheckName) =>
            Effect.map(checksOf(repository, head), ({ checks }) =>
              plainChecks(checks.filter((each) => each.name === key)),
            );
          const key = Check.CheckName.make(`${name}/noted`);
          const whole = filled(`${marker} ${text}`, 60_000, width);
          // Each pair of old and new: none, one byte, drawn text and the longest, each after each other.
          const kinds = [undefined, "x", text, whole];
          const steps = kinds.flatMap((from) => kinds.flatMap((to) => [from, to]));
          for (const [index, summary] of steps.entries()) {
            const state = states[index % states.length]!;
            const post = noted(key, state, summary);
            const expected = plainNoted(key, state, summary);
            const answer = plainChecks([yield* Check.postCheck(repository, head, post)]);
            expect(isDeepStrictEqual(answer, [expected]), `answer ${index}, ${width}`).toBe(true);
            expect(isDeepStrictEqual(yield* shownAs(key), [expected]), `read ${index}`).toBe(true);
          }

          const before = yield* shownAs(key);
          const long = filled(`${marker} ${text}`, 60_001, width);
          let refused: unknown;
          try {
            Reflect.apply(Check.postCheck, undefined, [
              repository,
              head,
              { name: key, state: "Passed", summary: long },
            ]);
          } catch (error) {
            refused = error;
          }
          expect(refused, "60,001 bytes").toBeInstanceOf(Error);
          expect(String(refused)).not.toContain(marker);
          expect(isDeepStrictEqual(yield* shownAs(key), before)).toBe(true);
          yield* done("PC9");
        }).pipe(Effect.provide(subject.host(seed, withMost(5)))),
      run,
    );
  });
};
