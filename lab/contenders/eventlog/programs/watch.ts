import { Clock, Context, Effect, Schema } from "effect";
import type { Process } from "../kernel.ts";
import { emit, event, fold, program, read, step } from "../kernel.ts";

export const Change = Schema.Struct({
  path: Schema.String,
  change: Schema.String,
});
export type Change = typeof Change.Type;

/** The host capability Watch needs. Never the real Git: the lab gives a test one. */
export class Host extends Context.Service<
  Host,
  {
    readonly changedFiles: (
      folder: string,
    ) => Effect.Effect<ReadonlyArray<Change>>;
  }
>()("lab/eventlog/Host") {}

export const Scanned = event(
  "watch/scanned",
  Schema.Struct({ folder: Schema.String, changes: Schema.Array(Change) }),
);
export const Changed = event("watch/changed", Change);

/** What Watch last told about each path. It is a fold of the very events it said. */
export const told = fold(
  "watch/told",
  {} as Readonly<Record<string, string>>,
).on(Changed, (map, { path, change }) => ({
  ...map,
  [path]: change,
}));
/** When the last scan was committed. The timer reads it after a restart. */
export const lastScan = fold(
  "watch/lastScan",
  undefined as number | undefined,
).on(Scanned, (_, __, commit) => commit.at);

export const Watch = program("watch", {
  scan: step(Schema.Struct({ folder: Schema.String }), {
    // The host is asked outside the process's turn, so a slow host does not block other inputs.
    gather: ({ folder }) => Host.use((host) => host.changedFiles(folder)),
    // The answer is recorded as an event, in the same commit as what follows from it.
    decide: ({ folder }, changes) =>
      Effect.gen(function* () {
        yield* emit(Scanned({ folder, changes }));
        const before = yield* read(told);
        for (const change of changes)
          if (before[change.path] !== change.change)
            yield* emit(Changed(change));
      }),
  }),
});

/**
 * Watch running by itself: scan, wait, scan. The next scan is due `every` after the last one in the log, so a restart
 * neither scans early nor forgets. The input id names the scan it follows, so two timers cannot scan twice.
 */
export const run = (
  watch: Process<typeof Watch.steps>,
  folder: string,
  every: number,
) =>
  Effect.gen(function* () {
    const last = yield* watch.query(read(lastScan));
    if (last !== undefined)
      yield* Effect.sleep(
        Math.max(0, last + every - (yield* Clock.currentTimeMillis)),
      );
    yield* watch.send("scan", { folder }, `scan-after:${last ?? "start"}`);
  }).pipe(Effect.forever);
