// Throwaway #3764. Can a fresh land ask for a different age on the same PR?
// node --test kalfa/program/prototype/flow-run/calls/ordinary/scope/native/per-run-watch/reused-writer.cases.ts
//
// Real Effect layers, declaration publication and preflight. The host models
// one project, a verified open change and serialized jobs. No fabsh execution,
// process storage, provider, paid work, timer or network delivery.
import assert from "node:assert/strict";
import { test } from "node:test";

import { Duration, Effect, Layer, Schema } from "effect";

import { parseCall, prompts } from "./calls.ts";
import { CurrentPullRequest } from "./ChangeRequest.ts";
import { preflight } from "./preflight.ts";
import { describeOperation, duration, publish } from "./publish.ts";
import * as Entry from "./Push.ts";
import { ReviewWatch } from "./ReviewWatch.ts";
import type { Checked } from "./verify.ts";

// The handler can ask only through the bound service. It never chooses a PR,
// listener, age or writer. No program starts another program here.
const live = Entry.Push.toLayer(
  Effect.gen(function* () {
    const request = yield* Entry.ThroughWriter;
    return Entry.Push.of(() => Effect.as(request.watchReviews, {}));
  }),
);
const document = publish(Entry satisfies Checked<typeof Entry, typeof live>);
type Plan = ReturnType<typeof preflight>[number];

test("push declares its own typed age, even when the other program calls it reviewMaxAge too", () => {
  assert.deepEqual(document.events, {});
  assert.deepEqual(document.args, { reviewMaxAge: { type: "Duration" } });
  assert.deepEqual(document.watches[0]?.maxAge, { argument: "reviewMaxAge" });
  assert.throws(() => publish({ Push: Entry.Push, CurrentPullRequest }), /own Duration argument/);
});

function listener(seconds: number) {
  return {
    changes: {
      ...describeOperation(ReviewWatch),
      id: "local-" + seconds,
      minRefreshInterval: duration(Duration.seconds(seconds)),
    },
  };
}

// Only this saved process writes patch sets or consumes review evidence.
// The job owns its requested age. The process owns the actual subscription.
function open(ticket: string, ended: ReadonlySet<string>) {
  const start = Object.freeze({ ticket, repository: "project/repo", branch: "land/7" });
  const pullRequest = 41;
  const writes: { job: string; head: string }[] = [];
  const reviews: string[] = [];
  let active: { job: string; id: string; listener: string; age: Duration.Duration } | undefined;
  return {
    id: "changerequest-3",
    start,
    pullRequest,
    writes,
    reviews,
    push(job: string, head: string) {
      writes.push({ job, head });
    },
    bind(job: string, plan: Plan) {
      return Layer.succeed(Entry.ThroughWriter)({
        watchReviews: Effect.sync(() => {
          assert.equal(active, undefined);
          const watch = ReviewWatch.inputs.watch_reviews.make({ pullRequest, maxAge: plan.maxAge });
          active = { job, id: job + "/review", listener: plan.listenerId, age: watch.maxAge };
          return watch;
        }),
      });
    },
    get current() {
      return active;
    },
    receive(id: string, listener: string, head: string) {
      if (active?.id !== id || active.listener !== listener || writes.at(-1)?.head !== head)
        return false;
      reviews.push(head);
      return true;
    },
    release(id: string) {
      if (active?.id !== id || !ended.has(active.job)) return false;
      active = undefined;
      return true;
    },
  };
}

for (const minimum of [60, 10]) {
  test(`land stops with PR 41 open at c5, then t7 asks for 30sec (first minimum ${minimum}sec)`, async () => {
    let writer: ReturnType<typeof open> | undefined;
    const ended = new Set<string>();
    const first = prompts[0]!;
    const next = first.replace("5min", "30sec");
    const slow = listener(60);
    const fast = listener(10);

    // Host fixture for fab/build.fab's ordinary argument forward. Each successful
    // launch represents one authorized invocation and one confirmed patch set.
    async function land(job: string, line: string, selected: unknown, head: string) {
      const call = parseCall(line);
      const args = Object.freeze(
        Schema.Struct(Entry.Push.args).make({ reviewMaxAge: call.reviewMaxAge }),
      );
      const [plan] = preflight(document, selected, args);
      assert.ok(plan);
      const owner = (writer ??= open(call.ticket, ended));
      assert.equal(owner.start.ticket, call.ticket);
      owner.push(job, head);
      const handler = live.pipe(Layer.provide(owner.bind(job, plan)));
      await Effect.runPromise(
        Effect.gen(function* () {
          const start = yield* Entry.Push.Start;
          yield* start(args, () => {});
        }).pipe(Effect.scoped, Effect.provide(handler)),
      );
      // Push finished and its layer closed. The job's watch still matters.
      const use = owner.current;
      assert.ok(use);
      assert.equal(owner.release(use.id), false);
      return { owner, job, args, use };
    }

    const a = await land("run-1", first, minimum === 60 ? slow : fast, "c5");
    const start = a.owner.start;
    assert.ok(Duration.equals(a.use.age, Duration.minutes(5)));
    // Final stop, with cancellation settled and no other outstanding work.
    ended.add(a.job);
    assert.ok(a.owner.release(a.use.id));
    assert.equal(a.owner.current, undefined);
    assert.equal(a.owner.pullRequest, 41);
    assert.equal(a.owner.receive(a.use.id, a.use.listener, "c5"), false);

    if (minimum === 60) {
      await assert.rejects(land("refused", next, slow, "wrong"), /needs 30s, local-60 minimum/);
      assert.deepEqual(a.owner.writes, [{ job: a.job, head: "c5" }]);
      assert.equal(a.owner.current, undefined);
    }
    const b = await land("run-2", next, fast, "c6");
    assert.notEqual(a.job, b.job);
    assert.notEqual(a.use.id, b.use.id);
    assert.notEqual(a.args, b.args);
    assert.equal(a.owner, b.owner);
    assert.equal(b.owner.pullRequest, 41);
    assert.equal(a.use.listener === b.use.listener, minimum === 10);
    assert.equal(b.owner.start, start);
    assert.deepEqual(start, { ticket: "7", repository: "project/repo", branch: "land/7" });
    assert.ok(Duration.equals(a.args.reviewMaxAge, Duration.minutes(5)));
    assert.ok(Duration.equals(b.use.age, Duration.seconds(30)));
    assert.deepEqual(b.owner.writes, [
      { job: a.job, head: "c5" },
      { job: b.job, head: "c6" },
    ]);

    // Even with the same listener and correct current head, a canceled
    // subscription cannot deliver to the fresh job or release its watch.
    assert.equal(a.owner.receive(a.use.id, a.use.listener, "c6"), false);
    assert.equal(a.owner.release(a.use.id), false);
    assert.equal(b.owner.current, b.use);
    assert.equal(b.owner.receive(b.use.id, b.use.listener, "c5"), false);
    assert.ok(b.owner.receive(b.use.id, b.use.listener, "c6"));
    assert.deepEqual(b.owner.reviews, ["c6"]);
    ended.add(b.job);
    assert.equal(a.owner.release(a.use.id), false);
    assert.ok(b.owner.release(b.use.id));
  });
}
