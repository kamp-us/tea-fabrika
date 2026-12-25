/** A second round of my own attack on candidate 3. Cases A5, A8 and A9 are named in `LOG.md`. */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { Notes as Notes2, notesLayer as notesLayer2 } from "../../candidate2/pages.ts";
import { flat, folder, open } from "../../test/kit.ts";
import { client } from "../client.ts";
import * as Fold from "../Fold3.ts";
import { Program, State } from "../kalfa.ts";
import { Notes, notesLayer } from "../pages.ts";

const Count = Schema.Struct({ steps: Schema.Int, late: Schema.Boolean });
const Dial = Program.make("dial", {
  inputs: RpcGroup.make(Rpc.make("set", { payload: { n: Schema.Int }, success: Schema.Int })),
  outputs: { count: Count, fresh: Schema.Boolean },
});
const dialLayer = (withFold: boolean) =>
  Dial.toLayer(
    Effect.gen(function* () {
      const n = yield* State.make("n", { schema: Schema.Int, defaultValue: () => 0 });
      const count = withFold
        ? yield* Fold.make("count", {
            schema: Count,
            init: () => ({ steps: 0, late: false }),
            over: { n },
            fold: (was, step) => ({ steps: was.steps + 1, late: was.late || step.late }),
          })
        : undefined;
      return {
        outputs: {
          count: count?.value ?? Effect.succeed({ steps: -1, late: false }),
          fresh: count?.fresh ?? Effect.succeed(false),
        },
        reads: {},
        inputs: { set: ({ n: next }) => Effect.as(State.set(n, next), next) },
      };
    }),
  );

describe("a late fold", () => {
  const run = async (values: ReadonlyArray<number>) => {
    const dir = folder();
    let p = await open(dir, Dial, dialLayer(false));
    for (const n of values) await client(Dial, p).ask("set", { n });
    await p.kill();
    p = await open(dir, Dial, dialLayer(true));
    const dial = client(Dial, p);
    const freshAtOpen = await dial.read("fresh");
    await dial.ask("set", { n: 9 });
    const seen = { freshAtOpen, count: await dial.read("count"), fresh: await dial.read("fresh") };
    await p.kill();
    return seen;
  };
  it("control: two steps that leave the state at 5. The fold is not fresh at the open, and its first step is told `late`", async () => {
    expect(await run([5, 5])).toEqual({
      freshAtOpen: false,
      count: { steps: 1, late: true },
      fresh: true,
    });
  });
  it("A5: two steps that leave the state at its first value. What the fold is told", async () => {
    expect(await run([5, 0])).toMatchSnapshot();
  });
});

describe("a record made by candidate 2", () => {
  it("A8: candidate 2's Notes saves two notes, and candidate 3's Notes opens the record. What a caller sees", async () => {
    const dir = folder();
    const old = await open(dir, Notes2, notesLayer2());
    await old.ask("save", { text: "old milk" });
    await old.ask("save", { text: "old bread" });
    await old.kill();
    const seen: Record<string, string> = {};
    try {
      const p = await open(dir, Notes, notesLayer());
      const notes = client(Notes, p);
      const tried = async (name: string, what: () => Promise<unknown>) => {
        seen[name] = await what().then(flat, (error) => `FAILED ${flat(error).slice(0, 120)}`);
      };
      await tried("active", () => notes.read("active"));
      await tried("find", () => notes.query("find", { word: "milk" }));
      await tried("trail", () => notes.read("trail"));
      await tried("save", () => notes.ask("save", { text: "new milk" }));
      await tried("find after", () => notes.query("find", { word: "milk" }));
      await tried("trail after", () => notes.read("trail"));
      await p.kill();
    } catch (error) {
      seen.open = `FAILED ${flat(error).slice(0, 200)}`;
    }
    expect(seen).toMatchSnapshot();
  });
});

describe("a name taken twice", () => {
  it("A9: an output `read:find` next to a read `find`. What is served", async () => {
    const Clash = Program.make("clash", {
      inputs: RpcGroup.make(Rpc.make("noop", { success: Schema.Int })),
      reads: RpcGroup.make(Rpc.make("find", { success: Schema.Int })),
      outputs: { "read:find": Schema.String },
    });
    let seen: string;
    try {
      const p = await open(
        folder(),
        Clash,
        Clash.toLayer(
          Effect.succeed({
            outputs: { "read:find": Effect.succeed("the author's output") },
            reads: { find: () => Effect.succeed(1) },
            inputs: { noop: () => Effect.succeed(0) },
          }),
        ),
      );
      seen = await p.tryRead("read:find").then(flat);
      await p.kill();
    } catch (error) {
      seen = `FAILED AT OPEN ${flat(error).slice(0, 200)}`;
    }
    expect(seen).toMatchSnapshot();
  });
});
