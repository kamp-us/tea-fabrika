/**
 * Opens one process on either kernel: the lab's (`before`) or this folder's copy with the one rule (`after`).
 * A program is made by one kernel and runs only on that kernel, so every program here is a function of the kernel.
 */
import { join } from "node:path";

import { Effect, Exit, Layer, ManagedRuntime, Scope } from "effect";

import * as Before from "../../../candidates/joined/kalfa/index.ts";
import * as Disk from "../../../candidates/joined/test/disk.ts";
import * as AfterKernel from "./kernel/index.ts";

export { folder, rows, said, sleep, until } from "../../../candidates/joined/test/support.ts";

export type Kernel = typeof Before;
export const kernels: ReadonlyArray<readonly [string, Kernel]> = [
  ["before", Before],
  ["after", AfterKernel as unknown as Kernel],
];
export const After = AfterKernel as unknown as Kernel;

const copies: Array<() => Promise<void>> = [];
export const closeAll = async () => {
  for (const kill of copies.splice(0)) await kill().catch(() => {});
};

/** How one call ended, as a short text. */
const told = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) return `ok ${JSON.stringify(exit.value)}`;
  const text = JSON.stringify(exit.cause);
  if (text.includes(`"Stopped"`)) return "STOPPED";
  const reason = /"reason":"([^"]{0,40})/.exec(text)?.[1];
  if (text.includes(`"StepRefused"`)) return `refused: ${reason?.replace(/:.*/, "")}`;
  if (text.includes(`"Bad"`)) return "failed: Bad";
  return "defect for the caller";
};
const within = <A>(work: Promise<A>, ms = 3000): Promise<A | "HUNG"> =>
  Promise.race([work, new Promise<"HUNG">((resolve) => setTimeout(() => resolve("HUNG"), ms))]);

export const open = async (
  K: Kernel,
  dir: string,
  program: any,
  layer: Layer.Layer<any, never, never>,
  options: Disk.Options = {},
) => {
  const disk = Disk.open(join(dir, "ledger.db"), options);
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer));
  const scope = Effect.runSync(Scope.make());
  const kill = async () => {
    disk.kill();
    await Effect.runPromise(
      Scope.close(scope, Exit.void).pipe(Effect.timeout("500 millis"), Effect.ignore),
    );
  };
  copies.push(kill);
  const run = <A>(effect: Effect.Effect<A, any, any>): Promise<A> => {
    const work = runtime.runPromise(effect as Effect.Effect<A, any, never>);
    work.catch(() => undefined);
    return work;
  };
  const p: any = await run(
    Scope.provide(
      K.Process.make(program, { id: "p", settings: { recheck: "20 millis" } } as never) as any,
      scope,
    ),
  );
  let n = 0;
  const mine = Math.random().toString(36).slice(2, 8);
  return {
    p,
    kill,
    run,
    /** Sends one message and says how it ended. */
    how: (tag: string, data: unknown = {}, id = `${mine}-${n++}`) =>
      within(run(Effect.exit(p.send(tag, data, { id }))).then(told)),
    post: (tag: string, data: unknown = {}, id = `${mine}-${n++}`) =>
      run(p.post(tag, data, { id })),
    view: (name: string) => within(run(Effect.exit(p.view(name))).then(told)),
    requests: () => run(p.requests) as Promise<ReadonlyArray<{ id: string; stuck?: string }>>,
    retry: (request: string) => run(p.retry(request)),
    stopped: () => run(Effect.isSuccess(Effect.timeout(p.ended, "50 millis"))),
  };
};

/** The cheapest sign for a host: the refused records of a process, counted by reason. It reads the steps stream. */
export const refusedByReason = (
  all: ReadonlyArray<{ type: string; body: any }>,
): Record<string, number> => {
  const count: Record<string, number> = {};
  for (const { body, type } of all) {
    if (type !== "refused") continue;
    const reason = String(body.reason).slice(0, 60);
    count[reason] = (count[reason] ?? 0) + 1;
  }
  return count;
};
