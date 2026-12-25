/** A program with a timer built two ways, and a clock for tests that lasts over a kill and a reopen. */
import { Clock, Context, Duration, Effect, Exit, Layer, Schema, Scope } from "effect";
import { KeyValueStore, Persistable, Persistence } from "effect/persistence";
import { Rpc, RpcGroup } from "effect/rpc";

import { Command } from "../../../candidates/joined/kalfa/index.ts";
import * as RateLimit from "../../../candidates/joined/lib/RateLimit.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import * as Kv from "../state/Kv.ts";

export const minute = 60_000;

/** A clock held by the test. A sleep under a minute uses the real timer, so the kernel's own short waits still work. */
export const manual = () => {
  const waiting = new Set<{ readonly at: number; readonly wake: () => void }>();
  const clock = {
    now: 0,
    advance: (ms: number) => {
      clock.now += ms;
      for (const each of waiting)
        if (each.at <= clock.now) {
          waiting.delete(each);
          each.wake();
        }
    },
    sleeping: () => waiting.size,
  };
  const service: Clock.Clock = {
    currentTimeMillisUnsafe: () => clock.now,
    currentTimeMillis: Effect.sync(() => clock.now),
    currentTimeNanosUnsafe: () => BigInt(clock.now) * 1_000_000n,
    currentTimeNanos: Effect.sync(() => BigInt(clock.now) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(clock.now) * 1_000_000n,
    monotonicTimeNanos: Effect.sync(() => BigInt(clock.now) * 1_000_000n),
    sleep: (duration) => {
      const ms = Duration.toMillis(duration);
      return Effect.callback<void>((resume) => {
        if (ms < minute) {
          const timer = setTimeout(() => resume(Effect.void), ms);
          return Effect.sync(() => clearTimeout(timer));
        }
        const entry = { at: clock.now + ms, wake: () => resume(Effect.void) };
        waiting.add(entry);
        return Effect.sync(() => void waiting.delete(entry));
      });
    },
  };
  return { ...clock, clock, layer: Layer.succeed(Clock.Clock, service) };
};

/** A key of upstream's `Persistence`. */
class Seen extends Persistable.Class<{ payload: { id: string } }>()("Seen", {
  primaryKey: ({ id }) => id,
  success: Schema.String,
}) {}
const Fired = Schema.Struct({ id: Schema.Int, at: Schema.Finite });
const id = { id: Schema.Int };
export const Timers = Program.make("timers", {
  inputs: RpcGroup.make(
    Rpc.make("stamp", { success: Schema.Finite }),
    Rpc.make("plain", { success: Schema.Finite }),
    Rpc.make("setA", { payload: id, success: Schema.Void }),
    Rpc.make("setB", { payload: { id: Schema.Int, minutes: Schema.Int }, success: Schema.Void }),
    Rpc.make("setQ", { payload: { id: Schema.Int, minutes: Schema.Int }, success: Schema.Void }),
    Rpc.make("use", { success: Schema.String }),
    Rpc.make("remember", { payload: { id: Schema.String }, success: Schema.Void }),
    Rpc.make("recall", { payload: { id: Schema.String }, success: Schema.String }),
    Rpc.make("ship", { payload: id, success: Schema.Void }),
  ),
  outputs: { fired: Schema.Array(Fired), ran: Schema.Int },
});

/** A test moves the clock inside a handler with this, as if the step ran later than its message came. */
export const hooks: { inStep: (() => void) | undefined } = { inStep: undefined };
/** How many times a timer's `run` began, over every copy in this machine. */
export const count = { runs: 0 };
export const timersLayer = () =>
  Timers.toLayer(
    Effect.gen(function* () {
      const fired = yield* State.make("fired", {
        schema: Schema.Array(Fired),
        defaultValue: () => [],
      });
      const shipped = yield* State.make("shipped", {
        schema: Schema.Array(Schema.Int),
        defaultValue: () => [],
      });
      const limit = yield* RateLimit.make("limit", { max: 3, per: "1 minute" });
      // Upstream's `Persistence` with a time to live of a minute, over the kernel's state. Its layer is built once, here.
      const kv = yield* Kv.make("kv");
      const scope = Effect.runSync(Scope.make());
      const built = yield* Layer.build(
        Persistence.layerKvs.pipe(
          Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore, kv.store)),
        ),
      ).pipe(Effect.provideService(Scope.Scope, scope));
      const seen = yield* Context.get(built, Persistence.Persistence)
        .make({ storeId: "seen", timeToLive: () => "1 minute" })
        .pipe(Effect.provideService(Scope.Scope, scope));
      const n = yield* State.make("n", { schema: Schema.Int, defaultValue: () => 0 });
      // A timer whose answer comes after its reservation shipped is ignored: there is no way to take it back.
      const fire = (id: number) =>
        Effect.gen(function* () {
          if ((yield* State.get(shipped)).includes(id)) return;
          const at = yield* Clock.currentTimeMillis;
          yield* State.update(fired, (all) => [...all, { id, at }]);
        });
      const until = (due: number) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          now >= due ? Effect.void : Effect.sleep(due - now),
        );
      const began = Effect.sync(() => void count.runs++);
      // (a) As the two authors wrote it: the work sleeps.
      const a = yield* Command.make("a", {
        payload: id,
        success: Schema.Void,
        mode: "concurrent",
        run: () => Effect.andThen(began, Effect.sleep(30 * minute)),
        onSuccess: (_, { id }) => fire(id),
      });
      // (b) The due time is read in the step and kept in the request. The work sleeps until then.
      const due = { id: Schema.Int, due: Schema.Finite };
      const b = yield* Command.make("b", {
        payload: due,
        success: Schema.Void,
        mode: "concurrent",
        run: ({ due }) => Effect.andThen(began, until(due)),
        onSuccess: (_, { id }) => fire(id),
      });
      // (b) again, with the mode a command has when none is named: one at a time.
      const q = yield* Command.make("q", {
        payload: due,
        success: Schema.Void,
        run: ({ due }) => Effect.andThen(began, until(due)),
        onSuccess: (_, { id }) => fire(id),
      });
      const set = (command: typeof b) =>
        Effect.fnUntraced(function* ({ id, minutes }: { id: number; minutes: number }) {
          const now = yield* Clock.currentTimeMillis;
          yield* Command.request(command, { id, due: now + minutes * minute });
        });
      return {
        outputs: { fired: State.get(fired), ran: State.get(n) },
        reads: {},
        inputs: {
          stamp: () =>
            Effect.gen(function* () {
              yield* State.update(n, (n) => n + 1);
              hooks.inStep?.();
              return yield* Clock.currentTimeMillis;
            }),
          plain: () =>
            Effect.as(
              State.update(n, (n) => n + 1),
              7,
            ),
          use: () =>
            Effect.match(limit.take, { onFailure: () => "limited", onSuccess: () => "ok" }),
          remember: ({ id }) => Effect.orDie(seen.set(new Seen({ id }), Exit.succeed("yes"))),
          recall: ({ id }) =>
            Effect.gen(function* () {
              hooks.inStep?.();
              const found = yield* Effect.orDie(seen.get(new Seen({ id })));
              return found !== undefined && Exit.isSuccess(found) ? found.value : "gone";
            }),
          setA: ({ id }) => Command.request(a, { id }),
          setB: set(b),
          setQ: set(q),
          ship: ({ id }) => State.update(shipped, (all) => [...all, id]),
        },
      };
    }),
  );
