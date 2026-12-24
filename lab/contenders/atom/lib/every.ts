// Every: "every so often" that survives a restart. An ordinary library over the process's public face.
// The time of the next run is a durable atom that the program's own `tick` step moves on. This fiber only sleeps
// until then and sends `tick` under an id made from that time, so a tick is applied once whatever dies.
import { Clock, Effect } from "effect";
import type { Atom } from "effect/reactivity";

export const drive = <E, R>(
  process: {
    readonly get: <A>(atom: Atom.Atom<A>) => A;
    readonly send: (tag: "tick", payload: { readonly at: number }, options: { readonly id: string }) => Effect.Effect<unknown, E, R>;
  },
  nextAt: Atom.Atom<number>,
) =>
  Effect.gen(function* () {
    const due = process.get(nextAt);
    const now = yield* Clock.currentTimeMillis;
    if (now < due) yield* Effect.sleep(due - now);
    yield* process.send("tick", { at: Math.max(due, now) }, { id: `tick/${due}` });
  }).pipe(Effect.forever, Effect.forkScoped);
