/** Shared tools: a journal that can fail in the ways a real store fails, and a way to mark a test that shows a break. */
import { it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Journal, Process, type Program } from "../../contenders/ideal/kalfa/index.ts";

/**
 * Each test states what SHOULD hold. `breaks` marks one that the prototype fails today, so the suite is green while the
 * break is there and turns red if it is ever fixed. Run with `SHOW=1` to watch each one fail with its own message.
 */
export const breaks = process.env["SHOW"] === "1" ? it.effect : it.effect.fails;

/** What the next appends do. The process stays alive: this is a store that hiccups, not a crash. */
export interface Weather {
  /** Fails the append and stores nothing. */
  refuse: (process: string, line: string) => boolean;
  /** Stores the line and then fails the call: a timeout, or a connection lost after the commit. */
  loseAnswer: (process: string, line: string) => boolean;
  /** Makes each append take a turn of the event loop, as every real store does. */
  slow: boolean;
}
export const calm = (): Weather => ({ refuse: () => false, loseAnswer: () => false, slow: false });

const down = (message: string) => new Journal.JournalError({ reason: "unavailable", message });

export const journal = (store: Journal.MemoryStore, weather: Weather = calm()): Layer.Layer<Journal.Journal> => {
  const real = Journal.makeMemory(store);
  return Layer.succeed(
    Journal.Journal,
    Journal.Journal.of({
      read: real.read,
      append: (process, seq, line) =>
        Effect.gen(function* () {
          if (weather.slow) yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
          if (weather.refuse(process, line)) return yield* down("the store is full");
          yield* real.append(process, seq, line);
          if (weather.loseAnswer(process, line)) return yield* down("the store timed out");
        }),
    }),
  );
};

export const start = <const Ins extends Program.Inputs, R = never>(
  program: Program.Program<Ins>,
  id: string,
  store: Journal.MemoryStore,
  options: { readonly weather?: Weather; readonly layer?: Layer.Layer<R> } = {},
) =>
  Process.make(program, { id }).pipe(
    Effect.provide(Layer.mergeAll(journal(store, options.weather), options.layer ?? (Layer.empty as Layer.Layer<R>))),
  );

/** Lets every other fiber run until it has nothing left to do. */
export const quiet = Effect.promise(async () => {
  for (let turn = 0; turn < 50; turn++) await new Promise<void>((resolve) => setImmediate(resolve));
});

/** True the first time it is asked about a matching line, and false ever after. */
export const once = (matches: (process: string, line: string) => boolean) => {
  let spent = false;
  return (process: string, line: string) => !spent && matches(process, line) && (spent = true);
};
