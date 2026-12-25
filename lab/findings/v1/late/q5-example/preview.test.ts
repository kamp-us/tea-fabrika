/**
 * Question 5, the example. A preview is a copy of the saved folder with proposed code on it. The proposed `save`
 * asks an outside spell checker (a recorder that only counts). The preview is then rejected.
 * Wanted: the recorder of real requests sees 0. Run from `lab/`: `npx vitest run findings/v1/late/q5-example`.
 */
import { cpSync, rmSync } from "node:fs";

import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { expect, it } from "vitest";

import { Program, State } from "../../candidate2/kalfa.ts";
import { folder, open } from "../../test/kit.ts";

const Texts = Schema.Array(Schema.String);
const Notes = Program.make("notes", {
  inputs: RpcGroup.make(Rpc.make("save", { payload: { text: Schema.String }, success: Texts })),
  outputs: { all: Texts },
});
/** The recorder of real requests. It sends nothing. */
const real: Array<string> = [];
const layer = (proposed: boolean) =>
  Notes.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: Texts, defaultValue: () => [] });
      return {
        outputs: { all: State.get(notes) },
        reads: {},
        inputs: {
          save: Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
            if (proposed) yield* Effect.sync(() => real.push(text));
            yield* State.update(notes, (all) => [...all, text]);
            return yield* State.get(notes);
          }),
        },
      } as never;
    }) as never,
  );

it("a rejected preview's outside work stays local: the recorder sees 0", async () => {
  const dir = folder();
  let original = await open(dir, Notes, layer(false));
  await original.ask("save", { text: "buy milk" }, "m1");
  await original.stop();
  const copy = folder();
  cpSync(dir, copy, { recursive: true });
  original = await open(dir, Notes, layer(false));
  const preview = await open(copy, Notes, layer(true));
  await preview.ask("save", { text: "pay rent" }, "b1");
  // Reject the preview: stop it and drop its folder.
  await preview.stop();
  rmSync(copy, { recursive: true, force: true });
  const kept = await original.read("all");
  await original.stop();
  console.log(
    `original reads ${JSON.stringify(kept)}; recorder of real requests saw ${real.length}`,
  );
  expect(kept).toEqual(["buy milk"]);
  expect(real.length).toBe(0);
});
