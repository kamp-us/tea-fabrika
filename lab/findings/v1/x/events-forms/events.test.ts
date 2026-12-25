/** The fault, small; what it does to a listener; the two mends; and an old record under each. */
import { Effect, Layer, Schema, Scope } from "effect";
import { expect, it } from "vitest";

import * as lab from "../../../../candidates/joined/kalfa/index.ts";
import * as refusing from "./kernel-refuse/index.ts";
import * as mended from "./kernel/index.ts";
import { folder, type Kernel, start } from "./kit.ts";

/** Two events. The first has a field that is called `_tag`. It compiles. */
const made = (kernel: Kernel) => {
  const Door = kernel.Program.make("door", {
    inputs: { open: {}, close: {} },
    events: { opened: { _tag: Schema.String }, closed: {} },
  });
  const layer = Door.toLayer({
    open: () => Door.emit("opened", { _tag: "closed" }),
    close: () => Door.emit("closed", {}),
  });
  return [Door, layer] as const;
};

it("control: an event of plain fields has its name and its fields", async () => {
  const Bell = lab.Program.make("bell", {
    inputs: { ring: {} },
    events: { rang: { n: Schema.Int } },
  });
  const copy = await start(
    lab,
    folder(),
    Bell,
    Bell.toLayer({ ring: () => Bell.emit("rang", { n: 1 }) }),
  );
  await copy.send("ring", {}, "1");
  expect(await copy.heard(1)).toEqual([{ _tag: "rang", n: 1 }]);
  await copy.kill();
});

it("the lab's kernel: `opened` is heard as `closed`, and nothing tells the two apart", async () => {
  const dir = folder();
  const copy = await start(lab, dir, ...made(lab));
  await copy.send("open", {}, "1");
  await copy.send("close", {}, "2");
  expect(await copy.heard(2)).toEqual([{ _tag: "closed" }, { _tag: "closed" }]);
  await copy.kill();

  // The record is right, so the mended kernel reads the same folder well. Nothing is to migrate.
  const later = await start(mended as never, dir, ...made(mended as never));
  const both = [
    { _tag: "opened", event: { _tag: "closed" } },
    { _tag: "closed", event: {} },
  ];
  expect(await later.heard(2)).toEqual(both);
  await later.send("open", {}, "1"); // the same id again says nothing more
  await later.send("open", {}, "3");
  expect(await later.heard(3)).toEqual([...both, both[0]]);
  await later.kill();
});

it("the kernel that refuses: the declaration throws, and the old record still lies once the field is gone", async () => {
  const dir = folder();
  const copy = await start(lab, dir, ...made(lab));
  await copy.send("open", {}, "1");
  await copy.kill();
  expect(() => made(refusing as never)).toThrow('no "_tag" among them');
  const Door = refusing.Program.make("door", {
    inputs: { open: {}, close: {} },
    events: { opened: {}, closed: {} },
  });
  const nothing = { open: () => Effect.void, close: () => Effect.void };
  const later = await start(refusing as never, dir, Door, Door.toLayer(nothing));
  // An event with no fields lets every saved field through, so the old one still takes the name of the other.
  expect(await later.heard(1)).toEqual([{ _tag: "closed" }]);
  await later.kill();
});

/** One event of `a`, carried to the input `hear` of `b`. Gives what the input got, and how `b` ended the message. */
const carried = async (kernel: Kernel, event: object, input: object, value: object) => {
  const got: Array<unknown> = [];
  const A = kernel.Program.make("a", {
    inputs: { go: {} },
    events: { told: event },
  } as never) as any;
  const B = kernel.Program.make("b", { inputs: { hear: input } } as never) as any;
  const layer = Layer.merge(
    A.toLayer({ go: () => A.emit("told", value) }),
    B.toLayer({ hear: (payload: unknown) => Effect.sync(() => void got.push(payload)) }),
  );
  const a = await start(kernel, folder(), A, layer, { id: "a" });
  const inScope = (effect: any) => a.run(Scope.provide(effect, a.scope));
  const b = await inScope(kernel.Process.make(B, { id: "b" } as never));
  const options = { from: a.p, event: "told", to: b, input: "hear", since: "first" };
  await inScope(kernel.Connection.make("c", options as never));
  await a.send("go", {}, "1");
  const outcome = await a.run(b.store.waitFor(1)); // the first message of `b`
  await a.kill();
  return { got, ended: outcome.reason ?? outcome._tag };
};

it("a connection hands an event on whole, also with its own `_tag`", async () => {
  const tagged = { _tag: Schema.String, n: Schema.Int };
  const value = { _tag: "mine", n: 1 };
  expect(await carried(lab, tagged, tagged, value)).toEqual({ got: [value], ended: "step" });
});

it("a connection to an input that asks for the event's name: it compiles on the lab's kernel, and every event is refused", async () => {
  const wants = { _tag: Schema.Literal("told"), n: Schema.Int };
  expect(await carried(lab, { n: Schema.Int }, wants, { n: 1 })).toEqual({
    got: [],
    ended: "misfit",
  });
});

it("two members of a union with one saved form: one comes back as the other, with no kernel at all", () => {
  const through = (members: ReadonlyArray<Schema.Codec<any, any>>, value: unknown) => {
    const form: any = Schema.toCodecJson(Schema.Union(members));
    return Schema.decodeUnknownSync(form)(Schema.encodeUnknownSync(form)(value));
  };
  const day = "1970-01-01T00:00:00.000Z";
  expect(through([Schema.String, Schema.BigInt], "tea")).toBe("tea");
  // A bigint wins in either order. For the others the first member wins.
  expect(through([Schema.String, Schema.BigInt], "5")).toBe(5n);
  expect(through([Schema.BigInt, Schema.String], "5")).toBe(5n);
  expect(through([Schema.String, Schema.Number], Number.NaN)).toBe("NaN");
  expect(through([Schema.Number, Schema.String], "NaN")).toBeNaN();
  expect(through([Schema.String, Schema.Date], new Date(0))).toBe(day);
  expect(through([Schema.Date, Schema.String], day)).toEqual(new Date(0));
});
