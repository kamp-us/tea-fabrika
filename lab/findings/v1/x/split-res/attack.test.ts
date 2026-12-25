/** Attacks on my own result: the plain way on each API with an old folder, and a switch back to the old code. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { describe, expect, it } from "vitest";

import { Program, State } from "../../candidate2/kalfa.ts";
import * as Machine from "../../rival/Machine.ts";
import { open as c2Before } from "../../study/reservations/c2/open.ts";
import { open as rivalBefore } from "../../study/reservations/rival/open.ts";
import { open as start } from "../../test/kit.ts";
import { open as c2After } from "./c2/open.ts";
import { open as rivalAfter } from "./rival/open.ts";

const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), "split-res-"));
const Numbered = Schema.Struct({
  room: Schema.String,
  hour: Schema.Number,
  who: Schema.String,
  seq: Schema.Number,
});
const told = (work: Promise<unknown>) =>
  work.then(
    (value) => ({ ok: value }),
    (error) => ({ threw: String(error).split("\n")[0]!.slice(0, 200) }),
  );
const oldFolder = async (before: typeof c2Before) => {
  const dir = fresh();
  const old = await before(dir);
  await old.send("a", "claim", { room: "oak", hour: 9, who: "ada" });
  await old.close();
  return dir;
};

describe("the plain way: a required `seq` and nothing else, on a folder from before", () => {
  it("the rival: what the new code sees", async () => {
    const R = Machine.model({ holds: Schema.Array(Numbered) });
    const plain = Machine.make("reservations", {
      model: R.fields,
      init: () => ({ holds: [] }),
      inputs: {},
      outputs: {},
    });
    const dir = await oldFolder(rivalBefore);
    const got = await told(
      start(dir, plain, plain.layer).then(async (running: any) => {
        const model = await running.read("model");
        await running.kill();
        return model;
      }),
    );
    expect(JSON.stringify(got)).toMatch(/NotOpened.*"model.*Missing key at \[.*holds.*seq/);
  });

  it("candidate 2: what the new code sees", async () => {
    const reads = RpcGroup.make(Rpc.make("all", { success: Schema.Array(Numbered) }));
    const Plain = Program.make("reservations", { inputs: RpcGroup.make(), reads, events: {} });
    const Live = Plain.toLayer(
      Effect.gen(function* () {
        const holds = yield* State.make("holds", {
          schema: Schema.Array(Numbered),
          defaultValue: () => [],
        });
        return { outputs: {}, reads: { all: () => State.get(holds) }, inputs: {} };
      }),
    );
    const dir = await oldFolder(c2Before);
    const got = await told(
      start(dir, Plain as never, Live as never).then(async (copy: any) => {
        const all = await copy.run(copy.p.view("read:all", {}));
        await copy.kill();
        return all;
      }),
    );
    expect(JSON.stringify(got)).toMatch(/NotOpened.*"holds.*Missing key at \[0\].*seq/);
  });
});

describe("a switch back: the old code opens a folder the new code wrote", () => {
  for (const [name, before, after] of [
    ["the rival", rivalBefore, rivalAfter],
    ["candidate 2", c2Before, c2After],
  ] as const)
    it(name, async () => {
      const dir = fresh();
      const app = await after(dir);
      await app.send("a", "claim", { room: "oak", hour: 9, who: "ada" });
      await app.close();
      const got = await told(
        before(dir).then(async (old) => {
          const holder = await old.read("holder", { room: "oak", hour: 9 });
          const again = await old.send("b", "claim", { room: "oak", hour: 10, who: "bo" });
          await old.close();
          return { holder, again };
        }),
      );
      // Both refuse to open, each with its own reason. Neither writes an old-shaped value over the new one.
      expect(JSON.stringify(got)).toMatch(
        name === "the rival" ? /NotOpened.*no excess property.*next/ : /NotOpened.*is of version 1/,
      );
    });
});
