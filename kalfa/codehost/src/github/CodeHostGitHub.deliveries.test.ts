// D0 to D6, D8 and D10: GitHub watches woken by webhook deliveries the app already checked. The layer runs over a fake GitHub that answers
// from cells (Watch.test-support.ts) on the test clock; deliveries come from a test PubSub. No law reaches real GitHub, and the only
// secret is a synthetic one that signs D0's bodies.
import { expect, it } from "@effect/vitest";
import * as Webhook from "@kalfa/github/Webhook";
import {
  Arbitrary,
  DateTime,
  Duration,
  Effect,
  Exit,
  Hash,
  Layer,
  PubSub,
  Ref,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import * as ChangeRequest from "../ChangeRequest.ts";
import {
  between,
  failureWord,
  finished,
  forms,
  SEED,
  shown,
  traced,
  turns,
  withMost,
} from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import type { ReviewCheckSeed } from "../CodeHostTest.test-support.ts";
import { lawsRun, WATCH_LAWS, watches } from "../CodeHostTest.test-support.ts";
import * as Comment from "../Comment.ts";
import * as Issue from "../Issue.ts";
import { type Name, Read } from "../Read.ts";
import { check, reviewCheckScene } from "../ReviewCheck.test-support.ts";
import { sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import {
  bodies,
  caseTwin,
  classes,
  deliver,
  macLayer,
  READ_NAMES,
  secret,
  signed,
} from "./Deliveries.test-support.ts";
import { grantOf } from "./Grants.test-support.ts";
import {
  DefaultBranch,
  grantedEvery,
  hostEvery,
  subject,
  subjectWith,
  type Watched,
} from "./Watch.test-support.ts";

type Delivery = CodeHostGitHub.Delivery;
type World = typeof reviewCheckScene extends Arbitrary.Arbitrary<infer A> ? A : never;

const run = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const watch = <A>(read: Read<A>) =>
  Stream.unwrap(CodeHost.CodeHost.useSync((host) => host.watch(read)));
const get = <A>(read: Read<A>) => CodeHost.CodeHost.use((host) => host.get(read));
const count = Effect.map(sent, (requests) => requests.length);
const all = new ChangeRequest.Filter({});
const closed = new ChangeRequest.Filter({ states: ["Closed"] });

// (c) The interval in whole seconds, and the instant a delivery comes, in thousandths of it, never at either end.
const timing = Arbitrary.all({ seconds: between(1, 3600), into: between(1, 999) });
const instant = (every: Duration.Duration, into: number) =>
  Duration.millis(Math.max(1, Math.floor((Duration.toMillis(every) * into) / 1000)));

/** The world's seed with one draft at the asked id, so every asked read has its target, and no closed change request. */
const seedOf = (world: World): Effect.Effect<ReviewCheckSeed> => {
  const first = world.seed.changeRequests.find(Schema.is(ChangeRequest.Draft));
  return first === undefined
    ? Effect.die("the world holds a draft")
    : Effect.succeed({
        changeRequests: [new ChangeRequest.Draft({ ...first, id: world.id })],
        commits: world.seed.commits,
      });
};

/** The nine reads, each over the world's repository, change request and head commit. */
const readsOf = (world: World): Readonly<Record<Name, Read<unknown>>> => ({
  hostSettings: Read.hostSettings(world.repository),
  changeRequest: Read.changeRequest(world.id),
  changeRequests: Read.changeRequests(world.repository, all),
  reviews: Read.reviews(world.id),
  checks: Read.checks(world.repository, world.head),
  issue: Read.issue(
    new Issue.IssueId({
      repository: world.repository,
      number: Issue.IssueNumber.make(world.id.number),
    }),
  ),
  issues: Read.issues(world.repository, new Issue.Filter({})),
  issueComments: Read.issueComments(
    world.repository,
    new Comment.Filter({ updatedSince: Comment.Since.from(DateTime.makeUnsafe(0)) }),
  ),
  closingIssues: Read.closingIssues(world.repository, closed),
});

const askedOf = (world: World) => ({
  repository: world.repository,
  number: world.id.number,
  sha: world.head,
  otherRepository: world.other,
  otherNumber: world.beside.number,
  otherSha: world.earlier,
});

/** A host over the world's seed, polled every `every`, whose deliveries are what the test publishes to `source`. */
const hostOver = (
  seed: ReviewCheckSeed,
  every: Duration.Duration,
  source: PubSub.PubSub<Delivery> | undefined,
) =>
  hostEvery(every, source === undefined ? undefined : { deliveries: Stream.fromPubSub(source) })(
    seed,
    withMost(10),
  );

// D0. Plant: make `full_name` optional on `pull_request`; read `number` from the top level instead of `pull_request.number`; decode
// `head_sha` as a number.
it.effect.prop(
  "D0 the declared events read GitHub-shaped payloads to the keys a watch is matched by, refuse a body that lacks one of them, and read repository_ruleset with or without a repository",
  {
    owner: between(1, 10_000),
    repo: between(1, 10_000),
    number: between(1, 10_000),
    sha: between(0, 2_147_483_647),
  },
  ({ owner, repo, number, sha }) =>
    Effect.gen(function* () {
      const repository = `owner-${owner}/repo-${repo}`;
      const commit = sha.toString(16).padStart(40, "0");
      const drawn = bodies(repository, number, commit);
      expect(new Set(drawn.map((each) => each.event)), "the generator reaches every event").toEqual(
        new Set([
          "pull_request",
          "pull_request_review",
          "check_run",
          "status",
          "repository",
          "repository_ruleset",
        ]),
      );
      for (const [index, { event, body, decoded, without }] of drawn.entries()) {
        const id = `delivery-${index}`;
        const got = yield* Webhook.verify(
          secret,
          yield* signed(event, id, body),
          CodeHostGitHub.events,
        );
        expect(got, event).toEqual({ id, _tag: event, payload: decoded });
        for (const [key, short] of without) {
          const refused = yield* Effect.exit(
            Webhook.verify(secret, yield* signed(event, id, short), CodeHostGitHub.events),
          );
          expect(
            Exit.isFailure(refused) ? JSON.stringify(refused.cause) : "decoded",
            `${event} without ${key}`,
          ).toContain("BadPayload");
        }
      }
    }).pipe(Effect.provide(macLayer)),
  run,
);

// D1. Plant: compare paths without case; ignore the number for `changeRequest`; match `check_run` by pull number; let `status` not wake
// `checks`; let `repository` wake only `hostSettings`; let `repository_ruleset` wake every read of its repository.
it.effect.prop(
  "D1 each delivery wakes exactly the reads it touches: at a drawn instant before the interval, each class of delivery makes the watched reads call 6 names read once, and no other",
  { world: reviewCheckScene, timing },
  ({ world, timing: { seconds, into } }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const every = Duration.seconds(seconds);
        const seed = yield* seedOf(world);
        const reads = readsOf(world);
        const cases = classes(askedOf(world), (label) => `delivery ${label}`);
        expect(caseTwin(world.repository), "the twin differs from the path").not.toBe(
          world.repository,
        );
        expect(new Set(cases.map((each) => each.delivery._tag)).size, "every event").toBe(6);
        const source = yield* PubSub.unbounded<Delivery>();
        const hosts = yield* Effect.forEach(READ_NAMES, (name) =>
          Effect.gen(function* () {
            const context = yield* Layer.build(hostOver(seed, every, source));
            return yield* Effect.gen(function* () {
              const pull = yield* Stream.toPull(watch(reads[name]).pipe(Stream.rechunk(1)));
              yield* pull;
              const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
              return { name, context, waiting, perRead: yield* count };
            }).pipe(Effect.provide(context));
          }),
        );
        yield* turns;
        yield* TestClock.adjust(instant(every, into));
        for (const { label, delivery, wakes } of cases) {
          const before = yield* Effect.forEach(hosts, ({ context }) =>
            Effect.provide(count, context),
          );
          yield* PubSub.publish(source, delivery);
          yield* turns;
          for (const [index, { name, context, waiting, perRead }] of hosts.entries()) {
            const sentNow = (yield* Effect.provide(count, context)) - (before[index] ?? 0);
            expect(sentNow, `${label} → ${name}`).toBe(wakes.has(name) ? perRead : 0);
            expect(waiting.pollUnsafe(), `${label} → ${name}: equal answers give nothing`).toBe(
              undefined,
            );
          }
        }
      }),
    ),
  run,
);

