import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";
import { expect, it } from "vitest";

import { folder, until } from "../../test/kit.ts";
import { host } from "../host.ts";
import { Program, Sender, State } from "../kalfa.ts";

const gate = { entered: 0, open: false };
const Who = Program.make("who", {
  inputs: RpcGroup.make(Rpc.make("sign", { payload: {}, success: Schema.String })),
  outputs: { signed: Schema.Array(Schema.String) },
});
const WhoLive = Who.toLayer(
  Effect.gen(function* () {
    const signed = yield* State.make("signed", {
      schema: Schema.Array(Schema.String),
      defaultValue: () => [],
    });
    return {
      reads: {},
      outputs: { signed: State.get(signed) },
      inputs: {
        sign: Effect.fnUntraced(function* () {
          const who = (yield* Sender) ?? "nobody";
          gate.entered++;
          // The first copy never gets past here: it is killed in the middle of the step.
          if (!gate.open) yield* Effect.never;
          yield* State.update(signed, (all) => [...all, who]);
          return who;
        }),
      },
    };
  }),
);

it("a kill mid-step: the step runs again after a reopen, and sees the same sender", async () => {
  const dir = folder();
  let p = await host(dir, Who, WhoLive);
  void p
    .door("ada")
    .ask("sign", {}, "k1")
    .catch(() => undefined);
  await until(async () => gate.entered === 1, 3000);
  await p.kill();
  gate.open = true;
  p = await host(dir, Who, WhoLive);
  await until(async () => (await p.read("signed")).length === 1, 3000);
  expect(await p.read("signed")).toEqual(["ada"]);
  expect(gate.entered).toBe(2);
  // The same id again, from the same door, gives the first answer and runs nothing.
  expect(await p.door("ada").ask("sign", {}, "k1")).toBe("ada");
  expect(await p.read("signed")).toEqual(["ada"]);
  await p.kill();
});
