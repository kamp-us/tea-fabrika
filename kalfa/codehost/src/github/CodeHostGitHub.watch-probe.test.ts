import { expect, expectTypeOf, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import { BranchName } from "@kalfa/git/Ref";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Clock, Context, Deferred, Duration, Effect, Exit, Layer, Match, Option } from "effect";
import { PubSub, Queue, Ref, Schedule, Stream } from "effect";
import { TestClock } from "effect/testing";
import { ghost } from "../Author.ts";
import { type ChangeRequest, type ChangeRequestId, Filter, Open, SourceBranch } from "../ChangeRequest.ts";
import { Check, CheckName, CheckSet, type CheckState } from "../Check.ts";
import { changeId, withMost } from "../CodeHost.test-support.ts";
import { CodeHost } from "../CodeHost.ts";
import type { ReadError } from "../Errors.ts";
import { AccountId, HostAccount } from "../HostAccount.ts";
import { Read } from "../Read.ts";
import { RepositoryPath } from "../RepositoryPath.ts";
import { Approve, ReviewList } from "../Review.ts";
import { NEVER_WAIT, OnePull, onePull, pullPages, raw, recorded, sent, toPull } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import * as Replies from "./ReviewChecks.test-support.ts";

// Synthetic keys only. The driver invokes today's get; it is not a client watch or a webhook contract.
type Delivery = { readonly repository: RepositoryPath } & (
  | { readonly _tag: "pull_request"; readonly number: ChangeRequestId["number"] }
  | { readonly _tag: "pull_request_review"; readonly number: ChangeRequestId["number"] }
  | { readonly _tag: "status"; readonly sha: CommitId }
  | { readonly _tag: "check_run"; readonly check_run: { readonly head_sha: CommitId } }
);
type Matches = (delivery: Delivery) => boolean;
interface Source {
  readonly deliveries: PubSub.PubSub<Delivery>;
  readonly matches: Matches;
}

const probe = <A>(answer: Effect.Effect<A, ReadError, CodeHost>, poll: Duration.Duration, source?: Source) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const ticks = Stream.fromSchedule(Schedule.spaced(poll));
      const triggers =
        source === undefined
          ? ticks
          : Stream.merge(
              ticks,
              Stream.fromSubscription(yield* PubSub.subscribe(source.deliveries)).pipe(Stream.filter(source.matches)),
            );
      return Stream.fromEffect(answer).pipe(
        Stream.concat(triggers.pipe(Stream.mapEffect(() => answer))),
        Stream.changes,
      );
    }),
  );

const repository = RepositoryPath.make("probe/example");
const otherCase = RepositoryPath.make("Probe/example");
const id = changeId(repository, 7);
const otherNumber = changeId(repository, 8).number;
const commit = CommitId.make("a".repeat(40));
const otherCommit = CommitId.make("b".repeat(40));
const pullEvent = { _tag: "pull_request", repository, number: id.number } as const satisfies Delivery;
const reviewEvent = { _tag: "pull_request_review", repository, number: id.number } as const satisfies Delivery;
const statusEvent = { _tag: "status", repository, sha: commit } as const satisfies Delivery;
const runEvent = { _tag: "check_run", repository, check_run: { head_sha: commit } } as const satisfies Delivery;

const matchesPull = (detail: boolean): Matches =>
  Match.type<Delivery>().pipe(
    Match.tag("pull_request", (event) => event.repository === repository && (!detail || event.number === id.number)),
    Match.orElse(() => false),
  );
const matchesReview: Matches = Match.type<Delivery>().pipe(
  Match.tag("pull_request_review", (event) => event.repository === repository && event.number === id.number),
  Match.orElse(() => false),
);
const matchesCheck: Matches = Match.type<Delivery>().pipe(
  Match.tags({
    status: (event) => event.repository === repository && event.sha === commit,
    check_run: (event) => event.repository === repository && event.check_run.head_sha === commit,
  }),
  Match.orElse(() => false),
);

const ask = <A>(read: Read<A>) => CodeHost.use((host) => host.get(read));
const detail = ask(Read.changeRequest(id));
const list = ask(Read.changeRequests(repository, new Filter({ states: ["Open"] })));
const reviews = ask(Read.reviews(id));
const checks = ask(Read.checks(repository, commit));

it("type: P1 CodeHostGitHub reads keep their answers and ReadError through the probe", () => {
  const poll = Duration.seconds(30);
  expectTypeOf(probe(detail, poll)).toEqualTypeOf<Stream.Stream<Option.Option<ChangeRequest>, ReadError, CodeHost>>();
  expectTypeOf(probe(list, poll)).toEqualTypeOf<Stream.Stream<ReadonlyArray<ChangeRequest>, ReadError, CodeHost>>();
  expectTypeOf(probe(reviews, poll)).toEqualTypeOf<Stream.Stream<ReviewList, ReadError, CodeHost>>();
  expectTypeOf(probe(checks, poll)).toEqualTypeOf<Stream.Stream<CheckSet, ReadError, CodeHost>>();
});