/** (f) For each read a delivery wakes on its own, a change to its answer and the delivery that matches it. */
const changes = (world: World, row: ChangeRequest.Draft) => {
  const { repository, id, head, marker } = world;
  const changed = new ChangeRequest.Draft({ ...row, title: `${marker} changed` });
  const passed = subject.setCheck(repository, head, check(marker, "Passed"));
  const cases: ReadonlyArray<{
    readonly label: string;
    readonly read: Read<unknown>;
    readonly change: Effect.Effect<void, never, Watched>;
    readonly delivery: Delivery;
  }> = [
    {
      label: "changeRequest by pull_request",
      read: Read.changeRequest(id),
      change: subject.change(changed),
      delivery: deliver.pullRequest("d", repository, id.number),
    },
    {
      label: "changeRequests by pull_request",
      read: Read.changeRequests(repository, all),
      change: subject.change(changed),
      delivery: deliver.pullRequest("d", repository, id.number),
    },
    {
      label: "reviews by pull_request_review",
      read: Read.reviews(id),
      change: subject.addReview(id, world.approval),
      delivery: deliver.review("d", repository, id.number),
    },
    {
      label: "checks by status",
      read: Read.checks(repository, head),
      change: passed,
      delivery: deliver.status("d", repository, head),
    },
    {
      label: "checks by check_run",
      read: Read.checks(repository, head),
      change: passed,
      delivery: deliver.checkRun("d", repository, head),
    },
    {
      label: "hostSettings by repository",
      read: Read.hostSettings(repository),
      change: DefaultBranch.use((branch) => Ref.set(branch, "trunk")),
      delivery: deliver.repository("d", repository),
    },
  ];
  return cases;
};

