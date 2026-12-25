/** What sending an old message id again costs on the lab's kernel as it is, by how many messages are on record. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { Effect, Schema } from "effect";
import { afterEach, expect, it } from "vitest";

import * as Lab from "../../../../candidates/joined/kalfa/index.ts";
import { closeAll, folder, type Kernel, open } from "../../w-doors/kit.ts";
import * as Joined from "../join/kernel/index.ts";
import * as Joined2 from "../join2/kernel/index.ts";

afterEach(closeAll);

const made = ({ Program, State }: Kernel) => {
  const Count = Program.make("count", {
    inputs: { add: {} },
    replies: { add: Schema.Number },
  } as never) as any;
  const CountLive = Count.toLayer(
    Effect.gen(function* () {
      const total = yield* State.make("total", { schema: Schema.Number, defaultValue: () => 0 });
      return { add: () => State.updateAndGet(total, (now: number) => now + 1) };
    }) as never,
  );
  return { Count, CountLive };
};

const kernels = {
  "the lab's kernel": Lab as Kernel,
  "the joined kernel": Joined as unknown as Kernel,
  "the worker's kernel with the message id": Joined2 as unknown as Kernel,
};
const all: Record<string, unknown> = {};

for (const [name, kernel] of Object.entries(kernels))
  it(`${name}: the oldest and the newest id sent again, with 100, 1,000 and 10,000 messages on record`, async () => {
    const { Count, CountLive } = made(kernel);
    const p = await open(kernel, folder(), Count, CountLive);
    const times: Record<string, Record<string, number>> = {};
    let have = 0;
    const again = async (id: string, answer: number) => {
      const from = performance.now();
      for (let n = 0; n < 10; n++) expect(await p.how("add", {}, id)).toBe(`ok ${answer}`);
      return Math.round(((performance.now() - from) / 10) * 100) / 100;
    };
    for (const size of [100, 1000, 10_000]) {
      for (; have < size; have += 50)
        await Promise.all(Array.from({ length: 50 }, (_, n) => p.how("add", {}, `m${have + n}`)));
      const fresh = performance.now();
      for (let n = 0; n < 10; n++) await p.how("add", {}, `fresh-${size}-${n}`);
      have += 10;
      times[`${size} on record`] = {
        "a new message (ms)": Math.round(((performance.now() - fresh) / 10) * 100) / 100,
        "the oldest id again (ms)": await again("m0", 1),
        "the newest id again (ms)": await again(`fresh-${size}-9`, have),
      };
    }
    all[name] = times;
    writeFileSync(join(import.meta.dirname, "times.json"), `${JSON.stringify(all, null, 2)}\n`);
    expect(Object.keys(times)).toHaveLength(3);
  }, 200_000);
