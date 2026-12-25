/** The same small program on any of the kernels, with the shape of its reply and of its failure open. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Cause, Effect, Exit, Layer, ManagedRuntime, Schema, Scope } from "effect";

import * as Lab from "../../../../candidates/joined/kalfa/index.ts";
import * as Disk from "../../../../candidates/joined/test/disk.ts";

export const ways = ["today", "refuse", "saved", "saved-fit", "named", "version", "look"] as const;
export type Way = (typeof ways)[number];
const here = import.meta.dirname;
if (!existsSync(join(here, "kernels"))) execFileSync("sh", [join(here, "build.sh")]);

export const kernelOf = async (way: Way): Promise<typeof Lab> =>
  way === "today" ? Lab : import(join(here, "kernels", way, "index.ts"));

const folders: Array<string> = [];
export const fresh = () => {
  const made = mkdtempSync(join(tmpdir(), "reply-ways-"));
  folders.push(made);
  return made;
};
export const clean = () => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
};
export const Hold = Schema.Struct({ room: Schema.String, hour: Schema.Number, who: Schema.String });
export type Hold = typeof Hold.Type;

export interface Version {
  /** None: the input gives no reply. */
  readonly reply?: Schema.Top;
  readonly answer?: (hold: Hold, held: number) => unknown;
  readonly error: Schema.Top;
  readonly taken: (by: string) => unknown;
  /** The `outcomes` of the way `version`. The other kernels do not look at it. */
  readonly outcomes?: (kernel: typeof Lab) => unknown;
}

/** One copy of the program on one kernel, over the ledger file in `dir`. */
export const open = async (way: Way, dir: string, version: Version) => {
  const { Process, Program, State } = await kernelOf(way);
  const Desk = Program.make("desk", {
    inputs: { claim: Hold.fields, note: { text: Schema.String } },
    ...(version.reply === undefined ? {} : { replies: { claim: version.reply as never } }),
    error: version.error as never,
    outcomes: version.outcomes?.(await kernelOf(way)),
  } as never) as any;
  const layer = Desk.toLayer(
    Effect.gen(function* () {
      const holds = yield* State.make("holds", {
        schema: Schema.Array(Hold),
        defaultValue: () => [],
      });
      return {
        note: () => Effect.void,
        claim: Effect.fnUntraced(function* (hold: Hold) {
          const all = yield* State.get(holds);
          const by = all.find(({ hour, room }) => hour === hold.hour && room === hold.room);
          if (by !== undefined) return yield* Effect.fail(version.taken(by.who));
          yield* State.set(holds, [...all, hold]);
          return version.answer?.(hold, all.filter(({ who }) => who === hold.who).length + 1);
        }),
      };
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
  const look = (): Promise<any> =>
    runtime.runPromise(Process.look(Desk, { id: "p" } as never) as Effect.Effect<any>);
  const from = performance.now();
  const p = (await runtime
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
  return {
    p,
    look,
    stop,
    opened: performance.now() - from,
    run: runtime.runPromise.bind(runtime),
    exit: (id: string, hold: Hold, input = "claim") =>
      runtime.runPromise(Effect.exit(p.send(input, hold, { id }) as Effect.Effect<unknown>)),
  };
};
export type Desk = Awaited<ReturnType<typeof open>>;

/** How a call ended, as plain data: a reply, a failure the caller can catch by its tag, or a defect. */
export const told = (exit: Exit.Exit<unknown, unknown>): Record<string, unknown> => {
  if (Exit.isSuccess(exit)) return { ok: exit.value };
  const failure = Cause.findErrorOption(exit.cause);
  if (failure._tag === "None")
    return { defect: String(Cause.squash(exit.cause)).replace(/\s+/g, " ").slice(0, 120) };
  const { _tag, ...fields } = { ...(failure.value as Record<string, unknown>) };
  return { fails: _tag, ...fields };
};