// D2. Plant: the layer drops `options.deliveries`; the woken read gives the last answer again; the woken path skips `Stream.changes`.
it.effect.prop(
  "D2 a delivery brings a change before the poll, and with no deliveries the poll brings it: for each read woken on its own, the new answer comes at the delivery's instant, and without deliveries at the interval",
  { world: reviewCheckScene, timing },
  ({ world, timing: { seconds, into } }) =>
    Effect.gen(function* () {
      const every = Duration.seconds(seconds);
      const at = instant(every, into);
      const seed = yield* seedOf(world);
      const row = seed.changeRequests.find(Schema.is(ChangeRequest.Draft));
      if (row === undefined) return yield* Effect.die("the seed holds a draft");
      for (const { label, read, change, delivery } of changes(world, row)) {
        for (const woken of [true, false]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const source = yield* PubSub.unbounded<Delivery>();
              const context = yield* Layer.build(hostOver(seed, every, woken ? source : undefined));
              yield* Effect.gen(function* () {
                yield* turns;
                const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
                const [first] = yield* pull;
                const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
                yield* TestClock.adjust(at);
                yield* change;
                yield* PubSub.publish(source, delivery);
                yield* turns;
                if (woken) {
                  const answer = yield* finished(waiting, `${label}: the woken answer`);
                  expect(answer, label).toEqual([yield* get(read)]);
                  expect(answer, `${label}: a new answer`).not.toEqual([first]);
                } else {
                  expect(waiting.pollUnsafe(), `${label}: nothing before the interval`).toBe(
                    undefined,
                  );
                  yield* TestClock.adjust(Duration.subtract(every, at));
                  const answer = yield* finished(waiting, `${label}: the polled answer`);
                  expect(answer, label).toEqual([yield* get(read)]);
                  expect(answer, `${label}: a new answer`).not.toEqual([first]);
                }
              }).pipe(Effect.provide(context));
            }),
          );
        }
      }
    }),
  run,
);

