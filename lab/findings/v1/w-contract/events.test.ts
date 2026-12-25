/** Experiment 5. An event's schema moves with events on record, and an output is removed. */
import { Effect, Schema, Stream } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { expect, it } from "vitest";

import { Program, State } from "../candidate2/kalfa.ts";
import { flat, folder, said, start } from "../w-replace/kit.ts";

const bell = (event: Schema.Struct.Fields, output: boolean) => {
  const program = (Program.make as any)("bell", {
    inputs: RpcGroup.make(Rpc.make("ring", { success: Schema.Int })),
    events: { rang: Schema.Struct(event) },
    outputs: output ? { rings: Schema.Int } : {},
  });
  const layer = program.toLayer(
    Effect.gen(function* () {
      const rings = yield* State.make("rings", { schema: Schema.Int, defaultValue: () => 0 });
      return {
        outputs: output ? { rings: State.get(rings) } : {},
        reads: {},
        inputs: {
          ring: Effect.fnUntraced(function* () {
            const n = (yield* State.get(rings)) + 1;
            yield* State.set(rings, n);
            yield* program.emit("rang", "at" in event ? { n, at: 7 } : { n });
            return n;
          }),
        },
      };
    }),
  );
  return [program, layer] as const;
};
const heard = (p: any, count: number) =>
  p.run(Stream.runCollect(Stream.take(p.p.events, count))).then((all: any) => flat([...all]));

it("an event gets a required field, with one on record: the open is fine and the old event is Unreadable", async () => {
  const dir = folder();
  let p = await start(dir, ...bell({ n: Schema.Int }, true));
  expect(await p.ask("ring")).toBe(1);
  expect(await heard(p, 1)).toBe('[{"_tag":"rang","n":1}]');
  await p.kill();
  p = await start(dir, ...bell({ n: Schema.Int, at: Schema.Int }, false));
  expect(await p.ask("ring")).toBe(2);
  expect(await heard(p, 2)).toMatchInlineSnapshot(
    `"[{"_tag":"Unreadable","tag":"rang","event":{"n":1}},{"_tag":"rang","n":2,"at":7}]"`,
  );
  expect(said(dir).length).toBe(2);
  // The output `rings` is gone from the contract. The read fails and the process goes on.
  const read = await p.tryRead("rings");
  expect(String(read).slice(0, 6)).toBe("FAILED");
  expect(await p.ask("ring")).toBe(3);
  await p.kill();
});
