import { expect, it } from "@effect/vitest";
import { Clock, Duration, Effect } from "effect";
import { TestClock } from "effect/testing";

import { memoryLedger, placeOf } from "../../../../src/JournalLedger.test-support.ts";
import { Act, life, makeLab, timers } from "../../../../src/laws/timers.test-support.ts";
import * as Program from "../../../../src/Program.ts";
import { duration, project } from "./deadline.ts";
import { check, read, timedContract } from "./fixture.ts";

const policy = check(read("timed"), timedContract);
const limit = duration(policy.data.steps[0]?.args["drain-timeout"]);
const end = Duration.toMillis(limit);

it("decodes the checked argument and rejects malformed times before a restriction", () => {
  expect(policy.diagnostics).toEqual([]);
  expect(end).toBe(900_000);
  expect(Duration.equals(limit, duration("900sec"))).toBe(true);
  for (const bad of ["0sec", "-1min", "15mni", "5", "1.5min", "9007199254740991min"]) {
    expect(() => duration(bad)).toThrow();
  }
});

it.effect("a fresh start beats late timer delivery when the runner recovers", () =>
  Effect.gen(function* () {
    const mini = project();
    const ledger = yield* memoryLedger();
    const lab = yield* makeLab;
    const first = yield* life(timers(lab)(), yield* placeOf(ledger, "timers"));
    // Time looking at the first question is free. Authorization sets the deadline.
    yield* TestClock.adjust(60_000);
    const now = yield* Clock.currentTimeMillis;
    const until = mini.authorize("release", now, limit)!;
    yield* first.send(
      Program.deliver(
        Act.make({
          id: 0,
          calls: [{ _tag: "start", label: 0, when: { _tag: "utc", at: until } }],
          end: "ok",
        }),
        { id: Program.DeliveryId.make("restrict") },
      ),
    );
    yield* first.probe(1);
    yield* first.cut;
    yield* TestClock.adjust(end - 1);
    expect(mini.start("fast", 30, yield* Clock.currentTimeMillis)).toBe("refused");
    expect(mini.start("slow", 300, yield* Clock.currentTimeMillis)).toBe("accepted");
    yield* TestClock.adjust(1);
    expect(lab.fired).toHaveLength(0);
    expect(mini.start("fresh", 30, yield* Clock.currentTimeMillis)).toBe("accepted");
    expect(mini.start("fast", 30, until)).toBe("refused");
    expect(mini.jobs.get("original")).toBe(30);
    expect(mini.outcomes.get("release")).toBe("drain expired");

    // A new attempt has its own identity. The old message cannot release it.
    expect(mini.authorize("release", until, limit)).toBeUndefined();
    expect(mini.authorize("next", until, limit)).toBe(until + end);
    yield* TestClock.adjust(60_000);
    const second = yield* life(timers(lab)(), yield* placeOf(ledger, "timers"));
    yield* second.probe(2);
    yield* second.probe(3);
    expect(lab.fired).toHaveLength(1);
    expect(lab.fired[0]).toMatchObject({ ref: lab.refs.get(0), at: until });
    mini.wake("release", yield* Clock.currentTimeMillis);
    expect(mini.start("another", 30, yield* Clock.currentTimeMillis)).toBe("refused");
    yield* second.end;
  }).pipe(Effect.scoped),
);

it("expiry still wins if a clear plan awaits a person, with or without a timer first", () => {
  for (const delivered of [true, false]) {
    const mini = project();
    mini.authorize("d", 0, limit);
    expect(mini.submit("d", end - 2)).toBe(false);
    mini.jobs.delete("original");
    if (delivered) mini.wake("d", end);
    expect(mini.submit("d", end)).toBe(false);
    expect(mini.outcomes.get("d")).toBe("drain expired");
    expect(mini.start("fast", 30, end)).toBe("accepted");
  }
});

it("a stop releases an unsubmitted drain and a stale answer cannot revive it", () => {
  const mini = project();
  mini.authorize("d", 0, limit);
  mini.stopPolicy("d", 1);
  mini.jobs.delete("original");
  expect(mini.submit("d", 2)).toBe(false);
  expect(mini.start("fast", 30, 2)).toBe("accepted");
});

it("a submitted request survives the policy, but the handler must still meet the cutoff", () => {
  for (const before of [true, false]) {
    const mini = project();
    mini.authorize("d", 0, limit);
    mini.jobs.delete("original");
    expect(mini.submit("d", end - 2)).toBe(true);
    mini.stopPolicy("d", end - 1);
    expect(mini.switchIfClear("d", before ? end - 1 : end)).toBe(before);
    mini.wake("d", end + 10);
    expect(mini.start("fast", 30, end + 10)).toBe(before ? "waiting" : "accepted");
    expect(mini.outcomes.get("d")).toBe(before ? undefined : "refused before switch");
  }
});