// D3. Plant: build part of the answer from the payload; give an answer on each wake.
it.effect.prop(
  "D3 a delivery is never the answer: a matching delivery with no change on the host reads again and gives nothing, and one whose payload names a state the host does not have changes nothing in the answer",
  { world: reviewCheckScene, timing },
  ({ world, timing: { seconds, into } }) =>
    Effect.gen(function* () {
      const every = Duration.seconds(seconds);
      const seed = yield* seedOf(world);
      const row = seed.changeRequests.find(Schema.is(ChangeRequest.Draft));
      if (row === undefined) return yield* Effect.die("the seed holds a draft");
      // A payload as GitHub sends it, naming a state and title the host does not hold: only its keys are read.
      const claims = {
        repository: { full_name: world.repository },
        pull_request: {
          number: world.id.number,
          state: "closed",
          title: `${world.marker} from payload`,
        },
      };
      const lying: Delivery = { id: "d", _tag: "pull_request", payload: claims };
      for (const { label, read, delivery } of [
        ...changes(world, row),
        {
          label: "changeRequest by a payload that lies",
          read: Read.changeRequest(world.id),
          delivery: lying,
        },
      ]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const source = yield* PubSub.unbounded<Delivery>();
            const context = yield* Layer.build(hostOver(seed, every, source));
            yield* Effect.gen(function* () {
              yield* turns;
              const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
              yield* pull;
              const perRead = yield* count;
              const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
              yield* TestClock.adjust(instant(every, into));
              for (const _ of [1, 2]) {
                yield* PubSub.publish(source, delivery);
                yield* turns;
                expect(waiting.pollUnsafe(), `${label}: an equal answer gives nothing`).toBe(
                  undefined,
                );
              }
              expect(yield* count, `${label}: each delivery reads again`).toBe(3 * perRead);
            }).pipe(Effect.provide(context));
          }),
        );
      }
    }),
  run,
);

// (d) When the grant runs out, in whole seconds, and an interval longer than that.
const expiries = Arbitrary.all({ expires: between(2, 3600), longer: between(2, 3600) });

// D4. Plant: read without the grant's check on the woken path (build the wakes' reads over the ungranted service).
it.effect.prop(
  "D4 a woken read passes the grant's check first: a delivery before the grant runs out reads, and one after it ends the watch HostRefused expired with nothing sent",
  { world: reviewCheckScene, drawn: expiries },
  ({ world, drawn: { expires, longer } }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const every = Duration.seconds(expires + longer);
        const seed = yield* seedOf(world);
        const grant = yield* grantOf(
          world.repository,
          ["read"],
          DateTime.addDuration(yield* DateTime.now, Duration.seconds(expires)),
        );
        const source = yield* PubSub.unbounded<Delivery>();
        const context = yield* Layer.build(
          grantedEvery(every, grant, { deliveries: Stream.fromPubSub(source) })(seed, withMost(10)),
        );
        yield* Effect.gen(function* () {
          yield* turns;
          const read = Read.checks(world.repository, world.head);
          const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
          yield* pull;
          const perRead = yield* count;
          const failing = yield* Effect.forkChild(Effect.flip(Effect.forever(pull)), {
            startImmediately: true,
          });
          const status = deliver.status("d", world.repository, world.head);
          yield* TestClock.adjust(Duration.seconds(expires - 1));
          yield* PubSub.publish(source, status);
          yield* turns;
          expect(yield* count, "a delivery before the grant ran out reads").toBe(2 * perRead);
          expect(failing.pollUnsafe(), "and the watch goes on").toBe(undefined);
          yield* TestClock.adjust(Duration.seconds(2));
          yield* PubSub.publish(source, status);
          yield* turns;
          const error = yield* finished(failing, "the read after the grant ran out");
          expect(failureWord(error)).toBe("HostRefused expired");
          expect(yield* count, "nothing is sent after the grant ran out").toBe(2 * perRead);
        }).pipe(Effect.provide(context));
      }),
    ),
  run,
);

