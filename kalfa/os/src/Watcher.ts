import type { Failure, Ledger, Refusal } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Cause, Effect, Fiber, Result, Schema, type Scope } from "effect";

type To = typeof ProcessLedger.Addressed.fields.to.Type;
const { recheck } = Schema.decodeUnknownSync(ProcessLedger.Settings)(ProcessLedger.defaults);

/**
 * What one look found. `blocked`: a source cannot be read, or a sender has no access now, so the next round looks again also when no source
 * changed. `id`: there is news, and this is the id of the one message that says so. Every look at the same saved state gives the same id.
 * `late`: not at the first look of a life, since a host may open for a moment, for someone else, and find what the job's own host would not.
 */
export type Look =
  | "nothing"
  | { readonly blocked: string }
  | { readonly id: typeof Program.DeliveryId.Type; readonly late?: true };

/** What a waiting process waits for, all of it read from saved rows. */
export interface Wait {
  /** The streams whose growth can bring news. Read again on each round. */
  readonly streams: Effect.Effect<readonly string[], Failure | Refusal>;
  /** Only reads. */
  readonly look: Effect.Effect<Look, Failure | Refusal>;
  /** Put the message with this id in the process's inbox, once however often it is asked. `gone`: it can never take one. */
  readonly tell: (id: typeof Program.DeliveryId.Type) => Effect.Effect<"told" | "later" | "gone">;
}

/**
 * The watches of one host, in memory, one for each waiting process. A look runs outside the process, so one that finds nothing saves nothing.
 * The first look at a process comes at once, since its host may have slept through the news. The next ones come at the recheck.
 */
export function watcher(ledger: Ledger["Service"]) {
  // A process between two waits keeps its place here until its life ends, so its next wait is not its first.
  const watches = new Map<To["id"], Fiber.Fiber<void> | undefined>();
  const watch = Effect.fnUntraced(function* (
    to: To,
    { streams, look, tell }: Wait,
    first: boolean,
  ) {
    let seen: string | undefined;
    let opening = first;
    let trouble: string | undefined;
    const say = (reason: string | undefined, cause?: unknown) => {
      const same = reason === trouble;
      trouble = reason;
      if (same || reason === undefined) return Effect.void;
      return Effect.logWarning("A waiting process cannot be told its news yet", cause).pipe(
        Effect.annotateLogs({ process: to.name, id: to.id, reason }),
      );
    };
    const round = Effect.gen(function* () {
      const names = yield* streams;
      // The heads come first, so a row saved during the look brings another one.
      const heads = yield* ledger.transaction((tx) => {
        const { holder, life } = Result.getOrThrow(ProcessLedger.registration(tx, to.name));
        if (holder?.id !== to.id || life.closing || life.stopping || life.fate._tag === "gone")
          return;
        return JSON.stringify(names.map((name) => [name, tx.head(name).revision]));
      });
      if (heads === undefined) return "gone";
      if (heads === seen) return "nothing";
      const found = yield* look;
      seen = found === "nothing" ? heads : undefined;
      yield* say(typeof found === "object" && "blocked" in found ? found.blocked : undefined);
      if (typeof found === "string" || "blocked" in found || (opening && found.late))
        return "nothing";
      return yield* tell(found.id);
    }).pipe(
      Effect.catchCause((cause) => {
        const error = Cause.squash(cause);
        const reason = error instanceof Object && "_tag" in error ? String(error._tag) : "defect";
        return Effect.as(say(reason, cause), "later");
      }),
    );
    if (!first) yield* Effect.sleep(recheck);
    while ((yield* round) !== "gone") {
      opening = false;
      yield* Effect.sleep(recheck);
    }
  });
  return {
    /** Watch for this process, in place of its last watch. With no `wait` it does not wait now. */
    set: Effect.fnUntraced(function* (
      to: To,
      wait?: Wait,
    ): Effect.fn.Return<void, never, Scope.Scope> {
      const first = !watches.has(to.id);
      const last = watches.get(to.id);
      watches.set(to.id, undefined);
      if (last) yield* Fiber.interrupt(last);
      if (first) yield* Effect.addFinalizer(() => Effect.sync(() => watches.delete(to.id)));
      if (wait) watches.set(to.id, yield* Effect.forkScoped(watch(to, wait, first)));
    }),
    /** This process has ended. */
    end: (id: To["id"]) =>
      Effect.suspend(() => {
        const last = watches.get(id);
        watches.delete(id);
        return last ? Fiber.interrupt(last) : Effect.void;
      }),
  };
}
