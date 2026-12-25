/** A mail host for the tests, a store that outlives a process, and a way to run one life of a process. */
import { Effect, Layer, type Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Store } from "../state/index.ts";
import { MailError, Mailer } from "./Reminders.ts";

export const mailHost = () => {
  const sent = new Map<string, string>();
  const host = { sent, calls: 0, down: false, texts: () => [...sent.values()] };
  const layer = Layer.succeed(
    Mailer,
    Mailer.of({
      send: ({ key, text }) =>
        Effect.suspend(() => {
          host.calls += 1;
          if (host.down) return Effect.fail(new MailError({ message: "mail host is down" }));
          if (!sent.has(key)) sent.set(key, text);
          return Effect.void;
        }),
    }),
  );
  return Object.assign(host, { layer });
};

/** Runs under a clock the test moves, on one memory store. Each `Effect.scoped` inside is one life of the program. */
export const lab = <A, E>(work: Effect.Effect<A, E, Store.Store | Mailer | Scope.Scope>, host: ReturnType<typeof mailHost>) =>
  Effect.runPromise(Effect.scoped(Effect.provide(work, [Store.layerMemory, host.layer, TestClock.layer()])));

/** Moves the clock, and lets the background work of the process finish. */
export const pass = (time: Parameters<typeof TestClock.adjust>[0]) =>
  Effect.gen(function* () {
    yield* TestClock.adjust(time);
    yield* settle;
  });
export const settle = Effect.promise(() => new Promise<void>((done) => setTimeout(done, 20)));

export const tags = <E, R>(process: { readonly events: () => Stream.Stream<{ readonly event: { readonly _tag: string } }, E, R> }) =>
  Effect.map(Stream.runCollect(process.events()), (all) => [...all].map(({ event }) => event._tag));