const pull = new Open({
  id,
  source: new SourceBranch({ repository: Option.some(repository), name: BranchName.make("topic") }),
  target: BranchName.make("main"),
  newest: commit,
  title: "Before",
  description: "",
  author: ghost,
});
const edited = new Open({ ...pull, title: "After" });
const approved = new Approve({ commit, reviewer: new HostAccount({ id: AccountId.make(1), name: "reviewer" }) });
const checkSet = (state: CheckState) => CheckSet.from([new Check({ name: CheckName.make("build"), state })]);
const statusReplies = (state: string) => [
  Replies.pages(Replies.STATUS, Replies.statusPage(commit, Replies.statusAt("build", state))),
  Replies.pages(Replies.RUNS, Replies.runPage()),
];
const runReplies = (status: string, conclusion: string | null) => [
  Replies.pages(Replies.STATUS, Replies.statusPage(commit)),
  Replies.pages(Replies.RUNS, Replies.runPage(Replies.runRow(commit, "build", status, conclusion))),
];

const pullPath = `/repos/${repository}/pulls`;
const checksPath = `/repos/${repository}/commits/${commit}`;
const detailPath = `${pullPath}/${id.number}`;
const checksPaths = [`${checksPath}/status`, `${checksPath}/check-runs`];
type Answers = ReadonlyArray<GitHubTest.Answer>;
const observe = Effect.fnUntraced(function* <A>(
  answer: Effect.Effect<A, ReadError, CodeHost>,
  initial: Answers,
  paths: ReadonlyArray<string>,
  options?: { readonly source?: Source; readonly poll?: Duration.Input },
) {
  const held = yield* Ref.make(initial);
  const fake = GitHubTest.layer(
    initial.map(({ route }) => ({
      route,
      reply: (request) => {
        const answer = Ref.getUnsafe(held).find((each) => each.route === route);
        if (answer === undefined) throw new Error(`Missing probe reply for ${route}`);
        return answer.reply(request);
      },
    })),
    options?.poll === undefined ? NEVER_WAIT : { ...NEVER_WAIT, poll: options.poll },
  );
  const context = yield* Layer.build(CodeHostGitHub.layer(withMost(10)).pipe(Layer.provideMerge(recorded(fake))));
  const { poll } = Context.get(context, GitHub.GitHub);
  const times = yield* Ref.make<ReadonlyArray<number>>([]);
  const read = Clock.currentTimeMillis.pipe(
    Effect.tap((now) => Ref.update(times, (all) => [...all, now])),
    Effect.andThen(answer),
  );
  const first = yield* Deferred.make<A>();
  const next = yield* Queue.unbounded<A>();
  const fiber = yield* probe(read, poll, options?.source).pipe(
    Stream.runForEach((value) =>
      Deferred.succeed(first, value).pipe(
        Effect.flatMap((initial) => (initial ? Effect.void : Queue.offer(next, value))),
      ),
    ),
    Effect.provideContext(context),
    Effect.forkScoped({ startImmediately: true }),
  );
  const assertReads = Effect.fnUntraced(function* (...expectedTimes: ReadonlyArray<number>) {
    expect(yield* Ref.get(times), "read start times").toEqual(expectedTimes);
    expect(
      (yield* Effect.provideContext(sent, context)).map(({ route, path }) => [route, path]),
      "request routes and targets",
    ).toEqual(expectedTimes.flatMap(() => initial.map(({ route }, index) => [route, paths[index]])));
  });
  expect(yield* Deferred.isDone(first), "first answer before moving the clock").toBe(true);
  return { first: yield* Deferred.await(first), next, fiber, assertReads, held };
});

const version = <A>(value: A, ...answers: Answers) => ({ value, answers });
type Version<A> = ReturnType<typeof version<A>>;
const deliveryCase = <A>(
  name: string,
  answer: Effect.Effect<A, ReadError, CodeHost>,
  paths: ReadonlyArray<string>,
  matches: Matches,
  [event, ...otherKeys]: readonly [Delivery, ...Array<Delivery>],
  before: Version<NoInfer<A>>,
  after: Version<NoInfer<A>>,
) =>
  it.effect(`scenario: P2/P3 ${name} rereads only after the matching delivery`, () =>
    Effect.gen(function* () {
      const unrelated = [{ ...event, repository: otherCase }, ...otherKeys];
      expect(matches(event)).toBe(true);
      for (const wrong of unrelated) expect(matches(wrong), JSON.stringify(wrong)).toBe(false);

      const deliveries = yield* PubSub.unbounded<Delivery>();
      const seen = yield* observe(answer, before.answers, paths, { source: { deliveries, matches } });
      expect(seen.first).toEqual(before.value);
      yield* seen.assertReads(0);
      for (const wrong of unrelated) yield* PubSub.publish(deliveries, wrong);
      yield* TestClock.adjust("1 second");
      yield* seen.assertReads(0);
      yield* Ref.set(seen.held, after.answers);
      yield* PubSub.publish(deliveries, event);
      yield* TestClock.adjust("0 millis");
      expect(yield* Queue.poll(seen.next)).toEqual(Option.some(after.value));
      expect(yield* Queue.size(seen.next)).toBe(0);
      yield* seen.assertReads(0, 1000);
    }),
  );

