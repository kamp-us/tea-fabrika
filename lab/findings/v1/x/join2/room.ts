/** A room of things, as a function of the kernel. Each step says which message, place and time it saw. Made-up data. */
import { Clock, Effect, Schema } from "effect";

import type { Kernel } from "../../w-doors/kit.ts";
import * as Mine from "./kernel/index.ts";

export const Joined2 = Mine as unknown as Kernel;
export interface Seen {
  readonly id: string;
  readonly at: number;
  readonly time: number;
}
/** What the test does to the next steps, and what they and the outside work saw: `bug` makes them die after their write, `hook` runs inside the step. */
export const test = {
  bug: false,
  hook: () => {},
  seen: [] as Array<Seen>,
  work: [] as Array<string>,
};
export const reset = () => Object.assign(test, { bug: false, hook: () => {}, seen: [], work: [] });

const Thing = Schema.Struct({ id: Schema.String, text: Schema.String });
export class NoThing extends Schema.TaggedError<NoThing>()("NoThing", { id: Schema.String }) {}

/** One program on this folder's kernel. `old` and `gone` are for new code: a new name for `add`, and no `add` at all. */
export const room = (add: "add" | "put" = "add", reply: Schema.Codec<any, any> = Schema.String) => {
  const { Command, Program, State, Step } = Mine;
  const Room = Program.make("room", {
    inputs: {
      [add]: { text: Schema.String },
      ask: { text: Schema.String },
      need: { id: Schema.String },
    },
    ...(add === "put" ? { renamed: { add: "put" } } : {}),
    replies: { [add]: reply, need: Schema.String },
    error: NoThing,
    views: { things: Schema.Array(Thing), first: Schema.String },
  } as never) as any;
  const RoomLive = Room.toLayer(
    Effect.gen(function* () {
      const things = yield* State.make("things", {
        schema: Schema.Array(Thing),
        defaultValue: () => [],
      });
      const make = Effect.fnUntraced(function* (text: string) {
        const { at, id } = yield* Step.CurrentMessage;
        test.seen.push({ id, at, time: yield* Clock.currentTimeMillis });
        yield* State.update(things, (all) => [...all, { id: `${id}/0`, text }]);
        test.hook();
        if (test.bug) return yield* Effect.die(new Error("a step with a bug"));
        return `${id}/0`;
      });
      const find = (id: string) =>
        Effect.flatMap(State.get(things), (all) => {
          const thing = all.find((one) => one.id === id);
          return thing === undefined
            ? Effect.fail(new NoThing({ id }))
            : Effect.succeed(thing.text);
        });
      const work = yield* Command.make("work", {
        payload: { text: Schema.String },
        success: Schema.String,
        run: ({ text }, { id }) => Effect.sync(() => (test.work.push(`${id} ${text}`), text)),
        onSuccess: (text) => Effect.asVoid(make(text)),
      });
      yield* Room.view("things", State.get(things));
      yield* Room.view("first", find("in:first/0"));
      return Room.of({
        [add]: ({ text }: { readonly text: string }) => make(text),
        ask: ({ text }: { readonly text: string }) => Command.request(work, { text }),
        // It writes, and then the read that it shares with the view fails.
        need: ({ id }: { readonly id: string }) =>
          Effect.andThen(
            State.update(things, (all) => [...all, { id: "half", text: "half" }]),
            find(id),
          ),
      });
    }) as never,
  );
  return { Room, RoomLive };
};
