import { Arbitrary, Context, Duration, Effect, Layer, Result, Schema } from "effect";

import { Journal, Program, State } from "./index.ts";

const int = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const word = Schema.String.check(Schema.isPattern(/^[a-z][a-z_]{1,12}$/u));
const actions = Schema.Array(word).check(Schema.isMaxLength(3));
const Draw = Schema.Struct({
  name: word,
  id: Program.DeliveryId,
  start: int(-50, 50),
  delta: int(-50, 50),
  offset: int(1, 10),
  startup: Schema.mutable(actions),
  actions: Schema.mutable(actions),
});

export const draws = Arbitrary.schema(Draw);
type Draw = typeof Draw.Type;

export const read = {
  role: "changes",
  path: ["lookup"],
  operation: "read",
  version: "1",
  input: Schema.Struct({ ticket: Schema.Int }),
  answer: Schema.Struct({ count: Schema.Int }),
  events: { updated: Schema.String },
  age: { _tag: "argument", name: "age" },
} as const;

export const watch = {
  ...read,
  path: ["verify"],
  age: { _tag: "fixed", value: Duration.seconds(3) },
} as const;

export class Reads extends Context.Service<Reads, Program.Provider<typeof read>>()(
  "declaration-test/reads-private",
) {}

export class Watches extends Context.Service<Watches, Program.Provider<typeof watch>>()(
  "declaration-test/watches-private",
) {}

export class WrongKey extends Context.Service<WrongKey, Program.Provider<typeof watch>>()(
  "declaration-test/wrong-key",
) {}

export class InitRefused extends Schema.TaggedError<InitRefused>()("InitRefused", {}) {}

export const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });

export const makeEntry = (draw: Draw) => {
  const secret = "private:" + draw.id;
  const log: Array<unknown> = [];
  const add = Schema.Struct({ by: Schema.Int, cookie: Schema.Literal(secret) }).annotate({
    actions: draw.actions,
    description: secret,
    examples: [{ by: draw.delta, cookie: secret }],
  });
  const options = {
    args: {
      initial: Schema.Int,
      age: Schema.DurationFromMillis,
      positive: Schema.Int.check(Schema.isGreaterThan(0)),
      first: Schema.String.annotate({ identifier: "First" }),
      second: Schema.String.annotate({ identifier: "Second", description: secret }),
    },
    inputs: { add, toString: Schema.Struct({}).annotate({ actions: [] }) },
    events: { changed: Schema.Struct({ current: Schema.Int }) },
    outputs: { total: Schema.Int },
    startup: { actions: draw.startup },
    needs: [
      { service: Reads, contract: read },
      { service: Watches, contract: watch },
    ] as const,
  };
  const args = {
    initial: draw.start,
    age: Duration.millis(draw.offset),
    positive: 1,
    first: secret,
    second: secret,
  };
  type StartArgs = typeof args;
  const id = draw.id;
  const input = { _tag: "add", data: { by: draw.delta, cookie: secret } } as const;
  const declaration = Program.make(draw.name, options);
  const setup = {
    init: ({ args }: { readonly args: StartArgs }) =>
      Effect.andThen(
        Effect.sync(() => log.push(["init", args.initial])),
        args.initial === 100 ? Effect.fail(new InitRefused()) : Total.set(args.initial),
      ),
    inputs: {
      add: ({ by }: typeof input.data) =>
        Effect.gen(function* () {
          const delivery = yield* Program.Step;
          log.push(["add", delivery.id]);
          const service = yield* Reads;
          const { count } = yield* service.call({ ticket: by });
          yield* Total.update((total) => total + count);
        }),
      toString: () =>
        Effect.andThen(
          Effect.sync(() => log.push("toString")),
          Total.update((total) => -total),
        ),
    },
    outputs: () =>
      Effect.map(Total, (total) => {
        log.push(["outputs", total]);
        return { total };
      }),
  };
  const implementation = Program.implement(declaration, setup);
  const liveRead = (offset: number) => ({
    contract: read,
    call: ({ ticket }: typeof read.input.Type) =>
      Effect.sync(() => {
        log.push(["call", ticket]);
        return { count: ticket + offset };
      }),
    secret,
  });
  const liveWatch = {
    contract: watch,
    call: ({ ticket }: typeof watch.input.Type) =>
      Effect.sync(() => {
        log.push(["watch", ticket]);
        return { count: ticket };
      }),
  };
  const live = (offset: number) =>
    Layer.mergeAll(
      Journal.layerMemory,
      Layer.succeed(Reads, liveRead(offset)),
      Layer.succeed(Watches, liveWatch),
    );
  return {
    declaration,
    implementation,
    setup,
    options,
    args,
    id,
    input,
    add,
    liveRead,
    liveWatch,
    live,
    log,
    secret,
  };
};

export const success = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) throw result.failure;
  return result.success;
};
