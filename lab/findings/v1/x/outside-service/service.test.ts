/**
 * The worker as a service that a preview can swap. A preview is a copy of the saved folder, opened with a worker
 * that sends nothing. The real recorder is `worker` in `w-outside/worker.ts`: `executions` counts real runs and
 * `arrived` every request that reached it. Run from `lab/`: `npx vitest run findings/v1/x/outside-service`.
 */
import { cpSync, rmSync } from "node:fs";

import { Effect, Layer, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { afterEach, describe, expect, it } from "vitest";

import { Program, State } from "../../candidate2/kalfa.ts";
import { flat, folder, open, said, until } from "../../test/kit.ts";
import { reset, submit, worker } from "../../w-outside/worker.ts";
import { Deploys, deploysLayer } from "./Deploys.ts";
import { pretend, quiet, real, silent, Worker } from "./Worker.ts";

afterEach(() => {
  reset();
  quiet.asked.length = 0;
  quiet.stopped.length = 0;
});
type Policy = "resend" | "refuse";
const start = async (dir: string, with_: Layer.Layer<Worker>, policy: Policy = "resend") => {
  const p = await open(dir, Deploys, Layer.merge(deploysLayer(policy), with_));
  const seen = (job = 1) =>
    p.run((p.p.view as any)("read:status", { job })) as Promise<{ status: string; size?: number }>;
  return { ...p, seen, status: async (job = 1) => (await seen(job)).status };
};
const sleep = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));
const events = (dir: string) => said(dir, "p").map((event) => flat(event));
const recorder = () => `${worker.executions} run, ${worker.arrived.length} arrived`;
/** An original with one finished job, and a copy of its folder for a preview. */
const both = async (policy: Policy = "resend") => {
  const dir = folder();
  const original = await start(dir, real, policy);
  await original.ask("start", { what: "site" }, "m1");
  await until(async () => (await original.status(1)) === "done", 3000);
  await original.stop();
  const copy = folder();
  cpSync(dir, copy, { recursive: true });
  reset();
  return { dir, copy, original: await start(dir, real, policy) };
};

describe("the worker is a service given at open", () => {
  it("control: with the real worker a job runs once and is done, and a reopen runs nothing", async () => {
    const dir = folder();
    let p = await start(dir, real);
    expect((await p.ask("start", { what: "site" }, "m1")).status).toBe("running");
    await until(async () => (await p.status()) === "done", 3000);
    await p.stop();
    p = await start(dir, real);
    await sleep();
    expect(await p.seen()).toMatchObject({ status: "done", size: 100 });
    expect(recorder()).toBe("1 run, 1 arrived");
    expect(events(dir)).toEqual([`{"ended":{"job":1,"status":"done"}}`]);
  });

  it("a program opened with no worker fails at open, and the compiler does not see it", async () => {
    const opened = await open(folder(), Deploys, deploysLayer("resend")).then(
      () => "opened",
      (error) => `FAILED ${flat(String(error)).slice(0, 120)}`,
    );
    console.log(`no worker: ${opened}`);
    expect(opened).toMatch(/^FAILED/);
  });

  for (const [name, quietWorker] of [
    ["silent", silent],
    ["pretend", pretend],
  ] as const)
    it(`a rejected preview (${name} worker): the real recorder sees 0`, async () => {
      const { dir, copy, original } = await both();
      const preview = await start(copy, quietWorker);
      await preview.ask("start", { what: "blog" }, "b1");
      await preview.ask("cancel", { job: 2 }, "b2").catch(() => {});
      await preview.ask("start", { what: "docs" }, "b3");
      await sleep();
      await preview.stop();
      rmSync(copy, { recursive: true, force: true });
      await sleep();
      expect(recorder()).toBe("0 run, 0 arrived");
      expect(worker.stopped.size).toBe(0);
      expect(quiet.asked.length).toBe(2);
      expect((await original.read("jobs")).length).toBe(1);
      expect(events(dir).length).toBe(1);
    });

  it("an adopted preview (silent worker, resend): the work is then done once for real", async () => {
    const { copy, original } = await both();
    const preview = await start(copy, silent);
    await preview.ask("start", { what: "blog" }, "b1");
    await sleep();
    expect(await preview.status(2)).toBe("running");
    await preview.stop();
    await original.stop();
    expect(recorder()).toBe("0 run, 0 arrived");
    // Adopt: the copy becomes the folder, opened with the real worker.
    let adopted = await start(copy, real);
    await until(async () => (await adopted.status(2)) === "done", 3000);
    expect(recorder()).toBe("1 run, 1 arrived");
    // The same message again, and a reopen: still once.
    expect((await adopted.ask("start", { what: "blog" }, "b1")).job).toBe(2);
    await adopted.stop();
    adopted = await start(copy, real);
    await sleep();
    expect(recorder()).toBe("1 run, 1 arrived");
    expect(await adopted.seen(2)).toMatchObject({ status: "done", size: 100 });
    expect(events(copy)).toEqual([
      `{"ended":{"job":1,"status":"done"}}`,
      `{"ended":{"job":2,"status":"done"}}`,
    ]);
  });

  it("an adopted preview (silent worker, refuse): the job is `unknown`, and `again` runs it once", async () => {
    const { copy, original } = await both("refuse");
    const preview = await start(copy, silent, "refuse");
    await preview.ask("start", { what: "blog" }, "b1");
    await sleep();
    await preview.stop();
    await original.stop();
    const adopted = await start(copy, real, "refuse");
    await until(async () => (await adopted.status(2)) !== "running", 3000);
    expect(await adopted.status(2)).toBe("unknown");
    expect(recorder()).toBe("0 run, 0 arrived");
    await adopted.ask("again", { job: 2 }, "a1");
    await until(async () => (await adopted.status(2)) === "done", 3000);
    expect(recorder()).toBe("1 run, 1 arrived");
  });

  it("a job the preview believed was done (pretend worker) is never done for real after adoption", async () => {
    const { copy, original } = await both();
    const preview = await start(copy, pretend);
    await preview.ask("start", { what: "blog" }, "b1");
    await until(async () => (await preview.status(2)) === "done", 3000);
    await preview.stop();
    await original.stop();
    let adopted = await start(copy, real);
    await sleep();
    await adopted.stop();
    adopted = await start(copy, real);
    await sleep();
    expect(await adopted.seen(2)).toMatchObject({ status: "done", size: 0 });
    expect(recorder()).toBe("0 run, 0 arrived");
    // The record says it ended, and no input opens it again.
    expect(events(copy)[1]).toBe(`{"ended":{"job":2,"status":"done"}}`);
    expect(await adopted.how("again", { job: 2 }, "a1")).toContain(`"Ended"`);
    expect(await adopted.ask("report", { job: 2, size: 100 }, "r1")).toBe("late");
    expect(recorder()).toBe("0 run, 0 arrived");
  });

  it.fails("wanted: a job the preview believed was done is done once for real after adoption", async () => {
    const { copy, original } = await both();
    const preview = await start(copy, pretend);
    await preview.ask("start", { what: "blog" }, "b1");
    await until(async () => (await preview.status(2)) === "done", 3000);
    await preview.stop();
    await original.stop();
    await start(copy, real);
    await sleep();
    expect(worker.executions).toBe(1);
  });
});

