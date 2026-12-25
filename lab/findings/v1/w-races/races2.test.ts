/** The second run: outside work racing its cancel, a handler that waits, and kills on the guarded page. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { afterEach, describe, expect, it } from "vitest";

import { one } from "../../../candidates/joined/test/support.ts";
import { Vault, vaultLayer } from "../candidate2/guards.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import { flat, folder, open, said, until } from "../test/kit.ts";
import { Deploys, deploysLayer } from "../w-outside/Deploys.ts";
import { reset, worker } from "../w-outside/worker.ts";

afterEach(reset);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("5. outside work racing its own cancel", () => {
  const race = async (kind: "R" | "N", rounds: number) => {
    worker.remembers = kind === "R";
    const dir = folder();
    let p = await open(dir, Deploys, deploysLayer(kind === "N" ? "refuse" : "resend"));
    const status = async (job: number) =>
      (await (p.run((p.p.view as any)("read:status", { job })) as Promise<any>)).status as string;
    const seen: Record<string, number> = {};
    const ends: Array<[number, string]> = [];
    for (let round = 0; round < rounds; round++) {
      let release!: () => void;
      worker.hold = new Promise<void>((resolve) => (release = resolve));
      const before = worker.executions;
      const { job } = await p.ask("start", { what: `site ${round}` });
      await until(() => worker.executions === before + 1, 3000);
      const cancel = () => p.how("cancel", { job });
      const answer = () => {
        worker.hold = undefined;
        release();
      };
      let how: string;
      if (round % 2 === 0) {
        answer();
        // A seeded gap of 0 to 7 turns of the event loop, so that the answer sometimes lands first.
        for (let turn = 0; turn < (round / 2) % 8; turn++)
          await new Promise((resolve) => setImmediate(resolve));
        how = await cancel();
      } else {
        const sent = cancel();
        answer();
        how = await sent;
      }
      await until(async () => (await status(job)) !== "running", 3000);
      const end = await status(job);
      ends.push([job, end]);
      const told = /"_tag":"(Ended|NoJob)"/.exec(how)?.[1] ?? "ok";
      const key = `${round % 2 === 0 ? `answer first, gap ${(round / 2) % 8}` : "cancel first"}: ${end}, cancel said ${told}`;
      seen[key] = (seen[key] ?? 0) + 1;
    }
    await sleep(100);
    const check = async (when: string) => {
      const events = said(dir, "p").filter((event: any) => event.ended !== undefined);
      for (const [job, end] of ends) {
        const mine = events.filter((event: any) => event.ended.job === job);
        expect(mine.length, `${when} job ${job}`).toBe(1);
        expect(mine[0].ended.status, `${when} job ${job}`).toBe(end);
        expect(await status(job), `${when} job ${job}`).toBe(end);
      }
    };
    await check("live");
    await p.kill();
    p = await open(dir, Deploys, deploysLayer(kind === "N" ? "refuse" : "resend"));
    await sleep(100);
    await check("reopened");
    await p.kill();
    return seen;
  };
  it("a worker that remembers, 500 jobs, both orders, then a reopen", async () => {
    console.log("5 R:", flat(await race("R", 500)));
  }, 240_000);
  it("a worker that does not remember, 500 jobs, both orders, then a reopen", async () => {
    console.log("5 N:", flat(await race("N", 500)));
  }, 240_000);
});

const how = { waits: true };
const Waiter = Program.make("waiter", {
  inputs: RpcGroup.make(Rpc.make("bump", { payload: {}, success: Schema.Int })),
  outputs: { count: Schema.Int },
});
const waiterLayer = () =>
  Waiter.toLayer(
    Effect.gen(function* () {
      const count = yield* State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
      return {
        outputs: { count: State.get(count) },
        inputs: {
          bump: Effect.fnUntraced(function* () {
            yield* State.update(count, (n) => n + 1);
            if (how.waits) yield* Effect.sleep("1 millis");
            yield* State.update(count, (n) => n + 1);
            return yield* State.get(count);
          }),
        },
      };
    }) as never,
  ) as never;

describe("7. a handler that waits", () => {
  it("stops the process, stops it again on every reopen, and is answered once when the code is mended", async () => {
    const dir = folder();
    how.waits = true;
    let p = await open(dir, Waiter, waiterLayer());
    expect(await p.ask("bump", {}, "ok-before").catch(() => "x")).toBe("x");
    const first = await p.how("bump", {}, "m2");
    const read = await p.tryRead("count");
    console.log("7 first:", first.slice(0, 160), "| read:", flat(read).slice(0, 120));
    await p.kill();
    const again: Array<string> = [];
    for (let i = 0; i < 3; i++) {
      p = await open(dir, Waiter, waiterLayer()).catch((error) => error);
      if (p instanceof Error || (p as any).tryRead === undefined) {
        again.push(`open failed: ${String(p).slice(0, 120)}`);
        continue;
      }
      await sleep(50);
      again.push(flat(await p.tryRead("count")).slice(0, 100));
      await p.kill();
    }
    console.log("7 reopened with the same code:", flat(again));
    how.waits = false;
    p = await open(dir, Waiter, waiterLayer());
    const mended = [await p.how("bump", {}, "ok-before"), await p.how("bump", {}, "m2")];
    console.log("7 mended:", flat(mended).slice(0, 300), "| count:", await p.tryRead("count"));
    expect(await p.read("count")).toBe(4);
    await p.kill();
    how.waits = true;
  }, 60_000);
});

describe("8. a kill at every statement of a save on the guarded page", () => {
  it("statements 1 to 60 and committed writes 1 to 6", async () => {
    const odd: Array<string> = [];
    let fired = 0;
    for (const [grain, points] of [
      ["statement", 60],
      ["commit", 6],
    ] as const)
      for (let point = 1; point <= points; point++) {
        const dir = folder();
        const copy = await one(dir, Vault.program, vaultLayer() as never, { grain });
        await copy.tell("save", { text: "first" }, "m0");
        copy.disk.killAt(point);
        const sent = copy.exit("save", { text: "second" }, "m1").catch(() => "lost");
        await Promise.race([sent, copy.disk.died, sleep(300)]);
        if (copy.disk.dead()) fired++;
        await copy.kill();
        const p = await open(dir, Vault, vaultLayer() as never);
        const state = {
          answer: await p.how("save", { text: "second" }, "m1"),
          notes: (await p.read("notes")).map(({ id }: any) => id),
          lines: await p.read("lines"),
          undo: (await p.read("nextUndo"))._tag,
        };
        const undone = await p.ask("undo", { edit: (await p.read("nextUndo")).edit });
        const left = flat(await p.read("notes"));
        const want = {
          answer: flat({ _id: "Exit", _tag: "Success", value: { id: 2, text: "second" } }),
          notes: [1, 2],
          lines: 2,
          undo: "Ready",
        };
        if (
          flat(state) !== flat(want) ||
          undone !== "undone" ||
          left !== `[{"id":1,"text":"first"}]`
        )
          odd.push(`${grain} ${point}: ${flat(state)} undo ${undone} left ${left}`);
        await p.kill();
      }
    console.log("8 kills fired:", fired);
    expect(odd).toEqual([]);
    expect(fired).toBeGreaterThan(0);
  }, 240_000);
});
