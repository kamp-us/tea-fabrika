/**
 * A caller who believes the kernel's words, on the joined kernel (`../join/kernel`, the control) and on the same
 * kernel with the named failure put in by hand (`./kernel`).
 *
 * The program adds crates to an order. A later version adds one field to its reply. The caller's reply to the
 * first message was lost, so it asks again under the same id after the upgrade.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Cause, Effect, Exit, Layer, ManagedRuntime, Schema, Scope } from "effect";
import { afterAll, describe, expect, it } from "vitest";

import * as Disk from "../../../../candidates/joined/test/disk.ts";
import * as Joined from "../join/kernel/index.ts";
import * as Named from "./kernel/index.ts";

const folders: Array<string> = [];
const fresh = () => {
  const made = mkdtempSync(join(tmpdir(), "named-join-"));
  folders.push(made);
  return made;
};
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const First = Schema.Struct({ crates: Schema.Number });
const Later = Schema.Struct({ crates: Schema.Number, unit: Schema.String });
class Full extends Schema.TaggedError<Full>()("Full", { room: Schema.Number }) {}

const open = async (kernel: typeof Joined, dir: string, version: "first" | "later") => {
  const { Process, Program, State } = kernel;
  const Order = Program.make("order", {
    inputs: { add: { crates: Schema.Number } },
    replies: { add: version === "first" ? First : Later },
    views: { total: Schema.Number },
    error: Full,
  } as never) as any;
  const layer = Order.toLayer(
    Effect.gen(function* () {
      const total = yield* State.make("total", { schema: Schema.Number, defaultValue: () => 0 });
      yield* Order.view("total", State.get(total));
      return {
        add: Effect.fnUntraced(function* ({ crates }: { crates: number }) {
          const now = (yield* State.get(total)) + crates;
          if (now > 10) return yield* Effect.fail(new Full({ room: 10 - (now - crates) }));
          yield* State.set(total, now);
          return version === "first" ? { crates: now } : { crates: now, unit: "crate" };
        }),
      };
    }) as never,
  );
  const disk = Disk.open(join(dir, "ledger.db"));
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer) as Layer.Layer<any>);
  const scope = Effect.runSync(Scope.make());
  const p = (await runtime.runPromise(
    Scope.provide(
      Process.make(Order, { id: "p", settings: { recheck: "20 millis" } } as never),
      scope,
    ) as Effect.Effect<any>,
  )) as any;
  return {
    add: (id: string, crates: number) =>
      runtime.runPromise(Effect.exit(p.send("add", { crates }, { id }) as Effect.Effect<unknown>)),
    total: () => runtime.runPromise(p.view("total") as Effect.Effect<number>),
    stop: async () => {
      await Effect.runPromise(
        Scope.close(scope, Exit.void).pipe(Effect.timeout("500 millis"), Effect.ignore),
      );
      disk.kill();
    },
  };
};
type Order = Awaited<ReturnType<typeof open>>;

const failureOf = (exit: Exit.Exit<unknown, unknown>): Record<string, any> | undefined => {
  if (Exit.isSuccess(exit)) return undefined;
  const found = Cause.findErrorOption(exit.cause);
  return found._tag === "None"
    ? { _tag: "defect", why: String(Cause.squash(exit.cause)).slice(0, 80) }
    : { ...(found.value as object), _tag: (found.value as any)._tag };
};

/**
 * The caller wants 3 crates added once. It follows what each failure says of itself:
 * - `StepRefused`: "Nothing of it is kept, and the process goes on." So the work did not happen: ask again, new id.
 * - `ReplyUnreadable` with `replied`: the step was kept. Done, and nothing more to send.
 * - `Full`: the program said no. Done.
 */
const careful = async (order: Order, id: string): Promise<Array<string>> => {
  const did: Array<string> = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const failure = failureOf(await order.add(attempt === 0 ? id : `${id}-again-${attempt}`, 3));
    if (failure === undefined) return [...did, "replied"];
    did.push(
      failure._tag === "ReplyUnreadable" ? `${failure._tag}:${failure.outcome}` : failure._tag,
    );
    if (failure._tag !== "StepRefused") return did;
  }
  return did;
};

const story = async (kernel: typeof Joined, later: "first" | "later") => {
  const dir = fresh();
  const old = await open(kernel, dir, "first");
  expect(Exit.isSuccess(await old.add("m1", 3))).toBe(true); // the reply is lost on the way back
  await old.stop();
  const now = await open(kernel, dir, later);
  const did = await careful(now, "m1");
  const total = await now.total();
  await now.stop();
  // After a reopen the same question under the same id gives the same.
  const again = await open(kernel, dir, later);
  const repeated = failureOf(await again.add("m1", 3))?._tag ?? "replied";
  const after = await again.total();
  await again.stop();
  return { did, total, repeated, after };
};

describe("control: no change of version", () => {
  for (const [name, kernel] of [
    ["the joined kernel", Joined],
    ["with the named failure", Named as never as typeof Joined],
  ] as const)
    it(`${name}: the same id gives the first reply, and the work ran once`, async () => {
      expect(await story(kernel, "first")).toEqual({
        did: ["replied"],
        total: 3,
        repeated: "replied",
        after: 3,
      });
    });
});

describe("a later version adds a field to the reply", () => {
  it("the joined kernel says the step was refused, the caller believes it, and the work runs twice", async () => {
    expect(await story(Joined, "later")).toEqual({
      did: ["StepRefused", "replied"],
      total: 6,
      repeated: "StepRefused",
      after: 6,
    });
  });

  it("with the named failure the caller reads that it was kept, and the work ran once", async () => {
    expect(await story(Named as never as typeof Joined, "later")).toEqual({
      did: ["ReplyUnreadable:replied"],
      total: 3,
      repeated: "ReplyUnreadable",
      after: 3,
    });
  });
});

describe("the declared failure of the first version, read by the later one", () => {
  // Nothing of a failed step is kept, so here "send again" is safe on both. The named failure still says so.
  for (const [name, kernel, tag] of [
    ["the joined kernel", Joined, "Full"],
    ["with the named failure", Named as never as typeof Joined, "Full"],
  ] as const)
    it(`${name}: an unchanged failure comes back as itself`, async () => {
      const dir = fresh();
      const old = await open(kernel, dir, "first");
      await old.add("a", 9);
      expect(failureOf(await old.add("m2", 3))?._tag).toBe("Full");
      await old.stop();
      const now = await open(kernel, dir, "later");
      expect(failureOf(await now.add("m2", 3))).toMatchObject({ _tag: tag, room: 1 });
      expect(await now.total()).toBe(9);
      await now.stop();
    });
});
