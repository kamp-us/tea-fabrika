/** Test tools: one life of a machine over kept bytes, a gate to hold a step at a point, and a look at the log. */
import * as Fs from "node:fs";
import * as Os from "node:os";
import * as Path from "node:path";

import { Cause, Deferred, Effect, Exit, type Scope } from "effect";

import { Store } from "../../contenders/service/kernel/index.ts";

/** Runs `body` over the disk, then drops all memory. */
export const life = <A, E>(disk: Store.Disk, body: Effect.Effect<A, E, Store.Store | Scope.Scope>): Effect.Effect<A, E> =>
  Effect.scoped(body).pipe(Effect.provide(Store.layerMemory(disk)));

export const onFile = <A, E>(folder: string, body: Effect.Effect<A, E, Store.Store | Scope.Scope>): Effect.Effect<A, E> =>
  Effect.scoped(body).pipe(Effect.provide(Store.layerFile(folder)));

export const temp = (): string => Fs.mkdtempSync(Path.join(Os.tmpdir(), "rt-service-"));

export const log = (disk: Store.Disk, name: string): Array<any> => (disk.get(name) ?? []).map((line) => JSON.parse(line));

export const settle = Effect.forEach(Array.from({ length: 60 }), () => Effect.yieldNow, { discard: true });

/** Holds the first caller until `open`, and lets every later caller through. */
export const hold = Effect.gen(function* () {
  const reached = yield* Deferred.make<void>();
  const released = yield* Deferred.make<void>();
  return {
    at: Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(released)),
    reached: Deferred.await(reached),
    open: Deferred.succeed(released, undefined),
  };
});

/** What stopped it: the squashed cause, or undefined when it ended well. */
export const why = (exit: Exit.Exit<unknown, unknown>): any =>
  Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;

export const names = (all: ReadonlyArray<{ readonly name: string }>): Array<string> => all.map((each) => each.name);
