import assert from "node:assert/strict";
import { test } from "node:test";

import { Duration, Predicate, Schema } from "effect";

import { invoke, parseCall, prompts, read } from "./calls.ts";
import * as Entry from "./ChangeRequest.ts";
import type { ChangeRequestLive } from "./ChangeRequestLive.ts";
import { preflight } from "./preflight.ts";
import * as Program from "./program.ts";
import { publish } from "./publish.ts";
import { ReviewWatch } from "./ReviewWatch.ts";
import { run } from "./run.ts";
import type { Checked } from "./verify.ts";

const document = read("changerequest");
const active = read("ten-seconds");
const old = read("one-minute");
const five = Duration.minutes(5);
const thirty = Duration.seconds(30);
const first = prompts[0]!;
const second = prompts[1]!;
const args = { reviewMaxAge: five };

test("one published watch keeps an argument name, with no invocation's value", () => {
  const built = publish(Entry);
  assert.deepEqual(built.watches[0]?.maxAge, { argument: "reviewMaxAge" });
  assert.deepEqual(built.args, { reviewMaxAge: { type: "Duration" } });
  assert.deepEqual(JSON.parse(JSON.stringify(built)), document);

  const incomplete = { ChangeRequest: Entry.ChangeRequest };
  const missing = publish(
    // @ts-expect-error removing the public role while retaining the handler fails the build
    incomplete satisfies Checked<typeof incomplete, typeof ChangeRequestLive>,
  );
  assert.deepEqual(missing.watches, []);
});

test("open PR 42 before PR 41 and keep both ages separate", async () => {
  const queue = Promise.withResolvers<number>();
  const arrived = Promise.withResolvers<void>();
  const order: number[] = [];
  const a = invoke(first, document, active, async () => {
    arrived.resolve();
    const pr = await queue.promise;
    order.push(pr);
    return pr;
  });
  await Promise.race([arrived.promise, a]);
  const b = await invoke(second, document, active, () => {
    order.push(42);
    return 42;
  });
  queue.resolve(41);
  const result = await a;
  assert.deepEqual(order, [42, 41]);
  assert.deepEqual(result, [{ listenerId: "github-0", pullRequest: 41, maxAge: five }]);
  assert.deepEqual(b, [{ listenerId: "github-0", pullRequest: 42, maxAge: thirty }]);
  assert.deepEqual(document, read("changerequest"));
});

test("the 60sec live minimum blocks only the faster call before work, even when start.fab says 10sec", async () => {
  let opened = 0,
    loaded = 0;
  const result = await invoke(first, document, old, () => 41);
  assert.equal(result.length, 1);
  await assert.rejects(
    run(
      document,
      old,
      { reviewMaxAge: thirty },
      () => ++opened,
      async () => {
        loaded++;
        throw Error("Unexpected load");
      },
    ),
    /needs 30s/,
  );
  assert.deepEqual([opened, loaded], [0, 0]);
  assert.equal(preflight(document, old, { reviewMaxAge: Duration.seconds(60) }).length, 1);
});

test("a local listener can take the same watch up to its exact refresh limit", async () => {
  assert.ok(Predicate.hasProperty(active, "changes") && Predicate.isObject(active.changes));
  const local = { ...active.changes, id: "local-0" };
  const exact = { ...local, minRefreshInterval: { seconds: 30, nanos: 0 } };
  for (const changes of [local, exact]) {
    const mail = await invoke(second, document, { changes }, () => 42);
    assert.deepEqual(mail, [{ listenerId: "local-0", pullRequest: 42, maxAge: thirty }]);
  }

  let opened = 0;
  const attempt = (change: object) =>
    invoke(second, document, { changes: { ...exact, ...change } }, () => ++opened);
  for (const mismatch of [
    { event: "pushed" },
    { input: "watch_pushes" },
    { protocol: "review-updates.v2" },
    { continuing: false },
  ]) {
    await assert.rejects(attempt(mismatch), /Incompatible listener for changes/);
  }
  await assert.rejects(
    attempt({ minRefreshInterval: { seconds: 30, nanos: 1 } }),
    /needs 30s, local-0 minimum/,
  );
  assert.equal(opened, 0);
  assert.deepEqual(active, read("ten-seconds"));
});