// D5. Plant: any rule that reads outside a pull, gives an answer without a read, or ends the watch when the deliveries end.
const suite = "github watches with deliveries";
/** (e) A side stream of deliveries naming another repository, `other-<n>/repo`, one each seven minutes of the clock. */
const elsewhere = (seed: ReviewCheckSeed) => {
  const other = `other-${Math.abs(Hash.string(seed.commits.map(({ commit }) => commit).join(" "))) % 1000}/repo`;
  const sha = "0".repeat(40);
  const kinds = [
    deliver.pullRequest("e", other, 1),
    deliver.review("e", other, 1),
    deliver.checkRun("e", other, sha),
    deliver.status("e", other, sha),
    deliver.repository("e", other),
    deliver.ruleset("e", other),
  ];
  let next = 0;
  return {
    deliveries: Stream.fromEffectSchedule(
      Effect.sync(() => {
        next += 1;
        return kinds[next % kinds.length] ?? deliver.ruleset("e");
      }),
      Schedule.spaced(Duration.minutes(7)),
    ),
  };
};
watches(suite, subjectWith(elsewhere), { runs: 100, timeout: 60_000 });

it("D5 scenario: deliveries change nothing a caller sees but timing: the GitHub suite with deliveries ran every shared watch law", () => {
  expect(lawsRun(suite)).toEqual(WATCH_LAWS);
});

// D6. Plant: fork the forwarder detached; shut the hub when the source ends (`shutdownOnEnd: true`).
it.effect(
  "D6 scenario: the layer's deliveries live with the layer: they are pulled while it is up and not after, and Stream.empty sends what no option sends",
  () =>
    Effect.gen(function* () {
      const [world] = yield* Arbitrary.sampleEffect(reviewCheckScene, { count: 1, seed: SEED });
      if (world === undefined) return yield* Effect.die("the world was not drawn");
      const seed = yield* seedOf(world);
      const every = Duration.seconds(30);
      const pulls = yield* Ref.make(0);
      const counting = Stream.fromEffectSchedule(
        Effect.as(
          Ref.update(pulls, (n) => n + 1),
          deliver.repository("d", world.other),
        ),
        Schedule.spaced(Duration.seconds(1)),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(hostEvery(every, { deliveries: counting })(seed, withMost(10)));
          yield* turns;
          yield* TestClock.adjust(Duration.seconds(5));
          expect(yield* Ref.get(pulls), "pulled while the layer is up").toBeGreaterThan(0);
        }),
      );
      const closed = yield* Ref.get(pulls);
      yield* TestClock.adjust(Duration.seconds(5));
      expect(yield* Ref.get(pulls), "not pulled after the layer's scope closed").toBe(closed);

      const sends = (options: Parameters<typeof CodeHostGitHub.layer>[1]) =>
        Effect.scoped(
          Effect.gen(function* () {
            const context = yield* Layer.build(hostEvery(every, options)(seed, withMost(10)));
            return yield* Effect.gen(function* () {
              yield* turns;
              const read = Read.checks(world.repository, world.head);
              const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
              yield* pull;
              yield* Effect.forkChild(pull, { startImmediately: true });
              const counts = [yield* count];
              for (const _ of [1, 2]) {
                yield* TestClock.adjust(every);
                counts.push(yield* count);
              }
              return {
                counts,
                requests: (yield* sent).map((each) => [each.route, each.params, each.query]),
              };
            }).pipe(Effect.provide(context));
          }),
        );
      const plain = yield* sends(undefined);
      expect(plain.counts[0], "one read sends its requests").toBeGreaterThan(0);
      expect(
        yield* sends({ deliveries: Stream.empty }),
        "Stream.empty sends what no option sends",
      ).toEqual(plain);
    }),
);

