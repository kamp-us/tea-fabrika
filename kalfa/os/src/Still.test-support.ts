import { Effect, Fiber } from "effect";
import { vi } from "vitest";

/** Hashes and signatures that WebCrypto has not answered. They run on Node's own threads, and Node lists them nowhere. */
const hashes = new Set<Promise<unknown>>();
let late = 0;
const later = globalThis.setTimeout;
/** Each hash and signature comes this many real milliseconds later, as on a slow machine, until the scope closes. */
export const slowBy = (milliseconds: number) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      late = milliseconds;
    }),
    () =>
      Effect.sync(() => {
        late = 0;
      }),
  );
{
  const { subtle } = crypto;
  const watch = <A extends unknown[], B>(ask: (...asked: A) => Promise<B>) => {
    return (...asked: A) => {
      const wait = late;
      const made = ask.apply(subtle, asked);
      const answer = wait
        ? made.finally(() => new Promise<void>((done) => void later(done, wait)))
        : made;
      const over = () => hashes.delete(answer);
      hashes.add(answer);
      answer.then(over, over);
      return answer;
    };
  };
  subtle.digest = watch(subtle.digest);
  subtle.sign = watch(subtle.sign);
  subtle.verify = watch(subtle.verify);
}

/** Far more turns than any law takes. */
const most = 100_000;

/**
 * Let everything that can run at this time run. The clock stands still. A fiber that can go on has asked Node for a turn, so this ends when no
 * turn is asked for and no hash or signature is out: it waits for no real time, and a busy machine changes nothing. It sees no file, timer or socket,
 * and of WebCrypto only the hashes and signatures: a world that waits for any of those needs another wait. A test that keeps the loop busy itself never comes to rest, and this says so.
 */
export const still = Effect.promise(async () => {
  for (let turns = 0, quiet = 0; quiet < 2; turns++) {
    if (turns === most) throw new Error("this test never comes to rest");
    await Promise.allSettled(hashes);
    await new Promise<void>((done) => setImmediate(done));
    const busy = hashes.size > 0 || process.getActiveResourcesInfo().includes("Immediate");
    quiet = busy ? 0 : quiet + 1;
  }
});

/** How long the engine waits, on a real clock, for work that is stuck when its host closes. Then it drops that work. */
const limit = 5000;

/**
 * Closes a host whose work may be stuck, as a crash would leave it. The engine's limit is up as soon as nothing else can run, so what it drops
 * is what it would drop after the 5 real seconds. Work that can still end does end first.
 */
export const closing = <A, E, R>(close: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => vi.useFakeTimers({ toFake: ["setTimeout"] })),
    () =>
      Effect.gen(function* () {
        const over = yield* Effect.forkChild(close, { startImmediately: true });
        while (over.pollUnsafe() === undefined) {
          yield* still;
          yield* Effect.sync(() => vi.advanceTimersByTime(limit));
        }
        return yield* Fiber.join(over);
      }),
    () => Effect.sync(() => vi.useRealTimers()),
  );
