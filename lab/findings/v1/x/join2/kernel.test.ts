/**
 * The kernel test that pins "a view passes a declared failure through". It is written on the kernel alone, with no
 * wiring, and holds on the lab's kernel, on `join/`'s and on this folder's.
 *
 * If a kernel turned the failure into a defect, or kept a record of it, `read-fail`'s change would stand on nothing.
 */
import { Cause, Effect, Exit, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import * as Lab from "../../../../candidates/joined/kalfa/index.ts";
import { closeAll, folder, type Kernel, open, rows } from "../../w-doors/kit.ts";
import * as JoinKernel from "../join/kernel/index.ts";
import * as Mine from "./kernel/index.ts";

afterEach(closeAll);
class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

const shelf = ({ Program, State }: Kernel) => {
  const Shelf = Program.make("shelf", {
    inputs: { put: { text: Schema.String } },
    views: { plain: Schema.String, asked: Schema.String, broken: Schema.String },
  });
  const ShelfLive = Shelf.toLayer(
    Effect.gen(function* () {
      const books = yield* State.make("books", {
        schema: Schema.Array(Schema.String),
        defaultValue: () => [],
      });
      const nth = (id: number) =>
        Effect.flatMap(State.get(books), (all) =>
          all[id] === undefined ? Effect.fail(new Missing({ id })) : Effect.succeed(all[id]),
        );
      // The kernel's types say that a view cannot fail: one cast for each.
      yield* Shelf.view("plain", nth(0) as never);
      yield* Shelf.view("asked", nth as never);
      yield* Shelf.view("broken", Effect.die(new Error("a view with a bug")));
      return Shelf.of({ put: ({ text }) => State.update(books, (all) => [...all, text]) });
    }),
  );
  return { Shelf, ShelfLive };
};

describe.each([
  ["the lab's kernel", Lab as Kernel],
  ["the joined kernel", JoinKernel as unknown as Kernel],
  ["the joined kernel with the message id", Mine as unknown as Kernel],
])("%s", (_, K) => {
  it("a view passes a declared failure through, as itself, and keeps nothing", async () => {
    const dir = folder();
    const { Shelf, ShelfLive } = shelf(K);
    const p = await open(K, dir, Shelf, ShelfLive);
    const view = (name: string, argument?: unknown) =>
      p.run(Effect.exit(p.p.view(name, argument) as Effect.Effect<unknown, unknown>));
    const before = rows(dir, "");
    // One reason, a failure and no defect, and the very class that the view failed with.
    expect(await view("plain")).toEqual(Exit.fail(new Missing({ id: 0 })));
    const asked = await view("asked", 3);
    expect(asked).toEqual(Exit.fail(new Missing({ id: 3 })));
    expect(Exit.isFailure(asked) && Cause.squash(asked.cause)).toBeInstanceOf(Missing);
    // A bug in a view is still a defect, so the two can be told apart.
    const broken = await view("broken");
    expect(Exit.isFailure(broken) && Cause.hasDies(broken.cause)).toBe(true);
    expect(rows(dir, "")).toEqual(before);
    // The process goes on, and the same view then gives its value.
    await p.how("put", { text: "tea" });
    expect(await view("plain")).toEqual(Exit.succeed("tea"));
  });
});

it("the step's message is typed: a handler may ask for it with no cast, and a view may not", () => {
  const Typed = Mine.Program.make("typed", {
    inputs: { add: {} },
    replies: { add: Schema.String },
    views: { who: Schema.String },
  });
  const id = Effect.map(Mine.Step.CurrentMessage, (message) => message.id);
  Typed.toLayer(
    Effect.gen(function* () {
      yield* Typed.view("who", Effect.succeed("nobody"));
      return Typed.of({ add: () => id });
    }),
  );
  // @ts-expect-error a view is no step, so there is no message
  Typed.view("who", id);
  expect(Typed.name).toBe("typed");
});
