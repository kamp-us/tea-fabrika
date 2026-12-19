import { Journal, Program } from "@kalfa/program";
import { Context, Effect, Layer, Option, Schema, Stream } from "effect";

import type { onReady } from "../handlers.ts";
import type { Actor } from "../native.ts";
import { Branches, Commits, Reviews } from "./protocols.ts";

const program = Program.make("watch_request").pipe(
  Program.inputs(
    Schema.Struct({ request: Schema.Int, reviews: Schema.Boolean }),
    function* (input) {
      yield* Program.Step;
      const message = { request: input.request };
      if (input.reviews) yield* Reviews.call(message);
      else yield* Commits.call(message);
    },
  ),
);

const Helper = Context.Service<"Helper", () => Effect.Effect<void>>("Helper");
const helper = Layer.effect(
  Helper,
  Effect.map(Commits.service, (send) => () => send({ request: 41 })),
);
const local = Layer.succeed(Commits.service)(() => Effect.void);
const Broad = Context.Service<
  "Changes",
  {
    watch(): Effect.Effect<void>;
    watch_reviews(): Effect.Effect<void>;
  }
>("Changes");

export const handlers = {
  program: (reviews: boolean) =>
    Stream.make({ request: 41, reviews }).pipe(
      program(),
      Stream.runDrain,
      Effect.provide(Journal.layerMemory),
    ),
  both: Effect.fnUntraced(function* () {
    yield* Commits.call({ request: 41 });
    yield* Branches.call({ request: 41 });
  }),
  helper: () =>
    Effect.provide(
      Helper.use((run) => run()),
      helper,
    ),
  local: () => Effect.provide(Commits.call({ request: 41 }), local),
  optional: () =>
    Effect.flatMap(
      Effect.serviceOption(Commits.service),
      Option.match({
        onNone: () => Effect.void,
        onSome: (send) => send({ request: 42 }),
      }),
    ),
  broadWatch: () => Broad.use((c) => c.watch()),
  broadReviews: () => Broad.use((c) => c.watch_reviews()),
  dynamic: (name: string) => Context.Service<Actor<"changes", "watch", string>, number>(name),
  unknown: (): Effect.Effect<void, never, unknown> => Commits.call({ request: 41 }),
  absent: () => Context.Service<Actor<"changes", "watch", "missing">, number>("missing"),
  none: () => Effect.void,
};

export type Needs = { onReady: Effect.Services<ReturnType<typeof onReady>> } & {
  [K in keyof typeof handlers]: Effect.Services<ReturnType<(typeof handlers)[K]>>;
};
