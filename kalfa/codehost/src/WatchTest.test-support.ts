import { describe, expect, it } from "@effect/vitest";
import type { CommitId } from "@kalfa/git/CommitId";
import {
  Arbitrary,
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  type Layer,
  Match,
  Option,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";

import * as Author from "./Author.ts";
import * as ChangeRequest from "./ChangeRequest.ts";
import type * as Check from "./Check.ts";
import {
  changeId,
  forms,
  hostErrors,
  path,
  plain,
  SEED,
  shown,
  traced,
  withMost,
} from "./CodeHost.test-support.ts";
import { CodeHost } from "./CodeHost.ts";
import * as Errors from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import { Read, type Name } from "./Read.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";
import * as Review from "./Review.ts";
import { check, plainChecks, plainReviews, reviewCheckScene } from "./ReviewCheck.test-support.ts";
import type { ReviewCheckSeed } from "./ReviewCheckTest.test-support.ts";
import type * as Settings from "./Settings.ts";

/** The reads and host changes the watch laws use, without depending on a particular adapter. */
export interface WatchSubject<R> {
  readonly host: (seed: ReviewCheckSeed, settings: Settings.Values) => Layer.Layer<CodeHost | R>;
  readonly watch: <A>(read: Read<A>) => Stream.Stream<A, Errors.ReadError, R>;
  readonly add: (row: ChangeRequest.ChangeRequest) => Effect.Effect<void, never, R>;
  readonly change: (row: ChangeRequest.ChangeRequest) => Effect.Effect<void, never, R>;
  readonly addReview: (
    id: ChangeRequest.ChangeRequestId,
    row: Review.Review,
  ) => Effect.Effect<void, never, R>;
  readonly dismissReview: (
    id: ChangeRequest.ChangeRequestId,
    index: number,
  ) => Effect.Effect<void, never, R>;
  readonly setCheck: (
    repository: RepositoryPath,
    commit: CommitId,
    row: Check.Check,
  ) => Effect.Effect<void, never, R>;
  readonly fail: (
    name: Name,
    error: Option.Option<Errors.ReadError>,
  ) => Effect.Effect<void, never, R>;
}

export const WATCH_LAWS: ReadonlyArray<string> = ["CW2", "CW3", "CW4", "CW5", "CW6"];

const get = <A>(read: Read<A>) => CodeHost.use((host) => host.get(read));
const all = new ChangeRequest.Filter({});
const drafts = new ChangeRequest.Filter({ states: ["Draft"] });
const draw = reviewCheckScene.pipe(
  Arbitrary.map((world) => ({
    ...world,
    first: world.seed.changeRequests.find(Schema.is(ChangeRequest.Draft)),
  })),
);
const markers = {
  title: 'private title "\n',
  description: "private description \\n",
  author: 'private author "\\',
  check: 'private check "\\',
  reviewer: 'private reviewer "\n',
  cause: 'private cause "\n',
};
const cause = Redacted.make(markers.cause);

export const watchSuite = <R>(
  name: string,
  subject: WatchSubject<R>,
  options: { readonly runs: number; readonly timeout: number },
  done: (id: string) => Effect.Effect<void>,
): void => {
  const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
  const { watch, add, change, addReview, dismissReview, setCheck, fail } = subject;
  const answers = <A, B>(
    read: Read<A>,
    show: (answer: A) => B,
    writes: ReadonlyArray<Effect.Effect<void, Errors.ReadError, CodeHost | R>>,
    expected: ReadonlyArray<B>,
  ) =>
    Effect.scoped(
      Effect.gen(function* () {
        const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
        const initial = yield* pull;
        expect(initial.map(show)).toEqual([show(yield* get(read))]);
        expect(initial.map(show)).toEqual(expected.slice(0, 1));
        for (const write of writes) yield* write;
        for (const next of expected.slice(1)) expect((yield* pull).map(show)).toEqual([next]);
      }),
    );

  describe(`${name}: the watch laws of a code host adapter`, () => {
    it.effect.prop(
      "CW2 first answer matches get, then exactly each different answer arrives in order",
      { world: draw },
      ({ world }) => {
        const { first, seed, id, repository, head, marker, request, approval } = world;
        if (first === undefined || !Author.Author.guards.Account(first.author))
          return Effect.die("the world holds an authored draft");
        const original = first;
        const renamed = new ChangeRequest.Draft({
          ...original,
          author: new Author.Account({
            account: new HostAccount.HostAccount({
              id: first.author.account.id,
              name: `${marker} renamed`,
            }),
          }),
        });
        const revised = new ChangeRequest.Draft({ ...renamed, title: `${marker} revised` });
        const sentinel = new ChangeRequest.Draft({ ...original, title: `${marker} sentinel` });
        const requestRead = Read.changeRequest(id);
        const one = [
          add(original),
          change(new ChangeRequest.Draft(original)),
          change(renamed).pipe(
            Effect.andThen(
              Effect.gen(function* () {
                expect(Option.map(yield* get(requestRead), plain)).toEqual(
                  Option.some(plain(renamed)),
                );
              }),
            ),
          ),
          change(revised),
          change(original),
          change(sentinel),
        ];
        const pending = check(marker, "Pending");
        const passed = check(marker, "Passed");
        const failed = check(marker, "Failed");
        return Effect.gen(function* () {
          yield* answers(requestRead, (row) => Option.map(row, plain), one, [
            Option.none(),
            ...[original, revised, original, sentinel].map((row) => Option.some(plain(row))),
          ]);
          yield* answers(
            Read.reviews(id),
            (rows) => plainReviews(rows.reviews),
            [addReview(id, request), addReview(id, approval), dismissReview(id, 0)],
            [
              [],
              plainReviews([request]),
              plainReviews([request, approval]),
              plainReviews([approval]),
            ],
          );
          const set = (row: Check.Check) => setCheck(repository, head, row);
          yield* answers(
            Read.checks(repository, head),
            (rows) => plainChecks(rows.checks),
            [set(pending), set(check(marker, "Pending")), set(passed), set(pending), set(failed)],
            [[], ...[pending, passed, pending, failed].map((row) => plainChecks([row]))],
          );
          yield* done("CW2");
        }).pipe(Effect.provide(subject.host({ ...seed, changeRequests: [] }, withMost(10))));
      },
      run,
    );

    it.effect.prop(
      "CW3 watches keep exact targets, filter and order answers, and fail beyond each list limit",
      { world: draw },
      ({ world }) => {
        const {
          first,
          seed,
          id,
          beside,
          across,
          unheldId,
          repository,
          head,
          earlier,
          fork,
          marker,
          most,
          approval,
        } = world;
        if (first === undefined) return Effect.die("the world holds a request");
        const alias = path(repository.toLowerCase());
        const draft = (id: ChangeRequest.ChangeRequestId) =>
          new ChangeRequest.Draft({ ...first, id });
        const open = new ChangeRequest.Open({ ...first, _tag: "Open" });
        const low = draft(id);
        const high = draft(beside);
        const side = draft(across);
        const differentlyCased = draft(changeId(alias, id.number));
        const pending = check(marker, "Pending");
        const passed = check(marker, "Passed");
        const label = (rows: ReadonlyArray<ChangeRequest.ChangeRequest>) => rows.map(plain);
        const targets = Effect.gen(function* () {
          yield* answers(
            Read.changeRequests(repository, drafts),
            label,
            [
              add(high),
              change(new ChangeRequest.Draft(high)),
              change(new ChangeRequest.Open({ ...high, _tag: "Open" })),
              add(side),
              add(differentlyCased),
              add(low),
              change(high),
              change(open),
            ],
            [[], label([high]), [], label([low]), label([low, high]), label([high])],
          );
          yield* answers(
            Read.changeRequest(id),
            (row) => Option.map(row, plain),
            [
              change(new ChangeRequest.Draft({ ...differentlyCased, title: marker })),
              change(new ChangeRequest.Draft({ ...high, title: marker })),
              change(low),
            ],
            [Option.some(plain(open)), Option.some(plain(low))],
          );
          yield* answers(
            Read.checks(repository, head),
            (rows) => plainChecks(rows.checks),
            [
              setCheck(repository, earlier, passed),
              setCheck(world.other, head, passed),
              setCheck(alias, head, passed),
              setCheck(repository, head, pending),
            ],
            [[], plainChecks([pending])],
          );
          for (const read of [Read.reviews(unheldId), Read.checks(repository, fork)]) {
            expect(yield* Effect.flip(Stream.runHead(watch<unknown>(read)))).toEqual(
              new Errors.HostRefused({ reason: "missing" }),
            );
          }
        }).pipe(
          Effect.provide(
            subject.host(
              {
                ...seed,
                changeRequests: [],
                commits: [...seed.commits, { repository: alias, commit: head }],
              },
              withMost(10),
            ),
          ),
        );
        const cross = <A>(read: Read<A>, writes: ReadonlyArray<Effect.Effect<void, never, R>>) =>
          Effect.scoped(
            Effect.gen(function* () {
              const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
              expect(yield* pull).toEqual([yield* get(read)]);
              for (const write of writes.slice(0, most - 1)) {
                yield* write;
                yield* pull;
              }
              for (const write of writes.slice(most - 1)) yield* write;
              const limit = Option.some(new Errors.TooMany({ most }));
              const refused = yield* Effect.result(get(read));
              yield* fail(read.name, Option.some(new Errors.HostRefused({ reason: "denied" })));
              expect(Result.getFailure(yield* Effect.result(pull))).toEqual(limit);
              expect(Result.getFailure(refused)).toEqual(limit);
              yield* fail(read.name, Option.none());
            }),
          );
        return Effect.gen(function* () {
          yield* targets;
          yield* Effect.gen(function* () {
            yield* cross(
              Read.changeRequests(repository, all),
              Array.from({ length: most }, (_, index) =>
                add(draft(changeId(repository, id.number + index + 1))),
              ),
            );
            yield* addReview(id, approval);
            yield* cross(
              Read.reviews(id),
              Array.from({ length: most }, () => addReview(id, approval)),
            );
            yield* setCheck(repository, head, pending);
            yield* cross(
              Read.checks(repository, head),
              Array.from({ length: most }, (_, index) =>
                setCheck(repository, head, check(`${marker}-${index}`, "Pending")),
              ),
            );
          }).pipe(Effect.provide(subject.host({ ...seed, changeRequests: [low] }, withMost(most))));
          yield* done("CW3");
        });
      },
      run,
    );

    it.effect.prop(
      "CW4 an initially or briefly failing watch stops with the full error get gives",
      { world: draw },
      ({ world }) => {
        const { first, seed, id, repository, head, marker, approval } = world;
        if (first === undefined) return Effect.die("the world holds a draft");
        const reads: ReadonlyArray<Read<unknown>> = [
          Read.changeRequest(world.id),
          Read.changeRequests(world.repository, all),
          Read.reviews(world.id),
          Read.checks(world.repository, world.head),
        ];
        return Effect.gen(function* () {
          for (const read of reads) {
            for (const fixture of hostErrors) {
              const error = Match.valueTags(fixture, {
                HostUnavailable: () => new Errors.HostUnavailable({ cause }),
                HostRefused: ({ reason }) => new Errors.HostRefused({ reason, cause }),
                HostUnreadable: () => new Errors.HostUnreadable({ cause }),
              });
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const pull = yield* Stream.toPull(watch(read));
                  expect(yield* pull).toEqual([yield* get(read)]);
                  yield* fail(read.name, Option.some(error));
                  const failed = yield* Effect.flip(get(read));
                  expect(failed).toBe(error);
                  expect(yield* Effect.flip(Stream.runHead(watch(read)))).toBe(failed);
                  yield* fail(read.name, Option.none());
                  yield* change(
                    new ChangeRequest.Draft({ ...first, title: `${marker} recovered` }),
                  );
                  yield* addReview(id, approval);
                  yield* setCheck(repository, head, check(marker, "Passed"));
                  expect(Option.getOrUndefined(Result.getFailure(yield* Effect.result(pull)))).toBe(
                    failed,
                  );
                  expect(
                    Option.getOrUndefined(Result.getFailure(yield* Effect.result(pull))),
                    "the same pull still fails after recovery",
                  ).toBe(failed);
                  expect(yield* Stream.runHead(watch(read))).toEqual(Option.some(yield* get(read)));
                }),
              ).pipe(Effect.provide(subject.host(seed, withMost(10))));
            }
          }
          yield* done("CW4");
        });
      },
      run,
    );

    const sample = Arbitrary.sampleEffect(draw, { count: 1, seed: SEED });
    const start = <A, E, R2>(stream: Stream.Stream<A, E, R2>) =>
      Effect.gen(function* () {
        const ready = yield* Deferred.make<A>();
        const fiber = yield* stream.pipe(
          Stream.tap((answer) => Deferred.succeed(ready, answer)),
          Stream.runCollect,
          Effect.forkChild({ startImmediately: true }),
        );
        return { fiber, first: yield* Deferred.await(ready) };
      });

    it.effect(
      "CW5 scenario: consumers subscribe lazily and own their position across take, interruption, reopen and layers",
      () =>
        Effect.gen(function* () {
          const [world] = yield* sample;
          if (world === undefined) return yield* Effect.die("the world was not drawn");
          const { seed, repository, head, marker } = world;
          const stream = watch(Read.checks(repository, head));
          const pending = check(marker, "Pending");
          const passed = check(marker, "Passed");
          const failed = check(marker, "Failed");
          const set = (row: Check.Check) => setCheck(repository, head, row);
          const summary = (answer: Check.CheckSet) => plainChecks(answer.checks);
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* set(pending);
              const short = yield* start(stream.pipe(Stream.take(2)));
              const blocked = yield* start(stream);
              const long = yield* Stream.toPull(stream.pipe(Stream.rechunk(1)));
              expect(short.first).toEqual(blocked.first);
              expect(summary(blocked.first)).toEqual(plainChecks([pending]));
              expect((yield* long).map(summary)).toEqual([plainChecks([pending])]);
              yield* Fiber.interrupt(blocked.fiber);
              const interrupted = yield* Fiber.await(blocked.fiber);
              expect(
                Exit.isFailure(interrupted) && Cause.hasInterruptsOnly(interrupted.cause),
              ).toBe(true);
              yield* set(passed);
              yield* set(failed);
              expect((yield* Fiber.join(short.fiber)).map(summary)).toEqual(
                [pending, passed].map((row) => plainChecks([row])),
              );
              for (const row of [passed, failed])
                expect((yield* long).map(summary)).toEqual([plainChecks([row])]);
              expect(Option.map(yield* Stream.runHead(stream), summary)).toEqual(
                Option.some(plainChecks([failed])),
              );
            }),
          ).pipe(Effect.provide(subject.host(seed, withMost(10))));
          expect(
            Option.map(
              yield* Stream.runHead(stream).pipe(Effect.provide(subject.host(seed, withMost(10)))),
              summary,
            ),
          ).toEqual(Option.some([]));
          yield* done("CW5");
        }),
      options.timeout,
    );

    it.effect(
      "CW6 scenario: one safe lifetime span ends on take, typed failure and interruption",
      () =>
        Effect.gen(function* () {
          const [world] = yield* sample;
          if (world?.first === undefined) return yield* Effect.die("the world holds a request");
          const { id, repository, head, seed } = world;
          const row = new ChangeRequest.Draft({
            ...world.first,
            title: markers.title,
            description: markers.description,
            author: new Author.Account({
              account: new HostAccount.HostAccount({
                id: HostAccount.AccountId.make(1),
                name: markers.author,
              }),
            }),
          });
          const read = Read.changeRequest(id);
          const ask = watch(read);
          const error = new Errors.HostRefused({ reason: "denied", cause });
          const runWatch = Effect.gen(function* () {
            const early = yield* traced(
              Effect.gen(function* () {
                const live = yield* start(ask.pipe(Stream.take(2)));
                yield* change(
                  new ChangeRequest.Draft({ ...row, title: `${markers.title} changed` }),
                );
                return yield* Fiber.join(live.fiber);
              }),
            );
            expect(early.answer).toHaveLength(2);
            const stopped = yield* traced(
              Effect.gen(function* () {
                const live = yield* start(ask);
                yield* fail(read.name, Option.some(error));
                return yield* Effect.flip(Fiber.join(live.fiber));
              }),
            );
            expect(stopped.answer).toBe(error);
            yield* fail(read.name, Option.none());
            const canceled = yield* traced(
              Effect.gen(function* () {
                const live = yield* start(ask);
                yield* Fiber.interrupt(live.fiber);
              }),
            );
            const checks = Read.checks(repository, head);
            yield* setCheck(repository, head, check(markers.check, "Pending"));
            const checked = yield* traced(Stream.runHead(watch(checks)));
            const listed = yield* traced(
              Stream.runHead(watch(Read.changeRequests(repository, all))),
            );
            const review = new Review.Approve({
              commit: head,
              reviewer: new HostAccount.HostAccount({
                id: world.approval.reviewer.id,
                name: markers.reviewer,
              }),
            });
            yield* addReview(id, review);
            const reviewed = yield* traced(Stream.runHead(watch(Read.reviews(id))));
            expect(listed.answer).toEqual(
              Option.some([new ChangeRequest.Draft({ ...row, title: `${markers.title} changed` })]),
            );
            expect(reviewed.answer).toEqual(
              Option.some(new Review.ReviewList({ reviews: [review] })),
            );
            const requestAttributes = {
              "vcs.change.id": String(id.number),
              "kalfa.codehost.repository": repository,
              "kalfa.codehost.read": "changeRequest",
              "kalfa.codehost.found": true,
              "vcs.change.state": "wip",
            };
            for (const [spans, attributes] of [
              [early.spans, requestAttributes],
              [stopped.spans, requestAttributes],
              [canceled.spans, requestAttributes],
              [
                listed.spans,
                {
                  "kalfa.codehost.repository": repository,
                  "kalfa.codehost.read": "changeRequests",
                  "kalfa.codehost.count": 1,
                },
              ],
              [
                reviewed.spans,
                {
                  "vcs.change.id": String(id.number),
                  "kalfa.codehost.repository": repository,
                  "kalfa.codehost.read": "reviews",
                  "kalfa.codehost.count": 1,
                },
              ],
              [
                checked.spans,
                {
                  "vcs.ref.head.revision": head,
                  "kalfa.codehost.repository": repository,
                  "kalfa.codehost.read": "checks",
                  "kalfa.codehost.count": 1,
                },
              ],
            ] as const) {
              expect(spans.map((span) => [span.name, span.status._tag])).toEqual([
                ["codehost.watch", "Ended"],
              ]);
              for (const span of spans) {
                expect(
                  Object.fromEntries(span.attributes),
                  String(attributes["kalfa.codehost.read"]),
                ).toEqual(attributes);
                const visible = [
                  ...shown(span),
                  JSON.stringify([...span.attributes]),
                  JSON.stringify(span.events.map(([name, , attributes]) => [name, attributes])),
                ].join("\n");
                expect(
                  Object.values(markers)
                    .flatMap(forms)
                    .filter((needle) => visible.includes(needle)),
                ).toEqual([]);
                expect(span.events).toEqual([]);
              }
            }
          });
          yield* runWatch.pipe(
            Effect.provide(subject.host({ ...seed, changeRequests: [row] }, withMost(10))),
          );
          yield* done("CW6");
        }),
      options.timeout,
    );
  });
};