/** A program with the ways around the service. */
const Leaky = Program.make("leaky", {
  inputs: RpcGroup.make(
    Rpc.make("direct", { payload: { job: Schema.Int }, success: Schema.Int }),
    Rpc.make("waits", { payload: { job: Schema.Int }, success: Schema.Int }),
    Rpc.make("later", { payload: { job: Schema.Int }, success: Schema.Int }),
  ),
  outputs: { count: Schema.Int },
});
const leakyLayer = Leaky.toLayer(
  Effect.gen(function* () {
    const count = yield* State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
    const service = yield* Worker;
    const bump = State.modify(count, (n) => [n + 1, n + 1]);
    return {
      outputs: { count: State.get(count) },
      reads: {},
      inputs: {
        // A plain effect in a step that reaches for the module and not the service.
        direct: ({ job }: { readonly job: number }) =>
          Effect.andThen(
            Effect.sync(() => void submit(`direct-${job}`, job)),
            bump,
          ),
        // The same, and the step waits for the answer. The kernel stops the program for that.
        waits: ({ job }: { readonly job: number }) =>
          Effect.andThen(
            Effect.promise(() => submit(`waits-${job}`, job)),
            bump,
          ),
        // A timer set in a step. It asks the service, but after the step, and nothing saves it.
        later: ({ job }: { readonly job: number }) =>
          Effect.andThen(
            Effect.sync(() => void setTimeout(() => void service.submit(`later-${job}`, job), 200)),
            bump,
          ),
      },
    } as never;
  }) as never,
);
const leaky = (dir: string, with_: Layer.Layer<Worker>, id = "p") =>
  open(dir, Leaky, Layer.merge(leakyLayer, with_), id);

describe("what still leaks", () => {
  it("a plain effect in a step that imports the worker: a rejected preview's work is real", async () => {
    const copy = folder();
    const preview = await leaky(copy, silent);
    await preview.ask("direct", { job: 7 }, "b1");
    await preview.stop();
    rmSync(copy, { recursive: true, force: true });
    expect(recorder()).toBe("1 run, 1 arrived");
    expect(quiet.asked.length).toBe(0);
  });

  it("a step that waits for the imported worker is refused by the kernel, after the request went out", async () => {
    const copy = folder();
    const preview = await leaky(copy, silent);
    const how = await preview.how("waits", { job: 7 }, "b1").catch((error) => String(error));
    console.log(`waits: ${how.slice(0, 160)}`);
    expect(how).toContain(`"_tag":"Stopped"`);
    expect(recorder()).toBe("1 run, 1 arrived");
  });

  it("a timer in a rejected preview fires after the reject, into the worker the preview was given", async () => {
    const copy = folder();
    const preview = await leaky(copy, silent);
    await preview.ask("later", { job: 7 }, "b1");
    await preview.stop();
    rmSync(copy, { recursive: true, force: true });
    expect(quiet.asked).toEqual([]);
    await sleep(300);
    expect(quiet.asked).toEqual(["later-7"]);
    expect(recorder()).toBe("0 run, 0 arrived");
  });

  it("a timer in an adopted preview is lost: the step is kept, the work is never asked for real", async () => {
    const copy = folder();
    const preview = await leaky(copy, silent);
    await preview.ask("later", { job: 7 }, "b1");
    await preview.kill();
    const adopted = await leaky(copy, real);
    await sleep(300);
    expect(await adopted.read("count")).toBe(1);
    expect(await adopted.ask("later", { job: 7 }, "b1")).toBe(1);
    await sleep(300);
    expect(recorder()).toBe("0 run, 0 arrived");
  });

  it("a second program in the preview that is opened with the real worker: its work is real", async () => {
    const copy = folder();
    const first = await start(copy, silent);
    const second = await leaky(copy, real, "q");
    await first.ask("start", { what: "blog" }, "b1");
    await second.ask("later", { job: 7 }, "c1");
    await sleep(300);
    await first.stop();
    await second.stop();
    rmSync(copy, { recursive: true, force: true });
    expect(quiet.asked.length).toBe(1);
    expect(recorder()).toBe("1 run, 1 arrived");
  });
});
