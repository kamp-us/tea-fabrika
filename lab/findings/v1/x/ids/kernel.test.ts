// Runs on the patched kernel copy alone (see `cure.mjs`): a step reads its message id and its number from the kernel.
import { cpSync } from "node:fs";

import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { expect, it } from "vitest";

import { Program, State } from "../../candidate2/kalfa.ts";
import { folder, open } from "../../test/kit.ts";
import { CurrentMessage } from "./Message.ts";

const Thing = Schema.Struct({ id: Schema.String, step: Schema.Int, text: Schema.String });
const Made = Program.make("made", {
  inputs: RpcGroup.make(
    Rpc.make("add", {
      payload: { texts: Schema.Array(Schema.String) },
      success: Schema.Array(Thing),
    }),
  ),
  outputs: { all: Schema.Array(Thing) },
});
const MadeLive = Made.toLayer(
  Effect.gen(function* () {
    const things = yield* State.make("things", {
      schema: Schema.Array(Thing),
      defaultValue: () => [],
    });
    return {
      outputs: { all: State.get(things) },
      reads: {},
      inputs: {
        add: Effect.fnUntraced(function* ({ texts }: { readonly texts: ReadonlyArray<string> }) {
          const message = yield* CurrentMessage;
          // The step counts the things it makes, so one message can make many.
          const made = texts.map((text, part) => ({
            id: `${message.id}/${part}`,
            step: message.at,
            text,
          }));
          yield* State.update(things, (all) => [...all, ...made]);
          return made;
        }),
      },
    } as never;
  }) as never,
);
const run = (dir: string) => open(dir, Made, MadeLive);

it.skipIf(process.env.IDS_CURE !== "1")(
  "the kernel's message id names things with no key in the payload",
  async () => {
    const dir = folder();
    let original = await run(dir);
    const two = await original.ask("add", { texts: ["book the room", "book the room"] }, "m1");
    const again = await original.ask("add", { texts: ["book the room", "book the room"] }, "m1");
    await original.stop();
    const copy = folder();
    cpSync(dir, copy, { recursive: true });
    original = await run(dir);
    const preview = await run(copy);
    const there = await preview.ask("add", { texts: ["made in the preview"] }, "a1");
    const here = await original.ask("add", { texts: ["made in the original"] }, "o1");
    const adopted = await original.ask("add", { texts: ["made in the preview"] }, "a1");
    const all = await original.read("all");
    await preview.stop();
    await original.stop();
    expect(two.map((thing: any) => thing.id)).toEqual(["in:m1/0", "in:m1/1"]);
    expect(again).toEqual(two);
    expect(await (await run(dir)).read("all")).toEqual(all);
    expect(there[0].id).toBe("in:a1/0");
    expect(here[0].id).toBe("in:o1/0");
    expect(adopted[0].id).toBe(there[0].id);
    // The step number is the same in the preview and the original, and it moves when the message is played again.
    expect([there[0].step, here[0].step, adopted[0].step]).toEqual([2, 2, 3]);
  },
);
