/** The `desk` of `reply-ways` with the library around its handlers, on the `join2` kernel, over a ledger file. */
import { cpSync } from "node:fs";
import { join } from "node:path";

import { Effect, Exit, Layer, ManagedRuntime, Schema, Scope } from "effect";

import * as Disk from "../../../../candidates/joined/test/disk.ts";
import * as Joined from "../join2/kernel/index.ts";
import { clean as cleanFolders, fresh, Hold, told, type Version } from "../reply-ways/kit.ts";
import * as Answers from "./Answers.ts";
import * as Patched from "./kernel/index.ts";
import * as Late from "./Late.ts";

export { fresh, Hold, told };
export type { Version };

export interface Setting {
  /** `late`: the second form of the library, on the kernel with `kernel.patch`. */
  readonly late?: boolean;
  /** `false`: the program without the library. */
  readonly library?: boolean;
  /** `false`: the shape changes and no migration is written. */
  readonly migrations?: boolean | Answers.Options["migrations"];
  readonly last?: number;
  /** The input `claim` has this name now. */
  readonly renamed?: string;
}
export const bug = { on: false };
const copies: Array<() => Promise<void>> = [];
export const clean = async () => {
  bug.on = false;
  for (const stop of copies.splice(0)) await stop();
  cleanFolders();
};
export const copyOf = (dir: string) => {
  const to = fresh();
  cpSync(dir, to, { recursive: true });
  return to;
};

export const open = async (dir: string, version: Version, setting: Setting = {}) => {
  const { Process, Program, State, Step } = setting.late
    ? (Patched as unknown as typeof Joined)
    : Joined;
  const claim = setting.renamed ?? "claim";
  const Desk = Program.make("desk", {
    renamed: claim === "claim" ? {} : { claim },
    inputs: { [claim]: Hold.fields, note: { text: Schema.String }, undo: {} },
    ...(version.reply === undefined ? {} : { replies: { [claim]: version.reply as never } }),
    error: version.error as never,
    views: { holds: Schema.Array(Hold) },
  } as never) as any;
  const outcomes = version.outcomes?.({ State } as never) as any;
  const claims = outcomes?.claim;
  const migrations =
    typeof setting.migrations === "object"
      ? setting.migrations
      : setting.migrations === false || claims === undefined
        ? {}
        : { [claim]: claims };
  const layer = Desk.toLayer(
    Effect.gen(function* () {
      const holds = yield* State.make("holds", {
        schema: Schema.Array(Hold),
        defaultValue: () => [],
      });
      // The smallest Undo: the changes of the last step that can be taken back.
      const done = yield* State.make("done", {
        schema: Schema.Array(Step.Change),
        defaultValue: () => [],
        reversible: false,
      });
      yield* Step.after("undo", ({ changes, name }) =>
        name === "undo"
          ? Effect.void
          : State.set(
              done,
              changes
                .filter(({ reversible }) => reversible)
                .map(({ reversible: _, ...rest }) => rest),
            ),
      );
      yield* Desk.view("holds", State.get(holds));
      const handlers = {
        note: () => Effect.void,
        undo: () =>
          Effect.flatMap(State.get(done), (all) => Effect.orDie(Step.apply(all.map(Step.invert)))),
        [claim]: Effect.fnUntraced(function* (hold: Hold) {
          const all = yield* State.get(holds);
          const by = all.find(({ hour, room }) => hour === hold.hour && room === hold.room);
          if (by !== undefined) return yield* Effect.fail(version.taken(by.who));
          // The bench claims hour 0 again and again, and nothing grows but the answers.
          if (hold.hour !== 0) yield* State.set(holds, [...all, hold]);
          if (bug.on) return yield* Effect.die(new Error("a step with a bug"));
          return version.answer?.(hold, all.filter(({ who }) => who === hold.who).length + 1);
        }),
      };
      if (setting.library === false) return handlers;
      const { last } = setting;
      if (setting.late)
        return yield* Late.keep(Desk, handlers, {
          replies: migrations as never,
          failure: setting.migrations === false ? undefined : outcomes?.Taken,
          last,
        });
      return yield* Answers.keep(Desk, handlers, {
        migrations: migrations as never,
        last,
      });
    }) as never,
  );
  const disk = Disk.open(join(dir, "ledger.db"));
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer) as Layer.Layer<any>);
  const scope = Effect.runSync(Scope.make());
  const stop = async () => {
    await Effect.runPromise(
      Scope.close(scope, Exit.void).pipe(Effect.timeout("500 millis"), Effect.ignore),
    );
    disk.kill();
  };
  const from = performance.now();
  const process = (await runtime
    .runPromise(
      Scope.provide(
        Process.make(Desk, { id: "p", settings: { recheck: "20 millis" } } as never),
        scope,
      ) as Effect.Effect<any>,
    )
    .catch(async (error) => {
      await stop();
      throw error;
    })) as any;
  copies.push(stop);
  const run = <A>(effect: Effect.Effect<A, any, any>): Promise<A> =>
    runtime.runPromise(effect as Effect.Effect<A>);
  const door = setting.late ? Late.door(process) : Answers.door(process);
  const by =
    (send: any) =>
    async (id: string, payload: unknown, input = "claim") =>
      told(await run(Effect.exit(send(input, payload, { id })) as Effect.Effect<any>));
  return {
    process,
    run,
    stop,
    opened: performance.now() - from,
    /** Through the library's door. */
    door: by(door.send),
    /** Through the kernel's own `send`. */
    kernel: by(process.send),
    holds: (): Promise<ReadonlyArray<Hold>> => run(process.view("holds")),
    kept: (id: string, input = "claim") =>
      run<any>(process.saved(setting.late ? "answers" : `answers/${input}`, `in:${id}`)),
  };
};
export type Desk = Awaited<ReturnType<typeof open>>;
