/** What the tests share: a life of the world over a disk, and a store that can be slowed, refused or killed. */
import { Effect, type Scope } from "effect";
import { Store } from "../state/index.ts";

/** What can go wrong at a store. Each is asked at each append. */
export interface Weather {
  /** The append fails, and nothing is stored. */
  refuse?: (text: string) => boolean;
  /** The append fails, and it is stored all the same. */
  loseAnswer?: (text: string) => boolean;
  /** Real turns to take before and after each append. */
  slow?: number;
  appends?: number;
}
const failed = new Store.StoreError({ message: "the store is away" });
export const turn = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
/** Real time for fibers to get where they are going. The test clock stands still. */
export const quiet = Effect.forEach(Array.from({ length: 40 }), () => turn, { discard: true });

export const makeStore = (disk: Store.Disk, weather: Weather = {}): Store.Store["Service"] => {
  const real = Store.makeMemory(disk);
  const wait = Effect.suspend(() => Effect.forEach(Array.from({ length: weather.slow ?? 0 }), () => turn, { discard: true }));
  return Store.Store.of({
    ...real,
    append: (journal, entry) =>
      Effect.gen(function* () {
        weather.appends = (weather.appends ?? 0) + 1;
        yield* wait;
        if (weather.refuse?.(entry.text)) return yield* failed;
        const kept = yield* real.append(journal, entry);
        yield* wait;
        if (weather.loseAnswer?.(entry.text)) return yield* failed;
        return kept;
      }),
  });
};

/** One life: everything in it stops when the effect ends, and only the disk stays. */
export const life = <A, E, R>(disk: Store.Disk, effect: Effect.Effect<A, E, R>, weather?: Weather) =>
  Effect.scoped(Effect.provideService(effect, Store.Store, makeStore(disk, weather))) as Effect.Effect<
    A,
    E,
    Exclude<Exclude<R, Store.Store>, Scope.Scope>
  >;
/** True once, for the first record that fits. */
export const once = (fits: (text: string) => boolean = () => true) => {
  let done = false;
  return (text: string) => !done && fits(text) && (done = true);
};
