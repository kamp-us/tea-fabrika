import { describe, expect, it } from "vitest";

import { folder, one, rows, until } from "../../../candidates/joined/test/support.ts";
import { count, hooks, manual, minute, Timers, timersLayer } from "./Timers.ts";

/** Set when the tests run on the kernel copy with the cure (`cure.mjs`). */
const cured = process.env.W_TIME_CURE === "1";

type Clock = ReturnType<typeof manual>;
const start = async (dir: string, clock: Clock) => {
  const copy = await one(dir, Timers.program as never, timersLayer() as never, {
    extra: clock.layer,
  });
  const read = (output: string) => copy.run((copy.p as any).view(output) as never) as Promise<any>;
  return {
    ...copy,
    read,
    fired: () => read("fired") as Promise<Array<{ id: number; at: number }>>,
  };
};
const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const firedBy = async (p: { fired: () => Promise<Array<unknown>> }, n: number) => {
  await until(async () => (await p.fired()).length >= n, 3000);
  return p.fired();
};

describe("1. reading the time in a handler", () => {
  it("a handler reads the host's clock. The same id again gives the first reply, also after a reopen and at a later time", async () => {
    const dir = folder();
    const clock = manual();
    clock.advance(5000);
    let p = await start(dir, clock);
    expect(await p.tell("stamp", {}, "m1")).toBe(5000);
    clock.advance(4000);
    expect(await p.tell("stamp", {}, "m1")).toBe(5000);
    await p.kill();
    clock.advance(4000);
    p = await start(dir, clock);
    expect(await p.tell("stamp", {}, "m1")).toBe(5000);
    expect(await p.read("ran")).toBe(1);
    // A new id is a new step, with the time of now.
    expect(await p.tell("stamp", {}, "m2")).toBe(13000);
    await p.kill();
  });

  it("control: a handler that reads no clock answers the same", async () => {
    const p = await start(folder(), manual());
    expect(await p.tell("plain", {}, "m1")).toBe(7);
    expect(await p.tell("plain", {}, "m1")).toBe(7);
    expect(await p.read("ran")).toBe(1);
    await p.kill();
  });

  it("the record of a step holds no time: the time a handler read is on record only where the handler put it", async () => {
    const dir = folder();
    const clock = manual();
    clock.advance(1_700_000_000_123);
    const p = await start(dir, clock);
    await p.tell("stamp", {}, "m1");
    await p.kill();
    const steps = rows(dir, "steps/p");
    const text = JSON.stringify(steps.map((row) => row.body));
    // The reply holds it, because the handler answered with it. Nothing else does.
    expect(text.split("1700000000123").length - 1).toBe(1);
    expect(
      steps.every((row) => !("time" in row.body) && typeof (row.body.at ?? 0) === "number"),
    ).toBe(true);
  });
});

describe("1. the time of a step: when the message came, or when the handler ran?", () => {
  it(
    cured
      ? "cured: the handler reads the time its message came, however late it runs"
      : "today: the handler reads the time it runs, so a step that runs again later reads another time",
    async () => {
      const clock = manual();
      clock.advance(5000);
      const p = await start(folder(), clock);
      hooks.inStep = () => clock.clock.advance(4000);
      try {
        expect(await p.tell("stamp", {}, "m1")).toBe(cured ? 5000 : 9000);
      } finally {
        hooks.inStep = undefined;
      }
      await p.kill();
    },
  );
});

