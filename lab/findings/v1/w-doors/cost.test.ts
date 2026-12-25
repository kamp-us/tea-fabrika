/**
 * Experiments 3 and 4, and the door on the way in. What the rule costs (a bug in every step is quiet), the cheapest sign
 * for a host, recovery after the mend, and a replay asked for by a person.
 */
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import { doors, fault } from "./Doors.ts";
import { After, closeAll, folder, kernels, open, refusedByReason, rows, sleep } from "./kit.ts";

afterEach(async () => {
  await closeAll();
  Object.assign(fault, { on: true, everyStep: false, runs: 0 });
});
const [, Before] = kernels[0]!;

describe("what the rule costs", () => {
  it("before: a bug in every step is an outage that the host sees at once", async () => {
    const { Doors, DoorsLive } = doors(Before);
    const dir = folder();
    const p = await open(Before, dir, Doors, DoorsLive);
    fault.everyStep = true;
    expect(await p.how("ok")).toBe("STOPPED");
    expect(await p.stopped()).toBe(true);
    expect(refusedByReason(rows(dir, "steps/p"))).toEqual({});
  });
  it("after: the same bug fails every message, the process says nothing, and a count of refused records by reason shows it", async () => {
    const { Doors, DoorsLive } = doors(After);
    const dir = folder();
    const p = await open(After, dir, Doors, DoorsLive);
    expect(await p.how("ok")).toBe("ok 1");
    expect(refusedByReason(rows(dir, "steps/p"))).toEqual({});
    fault.everyStep = true;
    for (let n = 0; n < 5; n++) expect(await p.how("ok", {}, `m${n}`)).toBe("refused: died");
    expect(await p.stopped()).toBe(false);
    expect(await p.view("count")).toBe("ok 1");
    expect(refusedByReason(rows(dir, "steps/p"))).toEqual({
      "died: Error: a bug in every step": 5,
    });
    // Repetition: the same id again runs nothing and makes no record.
    expect(await p.how("ok", {}, "m0")).toBe("refused: died");
    expect(refusedByReason(rows(dir, "steps/p"))).toEqual({
      "died: Error: a bug in every step": 5,
    });
    // Recovery: the code is mended. The old id keeps its answer, a new id runs.
    fault.everyStep = false;
    expect(await p.how("ok", {}, "m0")).toBe("refused: died");
    expect(await p.how("ok", {}, "m5")).toBe("ok 2");
  });
  it("after: an answer whose step died stays with its request, and `retry` takes it after the mend without doing the work again", async () => {
    const { Doors, DoorsLive } = doors(After);
    const dir = folder();
    const p = await open(After, dir, Doors, DoorsLive);
    await p.how("ask", { mode: "onSuccessDies" });
    await sleep(300);
    const [request] = await p.requests();
    expect(request?.stuck).toMatch(/^died: Error: onSuccess with a bug/);
    await p.retry(request!.id);
    await sleep(200);
    expect((await p.requests())[0]?.stuck).toMatch(/^died:/);
    fault.on = false;
    await p.retry(request!.id);
    await sleep(200);
    expect(await p.requests()).toEqual([]);
    expect([await p.view("count"), fault.runs]).toEqual(["ok 1", 1]);
  });
});

describe("a replay, asked for by a person", () => {
  it("runs the dead message once at a new place, and the old id keeps its answer", async () => {
    const { Doors, DoorsLive } = doors(After);
    const dir = folder();
    const p = await open(After, dir, Doors, DoorsLive);
    expect(await p.how("ok", {}, "good")).toBe("ok 1");
    expect(await p.how("die", {}, "dead")).toBe("refused: died");
    const dead = rows(dir, "steps/p").find(({ type }) => type === "refused")!.body.cursor as number;
    const good = rows(dir, "steps/p").find(({ type }) => type === "step")!.body.cursor as number;
    // Not mended yet: the replay dies too, and is one more refused record.
    expect(await p.run(p.p.replay(dead))).toMatchObject({
      _tag: "refused",
      reason: expect.stringMatching(/^died:/),
    });
    fault.on = false;
    // The same place again gives the first replay's record, and runs nothing.
    const first: any = await p.run(p.p.replay(dead));
    expect(first).toMatchObject({ _tag: "refused" });
    // The replay that died is replayed by its own place.
    const again = await p.run(p.p.replay(first.cursor));
    expect(again).toMatchObject({ _tag: "step" });
    expect(await p.view("count")).toBe("ok 2");
    expect(await p.run(p.p.replay(first.cursor))).toEqual(again);
    expect(await p.view("count")).toBe("ok 2");
    expect(await p.how("die", {}, "dead")).toBe("refused: died");
    // A message that was kept is never replayed.
    expect(await p.run(p.p.replay(good))).toMatchObject({
      _tag: "refused",
      reason: "nothing to replay",
    });
    expect(await p.view("count")).toBe("ok 2");
  });
});

describe.each(kernels)("%s the rule: the door on the way in", (_, K) => {
  it("a migration that throws: the process is not opened, nothing is written, and the old code still opens it", async () => {
    const { Program, State } = K;
    const P = Program.make("m", { inputs: { add: {} }, replies: { add: Schema.Int } });
    const layer = (migrations: object) =>
      P.toLayer(
        Effect.gen(function* () {
          const n = yield* State.make("n", {
            schema: Schema.Int,
            defaultValue: () => 0,
            ...migrations,
          });
          return P.of({ add: () => State.updateAndGet(n, (n) => n + 1) });
        }),
      );
    const dir = folder();
    const a = await open(K, dir, P, layer({}));
    expect(await a.how("add")).toBe("ok 1");
    await a.kill();
    const thrower = {
      migrations: {
        1: State.migration(Schema.Int, () => {
          throw new Error("a migration with a bug");
        }),
      },
    };
    await expect(open(K, dir, P, layer(thrower))).rejects.toThrow(
      /could not be moved to version 1/,
    );
    const b = await open(K, dir, P, layer({}));
    expect(await b.how("add")).toBe("ok 2");
  });
});