deliveryCase(
  "changeRequest / pull_request",
  detail,
  [detailPath],
  matchesPull(true),
  [pullEvent, { ...pullEvent, number: otherNumber }, reviewEvent],
  version(Option.some(pull), onePull(toPull(pull))),
  version(Option.some(edited), onePull(toPull(edited))),
);
deliveryCase(
  "changeRequests / pull_request",
  list,
  [pullPath],
  matchesPull(false),
  [{ ...pullEvent, number: otherNumber }, reviewEvent],
  version([pull], pullPages([[toPull(pull)]])),
  version([], pullPages([[{ ...toPull(pull), draft: true }]])),
);
deliveryCase(
  "reviews / pull_request_review",
  reviews,
  [`${detailPath}/reviews`],
  matchesReview,
  [reviewEvent, { ...reviewEvent, number: otherNumber }, pullEvent],
  version(new ReviewList({ reviews: [] }), Replies.pages(Replies.REVIEWS, [])),
  version(new ReviewList({ reviews: [approved] }), Replies.pages(Replies.REVIEWS, [Replies.reviewRow(approved, 1)])),
);
deliveryCase(
  "checks / status",
  checks,
  checksPaths,
  matchesCheck,
  [statusEvent, { ...statusEvent, sha: otherCommit }, pullEvent],
  version(checkSet("Pending"), ...statusReplies("pending")),
  version(checkSet("Passed"), ...statusReplies("success")),
);
deliveryCase(
  "checks / check_run",
  checks,
  checksPaths,
  matchesCheck,
  [runEvent, { ...runEvent, check_run: { head_sha: otherCommit } }, pullEvent],
  version(checkSet("Pending"), ...runReplies("queued", null)),
  version(checkSet("Passed"), ...runReplies("completed", "success")),
);

for (const [label, options, interval] of [
  ["default", {}, 30_000],
  ["configured", { poll: "4 seconds" }, 4000],
] as const) {
  it.effect(`scenario: P4 checks without deliveries use the ${label} fake interval and skip equal answers`, () =>
    Effect.gen(function* () {
      const seen = yield* observe(checks, statusReplies("pending"), checksPaths, options);
      expect(seen.first).toEqual(checkSet("Pending"));
      yield* seen.assertReads(0);
      yield* TestClock.adjust(Duration.millis(interval - 1));
      yield* seen.assertReads(0);
      yield* TestClock.adjust("1 millis");
      yield* seen.assertReads(0, interval);
      yield* Ref.set(seen.held, statusReplies("success"));
      yield* TestClock.adjust(Duration.millis(interval));
      yield* seen.assertReads(0, interval, 2 * interval);
      expect(yield* Queue.poll(seen.next)).toEqual(Option.some(checkSet("Passed")));
      expect(yield* Queue.size(seen.next)).toBe(0);
    }),
  );
}

it.effect("scenario: P5 a timed 503 ends the probe with HostUnavailable", () =>
  Effect.gen(function* () {
    const seen = yield* observe(detail, [onePull(toPull(pull))], [detailPath]);
    expect(seen.first).toEqual(Option.some(pull));
    yield* Ref.set(seen.held, [raw(OnePull.route, 503, "")]);
    yield* TestClock.adjust("30 seconds");
    yield* seen.assertReads(0, 30_000);
    const exit = seen.fiber.pollUnsafe();
    expect(exit && Exit.findErrorOption(exit), "probe ended on the read error").toMatchObject({
      _tag: "Some",
      value: { _tag: "HostUnavailable" },
    });
    expect(yield* Queue.size(seen.next)).toBe(0);
  }),
);

it.effect("scenario: ordinary GitHub.call reads a synthetic 304 as Undecodable", () =>
  Effect.gen(function* () {
    const exit = yield* GitHub.call(OnePull, {
      params: { owner: "probe", repo: "example", pull_number: id.number },
    }).pipe(Effect.provide(GitHubTest.layer([raw(OnePull.route, 304, "")])), Effect.exit);
    expect(Exit.findErrorOption(exit)).toMatchObject({
      _tag: "Some",
      value: { _tag: "GitHubError", reason: { _tag: "Undecodable", side: "answer" } },
    });
  }),
);
