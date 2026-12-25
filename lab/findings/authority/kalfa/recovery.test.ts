/**
 * "The handler runs again" and "a second result is saved" are two things. Here the code and the version stay the same,
 * and only a service that the step asks changes. An earlier step has succeeded. The host then stops when `go-1` has its
 * saved answer and lacks the engine's receipt (entry 6), and the service is away while the host opens again.
 *
 * In every case `go-1` keeps its one saved result. What differs is whether the next ordinary input still works.
 */
import { Program, State, Tool } from "@kalfa/program";
import { Effect } from "effect";
import { expect, it } from "vitest";

import {
  folder,
  one,
  program,
  rows,
  saved,
  sleep,
  until,
} from "../../../contenders/today/test/support.ts";

const { Schema } = Program;
const Empty = Schema.Struct({});
const seen = State.make("seen", { schema: Schema.Array(Schema.String), defaultValue: () => [] });

type Fault = "defect" | "typed error";
const setup = (fault: Fault, through: "plainly" | "through a tool") => {
  const service = { away: 0, asked: 0, ran: 0 };
  const ask = Effect.suspend(() => {
    service.asked += 1;
    if (service.away <= 0) return Effect.succeed(service.asked);
    service.away -= 1;
    return fault === "defect"
      ? Effect.die(new Error("the service is away"))
      : Effect.fail("the service is away");
  });
  const tool = Tool.make("ask", {
    parameters: Empty,
    success: Schema.Int,
    execute: () => ask as Effect.Effect<number>,
  });
  const make = (word = "go") =>
    program("p", { go: Empty, note: Empty }, { did: Schema.String }, (d) => ({
      inputs: {
        go: () =>
          Effect.gen(function* () {
            service.ran += 1;
            const n = yield* through === "plainly" ? ask : tool({});
            yield* seen.update((all) => [...all, `${word} ${n}`]);
            yield* Program.emit(d, "did", `${word} ${n}` as never);
          }),
        note: () => seen.update((all) => [...all, "note"]),
      },
    }));
  return { service, make };
};

const results = (dir: string) =>
  rows(dir, "journal/p#").filter(
    ({ body, type }) =>
      type === "message" && body.record.msg._tag === "step_ok" && body.record.msg.cmd.id === "go-1",
  ).length;
const receipts = (dir: string) =>
  rows(dir, "journal/p#").filter(({ type }) => type === "confirmed").length;

/** An earlier step, then `go-1`, then the stop: before its receipt, or after it. */
const stopped = async (
  make: () => ReturnType<ReturnType<typeof setup>["make"]>,
  receipt: boolean,
  killAt = 7,
  version = "1",
) => {
  const dir = folder();
  const p = await one(dir, make(), { version });
  await p.tell("note", {}, "note-0");
  await until(() => receipts(dir) === 1);
  if (!receipt) p.disk.killAt(killAt); // The call before the receipt. The checks below hold it to that.
  await p.tell("go", {}, "go-1").catch(() => undefined);
  if (receipt) await until(() => receipts(dir) === 2);
  await p.kill();
  expect([results(dir), receipts(dir)], "one answer, and the receipt or not").toEqual([
    1,
    receipt ? 2 : 1,
  ]);
  // With a tool in the step the engine writes the receipt before the state, so the state on disk is still the old one.
  expect(saved(dir)).toEqual({ seen: killAt === 7 ? ["note", "go 1"] : ["note"] });
  return dir;
};

const FOREVER = Number.POSITIVE_INFINITY;
it.each([
  // [the service is away for, how it fails, how it is asked, receipt saved?] [runs of the step again, asked again, next input]
  ["no time", 0, "defect", "plainly", false, 1, 1, "works"],
  ["one try", 1, "defect", "plainly", false, 2, 2, "works"],
  ["all tries", FOREVER, "defect", "plainly", false, 4, 4, "NoProcess"],
  ["all tries", FOREVER, "typed error", "plainly", false, 1, 1, "works"],
  ["all tries", FOREVER, "defect", "through a tool", false, 1, 0, "works"],
  ["all tries", FOREVER, "defect", "plainly", true, 0, 0, "works"], // the control
] as const)(
  "away for %s (%s tries), as a %s, asked %s, receipt saved: %s",
  async (_, away, fault, through, receipt, runs, asks, next) => {
    const { make, service } = setup(fault, through);
    const dir = await stopped(make, receipt, through === "plainly" ? 7 : 8); // A tool's answer is one more entry.
    Object.assign(service, { away, asked: 0, ran: 0 });
    const p = await one(dir, make());
    const facts = () => rows(dir, "processes/p").map(({ type }) => type);
    // The recovery is over when the receipt is there, or when the process is gone.
    await until(() => receipts(dir) === 2 || facts().at(-1) === "released");
    const got = await p.tell("note", {}, "note-1").then(
      () => "works",
      (error) => String(error),
    );
    expect(got).toContain(next);
    await sleep(50);
    expect({ runs: service.ran, asks: service.asked }).toEqual({ runs, asks });
    expect(results(dir), "one saved result, whatever ran again").toBe(1);
    expect(await p.said()).toEqual([{ did: "go 1" }]);
    expect(saved(dir)).toEqual({
      seen: next === "works" ? ["note", "go 1", "note"] : ["note", "go 1"],
    });
  },
);

it("changed code under a NEW version name is another case: the host does not open the process, and the old version goes on", async () => {
  const { make } = setup("defect", "plainly");
  const dir = await stopped(make, false);
  await expect(one(dir, make("changed"), { version: "2" })).rejects.toThrow(
    /missing program|registration|version/i,
  );
  const back = await one(dir, make(), { version: "1" });
  expect(await back.tell("note", {}, "note-1")).toBe("done");
  expect(saved(dir)).toEqual({ seen: ["note", "go 1", "note"] });
  expect(results(dir)).toBe(1);
});
