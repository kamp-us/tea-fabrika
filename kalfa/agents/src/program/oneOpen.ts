/**
 * Which conversation has the one open container of a disposable trial. It is in memory: a new process begins with nobody in it, and
 * the first open there stops whatever ran before.
 */
import { Clock, Duration, Effect, Scope } from "effect";

/** Given by the trial's own entry alone. Without it each job has a container of its own. */
export interface OneOpen {
  /** The one container, volume and network of every agent of this project. */
  readonly name: string;
  /** Runs once each time an agent begins to wait. Both are names as a person types them, and can be the same agent's in two rooms. */
  readonly waits: (who: string, holder: string) => Effect.Effect<void>;
}
interface Entrant {
  /** The whole name of a job, as `key` gives it. */
  readonly job: string;
  readonly who: string;
  /** Closes the session of this job, which has nothing to do, and ends once it is closed. */
  readonly close: (job: string) => Effect.Effect<void>;
}

/** Whoever has not asked again for so long does not wait any more: its agent was stopped, or its question is over. */
const GONE = Duration.toMillis("15 seconds");

export const makeOneOpen = Effect.fnUntraced(function* ({ waits }: OneOpen) {
  const scope = yield* Scope.Scope;
  /** The session that may be open. It `works` from before its start until its answer is saved. */
  let holder: { readonly job: string; readonly who: string; works: boolean } | undefined;
  let closing = false;
  /** Who waits, the longest first, and when each asked last. */
  const line = new Map<string, number>();
  const enter = Effect.fnUntraced(function* ({ job, who, close }: Entrant) {
    const now = yield* Clock.currentTimeMillis;
    for (const [one, asked] of line) if (one !== job && now - asked > GONE) line.delete(one);
    const [next = job] = line.keys();
    if (!closing && next === job && (!holder || holder.job === job)) {
      line.delete(job);
      holder = { job, who, works: true };
      return true;
    }
    const news = !line.has(job);
    line.set(job, now);
    const current = holder;
    if (current && !current.works && !closing) {
      closing = true;
      const free = Effect.sync(() => {
        closing = false;
        holder = undefined;
      });
      yield* close(current.job).pipe(Effect.ensuring(free), Effect.forkIn(scope));
    }
    if (news && current) yield* waits(who, current.who);
    return false;
  });
  const rest = Effect.sync(() => {
    if (holder) holder.works = false;
  });
  /** Runs `use` with the place, or answers nothing: then this job waits in the line for as long as it goes on to ask. */
  return <A, E, R>(entrant: Entrant, use: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      enter(entrant),
      (mine): Effect.Effect<A | undefined, E, R> => (mine ? use : Effect.undefined),
      (mine) => (mine ? rest : Effect.void),
    );
});
export type Place = Effect.Success<ReturnType<typeof makeOneOpen>>;
