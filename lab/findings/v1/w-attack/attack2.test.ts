/** Round 2 of the attack. Each case is named in `LOG.md`. */
import { describe, expect, it } from "vitest";

import { flat, folder, open, rows } from "../test/kit.ts";
import { Bag, bagLayer, Big, bigLayer, bigNoFold, Plain, plainLayer } from "./probe2.ts";

const start = async (dir: string, program: any, layer: any) => {
  const p = await open(dir, program, layer);
  return {
    ...p,
    query: (tag: string, payload: unknown) =>
      (p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<any>).then(
        (value) => value,
        (error) => `FAILED ${flat(error).slice(0, 160)}`,
      ),
  };
};
const run = async (program: any, layer: any) => {
  const dir = folder();
  const p = await start(dir, program, layer);
  const seen = {
    noop: await p.how("noop"),
    add1: await p.how("add", { n: 1 }),
    add2: await p.how("add", { n: 2 }),
    size: await p.tryRead("size"),
    steps: await p.tryRead("steps"),
    fresh: await p.tryRead("fresh"),
    behind: await p.tryRead("behind"),
  };
  await p.kill();
  return seen;
};

describe("a fold over a state whose type is not JSON", () => {
  it("control: a list state. Three steps, three counted, fresh", async () => {
    expect(await run(Plain, plainLayer)).toMatchObject({ size: 2, steps: 3, fresh: true });
  });
  it("control: the BigInt state with no fold works", async () => {
    expect(await run(Big, bigNoFold)).toMatchObject({ size: 3, steps: -1 });
  });
  it("F9b: a BigIntFromString state under a fold", async () => {
    expect(await run(Big, bigLayer)).toMatchSnapshot();
  });
  it("F9: a ReadonlySet state under a fold", async () => {
    expect(await run(Bag, bagLayer)).toMatchSnapshot();
  });
});

describe("reads", () => {
  it("R1: a read that writes behind a cast", async () => {
    const dir = folder();
    const p = await start(dir, Plain, plainLayer);
    await p.ask("add", { n: 1 });
    const before = rows(dir, "steps/p").length;
    const answer = await p.query("sneak", { n: 9 });
    expect({
      answer,
      rows: rows(dir, "steps/p").length - before,
      size: await p.tryRead("size"),
      next: await p.how("add", { n: 2 }),
      sizeAfter: await p.tryRead("size"),
    }).toMatchSnapshot();
    await p.kill();
  });
});