describe("2. a timer, 30 minutes", () => {
  it("(a) work that sleeps: a kill at minute 10 makes it fire at minute 40", async () => {
    const dir = folder();
    const clock = manual();
    let p = await start(dir, clock);
    await p.tell("setA", { id: 1 });
    await until(() => clock.sleeping() === 1);
    clock.advance(10 * minute);
    await p.kill();
    p = await start(dir, clock);
    await until(() => clock.sleeping() === 1);
    clock.advance(20 * minute);
    await pause();
    expect(await p.fired()).toEqual([]);
    clock.advance(10 * minute);
    expect(await firedBy(p, 1)).toEqual([{ id: 1, at: 40 * minute }]);
    await p.kill();
  });

  it("(a) late: down from minute 10 to minute 45, it fires at minute 75", async () => {
    const dir = folder();
    const clock = manual();
    let p = await start(dir, clock);
    await p.tell("setA", { id: 1 });
    await until(() => clock.sleeping() === 1);
    clock.advance(10 * minute);
    await p.kill();
    clock.advance(35 * minute);
    p = await start(dir, clock);
    await until(() => clock.sleeping() === 1);
    await pause();
    expect(await p.fired()).toEqual([]);
    clock.advance(30 * minute);
    expect(await firedBy(p, 1)).toEqual([{ id: 1, at: 75 * minute }]);
    await p.kill();
  });

  it("(b) a due time kept in the request: a kill at minute 10, and it fires at minute 30, once", async () => {
    const dir = folder();
    const clock = manual();
    let p = await start(dir, clock);
    await p.tell("setB", { id: 1, minutes: 30 });
    await until(() => clock.sleeping() === 1);
    clock.advance(10 * minute);
    await p.kill();
    p = await start(dir, clock);
    await until(() => clock.sleeping() === 1);
    clock.advance(19 * minute);
    await pause();
    expect(await p.fired()).toEqual([]);
    clock.advance(minute);
    expect(await firedBy(p, 1)).toEqual([{ id: 1, at: 30 * minute }]);
    clock.advance(60 * minute);
    await pause();
    expect(await p.fired()).toEqual([{ id: 1, at: 30 * minute }]);
    await p.kill();
  });

  it("(b) late: reopened at minute 45, it fires at once, once, also over one more reopen", async () => {
    const dir = folder();
    const clock = manual();
    let p = await start(dir, clock);
    await p.tell("setB", { id: 1, minutes: 30 });
    await until(() => clock.sleeping() === 1);
    clock.advance(10 * minute);
    await p.kill();
    clock.advance(35 * minute);
    p = await start(dir, clock);
    expect(await firedBy(p, 1)).toEqual([{ id: 1, at: 45 * minute }]);
    await p.kill();
    p = await start(dir, clock);
    await pause();
    expect(await p.fired()).toEqual([{ id: 1, at: 45 * minute }]);
    await p.kill();
  });

  it("100 timers: side by side with `concurrent`", async () => {
    const clock = manual();
    const p = await start(folder(), clock);
    for (let id = 0; id < 100; id++) await p.tell("setB", { id, minutes: 30 });
    await until(() => clock.sleeping() === 100);
    expect(clock.sleeping()).toBe(100);
    clock.advance(30 * minute);
    expect((await firedBy(p, 100)).length).toBe(100);
    await p.kill();
  });

  it("the queue: with no mode named, a 5 minute timer set after a 30 minute one fires at minute 30", async () => {
    const clock = manual();
    const p = await start(folder(), clock);
    await p.tell("setQ", { id: 1, minutes: 30 });
    await p.tell("setQ", { id: 2, minutes: 5 });
    await until(() => clock.sleeping() === 1);
    await pause();
    expect(clock.sleeping()).toBe(1);
    clock.advance(5 * minute);
    await pause();
    expect(await p.fired()).toEqual([]);
    clock.advance(25 * minute);
    expect(await firedBy(p, 2)).toEqual([
      { id: 1, at: 30 * minute },
      { id: 2, at: 30 * minute },
    ]);
    await p.kill();
  });

  it("dropping: a handler has no way to take a timer back. It sleeps on after `ship`, over a reopen too, and its answer is ignored", async () => {
    const dir = folder();
    const clock = manual();
    let p = await start(dir, clock);
    await p.tell("setB", { id: 1, minutes: 30 });
    await p.tell("ship", { id: 1 });
    await until(() => clock.sleeping() === 1);
    await p.kill();
    const before = count.runs;
    p = await start(dir, clock);
    await until(() => clock.sleeping() === 1);
    // The dropped timer's work began again at the reopen.
    expect(count.runs).toBe(before + 1);
    const steps = rows(dir, "steps/p").length;
    clock.advance(30 * minute);
    await until(() => rows(dir, "steps/p").length > steps);
    expect(await p.fired()).toEqual([]);
    // Its answer is still a step on record.
    expect(rows(dir, "steps/p").length).toBe(steps + 1);
    await p.kill();
  });
});