test("the same lookup works for a fixed age, with no argument at all", () => {
  const [plan] = preflight(read("fixed"), old);
  assert.ok(plan && Duration.equals(plan.maxAge, five));
});

const Mixed = Program.make("mixed", {
  args: { timeToBuild: Schema.Duration, reviewMaxAge: Schema.Duration, title: Schema.String },
  inputs: {},
  events: {},
  outputs: {},
});
const Current = ReviewWatch.forRole("changes", { maxAge: Mixed.args.reviewMaxAge });
test("two duration fields never alias", () => {
  assert.notEqual(Mixed.args.reviewMaxAge, Mixed.args.timeToBuild);
  const published = publish({ Mixed, Current });
  assert.deepEqual(published.watches[0]?.maxAge, { argument: "reviewMaxAge" });
  const [checked] = preflight(published, active, { reviewMaxAge: thirty, timeToBuild: five });
  assert.ok(checked && Duration.equals(checked.maxAge, thirty));
});

test("only a fixed age or a Duration argument from this program can be published", () => {
  assert.throws(() => publish({ Mixed, Current: Entry.CurrentPullRequest }), /own Duration/);
  // The compiler and the publisher must both reject these three declarations.
  for (const Current of [
    // @ts-expect-error a title is not a duration
    ReviewWatch.forRole("changes", { maxAge: Mixed.args.title }),
    // @ts-expect-error a raw schema does not identify a declared field
    ReviewWatch.forRole("changes", { maxAge: Schema.Duration }),
    // @ts-expect-error arbitrary computations are not portable argument references
    ReviewWatch.forRole("changes", { maxAge: () => five }),
  ]) {
    assert.throws(() => publish({ Mixed, Current }), /own Duration|fixed Duration/);
  }
});

test("invalid, missing and untyped ages stop at the boundary", () => {
  for (const token of ["5mni", "0sec", "-3sec", "3", "now"])
    assert.throws(() => parseCall(first.replace("5min", token)));
  assert.throws(() => parseCall(first.replace("--reviewMaxAge 5min", "")));
  for (const value of [
    undefined,
    "30sec",
    30,
    Duration.zero,
    Duration.infinity,
    Duration.seconds(-1),
  ])
    assert.throws(() => preflight(document, active, { reviewMaxAge: value }));
  assert.ok(Duration.equals(parseCall(first.replace("5min", "300sec")).reviewMaxAge, five));
});

test("no hidden expression or misspelled reference and no ambiguous fixed plus reference", () => {
  const base = publish(Entry);
  for (const maxAge of [
    { argument: "missing" },
    { seconds: 300, nanos: 0, argument: "reviewMaxAge" },
    { compute: "duration()" },
  ]) {
    assert.throws(() =>
      preflight({ ...base, watches: base.watches.map((w) => ({ ...w, maxAge })) }, active, args),
    );
  }
  assert.throws(() => preflight(document, {}, args), /Missing listener/);
});

test("try_once can reuse the builder and a different age", async () => {
  const [mail] = await invoke(
    "try_once --ticket 8 --builder @oak --reviewMaxAge 90sec as trial",
    document,
    old,
    () => 43,
  );
  assert.ok(mail && Duration.equals(mail.maxAge, Duration.seconds(90)));
});

test("a stale fixed declaration cannot pass as a reference merely because today's value matches", async () => {
  let opened = 0;
  await assert.rejects(
    run(read("fixed"), active, args, () => ++opened),
    /differs/,
  );
  assert.equal(opened, 0);
});
