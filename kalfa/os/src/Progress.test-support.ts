import { type Cause, Effect, Fiber } from "effect";

const seconds = (ms: number) => (ms / 1000).toFixed(1) + " s";

/**
 * Where a law's time goes, over all its draws. Vitest's own limit says nothing, so a run that is out of time fails here
 * first, `margin` before that limit, and says which step it was in and how long each one took. A hang then does not look
 * like a slow machine. Make one for each law, and give the law the same `limit`.
 */
export const progress = (law: string, limit: number, margin = 10_000) => {
  const steps: { readonly draw: number; readonly name: string; readonly at: number }[] = [];
  let draw = 0;
  let first: Cause.Cause<unknown> | undefined;
  let out = false;
  const at = (name: string) => {
    steps.push({ draw, name, at: performance.now() });
  };
  const told = () => {
    const now = performance.now();
    const took = steps.map((step, i) => ({ ...step, ms: (steps[i + 1]?.at ?? now) - step.at }));
    const last = took.at(-1)!;
    const before = Array.from({ length: draw - 1 }, (_, i) =>
      seconds(took.reduce((sum, step) => sum + (step.draw === i + 1 ? step.ms : 0), 0)),
    );
    return [
      `${law} ran out of time in draw ${draw}, ${seconds(last.ms)} into: ${last.name}.`,
      `Draws before it: ${before.join(", ") || "none"}.`,
      "This draw: " +
        took
          .filter((step) => step.draw === draw)
          .map((step) => step.name + " " + seconds(step.ms))
          .join(", "),
    ].join("\n");
  };
  /** Real time, also under a test clock. */
  const wait = (ms: number) =>
    Effect.callback<void>((resume) => {
      const timer = setTimeout(() => resume(Effect.void), ms);
      return Effect.sync(() => clearTimeout(timer));
    });
  /** Runs one draw. */
  const watch = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      // After a failure the law tries smaller draws, and prints the last one that fails. Once the time is up none of them
      // runs, so none may fail: the law then keeps the draw and the message that it has.
      if (out) return undefined as A;
      draw++;
      at("begin");
      const left = limit - margin - (performance.now() - steps[0]!.at);
      // On its own, so work that cannot be stopped cannot hold the report back.
      const running = yield* Effect.forkDetach(work);
      const late = Effect.gen(function* () {
        yield* wait(left);
        out = true;
        yield* Effect.forkDetach(Fiber.interrupt(running));
        return yield* Effect.die(new Error(told()));
      });
      return yield* Effect.raceFirst(Fiber.join(running), late);
    }).pipe(
      // A smaller draw that runs out of time says the first failure again, and not the time.
      Effect.catchCause((cause) => {
        const shown = out && first ? (first as Cause.Cause<E>) : cause;
        first ??= cause;
        return Effect.failCause(shown);
      }),
    );
  return { at, watch };
};