describe("2. dropping, from the host's side", () => {
  it("the host can drop a timer with `abandon`: the sleep is cut, it never fires, and a reopen does not start it again", async () => {
    const dir = folder();
    const clock = manual();
    let p = await start(dir, clock);
    await p.tell("setB", { id: 1, minutes: 30 });
    await until(() => clock.sleeping() === 1);
    const [request] = (await p.run((p.p as any).requests)) as Array<{
      id: string;
      command: string;
    }>;
    expect(request?.command).toBe("b");
    await p.run((p.p as any).abandon(request!.id));
    await until(() => clock.sleeping() === 0);
    expect(clock.sleeping()).toBe(0);
    await p.kill();
    const before = count.runs;
    p = await start(dir, clock);
    clock.advance(30 * minute);
    await pause();
    expect(count.runs).toBe(before);
    expect(await p.fired()).toEqual([]);
    await p.kill();
  });
});

describe("4. a window: 3 in a minute, with the clock a handler reads", () => {
  it("holds over a kill and a reopen inside the window, and opens when the minute is over", async () => {
    const dir = folder();
    const clock = manual();
    clock.advance(1000 * minute);
    let p = await start(dir, clock);
    const use = async () => [
      await p.tell("use"),
      await p.tell("use"),
      await p.tell("use"),
      await p.tell("use"),
    ];
    expect(await use()).toEqual(["ok", "ok", "ok", "limited"]);
    clock.advance(30_000);
    await p.kill();
    p = await start(dir, clock);
    expect(await p.tell("use")).toBe("limited");
    clock.advance(31_000);
    expect(await use()).toEqual(["ok", "ok", "ok", "limited"]);
    await p.kill();
  });

  it("the same message again is not counted twice, also after the window is over", async () => {
    const dir = folder();
    const clock = manual();
    clock.advance(1000 * minute);
    let p = await start(dir, clock);
    for (const id of ["a", "b", "c"]) expect(await p.tell("use", {}, id)).toBe("ok");
    expect(await p.tell("use", {}, "d")).toBe("limited");
    await p.kill();
    clock.advance(5 * minute);
    p = await start(dir, clock);
    // The record answers: "d" stays limited though the window is long over, and "a" does not use a place.
    expect(await p.tell("use", {}, "d")).toBe("limited");
    expect(await p.tell("use", {}, "a")).toBe("ok");
    for (const id of ["e", "f", "g"]) expect(await p.tell("use", {}, id)).toBe("ok");
    expect(await p.tell("use", {}, "h")).toBe("limited");
    await p.kill();
  });

  it("counterexample: a clock that goes back by more than the window opens it early", async () => {
    const clock = manual();
    clock.advance(1000 * minute);
    const p = await start(folder(), clock);
    for (let i = 0; i < 3; i++) await p.tell("use");
    expect(await p.tell("use")).toBe("limited");
    clock.now -= 2 * minute;
    clock.clock.now = clock.now;
    expect(await p.tell("use")).toBe("ok");
    await p.kill();
  });
});

describe("5. upstream's `Persistence` with a time to live of a minute, over the kernel's state", () => {
  it("works with the clock a handler reads: kept inside the minute, over a reopen too, and gone after it", async () => {
    const dir = folder();
    const clock = manual();
    clock.advance(1000 * minute);
    let p = await start(dir, clock);
    await p.tell("remember", { id: "a" });
    clock.advance(30_000);
    expect(await p.tell("recall", { id: "a" })).toBe("yes");
    await p.kill();
    p = await start(dir, clock);
    expect(await p.tell("recall", { id: "a" })).toBe("yes");
    clock.advance(31_000);
    expect(await p.tell("recall", { id: "a" })).toBe("gone");
    await p.kill();
  });

  it("counterexample, on both kernels: its layer took the host's clock when it was built, so it does not see the step's time", async () => {
    const clock = manual();
    clock.advance(1000 * minute);
    const p = await start(folder(), clock);
    await p.tell("remember", { id: "a" });
    // The message comes inside the minute. The handler runs two minutes later.
    hooks.inStep = () => clock.clock.advance(2 * minute);
    try {
      // By the step's time (on the copy with the cure) it should still be "yes".
      expect(await p.tell("recall", { id: "a" })).toBe("gone");
    } finally {
      hooks.inStep = undefined;
    }
    await p.kill();
  });
});