// D8. Plant: annotate the watch span with the delivery id; open a span for each wake.
it.effect.prop(
  "D8 no delivery reaches a span: a woken watch under a recording tracer shows no delivery id and no payload text, has one codehost.watch span and no codehost.get",
  { world: reviewCheckScene, timing, n: between(1, 10_000) },
  ({ world, timing: { seconds, into }, n }) =>
    Effect.gen(function* () {
      const every = Duration.seconds(seconds);
      const seed = yield* seedOf(world);
      const markers = [`delivery-${n}`, `extra-${n}`];
      const payload = {
        repository: { full_name: world.repository },
        sha: world.head,
        extra: markers[1],
      };
      const marked: Delivery = { id: `delivery-${n}`, _tag: "status", payload };
      const read = Read.checks(world.repository, world.head);
      const { answer, spans } = yield* traced(
        Effect.scoped(
          Effect.gen(function* () {
            const source = yield* PubSub.unbounded<Delivery>();
            const context = yield* Layer.build(hostOver(seed, every, source));
            return yield* Effect.gen(function* () {
              yield* turns;
              const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
              yield* pull;
              const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
              yield* TestClock.adjust(instant(every, into));
              yield* subject.setCheck(world.repository, world.head, check(world.marker, "Passed"));
              yield* PubSub.publish(source, marked);
              yield* turns;
              return yield* finished(waiting, "the woken answer");
            }).pipe(Effect.provide(context));
          }),
        ),
      );
      expect(answer, "the delivery woke the read").toHaveLength(1);
      const own = spans.filter((span) => span.name.startsWith("codehost."));
      expect(own.map((span) => span.name)).toEqual(["codehost.watch"]);
      for (const span of spans) {
        const visible = [...shown(span), JSON.stringify([...span.attributes])].join("\n");
        expect(
          markers.flatMap(forms).filter((needle) => visible.includes(needle)),
          span.name,
        ).toEqual([]);
      }
    }),
  run,
);

// D10. Plant: replace the layer's `PubSub` with one shared queue, so each delivery reaches one watch.
it.effect.prop(
  "D10 one delivery reaches every watch of one layer that it touches: with two or more watches on one layer, of one read or of each read, each gives its new answer at the delivery's instant, before the interval",
  { world: reviewCheckScene, timing, copies: between(2, 6) },
  ({ world, timing: { seconds, into }, copies }) =>
    Effect.gen(function* () {
      const every = Duration.seconds(seconds);
      const seed = yield* seedOf(world);
      const row = seed.changeRequests.find(Schema.is(ChangeRequest.Draft));
      if (row === undefined) return yield* Effect.die("the seed holds a draft");
      const cases = changes(world, row);
      const layers = [
        ...cases.map((each) => ({
          label: each.label,
          watched: [each],
          delivery: each.delivery,
        })),
        {
          label: "each read by repository",
          watched: cases,
          delivery: deliver.repository("d", world.repository),
        },
      ];
      for (const { label, watched, delivery } of layers) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const source = yield* PubSub.unbounded<Delivery>();
            const context = yield* Layer.build(hostOver(seed, every, source));
            yield* Effect.gen(function* () {
              yield* turns;
              const waits = yield* Effect.forEach(
                Array.from({ length: copies }, () => watched).flat(),
                ({ read }) =>
                  Effect.gen(function* () {
                    const pull = yield* Stream.toPull(watch(read).pipe(Stream.rechunk(1)));
                    const [first] = yield* pull;
                    const waiting = yield* Effect.forkChild(pull, { startImmediately: true });
                    return { read, first, waiting };
                  }),
              );
              yield* TestClock.adjust(instant(every, into));
              yield* Effect.forEach(watched, ({ change }) => change);
              yield* PubSub.publish(source, delivery);
              yield* turns;
              for (const [index, { read, first, waiting }] of waits.entries()) {
                const which = `${label}: watch ${index + 1} of ${waits.length}`;
                const answer = yield* finished(waiting, which);
                expect(answer, which).toEqual([yield* get(read)]);
                expect(answer, `${which}: a new answer`).not.toEqual([first]);
              }
            }).pipe(Effect.provide(context));
          }),
        );
      }
    }),
  run,
);
